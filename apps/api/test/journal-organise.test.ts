// Journal (V3): folders, tags, pinned and favourites, Recently deleted,
// versions, plans (priority, status, goals with milestones, linked tasks),
// filters, the calendar range, the weekly goal and export.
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
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email: `${name.split(" ")[0]!.toLowerCase()}@organise.test`, email_verified_at: new Date() }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}

const req = (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app
    .inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} })
    .then((r) => ({ status: r.statusCode, body: (r.headers["content-type"] ?? "").toString().includes("json") && r.body ? r.json() : r.body, headers: r.headers }));

const list = async (p: P, qs = "") => (await req(p, "GET", `/journal${qs}`)).body;
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

let ada: P, ben: P;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  ada = await person("Ada Obi");
  ben = await person("Ben Eze");
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("folders", () => {
  let work: string, launch: string, faith: string;

  it("creates folders with one level of subfolders", async () => {
    let r = await req(ada, "POST", "/journal/folders", { name: "Work", colour: "amber" });
    expect(r.status).toBe(201);
    work = r.body.folders.find((f: any) => f.name === "Work").id;
    r = await req(ada, "POST", "/journal/folders", { name: "Launch", parentId: work });
    launch = r.body.folders.find((f: any) => f.name === "Launch").id;
    expect(r.body.folders.find((f: any) => f.id === launch).parentId).toBe(work);
    expect((await req(ada, "POST", "/journal/folders", { name: "Too deep", parentId: launch })).status).toBe(400);
    faith = (await req(ada, "POST", "/journal/folders", { name: "Faith" })).body.folders.find((f: any) => f.name === "Faith").id;
    // A folder with subfolders cannot go inside another.
    expect((await req(ada, "PATCH", `/journal/folders/${work}`, { parentId: faith })).status).toBe(400);
  });

  it("keeps folders private", async () => {
    expect((await req(ben, "GET", "/journal/folders")).body.folders).toEqual([]);
    expect((await req(ben, "POST", "/journal", { body: "Mine", folderId: work })).status).toBe(400);
    expect((await req(ben, "PATCH", `/journal/folders/${work}`, { name: "Taken" })).status).toBe(404);
    expect((await req(ben, "DELETE", `/journal/folders/${work}`)).status).toBe(404);
  });

  it("files entries, counts them, filters by folder, and leaves them Unfiled when the folder goes", async () => {
    const a = (await req(ada, "POST", "/journal", { kind: "win", title: "Launched", body: "DaveUp is here", folderId: launch, tags: ["Work", "#faith", "work"] })).body;
    expect(a.folderId).toBe(launch);
    expect(a.tags).toEqual(["Work", "faith"]);
    const b = (await req(ada, "POST", "/journal", { body: "Loose thought" })).body;
    const f = (await req(ada, "GET", "/journal/folders")).body;
    expect(f.folders.find((x: any) => x.id === launch).count).toBe(1);
    expect(f.unfiled).toBe(1);
    expect(f.tags).toEqual(expect.arrayContaining([{ tag: "Work", count: 1 }, { tag: "faith", count: 1 }]));
    expect(ids((await list(ada, `?folder=${launch}`)).entries)).toEqual([a.id]);
    expect(ids((await list(ada, "?folder=unfiled")).entries)).toEqual([b.id]);
    expect(ids((await list(ada, "?tag=WORK")).entries)).toEqual([a.id]);

    await req(ada, "DELETE", `/journal/folders/${work}`);
    const after = (await req(ada, "GET", "/journal/folders")).body;
    expect(after.folders.map((x: any) => x.name)).toEqual(["Faith"]);
    expect(after.unfiled).toBe(2);
    expect((await list(ada)).entries.find((e: any) => e.id === a.id).folderId).toBeNull();
  });
});

