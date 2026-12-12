// Journal: private entries and sharing one with a discipler, end to end
// through the HTTP API against the daveup_test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { newSessionToken, hmac } from "../src/lib/crypto";

let app: FastifyInstance;
type P = { id: string; token: string };

async function person(name: string): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email: `${name.split(" ")[0]!.toLowerCase()}@journal.test`, email_verified_at: new Date() }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}

const req = (p: P | null, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));

let ada: P, ben: P, cy: P;
let rel: string;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  ada = await person("Ada Obi");
  ben = await person("Ben Eze");
  cy = await person("Cy Udo");
  const church = await ownerDb.insertInto("church").values({ name: "Grace Chapel", city: "Uyo", join_code: "JRNL0001", created_by: ben.id }).returning("id").executeTakeFirstOrThrow();
  // Ben disciples Ada.
  rel = (await ownerDb.insertInto("relationship").values({ church_id: church.id, discipler_id: ben.id, disciple_id: ada.id, status: "active", initiated_by: "disciple" }).returning("id").executeTakeFirstOrThrow()).id;
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("journal", () => {
  let entry: string;

  it("needs a signed-in person", async () => {
    expect((await req(null, "GET", "/journal")).status).toBe(401);
  });

  it("writes, edits and lists my own entries, newest first", async () => {
    const a = await req(ada, "POST", "/journal", { title: "Monday", body: "Read Psalm 23." });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ title: "Monday", body: "Read Psalm 23.", sharedWith: null });
    entry = a.body.id;
    await req(ada, "POST", "/journal", { body: "Second thought" });
    const edited = await req(ada, "PUT", `/journal/${entry}`, { title: "Monday morning", body: "Read Psalm 23 twice." });
    expect(edited.body.title).toBe("Monday morning");
    const list = await req(ada, "GET", "/journal");
    expect(list.body.entries.map((e: any) => e.body)).toEqual(["Second thought", "Read Psalm 23 twice."]);
    expect(list.body.shareTargets).toEqual([{ relationshipId: rel, disciplerName: "Ben Eze", churchName: "Grace Chapel" }]);
    expect((await req(ada, "POST", "/journal", { body: "   " })).status).toBe(400);
  });

  it("keeps entries private", async () => {
    expect((await req(ben, "GET", "/journal")).body.entries).toEqual([]);
    expect((await req(ben, "PUT", `/journal/${entry}`, { body: "hijack" })).status).toBe(404);
    expect((await req(ben, "DELETE", `/journal/${entry}`)).status).toBe(404);
    expect((await req(ben, "GET", `/relationships/${rel}/journal`)).body).toEqual([]);
  });

  it("shares one entry with my discipler only, and can stop sharing", async () => {
    // Cy is not part of the relationship; Ben cannot share Ada's entry.
    expect((await req(cy, "PUT", `/journal/${entry}/share`, { relationshipId: rel })).status).toBe(404);
    const shared = await req(ada, "PUT", `/journal/${entry}/share`, { relationshipId: rel });
    expect(shared.body.sharedWith).toMatchObject({ relationshipId: rel, disciplerName: "Ben Eze" });
    const seen = await req(ben, "GET", `/relationships/${rel}/journal`);
    expect(seen.body.map((e: any) => e.title)).toEqual(["Monday morning"]);
    expect((await req(cy, "GET", `/relationships/${rel}/journal`)).status).toBe(404);
    expect((await req(ada, "GET", `/relationships/${rel}/journal`)).status).toBe(403);

    await req(ada, "PUT", `/journal/${entry}/share`, { relationshipId: null });
    expect((await req(ben, "GET", `/relationships/${rel}/journal`)).body).toEqual([]);
  });

  it("refuses sharing into someone else's relationship", async () => {
    const other = await req(cy, "POST", "/journal", { body: "Mine" });
    expect((await req(cy, "PUT", `/journal/${other.body.id}/share`, { relationshipId: rel })).status).toBe(400);
  });

  it("hides shared entries once the relationship ends", async () => {
    await req(ada, "PUT", `/journal/${entry}/share`, { relationshipId: rel });
    await ownerDb.updateTable("relationship").set({ status: "ended" }).where("id", "=", rel).execute();
    expect((await req(ben, "GET", `/relationships/${rel}/journal`)).body).toEqual([]);
    expect((await req(ada, "GET", "/journal")).body.entries.find((e: any) => e.id === entry).sharedWith).toBeNull();
  });

  it("deletes my entry", async () => {
    expect((await req(ada, "DELETE", `/journal/${entry}`)).status).toBe(200);
    expect((await req(ada, "GET", "/journal")).body.entries).toHaveLength(1);
  });

  it("keeps the kind and what an entry is about, and can share as it saves", async () => {
    // A fresh relationship, since the earlier one has ended.
    const church = await ownerDb.selectFrom("church").select("id").executeTakeFirstOrThrow();
    const rel2 = (await ownerDb.insertInto("relationship").values({ church_id: church.id, discipler_id: ben.id, disciple_id: cy.id, status: "active", initiated_by: "disciple" }).returning("id").executeTakeFirstOrThrow()).id;
    const e = await req(cy, "POST", "/journal", { kind: "prayer", aboutFaith: true, aboutImpact: true, body: "Prayed before the pitch.", shareWith: rel2 });
    expect(e.status).toBe(201);
    expect(e.body).toMatchObject({ kind: "prayer", aboutFaith: true, aboutImpact: true, sharedWith: { relationshipId: rel2, disciplerName: "Ben Eze" } });
    expect((await req(ben, "GET", `/relationships/${rel2}/journal`)).body.map((x: any) => x.body)).toEqual(["Prayed before the pitch."]);
    expect((await req(ada, "POST", "/journal", { body: "x", shareWith: rel2 })).status).toBe(400);
    expect((await req(cy, "POST", "/journal", { body: "x", kind: "nonsense" })).status).toBe(400);
  });

  it("counts the streak and this month's entries", async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000);
    const p = await person("Dee Streak");
    for (const n of [0, 1, 2, 4]) await ownerDb.insertInto("journal_entry").values({ person_id: p.id, body: `day ${n}`, created_at: day(n) }).execute();
    const r = (await req(p, "GET", "/journal")).body;
    expect(r.stats.streak).toBe(3);
    expect(r.stats.lastSeven).toHaveLength(7);
    expect(r.stats.lastSeven[6]).toBe(true);
    expect(r.stats.lastSeven[3]).toBe(false);
    expect(r.stats.thisMonth).toBeGreaterThanOrEqual(1);
  });
});

