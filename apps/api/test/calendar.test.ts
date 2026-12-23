// The team calendar: everything a person can already open, on the right day,
// and nothing they could not.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { setOtpSender } from "../src/lib/otp-sender";

let app: FastifyInstance;
const codes = new Map<string, string>();
let seq = 950;
type Person = { token: string; personId: string };

async function call(p: Person | null, method: string, url: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
async function ok(p: Person | null, method: string, url: string, payload?: unknown) {
  const r = await call(p, method, url, payload);
  expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function signIn(name: string): Promise<Person> {
  const phone = `0809${String(++seq).padStart(7, "0")}`;
  await ok(null, "POST", "/auth/otp/request", { phone });
  const v = await ok(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  const p = { token: v.token, personId: v.personId };
  await ok(p, "PATCH", "/me", { fullName: name });
  return p;
}
const RANGE = "/calendar?from=2027-02-01&to=2027-03-07";
const see = async (p: Person, kind?: string) => ((await ok(p, "GET", RANGE)) as any[]).filter((i) => !kind || i.kind === kind);
const titles = async (p: Person, kind: string) => (await see(p, kind)).map((i) => i.title);
const add = async (table: string, values: object) => ((await ownerDb.insertInto(table as any).values(values as any).returning("id" as any).executeTakeFirstOrThrow()) as any).id as string;

let admin: Person, ada: Person, ben: Person, out: Person;
let church: string, other: string, cell: string;

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  setEmailSender({ send: async () => undefined });
  app = await buildServer();
  await app.ready();
  [admin, ada, ben, out] = (await Promise.all(["Admin One", "Ada Two", "Ben Three", "Out Sider"].map(signIn))) as [Person, Person, Person, Person];
  const make = async (p: Person, name: string) => (await ok(p, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" })).church;
  const c = await make(admin, "Calendar Church");
  church = c.id;
  other = (await make(out, "Other Church")).id;
  for (const p of [ada, ben]) await ok(p, "POST", "/churches/join", { code: c.joinCode, participation: "grow" });
  for (const m of (await ok(admin, "GET", "/admin/approvals")).members) await ok(admin, "POST", `/admin/members/${m.membershipId}/approve`, {});
  cell = await add("conversation", { church_id: church, kind: "cell", name: "North Cell", created_by: admin.personId });
  await ownerDb.insertInto("conversation_member").values([admin, ada].map((p) => ({ conversation_id: cell, church_id: church, person_id: p.personId }))).execute();
}, 60_000);

afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("asking for days", () => {
  it("needs real dates, in order, and not too many", async () => {
    for (const q of ["", "?from=2027-02-01", "?from=2027-02-30&to=2027-03-01", "?from=2027-03-01&to=2027-02-01", "?from=2027-01-01&to=2027-12-31"]) expect((await call(ada, "GET", `/calendar${q}`)).status, q).toBe(400);
    expect(await see(ada)).toEqual([]);
  });
  it("is for signed-in members", async () => {
    expect((await call(null, "GET", RANGE)).status).toBe(401);
    expect((await call(await signIn("No Org"), "GET", RANGE)).status).toBeGreaterThanOrEqual(403);
  });
});

describe("what is on it", () => {
  it("shows meetings of my conversations, not cancelled ones", async () => {
    const m = { church_id: church, conversation_id: cell, minutes: 45, host_id: admin.personId };
    const id = await add("space_meeting", { ...m, title: "Cell night", starts_at: new Date("2027-02-10T18:00:00Z") });
    await add("space_meeting", { ...m, title: "Called off", starts_at: new Date("2027-02-11T18:00:00Z"), cancelled_at: new Date() });
    await add("space_meeting", { ...m, title: "Much later", starts_at: new Date("2027-05-11T18:00:00Z") });
    expect(await see(ada, "meeting")).toEqual([{ id, kind: "meeting", title: "Cell night", detail: "North Cell", startsAt: "2027-02-10T18:00:00.000Z", minutes: 45, on: null, until: null, done: false, mine: false, href: `/messages/meetings/${id}` }]);
    expect((await see(admin, "meeting"))[0].mine).toBe(true);
    expect(await see(ben, "meeting")).toEqual([]);
    expect(await see(out)).toEqual([]);
  });

  it("shows a one-to-one to the two people only, without its agenda", async () => {
    const r = await add("relationship", { church_id: church, discipler_id: admin.personId, disciple_id: ada.personId, status: "active", initiated_by: "disciple" });
    await add("meeting", { church_id: church, relationship_id: r, scheduled_at: new Date("2027-02-12T09:00:00Z"), agenda: "Something private", created_by: ada.personId });
    expect(await titles(ada, "one_to_one")).toEqual(["One-to-one with Admin One"]);
    expect(await titles(admin, "one_to_one")).toEqual(["One-to-one with Ada Two"]);
    expect(await see(ben, "one_to_one")).toEqual([]);
    expect(JSON.stringify(await see(ada))).not.toContain("private");
    await ownerDb.updateTable("relationship").set({ status: "ended" }).where("id", "=", r).execute();
    expect(await see(ada, "one_to_one")).toEqual([]);
  });

  it("shows tasks of shared projects to everyone who can open them, on their local day", async () => {
    const p = await add("collab_item", { type: "project", owner_id: admin.personId, church_id: church, title: "Offsite" });
    const personal = await add("collab_item", { type: "project", owner_id: admin.personId, church_id: null, title: "Mine alone" });
    const elsewhere = await add("collab_item", { type: "project", owner_id: out.personId, church_id: other, title: "Elsewhere" });
    await ownerDb.insertInto("collab_access").values({ item_id: p, conversation_id: cell, church_id: church, level: "view", added_by: admin.personId }).execute();
    // Midnight in Lagos is 23:00 the day before in UTC.
    const task = { created_by: admin.personId, due_at: new Date("2027-02-14T23:00:00Z"), due_all_day: true };
    await add("collab_task", { ...task, item_id: p, title: "Book the hall", assignee_id: ada.personId, accepted: "accepted" });
    await add("collab_task", { ...task, item_id: p, title: "Declined job", assignee_id: ada.personId, accepted: "declined", status: "done" });
    await add("collab_task", { ...task, item_id: personal, title: "Personal job" });
    await add("collab_task", { ...task, item_id: elsewhere, title: "Other job" });
    expect(await see(ada, "task")).toMatchObject([
      { title: "Book the hall", detail: "You · Offsite", on: "2027-02-15", until: "2027-02-15", startsAt: null, mine: true, done: false },
      { title: "Declined job", detail: "No one yet · Offsite", mine: false, done: true },
    ]);
    expect((await see(admin, "task")).map((t) => t.detail)).toEqual(["Ada Two · Offsite", "No one yet · Offsite"]);
    expect(await see(ben, "task")).toEqual([]);
  });

  it("shows events I joined, and all of the organization's to administrators", async () => {
    const e = await add("event", { church_id: church, name: "Leaders Summit", kind: "conference", venue: "Main hall", starts_on: "2027-01-30", ends_on: "2027-02-02", code: "ABCD2345", created_by: admin.personId });
    await add("event_session", { event_id: e, title: "Opening", starts_at: new Date("2027-02-01T09:00:00Z"), minutes: 60, place: "in_person" });
    await ownerDb.insertInto("event_member").values([{ event_id: e, person_id: ada.personId, role: "attendee", status: "joined" }, { event_id: e, person_id: ben.personId, role: "attendee", status: "invited" }]).execute();
    for (const p of [ada, admin]) expect(await see(p, "event")).toMatchObject([{ title: "Leaders Summit", detail: "Main hall", on: "2027-01-30", until: "2027-02-02" }, { title: "Opening", detail: "Leaders Summit", minutes: 60 }]);
    expect(await see(ben, "event")).toEqual([]);
  });

  it("shows classes of my own intake", async () => {
    const c = await add("course", { church_id: church, title: "Foundations", created_by: admin.personId });
    const intake = (name: string) => add("course_intake", { course_id: c, name, venue: "Room 1", places: 10 });
    const [mine, theirs] = [await intake("Morning"), await intake("Evening")];
    for (const [i, title] of [[mine, "Morning class"], [theirs, "Evening class"]]) await add("class_session", { course_id: c, intake_id: i, title, starts_at: new Date("2027-02-20T08:00:00Z") });
    await ownerDb.insertInto("course_enrolment").values([{ course_id: c, person_id: ada.personId, intake_id: mine, status: "enrolled" }, { course_id: c, person_id: ben.personId, intake_id: mine, status: "requested" }]).execute();
    expect(await titles(ada, "class")).toEqual(["Morning class"]);
    expect((await titles(admin, "class")).sort()).toEqual(["Evening class", "Morning class"]);
    expect(await see(ben, "class")).toEqual([]);
  });

  it("shows celebrations people share, and respects blocks", async () => {
    await ownerDb.updateTable("person").set({ birth_month: 2, birth_day: 29, birthday_visible: true, wedding_on: "2027-02-20" }).where("id", "=", ada.personId).execute();
    await ownerDb.updateTable("person").set({ birth_month: 2, birth_day: 3, birthday_visible: false }).where("id", "=", admin.personId).execute();
    // 29 February falls on the 28th; the wedding day itself is not an anniversary.
    expect(await see(ben, "celebration")).toMatchObject([{ title: "Ada Two", detail: "Birthday", on: "2027-02-28" }]);
    await ok(ben, "POST", "/blocks", { personId: ada.personId });
    expect(await see(ben, "celebration")).toEqual([]);
  });
});
