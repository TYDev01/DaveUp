// Organization and Network reports, end to end through the HTTP API: what is
// counted, what is left out, who may look, and which plans include them.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { setOtpSender } from "../src/lib/otp-sender";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const codes = new Map<string, string>();
let seq = 900;
type Person = { token: string; personId: string };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

async function call(token: string | null, method: string, url: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
async function ok(p: Person, method: string, url: string, payload?: unknown) {
  const r = await call(p.token, method, url, payload);
  expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function signIn(name: string): Promise<Person> {
  const phone = `0809${String(++seq).padStart(7, "0")}`;
  await call(null, "POST", "/auth/otp/request", { phone });
  const v = await call(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  await call(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}
async function org(name: string, names: string[] = []) {
  const admin = await signIn(`${name} Admin`);
  const c = await ok(admin, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  const members: Person[] = [];
  for (const x of names) {
    const p = await signIn(x);
    await ok(p, "POST", "/churches/join", { code: c.church.joinCode, participation: "grow" });
    members.push(p);
  }
  for (const m of (await ok(admin, "GET", "/admin/approvals")).members) await ok(admin, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, members, churchId: c.church.id as string };
}
const setPlan = (churchId: string, plan: "basic" | "pro" | "campus") => ownerDb.updateTable("church").set({ plan }).where("id", "=", churchId).execute();
const general = async (churchId: string) => (await ownerDb.selectFrom("conversation").select("id").where("church_id", "=", churchId).where("kind", "=", "general").executeTakeFirstOrThrow()).id;
const wrote = (churchId: string, conversationId: string, p: Person, at: Date, extra: object = {}) =>
  ownerDb.insertInto("message").values({ church_id: churchId, conversation_id: conversationId, sender_id: p.personId, kind: "text", body: "Secret words", created_at: at, ...extra } as any).execute();

let home: Awaited<ReturnType<typeof org>>;
let away: Awaited<ReturnType<typeof org>>;
let gen: string;
let cell: string;

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  setEmailSender({ send: async () => undefined });
  app = await buildServer();
  await app.ready();
  home = await org("Home Church", ["Ada One", "Ben Two", "Cee Three"]);
  away = await org("Away Church", ["Dan Four"]);
  gen = await general(home.churchId);
  const row = (kind: string, name: string | null, more: object = {}) =>
    ownerDb.insertInto("conversation").values({ church_id: home.churchId, kind, name, created_by: home.admin.personId, ...more } as any).returning("id").executeTakeFirstOrThrow();
  cell = (await row("cell", "North Cell")).id;
  const channel = (await row("channel", "Prayer", { parent_id: cell })).id;
  const topic = (await row("topic", "Tuesday", { parent_id: channel })).id;
  const direct = (await row("direct", null, { direct_key: "a:b" })).id;
  const [ada, ben, cee] = home.members as [Person, Person, Person];
  await ownerDb.insertInto("conversation_member").values([ada, ben].map((p) => ({ conversation_id: cell, church_id: home.churchId, person_id: p.personId }))).execute();

  await wrote(home.churchId, gen, ada, ago(1));
  await wrote(home.churchId, gen, ada, ago(1));
  await wrote(home.churchId, gen, ada, ago(2), { deleted_at: new Date() });
  await wrote(home.churchId, topic, ben, ago(3)); // counts for the cell above it
  await wrote(home.churchId, gen, ben, ago(40)); // the period before
  await wrote(home.churchId, direct, cee, ago(1)); // never counted
  await wrote(away.churchId, await general(away.churchId), away.members[0]!, ago(1)); // another organization

  const meet = async (at: Date, more: object = {}) =>
    (await ownerDb.insertInto("space_meeting").values({ church_id: home.churchId, conversation_id: cell, title: "Cell night", starts_at: at, minutes: 60, host_id: ada.personId, ...more } as any).returning("id").executeTakeFirstOrThrow()).id;
  const held = await meet(ago(2));
  await meet(ago(2), { cancelled_at: new Date() });
  await meet(new Date(Date.now() + DAY));
  await ownerDb.insertInto("space_meeting_person").values([ada, ben].map((p) => ({ meeting_id: held, church_id: home.churchId, person_id: p.personId, present_at: ago(2) }))).execute();
}, 60_000);

afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("organization report", () => {
  it("comes with Pro and Network only", async () => {
    for (const plan of ["basic", "campus"] as const) {
      await setPlan(home.churchId, plan);
      const r = await call(home.admin.token, "GET", "/admin/report");
      expect([r.status, r.body.error.code]).toEqual([409, "PLAN_NEEDED"]);
    }
    await setPlan(home.churchId, "pro");
    await ok(home.admin, "GET", "/admin/report");
  });

  it("is for administrators, and checks the period", async () => {
    expect((await call(home.members[0]!.token, "GET", "/admin/report")).status).toBe(403);
    expect((await call(home.admin.token, "GET", "/admin/report?days=12")).status).toBe(400);
  });

  it("counts spaces and meetings, and leaves out direct chats, deleted messages and other organizations", async () => {
    const r = await ok(home.admin, "GET", "/admin/report?days=30");
    expect(r).toMatchObject({
      days: 30,
      space: null,
      members: 4,
      newMembers: { now: 4, before: 0 },
      active: { now: 2, before: 1 },
      messages: { now: 3, before: 1 },
      meetings: { held: 1, averageCheckedIn: 2 },
      discipleship: { withDiscipler: 0, pairs: 0, assessed: 0, oneToOnes: 0 },
    });
    expect(r.daily).toHaveLength(30);
    expect(r.spaces.find((s: any) => s.id === cell)).toEqual({ id: cell, name: "North Cell", kind: "cell", members: 2, active: 2, messages: 1, meetings: 1 });
    expect(r.spaces.find((s: any) => s.id === gen)).toMatchObject({ kind: "general", members: 4, active: 1, messages: 2, meetings: 0 });
    expect(JSON.stringify(r)).not.toMatch(/Secret|Ada|Ben|Cee/);
  });

  it("counts growth practices for the whole organization, once per person", async () => {
    const [ada, , cee] = home.members as [Person, Person, Person];
    for (const p of [ada, cee]) {
      const item = await ownerDb.insertInto("growth_item").values({ church_id: home.churchId, person_id: p.personId, created_by: p.personId, title: "Private practice", area: 1 }).returning("id").executeTakeFirstOrThrow();
      await ownerDb.insertInto("growth_log").values({ item_id: item.id, person_id: p.personId, day: ago(1).toISOString().slice(0, 10) }).execute();
    }
    expect((await ok(home.admin, "GET", "/admin/report")).active.now).toBe(3);
    expect((await ok(home.admin, "GET", `/admin/report?spaceId=${gen}`)).active.now).toBe(1);
  });

  it("reports on one space, without discipleship", async () => {
    const r = await ok(home.admin, "GET", `/admin/report?spaceId=${cell}`);
    expect(r).toMatchObject({ space: { id: cell, name: "North Cell" }, members: 2, active: { now: 2, before: 0 }, messages: { now: 1, before: 0 }, meetings: { held: 1 }, discipleship: null, spaces: [] });
  });

  it("hides other organizations' spaces and any direct chat", async () => {
    const direct = await ownerDb.selectFrom("conversation").select("id").where("kind", "=", "direct").executeTakeFirstOrThrow();
    for (const id of [await general(away.churchId), direct.id]) expect((await call(home.admin.token, "GET", `/admin/report?spaceId=${id}`)).status).toBe(404);
  });

  it("drops people who have left", async () => {
    const [, ben] = home.members as [Person, Person];
    await ownerDb.updateTable("membership").set({ status: "left" }).where("person_id", "=", ben.personId).execute();
    const r = await ok(home.admin, "GET", "/admin/report?days=30");
    expect(r).toMatchObject({ members: 3, active: { now: 2, before: 0 } });
  });
});

describe("network report", () => {
  it("shows members, leaders and seats for each organization, to the owner only", async () => {
    const staff = await signIn("Report Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.personId).execute();
    expect((await call(home.admin.token, "GET", "/network/report")).status).toBe(403);
    await ok(staff, "POST", `/staff/churches/${home.churchId}/plan`, { plan: "network", seats: 20, billing: "billed" });
    await ownerDb.insertInto("network_member").values({ network_id: home.churchId, church_id: away.churchId, seats: 5 }).execute();
    const r = await ok(home.admin, "GET", "/network/report?days=7");
    expect(r).toMatchObject({ days: 7, members: 5, newMembers: { now: 5, before: 0 } });
    expect(r.organizations.map((o: any) => [o.name, o.isOwner, o.members, o.seats])).toEqual([["Home Church", true, 3, 20], ["Away Church", false, 2, 5]]);
    expect(Object.keys(r.organizations[0]).sort()).toEqual(["churchId", "isOwner", "leaders", "members", "name", "newMembers", "seats"]);
    expect((await call(away.admin.token, "GET", "/network/report")).status).toBe(403);
  });
});