describe("journal types, sermon notes and due items (V3)", () => {
  // Today and other days as YYYY-MM-DD in the app's time zone (Africa/Lagos by default).
  const ymd = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA", { timeZone: process.env.APP_TIMEZONE || "Africa/Lagos" });
  let eve: P;

  beforeAll(async () => {
    eve = await person("Eve Okon");
  });

  it("saves sermon notes with details and creates the action step with them", async () => {
    const s = await req(eve, "POST", "/journal", {
      kind: "sermon",
      title: "The prayer of Jabez",
      body: "Ask boldly.",
      aboutFaith: true,
      details: { speaker: "Pastor Dan", preachedOn: ymd(0), series: "Enlarge", scripture: "1 Chronicles 4:10", bibleVersion: "KJV", takeaway: "Ask God to enlarge my territory", materials: [{ label: "Slides", url: "https://example.com/slides" }] },
      action: { text: "Pray the prayer of Jabez daily", due: { on: ymd(0) } },
    });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ kind: "sermon", details: { speaker: "Pastor Dan", takeaway: "Ask God to enlarge my territory" }, due: null });
    const list = (await req(eve, "GET", "/journal")).body;
    const action = list.dueToday.find((e: any) => e.sourceEntryId === s.body.id);
    expect(action).toMatchObject({ kind: "task", title: "Pray the prayer of Jabez daily", aboutFaith: true, doneAt: null, due: { allDay: true } });
    expect(list.plans.map((e: any) => e.id)).toContain(action.id);
    expect(list.kindCounts).toMatchObject({ sermon: 1, task: 1 });
  });

  it("refuses unknown detail fields and bad links", async () => {
    expect((await req(eve, "POST", "/journal", { kind: "sermon", body: "x", details: { pastor: "x" } })).status).toBe(400);
    expect((await req(eve, "POST", "/journal", { kind: "sermon", body: "x", details: { materials: [{ url: "not a link" }] } })).status).toBe(400);
    expect((await req(eve, "PUT", `/journal/${(await req(eve, "POST", "/journal", { body: "y" })).body.id}`, { body: "y", action: { text: "z", due: { on: ymd(0) } } })).status).toBe(400);
  });

  it("lists items due today or overdue, not later ones, and ticks them off", async () => {
    const today = await req(eve, "POST", "/journal", { kind: "task", title: "Share launch post", body: "Share launch post", due: { on: ymd(0), at: "18:00" } });
    const late = await req(eve, "POST", "/journal", { kind: "task", title: "Overdue", body: "Overdue", due: { on: ymd(-2) } });
    const later = await req(eve, "POST", "/journal", { kind: "goal", title: "Read Romans", body: "Read Romans", due: { on: ymd(3) } });
    expect(today.body.due).toMatchObject({ allDay: false });
    let list = (await req(eve, "GET", "/journal")).body;
    const due = list.dueToday.map((e: any) => e.id);
    expect(due).toContain(today.body.id);
    expect(due).toContain(late.body.id);
    expect(due).not.toContain(later.body.id);
    expect(due.indexOf(late.body.id)).toBeLessThan(due.indexOf(today.body.id));
    expect(list.plans.map((e: any) => e.id)).toContain(later.body.id);

    const done = await req(eve, "PUT", `/journal/${today.body.id}/done`, { done: true });
    expect(done.body.doneAt).not.toBeNull();
    list = (await req(eve, "GET", "/journal")).body;
    expect(list.dueToday.map((e: any) => e.id)).not.toContain(today.body.id);
    expect(list.plans.map((e: any) => e.id)).not.toContain(today.body.id);
    expect((await req(eve, "PUT", `/journal/${today.body.id}/done`, { done: false })).body.doneAt).toBeNull();
    // Someone else's item cannot be ticked.
    expect((await req(ada, "PUT", `/journal/${today.body.id}/done`, { done: true })).status).toBe(404);
  });

  it("keeps details and due date on an edit that leaves them out, and clears the due date with null", async () => {
    const t = await req(eve, "POST", "/journal", { kind: "task", body: "Call mum", details: { takeaway: "family" }, due: { on: ymd(1) } });
    const kept = await req(eve, "PUT", `/journal/${t.body.id}`, { kind: "task", body: "Call mum tonight" });
    expect(kept.body).toMatchObject({ body: "Call mum tonight", details: { takeaway: "family" } });
    expect(kept.body.due).not.toBeNull();
    expect((await req(eve, "PUT", `/journal/${t.body.id}`, { kind: "task", body: "Call mum tonight", due: null })).body.due).toBeNull();
  });

  it("filters the list by kind (Folders)", async () => {
    const r = (await req(eve, "GET", "/journal?kind=sermon")).body;
    expect(r.entries.length).toBeGreaterThan(0);
    expect(r.entries.every((e: any) => e.kind === "sermon")).toBe(true);
    expect((await req(eve, "GET", "/journal?kind=nonsense")).status).toBe(400);
  });
});