describe("pins, favourites, search and the bin", () => {
  let e1: string, e2: string;

  it("pins, favourites and finds by words", async () => {
    e1 = (await req(ada, "POST", "/journal", { kind: "sermon", title: "Sunday", body: "Grace upon grace", details: { speaker: "Pastor Femi", scripture: "John 1:16" } })).body.id;
    e2 = (await req(ada, "POST", "/journal", { kind: "prayer", body: "100% trust, not 50_50" })).body.id;
    const p = await req(ada, "PATCH", `/journal/${e1}`, { pinned: true, favourite: true });
    expect(p.body).toMatchObject({ pinned: true, favourite: true });
    expect(ids((await list(ada, "?view=pinned")).entries)).toEqual([e1]);
    expect(ids((await list(ada, "?view=favourites")).entries)).toEqual([e1]);
    expect(ids((await list(ada, "?q=femi")).entries)).toEqual([e1]);
    expect(ids((await list(ada, `?q=${encodeURIComponent("100%")}`)).entries)).toEqual([e2]);
    // Wildcards are taken literally.
    expect(ids((await list(ada, `?q=${encodeURIComponent("%")}`)).entries)).toEqual([e2]);
    expect(ids((await list(ada, "?q=0_5")).entries)).toEqual([e2]);
    expect((await req(ben, "PATCH", `/journal/${e1}`, { pinned: false })).status).toBe(404);
  });

  it("moves to Recently deleted, out of every list, and restores", async () => {
    expect((await req(ada, "DELETE", `/journal/${e1}`)).status).toBe(200);
    expect(ids((await list(ada)).entries)).not.toContain(e1);
    expect((await list(ada, "?view=pinned")).entries).toEqual([]);
    const bin = (await list(ada, "?view=deleted")).entries;
    expect(ids(bin)).toEqual([e1]);
    expect(bin[0].deletedAt).toBeTruthy();
    expect((await req(ada, "GET", "/journal/folders")).body.deleted).toBe(1);
    // Can still open it, but not change it.
    expect((await req(ada, "GET", `/journal/${e1}`)).status).toBe(200);
    expect((await req(ada, "PATCH", `/journal/${e1}`, { favourite: false })).status).toBe(404);
    const back = await req(ada, "POST", `/journal/${e1}/restore`);
    expect(back.body).toMatchObject({ id: e1, deletedAt: null, pinned: false, favourite: true });
    expect((await req(ada, "POST", `/journal/${e1}/restore`)).status).toBe(409);
  });

  it("deletes forever only from the bin", async () => {
    expect((await req(ada, "DELETE", `/journal/${e2}/forever`)).status).toBe(409);
    await req(ada, "DELETE", `/journal/${e2}`);
    expect((await req(ada, "DELETE", `/journal/${e2}/forever`)).status).toBe(200);
    expect((await req(ada, "GET", `/journal/${e2}`)).status).toBe(404);
  });

  it("empties entries deleted more than 30 days ago", async () => {
    const old = (await req(ada, "POST", "/journal", { body: "Old draft" })).body.id;
    await ownerDb.updateTable("journal_entry").set({ deleted_at: new Date(Date.now() - 31 * 86_400_000) }).where("id", "=", old).execute();
    await list(ada);
    expect(await ownerDb.selectFrom("journal_entry").select("id").where("id", "=", old).executeTakeFirst()).toBeUndefined();
  });

  it("stops sharing an entry when it is deleted", async () => {
    const church = await ownerDb.insertInto("church").values({ name: "Grace Chapel", city: "Uyo", join_code: "ORGN0001", created_by: ben.id }).returning("id").executeTakeFirstOrThrow();
    const rel = (await ownerDb.insertInto("relationship").values({ church_id: church.id, discipler_id: ben.id, disciple_id: ada.id, status: "active", initiated_by: "disciple" }).returning("id").executeTakeFirstOrThrow()).id;
    const s = (await req(ada, "POST", "/journal", { body: "For Ben", shareWith: rel })).body.id;
    expect(ids((await req(ben, "GET", `/relationships/${rel}/journal`)).body)).toEqual([s]);
    await req(ada, "DELETE", `/journal/${s}`);
    expect((await req(ben, "GET", `/relationships/${rel}/journal`)).body).toEqual([]);
    expect((await req(ada, "POST", `/journal/${s}/restore`)).body.sharedWith).toBeNull();
  });
});

describe("versions", () => {
  it("keeps what an entry said before, names a version and restores without overwriting", async () => {
    const id = (await req(ada, "POST", "/journal", { title: "Draft", body: "First words" })).body.id;
    await req(ada, "PUT", `/journal/${id}`, { title: "Draft", body: "Second words" });
    // A change that does not touch the text makes no version.
    await req(ada, "PUT", `/journal/${id}`, { title: "Draft", body: "Second words", aboutFaith: true });
    let v = (await req(ada, "GET", `/journal/${id}/versions`)).body;
    expect(v.map((x: any) => x.body)).toEqual(["First words"]);
    expect((await req(ada, "GET", `/journal/${id}`)).body.versions).toBe(1);
    expect((await req(ada, "PUT", `/journal/${id}/versions/${v[0].id}`, { name: "Before edits" })).body.name).toBe("Before edits");
    const r = await req(ada, "POST", `/journal/${id}/versions/${v[0].id}/restore`);
    expect(r.body.body).toBe("First words");
    v = (await req(ada, "GET", `/journal/${id}/versions`)).body;
    expect(v.map((x: any) => x.body)).toEqual(["Second words", "First words"]);
    expect((await req(ben, "GET", `/journal/${id}/versions`)).status).toBe(404);
  });
});

