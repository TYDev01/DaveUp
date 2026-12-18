// Network: one owner, a shared seat pool, invitations, moving seats and
// leaving (migration 0033), end to end through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { deliverPending } from "../src/lib/notify";
import { runBilling } from "../src/modules/billing";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
const emails: EmailMessage[] = [];
let phoneSeq = 700;

type Res = { status: number; body: any };
type Person = { token: string; personId: string };
type Org = { admin: Person; members: Person[]; churchId: string; name: string };

async function call(token: string | null, method: string, url: string, payload?: unknown): Promise<Res> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let body: any = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body };
}

async function signIn(name: string): Promise<Person> {
  const phone = `0807${String(++phoneSeq).padStart(7, "0")}`;
  await call(null, "POST", "/auth/otp/request", { phone });
  const v = await call(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  expect(v.status).toBe(200);
  await call(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}

async function org(name: string, memberNames: string[] = []): Promise<Org> {
  const admin = await signIn(`${name} Admin`);
  await ownerDb.updateTable("person").set({ email: `admin-${phoneSeq}@org.example`, email_verified_at: new Date() }).where("id", "=", admin.personId).execute();
  const c = await call(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  const members: Person[] = [];
  for (const n of memberNames) {
    const p = await signIn(n);
    expect((await call(p.token, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "grow" })).status).toBe(201);
    members.push(p);
  }
  for (const m of (await call(admin.token, "GET", "/admin/approvals")).body.members) {
    expect((await call(admin.token, "POST", `/admin/members/${m.membershipId}/approve`, {})).status).toBe(200);
  }
  return { admin, members, churchId: c.body.church.id as string, name };
}

/** Make people approved leaders directly (as a staff grant would allow). */
const makeLeaders = (o: Org, people: Person[]) =>
  ownerDb
    .insertInto("discipler_status")
    .values(people.map((m) => ({ church_id: o.churchId, person_id: m.personId, status: "approved" as const, note: null, requested_at: new Date(), decided_at: new Date(), decided_by: null })))
    .execute();

/** The token in the last invitation email to `to`. */
function tokenFor(to: string): string {
  const mail = [...emails].reverse().find((e) => e.to === to && e.subject.includes("invites"));
  expect(mail).toBeTruthy();
  return decodeURIComponent(/token=([^"&\s]+)/.exec(mail!.text)![1]!);
}

async function invite(owner: Org, branch: Org, seats?: number): Promise<string> {
  const email = `invite-${branch.churchId.slice(0, 8)}@org.example`;
  const r = await call(owner.admin.token, "POST", "/network/invites", { orgName: branch.name, email, seats: seats ?? null });
  expect(r.status).toBe(201);
  expect(r.body.emailed).toBe(true);
  const token = tokenFor(email);
  expect(r.body.link).toContain(encodeURIComponent(token));
  return token;
}

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void sentCodes.set(phone, code) });
  setEmailSender({ send: async (m) => void emails.push(m) });
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeDbs();
});

let staff: Person;
let owner: Org;
let a: Org;
let tokenA: string;

describe("setting up a network", () => {
  it("starts when DaveUp staff put an organization on the Network plan", async () => {
    staff = await signIn("Network Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.personId).execute();
    owner = await org("Owner Ministries");
    expect((await call(owner.admin.token, "GET", "/network")).body).toEqual({ role: "none" });
    const g = await call(staff.token, "POST", `/staff/churches/${owner.churchId}/plan`, { plan: "network", seats: 20, billing: "billed" });
    expect(g.status).toBe(200);
    const n = (await call(owner.admin.token, "GET", "/network")).body;
    expect(n).toMatchObject({ role: "owner", name: "Owner Ministries", pool: 20, assigned: 20, unassigned: 0, belowMinimum: true });
    expect(n.organizations).toEqual([expect.objectContaining({ churchId: owner.churchId, isOwner: true, seats: 20 })]);
    expect(n.log[0].text).toBe("DaveUp set up the network with 20 leader seats.");
  });

  it("is only for the owner's administrators", async () => {
    const outsider = await org("Outsider Church");
    expect((await call(outsider.admin.token, "POST", "/network/invites", { orgName: "X Church", email: "x@org.example" })).status).toBe(403);
    expect((await call(owner.members[0]?.token ?? outsider.admin.token, "PUT", `/network/organizations/${owner.churchId}/seats`, { seats: 5 })).status).toBe(403);
  });
});

describe("inviting and joining", () => {
  it("emails an invitation and lets the branch's administrator accept it", async () => {
    a = await org("Branch A", ["A One", "A Two"]);
    tokenA = await invite(owner, a, 5);
    expect((await call(a.admin.token, "GET", `/network/invites/lookup?token=${encodeURIComponent(tokenA)}`)).body).toEqual({ networkName: "Owner Ministries", orgName: "Branch A", seats: 5, status: "pending" });
    const j = await call(a.admin.token, "POST", "/network/invites/accept", { token: tokenA });
    expect(j.status).toBe(200);
    expect(j.body).toMatchObject({ role: "branch", networkName: "Owner Ministries", seats: 5 });
    // Seats came from the owner's spare seats.
    const n = (await call(owner.admin.token, "GET", "/network")).body;
    expect(n.organizations.find((o: any) => o.isOwner).seats).toBe(15);
    expect(n.organizations.find((o: any) => o.churchId === a.churchId)).toMatchObject({ seats: 5, members: 3, leadersInUse: 0 });
    expect(n.log[0].text).toBe("Branch A joined the network with 5 seats (5 taken from Owner Ministries).");
    // The branch's limits follow its seats.
    expect((await call(a.admin.token, "GET", "/billing")).body).toMatchObject({ plan: "network", seats: 5, limits: { disciplers: 5, disciples: 60 } });
    await deliverPending(100);
    expect(emails.some((e) => e.subject === "Branch A joined your network")).toBe(true);
  });

  it("cannot be used twice, or by an organization in a network or paying online", async () => {
    expect((await call(a.admin.token, "POST", "/network/invites/accept", { token: tokenA })).body.error.code).toBe("INVITE_USED");
    const paying = await org("Paying Church");
    await ownerDb.updateTable("church_billing").set({ status: "active", plan: "pro", seats: 5, period_start: new Date(), period_end: new Date(Date.now() + 20 * 86_400_000) }).where("church_id", "=", paying.churchId).execute();
    const t = await invite(owner, paying);
    expect((await call(paying.admin.token, "POST", "/network/invites/accept", { token: t })).body.error.code).toBe("PAYING_ONLINE");
    // Branch A cannot accept a second network's invitation either.
    const t2 = await invite(owner, a);
    expect((await call(a.admin.token, "POST", "/network/invites/accept", { token: t2 })).body.error.code).toBe("ALREADY_IN_NETWORK");
  });

  it("can be cancelled by the owner", async () => {
    const n = (await call(owner.admin.token, "GET", "/network")).body;
    const waiting = n.invites.find((i: any) => i.orgName === "Paying Church");
    const after = (await call(owner.admin.token, "DELETE", `/network/invites/${waiting.id}`)).body;
    expect(after.invites.some((i: any) => i.id === waiting.id)).toBe(false);
  });

  it("stops a branch buying its own seats", async () => {
    const r = await call(a.admin.token, "POST", "/billing/quote", { plan: "pro", interval: "month", seats: 5, memberPacks: 0 });
    expect(r.body.error).toMatchObject({ code: "IN_NETWORK", message: "Your leader seats come from the Owner Ministries network. Ask its owner for more seats." });
  });
});

describe("moving seats", () => {
  it("gives seats from the pool, never fewer than the leaders an organization has", async () => {
    await makeLeaders(a, a.members);
    const below = await call(owner.admin.token, "PUT", `/network/organizations/${a.churchId}/seats`, { seats: 1 });
    expect(below.body.error).toMatchObject({ code: "BELOW_LEADERS", message: "Branch A has 2 leaders, so it needs at least 2 seats." });
    const up = await call(owner.admin.token, "PUT", `/network/organizations/${a.churchId}/seats`, { seats: 12 });
    expect(up.status).toBe(200);
    expect(up.body.organizations.find((o: any) => o.churchId === a.churchId).seats).toBe(12);
    expect(up.body.organizations.find((o: any) => o.isOwner).seats).toBe(8);
    expect((await call(a.admin.token, "GET", "/billing")).body.limits.disciplers).toBe(12);
    const tooMany = await call(owner.admin.token, "PUT", `/network/organizations/${a.churchId}/seats`, { seats: 30 });
    expect(tooMany.body.error.code).toBe("NO_FREE_SEATS");
    // The owner can hand back its own spare seats, leaving them free.
    const own = await call(owner.admin.token, "PUT", `/network/organizations/${owner.churchId}/seats`, { seats: 3 });
    expect(own.body).toMatchObject({ assigned: 15, unassigned: 5 });
  });
  it("keeps staff from shrinking the pool below what organizations need, or giving a branch its own plan", async () => {
    const small = await call(staff.token, "POST", `/staff/churches/${owner.churchId}/plan`, { plan: "network", seats: 10, billing: "billed" });
    expect(small.body.error.code).toBe("POOL_ASSIGNED");
    expect((await call(owner.admin.token, "GET", "/network")).body.pool).toBe(20);
    const own = await call(staff.token, "POST", `/staff/churches/${a.churchId}/plan`, { plan: "pro", seats: 5 });
    expect(own.body.error.code).toBe("IN_NETWORK");
  });
});

describe("leaving", () => {
  it("lets a branch ask, and the owner keep it or approve", async () => {
    const ask = await call(a.admin.token, "POST", "/network/leave", { note: "We are becoming independent" });
    expect(ask.body.leaveRequest).toMatchObject({ note: "We are becoming independent" });
    expect((await call(a.admin.token, "POST", "/network/leave", {})).body.error.code).toBe("ALREADY_ASKED");
    let n = (await call(owner.admin.token, "GET", "/network")).body;
    expect(n.organizations.find((o: any) => o.churchId === a.churchId).leaveRequest).toMatchObject({ note: "We are becoming independent", by: "Branch A Admin" });
    await call(owner.admin.token, "POST", `/network/organizations/${a.churchId}/leave/keep`);
    expect((await call(a.admin.token, "GET", "/network")).body.leaveRequest).toBeNull();
    await deliverPending(100);
    expect(emails.some((e) => e.subject === "Branch A stays in the Owner Ministries network")).toBe(true);

    await call(a.admin.token, "POST", "/network/leave", {});
    n = (await call(owner.admin.token, "POST", `/network/organizations/${a.churchId}/leave/approve`)).body;
    expect(n.organizations.some((o: any) => o.churchId === a.churchId)).toBe(false);
    expect(n).toMatchObject({ assigned: 3, unassigned: 17 });
    // Branch A keeps its members and is on Basic.
    expect((await call(a.admin.token, "GET", "/network")).body).toEqual({ role: "none" });
    const b = (await call(a.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ plan: "basic", usage: { disciplers: 2 } });
    await deliverPending(100);
    expect(emails.some((e) => e.subject === "Branch A has left the Owner Ministries network")).toBe(true);
  });

  it("blocks leaving when it would take the network below 5 organizations", async () => {
    const branches: Org[] = [];
    for (const name of ["Branch B", "Branch C", "Branch D", "Branch E"]) {
      const b = await org(name);
      const t = await invite(owner, b);
      expect((await call(b.admin.token, "POST", "/network/invites/accept", { token: t })).status).toBe(200);
      branches.push(b);
    }
    const n = (await call(owner.admin.token, "GET", "/network")).body;
    expect(n.organizations).toHaveLength(5);
    expect(n.belowMinimum).toBe(false);
    const r = await call(owner.admin.token, "POST", `/network/organizations/${branches[0]!.churchId}/remove`);
    expect(r.body.error.code).toBe("NETWORK_MINIMUM");
    // The owner itself can never leave.
    expect((await call(owner.admin.token, "POST", `/network/organizations/${owner.churchId}/remove`)).body.error.code).toBe("OWNER");
  });

  it("returns every branch to its own plan when the Network plan ends", async () => {
    const before = (await call(owner.admin.token, "GET", "/network")).body;
    const branchId = before.organizations.find((o: any) => !o.isOwner).churchId;
    await ownerDb.updateTable("church_billing").set({ granted_until: new Date(Date.now() - 1000) }).where("church_id", "=", owner.churchId).execute();
    await runBilling();
    const plan = await ownerDb.selectFrom("church").select("plan").where("id", "=", branchId).executeTakeFirstOrThrow();
    expect(plan.plan).toBe("basic");
    expect((await call(owner.admin.token, "GET", "/network")).body).toEqual({ role: "none" });
  });
});
