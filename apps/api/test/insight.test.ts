// Leader insight and the weekly brief, end to end: who counts as quiet, what a
// leader is and is not shown, which plans include it, and one brief a week.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { LeaderInsightDto } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { contentFor, deliverPending } from "../src/lib/notify";
import { setOtpSender } from "../src/lib/otp-sender";
import { sendBriefs } from "../src/modules/insight";

let app: FastifyInstance;
const codes = new Map<string, string>();
const emails: EmailMessage[] = [];
let seq = 700;
type Person = { token: string; id: string };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const isoAgo = (days: number) => ago(days).toISOString().slice(0, 10);

async function call(p: Person | null, method: string, url: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
async function ok(p: Person, method: string, url: string, payload?: unknown) {
  const r = await call(p, method, url, payload);
  expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function signIn(name: string): Promise<Person> {
  const phone = `0807${String(++seq).padStart(7, "0")}`;
  await call(null, "POST", "/auth/otp/request", { phone });
  const v = await call(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  const p = { token: v.body.token, id: v.body.personId };
  await ok(p, "PATCH", "/me", { fullName: name });
  return p;
}
async function org(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await ok(admin, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  const members: Person[] = [];
  for (const x of names) {
    const p = await signIn(x);
    await ok(p, "POST", "/churches/join", { code: c.church.joinCode, participation: "grow" });
    members.push(p);
  }
  for (const m of (await ok(admin, "GET", "/admin/approvals")).members) await ok(admin, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, members, churchId: c.church.id as string, code: c.church.joinCode as string };
}
const plan = (churchId: string, p: "basic" | "campus") => ownerDb.updateTable("church").set({ plan: p }).where("id", "=", churchId).execute();
const insight = async (p: Person): Promise<LeaderInsightDto> => ok(p, "GET", "/insight");
const names = (i: LeaderInsightDto) => i.quiet.map((q) => q.fullName);

let home: Awaited<ReturnType<typeof org>>;
let lead: Person, ben: Person, cee: Person, dan: Person, eve: Person, fay: Person;
let cell: string, secret: string, rel: string;

const space = async (kind: string, name: string | null, people: [Person, "leader" | "member", number][], more: object = {}) => {
  const { id } = await ownerDb.insertInto("conversation").values({ church_id: home.churchId, kind, name, created_by: home.admin.id, created_at: ago(60), ...more } as any).returning("id").executeTakeFirstOrThrow();
  if (people.length) await ownerDb.insertInto("conversation_member").values(people.map(([p, role, days]) => ({ conversation_id: id, church_id: home.churchId, person_id: p.id, role, added_at: ago(days) }))).execute();
  return id;
};
const wrote = (conversationId: string, p: Person, days: number) =>
  ownerDb.insertInto("message").values({ church_id: home.churchId, conversation_id: conversationId, sender_id: p.id, kind: "text", body: "Secret words", created_at: ago(days) } as any).execute();

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  setEmailSender({ send: async (m) => void emails.push(m) });
  app = await buildServer();
  await app.ready();
  home = await org("Home Church", ["Ada Lead", "Ben Two", "Cee Three", "Dan Four", "Eve Five", "Fay Six"]);
  [lead, ben, cee, dan, eve, fay] = home.members as [Person, Person, Person, Person, Person, Person];
  await plan(home.churchId, "campus");
  cell = await space("cell", "North Cell", [[lead, "leader", 50], [ben, "member", 50], [cee, "member", 50], [dan, "member", 5]]);
  secret = await space("channel", "Elders only", [[ben, "member", 40]], { parent_id: cell, everyone: false, open: false });
  await wrote(cell, lead, 1);
  await wrote(cell, cee, 3);
});
afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("leader insight", () => {
  it("is for leaders, on plans that include it", async () => {
    expect((await call(cee, "GET", "/insight")).status).toBe(403);
    await plan(home.churchId, "basic");
    const r = await call(lead, "GET", "/insight");
    expect([r.status, r.body.error.code]).toEqual([409, "PLAN_NEEDED"]);
    await plan(home.churchId, "campus");
  });

  it("names people who have gone quiet, from what the leader can see", async () => {
    await wrote(cell, ben, 20);
    const i = await insight(lead);
    // Cee wrote lately, Dan is new, and the leader is not on their own list.
    expect(names(i)).toEqual(["Ben Two"]);
    expect(i.quiet[0]).toMatchObject({ days: 20, relationshipId: null, spaces: ["North Cell"] });
    expect(i.people).toBe(3);
    expect(JSON.stringify(i)).not.toContain("Secret words");

    // What Ben does where this leader cannot look is not given away.
    const elsewhere = await space("cell", "South Cell", [[ben, "member", 50]]);
    await wrote(elsewhere, ben, 1);
    await wrote(secret, ben, 1);
    expect(names(await insight(lead))).toEqual(["Ben Two"]);
    // A channel everyone in the cell can open does count.
    const open = await space("channel", "News", [], { parent_id: cell, everyone: true });
    await wrote(open, ben, 2);
    expect(names(await insight(lead))).toEqual([]);
  });

  it("reports a space with no activity once, not member by member", async () => {
    const west = await space("cell", "West Cell", [[lead, "leader", 40], [eve, "member", 40], [fay, "member", 40]]);
    await wrote(west, eve, 30);
    const i = await insight(lead);
    expect(i.quietSpaces).toEqual([{ id: west, name: "West Cell", days: 30 }]);
    expect(names(i)).toEqual([]);
    await wrote(west, eve, 0);
    const now = await insight(lead);
    expect(now.quietSpaces).toEqual([]);
    expect(now.quiet).toEqual([expect.objectContaining({ fullName: "Fay Six", lastAt: null, days: 40 })]);
    await ownerDb.updateTable("conversation").set({ archived_at: new Date() }).where("id", "=", west).execute();
  });

  it("follows the people they disciple: signs of life, late checks and one-to-ones", async () => {
    await ownerDb.insertInto("discipler_status").values({ church_id: home.churchId, person_id: lead.id, status: "approved" } as any).execute();
    rel = (await ownerDb.insertInto("relationship").values({ church_id: home.churchId, discipler_id: lead.id, disciple_id: eve.id, status: "active", initiated_by: "disciple", accepted_at: ago(45), activated_at: ago(45) } as any).returning("id").executeTakeFirstOrThrow()).id;
    expect((await insight(lead)).quiet).toEqual([expect.objectContaining({ fullName: "Eve Five", relationshipId: rel, days: 45, spaces: [] })]);
    const meeting = (at: Date, status: string) => ownerDb.insertInto("meeting").values({ church_id: home.churchId, relationship_id: rel, scheduled_at: at, status, agenda: "Private agenda", created_by: lead.id } as any).execute();
    // Booked is not held.
    await meeting(ago(-2), "scheduled");
    let i = await insight(lead);
    expect(names(i)).toEqual(["Eve Five"]);
    expect(i.meetings).toEqual([expect.objectContaining({ kind: "one_to_one", title: "One-to-one with Eve Five" })]);
    await meeting(ago(4), "held");
    expect(names(await insight(lead))).toEqual([]);

    const { id } = await ownerDb.insertInto("assessment_cycle").values({ church_id: home.churchId, relationship_id: rel, number: 1, kind: "check", check_round: 1, due_on: isoAgo(6) } as any).returning("id").executeTakeFirstOrThrow();
    i = await insight(lead);
    expect(i.checks).toEqual([expect.objectContaining({ fullName: "Eve Five", full: false, waitingOn: "both" })]);
    await ownerDb.insertInto("assessment").values({ church_id: home.churchId, version: "A", respondent_id: lead.id, subject_id: eve.id, relationship_id: rel, status: "submitted", submitted_at: new Date(), kind: "check", check_round: 1, cycle_id: id } as any).execute();
    i = await insight(lead);
    expect(i.checks[0]!.waitingOn).toBe("them");
    expect(JSON.stringify(i)).not.toMatch(/Private agenda|score/i);
    // It is about their own disciples: the administrator does not see them.
    expect((await insight(home.admin)).checks).toEqual([]);
  });

  it("lists requests for whoever can answer them", async () => {
    await ownerDb.insertInto("relationship").values({ church_id: home.churchId, discipler_id: lead.id, disciple_id: fay.id, status: "requested", initiated_by: "disciple" } as any).execute();
    // Their own invitation is waiting for the other person, not for them.
    await ownerDb.insertInto("relationship").values({ church_id: home.churchId, discipler_id: lead.id, disciple_id: dan.id, status: "requested", initiated_by: "discipler", discipler_accepted_at: new Date() } as any).execute();
    await ownerDb.insertInto("space_request").values([eve, fay].map((p) => ({ conversation_id: cell, church_id: home.churchId, person_id: p.id }))).execute();
    const newcomer = await signIn("Gus New");
    await ok(newcomer, "POST", "/churches/join", { code: home.code, participation: "grow" });
    expect((await insight(lead)).waiting.map((w) => [w.kind, w.name, w.count])).toEqual([["disciple", "Fay Six", 1], ["space", "North Cell", 2]]);
    expect((await insight(home.admin)).waiting.map((w) => [w.kind, w.count])).toEqual([["member", 1]]);
  });

  it("stays inside one organization", async () => {
    const away = await org("Away Church", ["Hal Far"]);
    await plan(away.churchId, "campus");
    const i = await insight(away.admin);
    expect([i.people, i.quiet, i.checks, i.waiting, i.meetings]).toEqual([0, [], [], [], []]);
  });
});

describe("the weekly brief", () => {
  /** The Monday after next, so everything above is still in the past. */
  const monday = (hour: number) => {
    const d = new Date(Date.now() + 7 * DAY);
    d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
    // Lagos is an hour ahead of UTC all year.
    d.setUTCHours(hour - 1, 5, 0, 0);
    return d;
  };
  const briefs = () => ownerDb.selectFrom("notification").select(["person_id", "data"]).where("kind", "=", "leader.brief").execute();

  it("goes out once, on Monday from 7, to leaders with something to see", async () => {
    await ownerDb.updateTable("person").set({ email: "ada@daveup.test", email_verified_at: new Date() }).where("id", "=", lead.id).execute();
    expect(await sendBriefs(new Date(monday(9).getTime() + DAY))).toBe(0);
    expect(await sendBriefs(monday(6))).toBe(0);
    // Two servers at the same moment.
    const both = await Promise.all([sendBriefs(monday(8)), sendBriefs(monday(8))]);
    expect(both[0]! + both[1]!).toBe(2);
    expect(await sendBriefs(monday(12))).toBe(0);
    const sent = await briefs();
    // Ada, and the administrator with someone to approve. Not the other organization, where nothing is waiting.
    expect(sent.map((s) => s.person_id).sort()).toEqual([lead.id, home.admin.id].sort());
    expect(sent.find((s) => s.person_id === lead.id)!.data).toMatchObject({ churchName: "Home Church", checks: 1, waiting: 3 });
  });

  it("carries counts, never names", async () => {
    await deliverPending(200);
    const mail = emails.find((m) => m.to === "ada@daveup.test" && m.subject === "Your week in Home Church")!;
    expect(mail.text).toContain("3 requests are waiting for an answer");
    expect(mail.text).toContain("/insight");
    expect(mail.text).not.toMatch(/Ben|Cee|Eve|Fay|North Cell/);
    const line = (d: object) => contentFor("leader.brief", { churchName: "X", quiet: 0, quietSpaces: 0, checks: 0, waiting: 0, meetings: 0, ...d }, "Ada")!.lines[1];
    expect(line({ quiet: 1 })).toBe("1 person has gone quiet.");
    expect(line({ quiet: 2, checks: 1, meetings: 4 })).toBe("2 people have gone quiet, 1 monthly check is late and 4 meetings are coming up.");
  });

  it("stops when a leader turns it off, or the plan ends", async () => {
    const next = new Date(monday(8).getTime() + 7 * DAY);
    await ok(lead, "PATCH", "/me/chat-prefs", { brief: false });
    expect(await sendBriefs(next)).toBe(1);
    expect((await briefs()).filter((b) => b.person_id === lead.id)).toHaveLength(1);
    await ok(lead, "PATCH", "/me/chat-prefs", { brief: true });
    await plan(home.churchId, "basic");
    expect(await sendBriefs(new Date(next.getTime() + 7 * DAY))).toBe(0);
  });
});
