// Two-factor sign-in: the codes themselves, the second step, recovery codes,
// guessing, organizations and DaveUp requiring it, and support's reset.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { setGoogle } from "../src/lib/google";
import { deliverPending } from "../src/lib/notify";
import { setOtpSender } from "../src/lib/otp-sender";
import { base32, codeAt, matchStep, open, seal, stepAt } from "../src/lib/totp";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const codes = new Map<string, string>();
const emails: EmailMessage[] = [];
let seq = 100;
type Person = { token: string; id: string; phone: string };

async function call(token: string | null, method: string, url: string, payload?: unknown): Promise<{ status: number; body: any; cookie: string }> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, cookie: String(res.headers["set-cookie"] ?? "") };
}
async function ok(token: string, method: string, url: string, payload?: unknown) {
  const r = await call(token, method, url, payload);
  expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function firstStep(phone: string) {
  // Codes are limited per number; these tests sign in often.
  await ownerDb.deleteFrom("otp_challenge").execute();
  await call(null, "POST", "/auth/otp/request", { phone });
  return (await call(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! })).body;
}
async function signIn(name: string): Promise<Person> {
  const phone = `0805${String(++seq).padStart(7, "0")}`;
  const v = await firstStep(phone);
  expect(v.twoFactor).toBe(false);
  await ok(v.token, "PATCH", "/me", { fullName: name });
  return { token: v.token, id: v.personId, phone };
}
async function org(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await ok(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  const members: Person[] = [];
  for (const x of names) {
    const p = await signIn(x);
    await ok(p.token, "POST", "/churches/join", { code: c.church.joinCode, participation: "grow" });
    members.push(p);
  }
  for (const m of (await ok(admin.token, "GET", "/admin/approvals")).members) await ok(admin.token, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, members, churchId: c.church.id as string };
}
const makeAdmin = (p: Person, churchId: string) => ownerDb.updateTable("membership").set({ is_admin: true }).where("person_id", "=", p.id).where("church_id", "=", churchId).execute();

const setStaffRule = (on: boolean) => void ((config as { staffTwoFactor: boolean }).staffTwoFactor = on);

/** The person's phone: a new code each time, as if 30 seconds passed since the last. */
const secretOf = async (id: string) => open((await ownerDb.selectFrom("two_factor").select("secret").where("person_id", "=", id).executeTakeFirstOrThrow()).secret, id);
async function appCode(id: string): Promise<string> {
  await ownerDb.updateTable("two_factor").set({ last_step: "0" }).where("person_id", "=", id).execute();
  return codeAt(await secretOf(id), stepAt(Date.now()));
}
/** A well-formed code that is not right now. */
async function wrongCode(id: string): Promise<string> {
  const s = await secretOf(id);
  const near = [-2, -1, 0, 1, 2].map((d) => codeAt(s, stepAt(Date.now()) + d));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !near.includes(c))!;
}
async function turnOn(p: Person): Promise<string[]> {
  await ok(p.token, "POST", "/me/two-factor/setup");
  return (await ok(p.token, "POST", "/me/two-factor/enable", { code: await appCode(p.id) })).codes;
}

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  setEmailSender({ send: async (m) => void emails.push(m) });
  app = await buildServer();
  await app.ready();
});
beforeEach(() => void (emails.length = 0));
afterAll(async () => {
  setGoogle(null);
  setStaffRule(false);
  await app?.close();
  await closeDbs();
});