describe("plans", () => {
  let goal: string, task: string;

  it("saves a goal with milestones and links tasks to it", async () => {
    const m = { id: crypto.randomUUID(), title: "Invite 12 people", due: "2026-12-10" };
    const g = await req(ada, "POST", "/journal", {
      kind: "goal",
      title: "Onboard my first team",
      body: "Onboard my first team",
      details: { measure: "Three milestones completed", why: "A team grows better together.", progressMethod: "milestones", milestones: [m] },
      due: { on: "2026-12-31" },
    });
    expect(g.status).toBe(201);
    goal = g.body.id;
    expect(g.body.details.milestones).toHaveLength(1);
    const t = await req(ada, "POST", "/journal", { kind: "task", title: "Invite campus leads", body: "Invite campus leads", priority: "high", parentId: goal });
    task = t.body.id;
    expect(t.body).toMatchObject({ priority: "high", doing: false, parent: { id: goal, kind: "goal", title: "Onboard my first team" } });
    const d = (await req(ada, "GET", `/journal/${goal}`)).body;
    expect(ids(d.linked)).toEqual([task]);
  });

  it("ticks milestones and moves manual progress without a new version", async () => {
    const g = (await req(ada, "GET", `/journal/${goal}`)).body.entry;
    const ms = g.details.milestones.map((m: any) => ({ ...m, doneOn: "2026-12-01" }));
    const r = await req(ada, "PATCH", `/journal/${goal}`, { milestones: ms, current: 2 });
    expect(r.body.details).toMatchObject({ measure: "Three milestones completed", current: 2, milestones: [{ doneOn: "2026-12-01" }] });
    expect((await req(ada, "GET", `/journal/${goal}/versions`)).body).toEqual([]);
    expect((await req(ada, "PATCH", `/journal/${task}`, { current: 1 })).status).toBe(400);
  });

  it("refuses links that make no sense", async () => {
    const note = (await req(ada, "POST", "/journal", { body: "Just a note" })).body.id;
    expect((await req(ada, "PATCH", `/journal/${task}`, { parentId: note })).status).toBe(400);
    expect((await req(ada, "PATCH", `/journal/${goal}`, { parentId: goal })).status).toBe(400);
    const benGoal = (await req(ben, "POST", "/journal", { kind: "goal", body: "Ben's goal" })).body.id;
    expect((await req(ada, "PATCH", `/journal/${task}`, { parentId: benGoal })).status).toBe(400);
    expect((await req(ada, "POST", "/journal", { kind: "goal", body: "Bad milestone", details: { milestones: [{ id: "x", title: "" }] } })).status).toBe(400);
  });

  it("moves a task through to do, doing and done", async () => {
    expect((await req(ada, "PATCH", `/journal/${task}`, { doing: true })).body.doing).toBe(true);
    const done = (await req(ada, "PUT", `/journal/${task}/done`, { done: true })).body;
    expect(done.doing).toBe(false);
    expect(done.doneAt).toBeTruthy();
    // Starting it again opens it.
    expect((await req(ada, "PATCH", `/journal/${task}`, { doing: true })).body.doneAt).toBeNull();
    const plans = (await req(ada, "GET", "/journal/plans")).body;
    expect(plans.map((p: any) => p.kind).sort()).toEqual(["goal", "task"]);
  });
});

describe("calendar, weekly goal and export", () => {
  it("finds entries written or due in a range, up to two months", async () => {
    const due = (await req(ada, "POST", "/journal", { kind: "task", body: "Future task", due: { on: "2027-03-15", at: "09:00" } })).body.id;
    const r = await list(ada, "?from=2027-03-01&to=2027-03-31");
    expect(ids(r.entries)).toEqual([due]);
    expect((await req(ada, "GET", "/journal?from=2027-01-01&to=2027-06-01")).status).toBe(400);
    expect((await req(ada, "GET", "/journal?from=2027-01-01")).status).toBe(400);
  });

  it("sets the weekly goal and when the week starts", async () => {
    const before = (await list(ada)).stats.week;
    expect(before).toMatchObject({ goal: 3, startsOn: 1 });
    expect(before.days).toHaveLength(7);
    expect(new Date(`${before.startOn}T12:00:00Z`).getUTCDay()).toBe(1);
    const w = (await req(ada, "PUT", "/journal/week-goal", { days: 5, startsOn: 0 })).body;
    expect(w).toMatchObject({ goal: 5, startsOn: 0 });
    expect(new Date(`${w.startOn}T12:00:00Z`).getUTCDay()).toBe(0);
    // Something written today shows in this week.
    expect(w.days.some(Boolean)).toBe(true);
    expect((await req(ada, "PUT", "/journal/week-goal", { days: 9, startsOn: 0 })).status).toBe(400);
    expect((await req(ada, "PUT", "/journal/week-goal", { days: 0, startsOn: 1 })).body.goal).toBe(0);
  });

  it("exports one entry as text or a Word document, only for its writer", async () => {
    const id = (await req(ada, "POST", "/journal", { kind: "win", title: "DaveUp is here!", body: "Growth <together>", tags: ["Work"] })).body.id;
    const t = await req(ada, "GET", `/journal/${id}/export?format=txt`);
    expect(t.status).toBe(200);
    expect(t.headers["content-disposition"]).toBe('attachment; filename="DaveUp is here.txt"');
    expect(t.body).toContain("Win: DaveUp is here!");
    expect(t.body).toContain("Tags: Work");
    const d = await req(ada, "GET", `/journal/${id}/export?format=doc`);
    expect(d.headers["content-type"]).toContain("application/msword");
    expect(d.body).toContain("Growth &lt;together&gt;");
    expect((await req(ben, "GET", `/journal/${id}/export`)).status).toBe(404);
  });
});
