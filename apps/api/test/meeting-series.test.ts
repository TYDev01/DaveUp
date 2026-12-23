// Meetings that repeat, and the reminder times people choose.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { extendSeries, remindMeetings } from "../src/modules/space-meetings";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;
async function person(name: string): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email: `m${++seq}@rooms.test`, email_verified_at: new Date() }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}
async function org(name: string, admin: P, members: P[]) {
  const c = await ownerDb.insertInto("church").values({ name, city: "Uyo", join_code: `M${++seq}XYZ`, created_by: admin.id, plan: "pro" }).returning("id").executeTakeFirstOrThrow();
  await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: admin.id, status: "approved", participation: "both", is_admin: true }).execute();
  for (const m of members) await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: m.id, status: "approved", participation: "grow" }).execute();
}
const req = async (p: P, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${p.token}` } });
  let body: any = r.body;
  try { body = r.json(); } catch { /* not JSON */ }
  return { status: r.statusCode, body };
};
const ok = async (...a: Parameters<typeof req>) => {
  const r = await req(...a);
  if (r.status >= 300) throw new Error(`${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

let ann: P, ben: P, cat: P, dan: P, out: P;
let cell: string;
beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  [ann, ben, cat, dan, out] = [await person("Ann Ade"), await person("Ben Obi"), await person("Cat Eno"), await person("Dan Udo"), await person("Out Sider")];
  await org("Grace", ann, [ben, cat, dan]);
  await org("Hope", out, []);
  cell = (await ok(ann, "POST", "/cells", { name: "Choir", leaderIds: [ben.id], memberIds: [cat.id, dan.id] })).id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const plan = (more: object) => ok(ben, "POST", "/space-meetings", { spaceId: cell, title: "Prep", startsAt: at(2 * DAY), minutes: 30, ...more });
const rows = (seriesId: string) => ownerDb.selectFrom("space_meeting").selectAll().where("series_id", "=", seriesId).orderBy("series_no").execute();
const local = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Africa/Lagos" }).slice(0, 16);
const told = async (p: P, kind: string) => (await ownerDb.selectFrom("notification").select("data").where("person_id", "=", p.id).where("kind", "=", kind).execute()).map((n) => n.data as any);
const clear = async () => {
  await ownerDb.deleteFrom("space_meeting").execute();
  await ownerDb.deleteFrom("space_meeting_series").execute();
  await ownerDb.deleteFrom("notification").execute();
};

describe("a meeting that repeats", () => {
  it("makes a year of weekly dates, invites once, and lists only the next one", async () => {
    await clear();
    const m = await plan({ repeat: "weekly" });
    expect(m.series).toMatchObject({ repeat: "weekly", endsAfter: null, no: 1, cancelled: false });
    const all = await rows(m.series.id);
    expect(all.length).toBeGreaterThanOrEqual(52);
    expect(all.every((r, i) => r.starts_at.getTime() === all[0]!.starts_at.getTime() + i * 7 * DAY)).toBe(true);
    expect(await told(cat, "space.meeting")).toEqual([expect.objectContaining({ repeat: "every week", meetingId: m.id })]);
    const list = await ok(cat, "GET", "/space-meetings");
    expect(list.upcoming.map((x: any) => x.id)).toEqual([m.id]);
    expect((await ok(cat, "GET", `/space-meetings/${m.id}/dates`))[1]).toMatchObject({ id: all[1]!.id, cancelled: false, answer: null });
    expect((await req(out, "GET", `/space-meetings/${m.id}/dates`)).status).toBe(404);
    // Answers belong to one date. The host is going to every one.
    await ok(cat, "PUT", `/space-meetings/${m.id}/answer`, { answer: "no" });
    expect((await ok(cat, "GET", `/space-meetings/${all[1]!.id}`)).answer).toBeNull();
    expect((await ok(ben, "GET", `/space-meetings/${all[1]!.id}`)).answer).toBe("going");
  });

  it("stops after the number of dates asked for", async () => {
    await clear();
    const m = await plan({ repeat: "daily", endsAfter: 5 });
    expect(await rows(m.series.id)).toHaveLength(5);
    expect(await extendSeries(new Date(Date.now() + 60 * DAY))).toBe(0);
    expect((await req(ben, "POST", "/space-meetings", { spaceId: cell, title: "x", startsAt: at(DAY), minutes: 30, repeat: "daily", endsAfter: 1 })).status).toBe(400);
  });

  it("is on the last day of a short month, and back on the 31st after it", async () => {
    await clear();
    const y = new Date().getUTCFullYear() + 1;
    const m = await plan({ repeat: "monthly", startsAt: `${y}-01-31T18:00:00+01:00` });
    // The clock fills in the rest once the year is near.
    await extendSeries(new Date(`${y}-01-01T00:00:00Z`));
    const days = (await rows(m.series.id)).map((r) => local(r.starts_at));
    const feb = new Date(Date.UTC(y, 2, 0)).getUTCDate();
    expect(days.slice(0, 4)).toEqual([`${y}-01-31 18:00`, `${y}-02-${feb} 18:00`, `${y}-03-31 18:00`, `${y}-04-30 18:00`]);
  });

  it("keeps a yearly meeting filled in, and skips dates missed while the space was archived", async () => {
    await clear();
    const m = await plan({ repeat: "yearly" });
    const first = (await rows(m.series.id)).length;
    expect(first).toBeGreaterThanOrEqual(1);
    await extendSeries(new Date(Date.now() + 10 * DAY));
    expect((await rows(m.series.id)).some((r) => r.starts_at.getTime() > Date.now() + 10 * DAY)).toBe(true);

    const d = await plan({ title: "Daily", repeat: "daily" });
    const had = (await rows(d.series.id)).length;
    const later = new Date(Date.now() + 200 * DAY);
    await ownerDb.updateTable("conversation").set({ archived_at: new Date() }).where("id", "=", cell).execute();
    expect(await extendSeries(later)).toBe(0);
    await ownerDb.updateTable("conversation").set({ archived_at: null }).where("id", "=", cell).execute();
    await extendSeries(later);
    const now = await rows(d.series.id);
    expect(now.slice(had).every((r) => r.starts_at.getTime() > later.getTime() - 6 * 60_000)).toBe(true);
    expect(now.at(-1)!.series_no).toBeGreaterThan(280);
    // Nothing more to do, and never the same date twice.
    expect(await extendSeries(later)).toBe(0);
  });

  it("cancels one date, or every coming one", async () => {
    await clear();
    const m = await plan({ repeat: "weekly" });
    const all = await rows(m.series.id);
    expect((await req(cat, "POST", `/space-meetings/${m.id}/cancel`, { series: true })).status).toBe(403);
    await ok(ben, "POST", `/space-meetings/${m.id}/cancel`);
    expect((await ok(cat, "GET", "/space-meetings")).upcoming.map((x: any) => x.id)).toEqual([all[1]!.id]);
    await extendSeries();
    expect((await rows(m.series.id)).filter((r) => r.cancelled_at)).toHaveLength(1);
    // A date that is over stays in the past list.
    await ownerDb.updateTable("space_meeting").set({ starts_at: at(-DAY) }).where("id", "=", all[1]!.id).execute();
    await ok(ben, "POST", `/space-meetings/${all[2]!.id}/cancel`, { series: true });
    const list = await ok(cat, "GET", "/space-meetings");
    expect(list.upcoming).toEqual([]);
    expect(list.past.map((x: any) => x.id)).toEqual([all[1]!.id]);
    expect(await extendSeries(new Date(Date.now() + 300 * DAY))).toBe(0);
    const said = (await ok(cat, "GET", `/conversations/${cell}/messages`)).messages.filter((x: any) => x.kind === "system").map((x: any) => x.body).slice(-2);
    expect(said[0]).toMatch(/^Ben Obi cancelled Prep on \w+/);
    expect(said[1]).toBe("Ben Obi cancelled every coming Prep");
  });
});

describe("reminders", () => {
  /** What someone was told when the clock is this many minutes before the start. */
  const tick = async (m: any, before: number) => remindMeetings(new Date(Date.parse(m.startsAt) - before * 60_000 + 1000));
  const times = async (p: P) => (await told(p, "space.meeting_soon")).map((d) => d.minutes);

  it("come when the host said, or when each person chose, once", async () => {
    await clear();
    const m = await plan({ remind: 60 });
    expect(m.reminders).toEqual([60]);
    expect((await ok(cat, "PUT", `/space-meetings/${m.id}/reminders`, { minutes: [1440, 0, 0] })).reminders).toEqual([0, 1440]);
    expect((await ok(ben, "PUT", `/space-meetings/${m.id}/reminders`, { minutes: [] })).reminders).toEqual([]);
    expect((await req(cat, "PUT", `/space-meetings/${m.id}/reminders`, { minutes: [15] })).status).toBe(400);
    expect((await req(out, "PUT", `/space-meetings/${m.id}/reminders`, { minutes: [10] })).status).toBe(404);
    for (const b of [1441, 1440, 1440, 60, 59, 10, 0, 0]) await tick(m, b);
    expect([await times(ann), await times(ben), await times(cat), await times(dan)].map((t) => t.sort())).toEqual([[], [], [0, 1440], [60]]);
  });

  it("follow one choice for every date that repeats", async () => {
    await clear();
    const m = await plan({ repeat: "weekly", remind: null });
    const all = await rows(m.series.id);
    await ok(cat, "PUT", `/space-meetings/${m.id}/reminders`, { minutes: [10] });
    expect((await ok(cat, "GET", `/space-meetings/${all[3]!.id}`)).reminders).toEqual([10]);
    for (const r of [all[0]!, all[3]!]) expect(await tick({ startsAt: r.starts_at }, 10)).toBe(1);
    // Not for a date they cannot come to, nor one that was cancelled.
    await ok(cat, "PUT", `/space-meetings/${all[4]!.id}/answer`, { answer: "no" });
    await ok(ben, "POST", `/space-meetings/${all[5]!.id}/cancel`);
    for (const r of [all[4]!, all[5]!]) expect(await tick({ startsAt: r.starts_at }, 10)).toBe(0);
    expect(await times(cat)).toEqual([10, 10]);
  });

  it("are not sent long after they were due, or just after the invitation", async () => {
    await clear();
    const m = await plan({ remind: 1440 });
    expect(await tick(m, 1000)).toBe(0);
    const soon = await plan({ startsAt: at(8 * 60_000), remind: 10 });
    expect(await tick(soon, 8)).toBe(0);
  });
});