describe("codes", () => {
  const key = Buffer.from("12345678901234567890");
  it("are the ones in the standard (RFC 6238, last 6 digits)", () => {
    for (const [at, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const) expect(codeAt(key, stepAt(at * 1000))).toBe(code);
    expect(base32(key)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32(Buffer.from("fooba"))).toBe("MZXW6YTB");
    expect(base32(Buffer.from("foob"))).toBe("MZXW6YQ");
  });
  it("allow a clock 30 seconds out, and no more", () => {
    const now = 1_700_000_015_000;
    const s = stepAt(now);
    for (const d of [-1, 0, 1]) expect(matchStep(key, codeAt(key, s + d), now)).toBe(s + d);
    for (const d of [-2, 2]) expect(matchStep(key, codeAt(key, s + d), now)).toBeNull();
  });
  it("keep their key encrypted, for one person only", () => {
    const sealed = seal(key, "a");
    expect(open(sealed, "a").equals(key)).toBe(true);
    expect(() => open(sealed, "b")).toThrow();
    expect(seal(key, "a")).not.toBe(sealed);
  });
});

describe("turning it on", () => {
  it("needs a code from the app, then signs out other devices", async () => {
    const p = await signIn("Ada One");
    const other = await firstStep(p.phone);
    expect((await call(p.token, "POST", "/me/two-factor/enable", { code: "123456" })).body.error.code).toBe("SETUP_FIRST");
    const s = await ok(p.token, "POST", "/me/two-factor/setup");
    expect(s.uri).toContain(`secret=${s.secret}&issuer=DaveUp`);
    // Scanned but not confirmed: signing in is as before.
    expect((await firstStep(p.phone)).twoFactor).toBe(false);
    expect((await call(p.token, "POST", "/me/two-factor/enable", { code: await wrongCode(p.id) })).status).toBe(400);
    const { codes: recovery } = await ok(p.token, "POST", "/me/two-factor/enable", { code: await appCode(p.id) });
    expect(recovery).toHaveLength(10);
    expect(recovery[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect((await call(other.token, "GET", "/me")).status).toBe(401);
    expect((await ok(p.token, "GET", "/me")).person.twoFactor).toBe(true);
    expect((await call(p.token, "POST", "/me/two-factor/setup")).status).toBe(409);
    // Neither the key nor the recovery codes are stored as they are.
    const row = JSON.stringify([await ownerDb.selectFrom("two_factor").selectAll().where("person_id", "=", p.id).execute(), await ownerDb.selectFrom("two_factor_recovery").selectAll().where("person_id", "=", p.id).execute()]);
    expect(row).not.toContain(s.secret);
    expect(row).not.toContain(recovery[0].replace("-", ""));
  });
});

describe("signing in", () => {
  let p: Person;
  let recovery: string[];
  beforeAll(async () => {
    p = await signIn("Ben Two");
    recovery = await turnOn(p);
  });

  it("opens nothing until the second code", async () => {
    const half = await firstStep(p.phone);
    expect(half.twoFactor).toBe(true);
    for (const [m, u] of [["GET", "/me"], ["GET", "/journal"], ["GET", "/me/export"], ["GET", "/me/two-factor"], ["POST", "/me/two-factor/setup"], ["POST", "/me/deletion"], ["GET", "/conversations"], ["GET", "/staff/overview"]]) expect((await call(half.token, m!, u!)).status, u).toBe(401);
    expect((await call(null, "POST", "/auth/two-factor", { code: "123456" })).status).toBe(401);
    expect((await call(half.token, "POST", "/auth/two-factor", { code: "12345" })).status).toBe(400);
    expect((await call(half.token, "POST", "/auth/two-factor", { code: await wrongCode(p.id) })).body.error.code).toBe("CODE_WRONG");
    const code = await appCode(p.id);
    const full = await call(half.token, "POST", "/auth/two-factor", { code });
    expect(full.status).toBe(200);
    expect(full.body.token).not.toBe(half.token);
    expect(full.cookie).toContain(full.body.token);
    expect((await ok(full.body.token, "GET", "/me")).person.fullName).toBe("Ben Two");
    // The first step's token is finished, and the code works once.
    expect((await call(half.token, "GET", "/me")).status).toBe(401);
    expect((await call(half.token, "POST", "/auth/two-factor", { code: await appCode(p.id) })).status).toBe(401);
    const again = await firstStep(p.phone);
    const s = stepAt(Date.now());
    await ownerDb.updateTable("two_factor").set({ last_step: String(s + 1) }).where("person_id", "=", p.id).execute();
    expect((await call(again.token, "POST", "/auth/two-factor", { code: codeAt(await secretOf(p.id), s) })).body.error.message).toContain("already used");
  });

  it("gives ten minutes for the second code", async () => {
    const half = await firstStep(p.phone);
    const s = await ownerDb.selectFrom("session").select(["id", "expires_at"]).where("person_id", "=", p.id).where("pending", "=", true).orderBy("created_at", "desc").executeTakeFirstOrThrow();
    expect(s.expires_at.getTime() - Date.now()).toBeLessThanOrEqual(600_000);
    await ownerDb.updateTable("session").set({ expires_at: new Date(Date.now() - 1000) }).where("id", "=", s.id).execute();
    expect((await call(half.token, "POST", "/auth/two-factor", { code: await appCode(p.id) })).status).toBe(401);
  });

  it("takes a recovery code once, typed any way", async () => {
    const half = await firstStep(p.phone);
    await ok(half.token, "POST", "/auth/two-factor", { code: ` ${recovery[0]!.toLowerCase().replace("-", " ")} ` });
    const next = await firstStep(p.phone);
    expect((await call(next.token, "POST", "/auth/two-factor", { code: recovery[0] })).status).toBe(400);
    await deliverPending();
    expect((await ownerDb.selectFrom("notification").select("data").where("person_id", "=", p.id).where("kind", "=", "account.recovery_used").execute())).toEqual([{ data: { left: 9 } }]);
  });

  it("stops guessing across sign-ins, and still takes a recovery code", async () => {
    await ownerDb.updateTable("two_factor").set({ failed: 0, failed_from: null }).where("person_id", "=", p.id).execute();
    for (let i = 0; i < 10; i++) {
      const half = i % 3 === 0 ? await firstStep(p.phone) : { token: undefined };
      if (half.token) p.token = half.token;
      expect((await call(p.token, "POST", "/auth/two-factor", { code: await wrongCode(p.id) })).status).toBe(400);
    }
    const half = await firstStep(p.phone);
    // Even the right code, now.
    expect((await call(half.token, "POST", "/auth/two-factor", { code: await appCode(p.id) })).status).toBe(429);
    expect(await ownerDb.selectFrom("notification").select("id").where("person_id", "=", p.id).where("kind", "=", "account.two_factor_guessed").execute()).toHaveLength(1);
    const full = await ok(half.token, "POST", "/auth/two-factor", { code: recovery[1] });
    // Fifteen minutes later the app works again.
    await ownerDb.updateTable("two_factor").set({ failed_from: new Date(Date.now() - 16 * 60_000) }).where("person_id", "=", p.id).execute();
    const later = await firstStep(p.phone);
    await ok(later.token, "POST", "/auth/two-factor", { code: await appCode(p.id) });
    p.token = full.token;
  });

  it("two people racing with one code: only one gets in", async () => {
    const a = await firstStep(p.phone);
    const b = await firstStep(p.phone);
    const code = await appCode(p.id);
    const r = await Promise.all([a, b].map((x) => call(x.token, "POST", "/auth/two-factor", { code })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 400]);
  });

  it("asks after Google too", async () => {
    await ownerDb.updateTable("person").set({ email: "ben@daveup.test", email_verified_at: new Date() }).where("id", "=", p.id).execute();
    setGoogle({ authUrl: ({ state }: { state: string }) => `https://google.test/?state=${state}`, exchange: async () => ({ sub: "g-ben", email: "ben@daveup.test", emailVerified: true, name: "Ben" }) } as any);
    const jar = (res: { cookies: { name: string; value: string }[] }) => res.cookies.filter((c) => c.value).map((c) => `${c.name}=${c.value}`).join("; ");
    const start = await app.inject({ method: "GET", url: "/auth/google/start" });
    const state = new URL(start.headers.location as string).searchParams.get("state");
    const back = await app.inject({ method: "GET", url: `/auth/google/callback?code=x&state=${state}`, headers: { cookie: jar(start) } });
    expect(back.headers.location).toBe(`${config.appUrl}/signin?step=2`);
    const headers = { cookie: jar(back) };
    expect((await app.inject({ method: "GET", url: "/me", headers })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/auth/two-factor", headers, payload: { code: await appCode(p.id) } })).statusCode).toBe(200);
  });

  it("changes recovery codes and turns off, each with a code", async () => {
    expect((await call(p.token, "POST", "/me/two-factor/recovery-codes", { code: await wrongCode(p.id) })).status).toBe(400);
    const fresh = (await ok(p.token, "POST", "/me/two-factor/recovery-codes", { code: await appCode(p.id) })).codes;
    const half = await firstStep(p.phone);
    expect((await call(half.token, "POST", "/auth/two-factor", { code: recovery[5] })).status).toBe(400);
    expect((await call(p.token, "POST", "/me/two-factor/disable", { code: await wrongCode(p.id) })).status).toBe(400);
    expect(await ok(p.token, "POST", "/me/two-factor/disable", { code: fresh[0] })).toEqual({ enabledAt: null, recoveryLeft: 0, requiredBy: [] });
    expect((await firstStep(p.phone)).twoFactor).toBe(false);
  });
});

describe("an organization requiring it", () => {
  it("closes administrator tools until each administrator turns it on", async () => {
    const o = await org("Grace House", ["Cee Three", "Dan Four"]);
    const [cee, dan] = o.members as [Person, Person];
    await makeAdmin(cee, o.churchId);
    expect((await call(dan.token, "GET", "/admin/two-factor")).status).toBe(403);
    // Not before having it on yourself.
    expect((await call(o.admin.token, "PUT", "/admin/two-factor", { required: true })).body.error.code).toBe("SET_UP_FIRST");
    await turnOn(o.admin);
    const s = await ok(o.admin.token, "PUT", "/admin/two-factor", { required: true });
    expect(s.admins.map((a: any) => [a.fullName, a.on])).toEqual([["Cee Three", false], ["Grace House Admin", true]]);
    expect(await ownerDb.selectFrom("notification").select("person_id").where("kind", "=", "account.two_factor_needed").execute()).toEqual([{ person_id: cee.id }]);

    expect((await call(cee.token, "GET", "/admin/members")).body.error.code).toBe("TWO_FACTOR_NEEDED");
    const me = await ok(cee.token, "GET", "/me");
    expect(me).toMatchObject({ twoFactorNeeded: "Grace House", membership: { isAdmin: false, status: "approved" } });
    // They can't switch the rule off either, but stay a member.
    expect((await call(cee.token, "PUT", "/admin/two-factor", { required: false })).status).toBe(403);
    await ok(cee.token, "GET", "/conversations");
    expect((await ok(dan.token, "GET", "/me")).twoFactorNeeded).toBeNull();
    // Nor manage the organization's events.
    await ownerDb.updateTable("church").set({ plan: "network" }).where("id", "=", o.churchId).execute();
    const e = await ok(o.admin.token, "POST", "/events", { name: "Camp", kind: "conference", startsOn: "2030-01-01", endsOn: "2030-01-02" });
    expect((await call(cee.token, "GET", `/events/${e.id}`)).status).toBe(404);

    await turnOn(cee);
    expect(await ok(cee.token, "GET", "/me")).toMatchObject({ twoFactorNeeded: null, membership: { isAdmin: true } });
    await ok(cee.token, "GET", "/admin/members");
    await ok(cee.token, "GET", `/events/${e.id}`);
    // It stays on while it is required.
    expect((await ok(cee.token, "GET", "/me/two-factor")).requiredBy).toEqual(["Grace House"]);
    expect((await call(cee.token, "POST", "/me/two-factor/disable", { code: await appCode(cee.id) })).body.error.code).toBe("TWO_FACTOR_REQUIRED");
    await ok(cee.token, "PUT", "/admin/two-factor", { required: false });
    await ok(cee.token, "POST", "/me/two-factor/disable", { code: await appCode(cee.id) });
  });
});

describe("DaveUp staff", () => {
  it("can be required to have it", async () => {
    const s = await signIn("Staff One");
    await ownerDb.updateTable("person").set({ email: "s1@daveup.test", email_verified_at: new Date(), staff_role_id: staffRole() }).where("id", "=", s.id).execute();
    await ok(s.token, "GET", "/staff/overview");
    setStaffRule(true);
    try {
      expect((await call(s.token, "GET", "/staff/overview")).body.error.code).toBe("TWO_FACTOR_NEEDED");
      expect(await ok(s.token, "GET", "/me")).toMatchObject({ twoFactorNeeded: "DaveUp", person: { isSuperAdmin: false, staff: { permissions: [] } } });
      // Being locked is no way around the rule that staff can't delete their account.
      expect((await ok(s.token, "GET", "/me/data")).blockers[0].kind).toBe("staff");
      await turnOn(s);
      await ok(s.token, "GET", "/staff/overview");
      expect((await call(s.token, "POST", "/me/two-factor/disable", { code: await appCode(s.id) })).status).toBe(409);
    } finally {
      setStaffRule(false);
    }
  });

  it("can reset it for someone locked out, with a reason", async () => {
    const boss = await signIn("Boss Admin");
    const support = await signIn("Support Person");
    const lost = await signIn("Lost Phone");
    const role = await ownerDb.insertInto("staff_role").values({ name: "Accounts", permissions: ["acct"] } as any).returning("id").executeTakeFirstOrThrow();
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", boss.id).execute();
    await ownerDb.updateTable("person").set({ staff_role_id: role.id }).where("id", "=", support.id).execute();
    await turnOn(lost);
    await turnOn(boss);
    const reset = (by: Person, p: Person, body: object = { reason: "Checked by video call" }) => call(by.token, "POST", `/staff/people/${p.id}/two-factor/reset`, body);
    expect((await reset(lost, lost)).status).toBe(403);
    expect((await reset(support, lost, {})).status).toBe(400);
    expect((await reset(support, boss)).status).toBe(403);
    expect((await reset(boss, boss)).status).toBe(400);
    expect((await reset(support, lost)).status).toBe(200);
    expect((await reset(support, lost)).status).toBe(404);
    expect((await call(lost.token, "GET", "/me")).status).toBe(401);
    expect((await firstStep(lost.phone)).twoFactor).toBe(false);
    expect((await ownerDb.selectFrom("audit_log").select(["actor_id", "data"]).where("action", "=", "staff.two_factor_reset").execute())).toEqual([{ actor_id: support.id, data: { reason: "Checked by video call" } }]);
  });
});
