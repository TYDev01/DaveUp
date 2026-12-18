// The monthly check clock job: opening checks nobody has visited, reminding
// whoever has not finished at 3 and 7 days, and telling the other person at 14.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { addDays, checkReminderStep, isoDay, itemsFor } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { contentFor } from "../src/lib/notify";
import { remindChecks } from "../src/modules/cycles";

let app: FastifyInstance;
const codes = new Map<string, string>();
let seq = 0;
type P = { token: string; id: string };
const DAY = 86_400_000;
const today = isoDay(new Date());

const req = async (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
async function signIn(name: string): Promise<P> {
  const phone = `0809${String(++seq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  const p = { token: v.body.token, id: v.body.personId };
  await req(p, "PATCH", "/me", { fullName: name });
  return p;
}

/** Check notifications a person has, oldest first. */
const checkNotes = async (p: P): Promise<Array<Record<string, unknown> & { kind: string }>> =>
  (await ownerDb.selectFrom("notification").select(["kind", "data"]).where("person_id", "=", p.id).where("kind", "like", "check.%").orderBy("created_at").orderBy("id").execute()).map((n) => ({
    kind: n.kind,
    ...(n.data as Record<string, unknown>),
  }));

let church: string;
let lead: P, ada: P, bola: P, chidi: P;

async function pair(discipler: P, disciple: P, activatedDaysAgo: number, status: "active" | "paused" = "active") {
  const r = await ownerDb
    .insertInto("relationship")
    .values({ church_id: church, discipler_id: discipler.id, disciple_id: disciple.id, status, initiated_by: "discipler", accepted_at: new Date(), activated_at: new Date(Date.now() - activatedDaysAgo * DAY) })
    .returning("id")
    .executeTakeFirstOrThrow();
  return r.id;
}
const openCycle = (relId: string) => ownerDb.selectFrom("assessment_cycle").selectAll().where("relationship_id", "=", relId).where("completed_at", "is", null).executeTakeFirst();
const setDue = (cycleId: string, daysAgo: number) => ownerDb.updateTable("assessment_cycle").set({ due_on: addDays(today, -daysAgo) }).where("id", "=", cycleId).execute();

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (to: string, code: string) => void codes.set(to, code) } as any);
  app = await buildServer();
  [lead, ada, bola, chidi] = [await signIn("Lead Pastor"), await signIn("Ada Obi"), await signIn("Bola Ade"), await signIn("Chidi Eze")];
  const c = await req(lead, "POST", "/churches", { name: "Reminder Chapel", city: "Enugu", email: "r@daveup.test", acceptTerms: true, participation: "both" });
  church = c.body.church.id;
  for (const p of [ada, bola, chidi]) await req(p, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "both" });
  for (const m of (await req(lead, "GET", "/admin/approvals")).body.members) await req(lead, "POST", `/admin/members/${m.membershipId}/approve`, {});
});
afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("reminder steps", () => {
  it("are none before 3 days late, then 1, 2 and 3 at 3, 7 and 14 days", () => {
    expect([0, 2, 3, 6, 7, 13, 14, 40].map(checkReminderStep)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("monthly check reminders", () => {
  let relId: string;
  let cycleId: string;

  it("opens a check a week before it is due even if nobody visits", async () => {
    relId = await pair(lead, ada, 20); // first check due in about 10 days
    expect(await remindChecks()).toEqual({ opened: 0, reminded: 0 });
    expect(await openCycle(relId)).toBeUndefined();

    await ownerDb.updateTable("relationship").set({ activated_at: new Date(Date.now() - 25 * DAY) }).where("id", "=", relId).execute();
    expect((await remindChecks()).opened).toBe(1);
    const c = await openCycle(relId);
    expect(c).toMatchObject({ number: 1, kind: "check", reminder_step: 0 });
    cycleId = c!.id;
    expect(await checkNotes(ada)).toEqual([expect.objectContaining({ kind: "check.open", otherName: "Lead Pastor" })]);
    expect(await checkNotes(lead)).toEqual([expect.objectContaining({ kind: "check.open", otherName: "Ada Obi" })]);
    // Already open: not opened or announced twice.
    expect((await remindChecks()).opened).toBe(0);
  });

  it("sends nothing while the check is not yet 3 days late", async () => {
    await setDue(cycleId, 2);
    expect((await remindChecks()).reminded).toBe(0);
    expect(await checkNotes(ada)).toHaveLength(1);
  });

  it("reminds both at 3 days when neither has finished, once", async () => {
    await setDue(cycleId, 3);
    expect((await remindChecks()).reminded).toBe(2);
    expect((await remindChecks()).reminded).toBe(0);
    expect((await checkNotes(ada)).at(-1)).toMatchObject({ kind: "check.reminder", daysLate: 3, otherDone: false, otherName: "Lead Pastor" });
    expect((await checkNotes(lead)).at(-1)).toMatchObject({ kind: "check.reminder", daysLate: 3, otherDone: false, otherName: "Ada Obi" });
  });

  it("at 7 days reminds only the person who has not finished", async () => {
    const b = await req(ada, "POST", `/cycles/${cycleId}/start`);
    expect(b.status).toBe(201);
    for (const q of itemsFor("B", { kind: "check", itemIndex: null, round: 1 })) await req(ada, "PUT", `/assessments/${b.body.id}/answers/${q.id}`, { value: 3 });
    expect((await req(ada, "POST", `/assessments/${b.body.id}/submit`)).body.status).toBe("submitted");

    await setDue(cycleId, 7);
    expect((await remindChecks()).reminded).toBe(1);
    expect(await checkNotes(ada)).toHaveLength(2);
    expect((await checkNotes(lead)).at(-1)).toMatchObject({ kind: "check.reminder", daysLate: 7, otherDone: true });
  });

  it("at 14 days tells the other person, not the one who is late", async () => {
    await setDue(cycleId, 14);
    expect((await remindChecks()).reminded).toBe(1);
    expect((await checkNotes(ada)).at(-1)).toMatchObject({ kind: "check.pending", name: "Lead Pastor", youDone: true });
    expect(await checkNotes(lead)).toHaveLength(3);
    // The last step: nothing more, however late it gets.
    await setDue(cycleId, 30);
    expect((await remindChecks()).reminded).toBe(0);
    expect((await ownerDb.selectFrom("assessment_cycle").select("reminder_step").where("id", "=", cycleId).executeTakeFirstOrThrow()).reminder_step).toBe(3);
  });

  it("sends only the latest step when it has fallen behind, and never twice when run side by side", async () => {
    const rel = await pair(lead, bola, 25);
    await remindChecks();
    const c = (await openCycle(rel))!;
    await setDue(c.id, 15);
    const runs = await Promise.all([remindChecks(), remindChecks(), remindChecks()]);
    expect(runs.reduce((n, r) => n + r.reminded, 0)).toBe(2);
    // Neither finished: each is told the other has not, and no 3 or 7 day reminders go out late.
    expect((await checkNotes(bola)).map((n) => n.kind)).toEqual(["check.open", "check.pending"]);
    expect((await checkNotes(bola)).at(-1)).toMatchObject({ name: "Lead Pastor", youDone: false });
    expect((await checkNotes(lead)).filter((n) => n.relationshipId === rel).map((n) => n.kind)).toEqual(["check.open", "check.pending"]);
  });

  it("leaves paused relationships alone", async () => {
    const rel = await pair(lead, chidi, 25, "paused");
    expect((await remindChecks()).opened).toBe(0);
    await ownerDb
      .insertInto("assessment_cycle")
      .values({ church_id: church, relationship_id: rel, number: 1, kind: "check", check_round: 1, due_on: addDays(today, -5) })
      .execute();
    expect((await remindChecks()).reminded).toBe(0);
    expect(await checkNotes(chidi)).toEqual([]);
  });

  it("words the emails kindly and never includes answers or scores", () => {
    const base = { relationshipId: relId, full: false, dueOn: addDays(today, -7) };
    const r = contentFor("check.reminder", { ...base, otherName: "Lead Pastor", daysLate: 7, otherDone: true }, "Ada Obi")!;
    expect(r.subject).toBe("Your monthly check is waiting");
    expect(r.lines.join(" ")).toContain("Lead Pastor has finished");
    expect(r.cta?.path).toBe(`/relationships/${relId}`);
    const p = contentFor("check.pending", { ...base, full: true, name: "Lead Pastor", youDone: true }, "Ada Obi")!;
    expect(p.subject).toBe("Lead Pastor has not finished the full assessment");
    expect(p.lines.join(" ")).toContain("Nothing is locked or lost");
    for (const c of [r, p]) expect(`${c.subject} ${c.lines.join(" ")}`).not.toMatch(/\/20|score|answers? (was|were|is)/i);
  });
});
