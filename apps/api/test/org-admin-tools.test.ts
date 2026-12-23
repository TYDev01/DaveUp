// Organization admin tools: inviting people from a list, the activity log, and
// changing the organization code.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { LOG_LABEL } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { audit } from "../src/lib/audit";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { clearOldInvites, sendInvites } from "../src/modules/member-invites";

let app: FastifyInstance;
type P = { id: string; token: string; email: string };
type Org = { admin: P; id: string; code: string };
const DAY = 86_400_000;
const emails: EmailMessage[] = [];
let failing = false;
let seq = 0;

async function person(name: string, email = `p${++seq}@tools.test`, verified = true): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email, email_verified_at: verified ? new Date() : null }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + DAY) }).execute();
  return { id, token, email };
}
const req = (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown): Promise<{ status: number; body: any }> =>
  app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));
async function ok(p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) {
  const r = await req(p, method, url, payload);
  expect(r.status, `${method} ${url} ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function org(name: string): Promise<Org> {
  const admin = await person(`${name} Admin`);
  const c = (await ok(admin, "POST", "/churches", { name, city: "Uyo", email: "org@tools.test", acceptTerms: true, participation: "both" })).church;
  return { admin, id: c.id, code: c.joinCode };
}
const invite = (o: Org, ...people: object[]) => ok(o.admin, "POST", "/admin/invites", { people });
/** Send what is queued, and the token in the email to this address. */
async function tokenFor(email: string): Promise<string> {
  await sendInvites(500);
  const m = emails.filter((x) => x.to === email).at(-1)!;
  return decodeURIComponent(/token=(\S+)/.exec(m.text)![1]!);
}
const status = async (o: Org, p: P) => (await ownerDb.selectFrom("membership").select(["status", "department", "is_admin"]).where("church_id", "=", o.id).where("person_id", "=", p.id).executeTakeFirst()) ?? null;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({
    send: async (m) => {
      if (failing) throw new Error("mail is down");
      emails.push(m);
    },
  });
  app = await buildServer();
  await app.ready();
});
beforeEach(() => void (emails.length = 0));
afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("inviting a list", () => {
  it("checks first, then emails each person; nobody is a member before accepting", async () => {
    const o = await org("Grace");
    await ok(o.admin, "POST", "/admin/departments", { name: "Media" });
    const ada = await person("Ada Obi", "ada@tools.test");
    const people = [{ email: "ADA@tools.test", fullName: "Ada O", department: "media" }, { email: "new@tools.test" }, { email: o.admin.email }];
    const check = await ok(o.admin, "POST", "/admin/invites", { people, check: true });
    expect(check).toEqual({ invited: 2, skipped: [{ email: o.admin.email, why: "member" }] });
    expect((await ok(o.admin, "GET", "/admin/invites")).waiting).toEqual([]);

    expect(await ok(o.admin, "POST", "/admin/invites", { people })).toEqual(check);
    expect((await ok(o.admin, "GET", "/admin/invites")).waiting.map((i: any) => i.state)).toEqual(["sending", "sending"]);
    const token = await tokenFor("ada@tools.test");
    expect(emails.map((e) => e.to).sort()).toEqual(["ada@tools.test", "new@tools.test"]);
    expect(await sendInvites()).toBe(0);
    expect(await status(o, ada)).toBeNull();

    // Signed out: enough to decide, but not the whole address.
    expect(await ok(null, "GET", `/invites/lookup?token=${token}`)).toEqual({ churchName: "Grace", churchCity: "Uyo", sentTo: "a•••@tools.test", forYou: null, membership: null, accessFee: null });
    expect((await ok(ada, "GET", `/invites/lookup?token=${token}`)).forYou).toBe(true);
    expect((await req(null, "POST", "/invites/accept", { token })).status).toBe(401);
    const me = await ok(ada, "POST", "/invites/accept", { token });
    expect(me.membership).toMatchObject({ churchId: o.id, status: "approved", isAdmin: false, department: "Media" });
    // Used once, and the address is no longer kept.
    expect((await req(ada, "GET", `/invites/lookup?token=${token}`)).status).toBe(404);
    expect(await ownerDb.selectFrom("member_invite").select(["email", "full_name"]).where("church_id", "=", o.id).where("status", "=", "accepted").execute()).toEqual([{ email: null, full_name: null }]);
  });

  it("lets a forwarded link only ask to join", async () => {
    const o = await org("Hope");
    await invite(o, { email: "meant@tools.test" });
    const token = await tokenFor("meant@tools.test");
    const other = await person("Other Person");
    const claims = await person("Claims It", "meant@tools.test", false);
    for (const p of [other, claims]) {
      expect((await ok(p, "GET", `/invites/lookup?token=${token}`)).forYou).toBe(false);
      expect((await ok(p, "POST", "/invites/accept", { token })).membership.status).toBe("pending");
    }
    // Still there for the person it was sent to, who proves the address later.
    await ownerDb.updateTable("person").set({ email_verified_at: new Date() }).where("id", "=", claims.id).execute();
    expect((await ok(claims, "POST", "/invites/accept", { token })).membership.status).toBe("approved");
    expect((await status(o, other))!.status).toBe("pending");
  });

  it("knows an invited person who joins with the code instead", async () => {
    const o = await org("Joy");
    await invite(o, { email: "coder@tools.test", department: "Ushering" });
    const p = await person("Coder", "coder@tools.test");
    await ok(p, "POST", "/churches/join", { code: o.code });
    expect(await status(o, p)).toMatchObject({ status: "approved", department: "Ushering", is_admin: false });
    expect((await ok(o.admin, "GET", "/admin/invites")).waiting).toEqual([]);
    const plain = await person("Plain");
    await ok(plain, "POST", "/churches/join", { code: o.code });
    expect((await status(o, plain))!.status).toBe("pending");
    // Someone asking to join is not invited as well.
    expect((await invite(o, { email: plain.email })).skipped).toEqual([{ email: plain.email, why: "waiting" }]);
  });

  it("respects 'no thanks', without keeping the address", async () => {
    const o = await org("Peace");
    await invite(o, { email: "no@tools.test", fullName: "No Thanks" });
    const token = await tokenFor("no@tools.test");
    await ok(null, "POST", "/invites/decline", { token });
    expect((await req(null, "POST", "/invites/decline", { token })).status).toBe(404);
    expect(await invite(o, { email: "NO@tools.test" })).toEqual({ invited: 0, skipped: [{ email: "no@tools.test", why: "declined" }] });
    const rows = JSON.stringify(await ownerDb.selectFrom("member_invite").selectAll().where("church_id", "=", o.id).execute());
    expect(rows).not.toContain("no@tools.test");
    expect(rows).not.toContain("No Thanks");
    // Another organization can still ask.
    expect((await invite(await org("Mercy"), { email: "no@tools.test" })).invited).toBe(1);
  });

  it("refuses links that are made up, cancelled, expired or from a suspended organization", async () => {
    const o = await org("Faith");
    await invite(o, { email: "x1@tools.test" }, { email: "x2@tools.test" }, { email: "x3@tools.test" });
    const [t1, t2, t3] = [await tokenFor("x1@tools.test"), await tokenFor("x2@tools.test"), await tokenFor("x3@tools.test")];
    const works = async (t: string) => (await req(null, "GET", `/invites/lookup?token=${encodeURIComponent(t)}`)).status;
    expect(await works(t1)).toBe(200);
    expect(await works(t1.split(".")[0] + "." + t2.split(".")[1])).toBe(404);
    expect(await works("nonsense-token")).toBe(404);
    await ok(o.admin, "DELETE", `/admin/invites/${t1.split(".")[0]}`);
    expect(await works(t1)).toBe(404);
    await ownerDb.updateTable("member_invite").set({ expires_at: new Date(Date.now() - 1000) }).where("id", "=", t2.split(".")[0]!).execute();
    expect(await works(t2)).toBe(404);
    expect((await ok(o.admin, "GET", "/admin/invites")).waiting.map((i: any) => i.state).sort()).toEqual(["expired", "sent"]);
    // An expired one can be invited again; a waiting one is not emailed twice.
    expect(await invite(o, { email: "x2@tools.test" }, { email: "x3@tools.test" })).toEqual({ invited: 1, skipped: [{ email: "x3@tools.test", why: "invited" }] });
    await ownerDb.updateTable("church").set({ status: "suspended" }).where("id", "=", o.id).execute();
    expect(await works(t3)).toBe(404);
    emails.length = 0;
    await sendInvites(500);
    expect(emails).toEqual([]);
  });

  it("limits a day's invitations, and cancelling does not get around it", async () => {
    const o = await org("Limit");
    const many = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ email: `${tag}${i}@tools.test` }));
    expect((await invite(o, ...many(45, "a"))).invited).toBe(45);
    const first = (await ok(o.admin, "GET", "/admin/invites")).waiting[0];
    await ok(o.admin, "DELETE", `/admin/invites/${first.id}`);
    const r = await invite(o, ...many(8, "b"));
    expect(r.invited).toBe(5);
    expect(r.skipped.map((s: any) => s.why)).toEqual(["limit", "limit", "limit"]);
    // Two administrators at the same moment share what is left.
    await ownerDb.updateTable("member_invite").set({ queued_at: new Date(Date.now() - 2 * DAY) }).where("church_id", "=", o.id).execute();
    const [x, y] = await Promise.all([invite(o, ...many(40, "c")), invite(o, ...many(40, "d"))]);
    expect(x.invited + y.invited).toBe(50);
    await ownerDb.updateTable("church").set({ status: "verified" }).where("id", "=", o.id).execute();
    expect((await ok(o.admin, "GET", "/admin/invites")).leftToday).toBe(950);
    expect((await req(o.admin, "POST", "/admin/invites", { people: many(501, "e") })).status).toBe(400);
  });

  it("tries a failed email again, says when it gives up, and sends again when asked", async () => {
    await ownerDb.updateTable("member_invite").set({ delivery: "sent" }).execute();
    const o = await org("Retry");
    // The mail service is down: a long list is not tried one by one.
    await invite(o, ...Array.from({ length: 10 }, (_, i) => ({ email: `down${i}@tools.test` })));
    failing = true;
    await sendInvites(500);
    failing = false;
    expect((await ownerDb.selectFrom("member_invite").select("id").where("church_id", "=", o.id).where("attempts", "=", 1).execute())).toHaveLength(3);
    await ownerDb.deleteFrom("member_invite").where("church_id", "=", o.id).execute();
    await invite(o, { email: "retry@tools.test" });
    const row = () => ownerDb.selectFrom("member_invite").selectAll().where("church_id", "=", o.id).executeTakeFirstOrThrow();
    failing = true;
    try {
      for (let i = 0; i < 4; i++) {
        await ownerDb.updateTable("member_invite").set({ next_attempt_at: new Date(Date.now() - 1000) }).where("church_id", "=", o.id).execute();
        await sendInvites(500);
      }
    } finally {
      failing = false;
    }
    const failed = (await ok(o.admin, "GET", "/admin/invites")).waiting[0];
    expect(failed.state).toBe("failed");
    expect((await ok(o.admin, "POST", `/admin/invites/${failed.id}/resend`)).waiting[0].state).toBe("sending");
    await tokenFor("retry@tools.test");
    expect((await row()).delivery).toBe("sent");
    expect((await req(o.admin, "POST", `/admin/invites/${failed.id}/resend`)).body.error.code).toBe("TOO_SOON");
    // Long over: the address goes.
    await ownerDb.updateTable("member_invite").set({ expires_at: new Date(Date.now() - 31 * DAY) }).where("church_id", "=", o.id).execute();
    await clearOldInvites();
    expect(await ownerDb.selectFrom("member_invite").select("id").where("church_id", "=", o.id).execute()).toEqual([]);
  });

  it("does not skip a fee to join", async () => {
    const o = await org("Paid");
    await ownerDb.updateTable("church").set({ plan: "pro", seats: 5, status: "verified" }).where("id", "=", o.id).execute();
    await ownerDb.insertInto("payout_account").values({ church_id: o.id, bank_code: "058", bank_name: "GTB", account_name: "Paid", last4: "1234", subaccount_code: "ACCT_x", updated_by: o.admin.id } as any).execute();
    await ownerDb.insertInto("paid_access").values({ church_id: o.id, enabled: true, amount_kobo: 500_000, refund_terms: "Ask us", updated_by: o.admin.id } as any).execute();
    await invite(o, { email: "fee@tools.test" });
    const p = await person("Fee Payer", "fee@tools.test");
    const token = await tokenFor("fee@tools.test");
    expect((await ok(p, "GET", `/invites/lookup?token=${token}`)).accessFee.amountKobo).toBe(500_000);
    expect((await ok(p, "POST", "/invites/accept", { token })).membership.status).toBe("pending");
  });

  it("is for this organization's administrators only", async () => {
    const [a, b] = [await org("Alpha"), await org("Beta")];
    await invite(a, { email: "only@tools.test" });
    const id = (await ok(a.admin, "GET", "/admin/invites")).waiting[0].id;
    expect((await ok(b.admin, "GET", "/admin/invites")).waiting).toEqual([]);
    expect((await req(b.admin, "DELETE", `/admin/invites/${id}`)).status).toBe(404);
    expect((await req(b.admin, "POST", `/admin/invites/${id}/resend`)).status).toBe(404);
    const token = await tokenFor("only@tools.test");
    const m = await person("Member", "only@tools.test");
    await ok(m, "POST", "/invites/accept", { token });
    for (const [method, url] of [["GET", "/admin/invites"], ["POST", "/admin/invites"], ["GET", "/admin/log"], ["POST", "/admin/organization/code"]] as const) expect((await req(m, method, url, method === "POST" ? { people: [{ email: "z@z.com" }] } : undefined)).status, url).toBe(403);
  });
});

describe("changing the organization code", () => {
  it("stops the old code; members, requests and invitations stay", async () => {
    const o = await org("Coded");
    const waiting = await person("Waiting");
    await ok(waiting, "POST", "/churches/join", { code: o.code });
    await invite(o, { email: "coded@tools.test" });
    const token = await tokenFor("coded@tools.test");
    const { joinCode } = await ok(o.admin, "POST", "/admin/organization/code");
    expect(joinCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(joinCode).not.toBe(o.code);
    const late = await person("Late");
    expect((await req(late, "GET", `/churches/lookup?code=${o.code}`)).status).toBe(404);
    expect((await req(late, "POST", "/churches/join", { code: o.code })).status).toBe(404);
    await ok(late, "POST", "/churches/join", { code: joinCode });
    expect((await status(o, waiting))!.status).toBe("pending");
    expect((await req(null, "GET", `/invites/lookup?token=${token}`)).status).toBe(200);
  });
});

describe("the activity log", () => {
  it("shows who did what, and never what is private", async () => {
    const o = await org("Logged");
    const ben = await person("Ben Eze");
    await ok(ben, "POST", "/churches/join", { code: o.code });
    const m = (await ok(o.admin, "GET", "/admin/approvals")).members[0];
    await ok(o.admin, "POST", `/admin/members/${m.membershipId}/approve`, {});
    await ok(o.admin, "PATCH", `/admin/members/${m.membershipId}`, { department: "Media" });
    await ok(o.admin, "PUT", "/admin/organization/name", { name: "Logged Again" });
    const listed = (await ok(o.admin, "GET", "/church")).listed;
    await ok(o.admin, "PUT", "/church/listing", { listed: !listed });
    await ok(o.admin, "PUT", "/church/listing", { listed: !listed });
    const dept = await ok(o.admin, "POST", "/admin/departments", { name: "Choir" });
    await ok(o.admin, "DELETE", `/admin/departments/${dept.id}`);
    await ok(o.admin, "POST", "/admin/setup/structure", { departments: ["Ushers"], cells: ["Aka Road", "Itam"] });
    await invite(o, { email: "secret-address@tools.test" });
    const staff = await person("Secret Staffer");
    const add = (action: string, data: Record<string, unknown>, target: Partial<Parameters<typeof audit>[1]> = {}) => audit(ownerDb, { churchId: o.id, actorId: ben.id, action, targetType: "church", targetId: o.id, data, ...target });
    await add("staff.church_plan", { from: "basic", to: "pro", note: "private-note" }, { actorId: staff.id });
    await add("billing.paid", { plan: "pro", amountKobo: 1_000_000 }, { actorId: null });
    await add("relationship.ended_with_concern", { reason: "concern", note: "private-note" });
    for (const a of ["assessment.a.submitted", "plan.activated", "meeting.held", "cycle.completed", "staff.lead_note", "billing.enquiry", "access.account_checked"]) await add(a, { note: "private-note" });

    const { entries, more } = await ok(o.admin, "GET", "/admin/log");
    expect(more).toBe(false);
    const line = (e: any) => [e.who, e.action, e.about, e.detail];
    expect(entries.map(line)).toEqual([
      ["Ben Eze", "relationship.ended_with_concern", null, null],
      ["DaveUp", "billing.paid", null, "Pro, ₦10,000"],
      ["DaveUp staff", "staff.church_plan", null, "From Basic to Pro"],
      ["Logged Admin", "invite.sent", null, "1 person"],
      ["Logged Admin", "church.structure_added", null, "1 department, 2 cells"],
      ...["Itam", "Aka Road"].map((c) => ["Logged Admin", "cell.created", c, null]),
      ["Logged Admin", "department.removed", "Choir", null],
      ["Logged Admin", "department.added", "Choir", null],
      ["Logged Admin", listed ? "church.unlisted" : "church.listed", null, null],
      ["Logged Admin", "church.renamed", null, "From Logged to Logged Again"],
      ["Logged Admin", "member.department_changed", "Ben Eze", "From none to Media"],
      ["Logged Admin", "membership.approved", "Ben Eze", null],
      ["Ben Eze", "membership.requested", null, null],
      ["Logged Admin", "church.registered", null, null],
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/private-note|Secret Staffer|secret-address/);
    for (const e of entries) expect(LOG_LABEL[e.action], e.action).toBeTruthy();
    expect((await ok(o.admin, "GET", "/admin/log?group=people")).entries.map((e: any) => e.action)).toEqual(["invite.sent", "member.department_changed", "membership.approved", "membership.requested"]);
    expect((await req(o.admin, "GET", "/admin/log?group=secrets")).status).toBe(400);
  });

  it("pages without gaps or repeats, and only over this organization", async () => {
    const [o, other] = [await org("Pages"), await org("Elsewhere")];
    for (let i = 0; i < 119; i++) await audit(ownerDb, { churchId: i % 7 === 0 ? other.id : o.id, actorId: o.admin.id, action: "church.profile_updated", targetType: "church", targetId: o.id });
    const seen: string[] = [];
    let before = "";
    for (let page = 0; page < 5; page++) {
      const r = await ok(o.admin, "GET", `/admin/log${before && `?before=${before}`}`);
      seen.push(...r.entries.map((e: any) => e.id));
      if (!r.more) break;
      before = r.entries.at(-1).id;
    }
    expect(seen).toHaveLength(103);
    expect(new Set(seen).size).toBe(103);
  });
});
