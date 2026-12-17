// The Journal with other people: sharing, projects, boards, team notes,
// comments, files, events and look-backs, through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { currentCode } from "../src/lib/checkin";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;
async function person(name: string): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email: `t${++seq}@together.test`, email_verified_at: new Date() }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}
async function org(name: string, admin: P, members: P[]) {
  const c = await ownerDb.insertInto("church").values({ name, city: "Uyo", join_code: `T${++seq}XYZ`, created_by: admin.id }).returning("id").executeTakeFirstOrThrow();
  await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: admin.id, status: "approved", participation: "both", is_admin: true }).execute();
  for (const m of members) await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: m.id, status: "approved", participation: "grow" }).execute();
  return c.id;
}
const req = async (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  let body: any = r.body;
  try { body = r.json(); } catch { /* not JSON */ }
  return { status: r.statusCode, body, headers: r.headers };
};
const kinds = async (p: P) => (await ownerDb.selectFrom("notification").select("kind").where("person_id", "=", p.id).execute()).map((n) => n.kind);

let ann: P, ben: P, cat: P, dan: P, out: P;
let grace: string, space: string;
const entry = async (p: P, title: string) => (await req(p, "POST", "/journal", { kind: "idea", title, body: "Private words" })).body.id as string;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  [ann, ben, cat, dan, out] = [await person("Ann"), await person("Ben"), await person("Cat"), await person("Dan"), await person("Out Sider")];
  grace = await org("Grace", ann, [ben, cat, dan]);
  await org("Hope", out, []);
  space = (await ownerDb.insertInto("conversation").values({ church_id: grace, kind: "cell", name: "Launch team", created_by: ann.id }).returning("id").executeTakeFirstOrThrow()).id;
  for (const p of [ann, cat]) await ownerDb.insertInto("conversation_member").values({ conversation_id: space, church_id: grace, person_id: p.id, role: "member" }).execute();
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("sharing an entry", () => {
  it("is private until shared, then gives exactly the level chosen", async () => {
    const id = await entry(ann, "Launch planning");
    expect((await req(ben, "GET", `/together/entries/${id}`)).status).toBe(404);
    expect((await req(ben, "GET", `/journal/${id}`)).status).toBe(404);
    expect((await req(ann, "POST", `/together/entries/${id}/access`, { personIds: [ben.id], level: "view" })).status).toBe(201);
    const seen = await req(ben, "GET", `/together/entries/${id}`);
    expect(seen.body).toMatchObject({ title: "Launch planning", level: "view", ownerName: "Ann" });
    expect((await req(ben, "POST", `/together/entries/${id}/comments`, { body: "Hello" })).status).toBe(403);
    expect((await req(ben, "PUT", `/together/entries/${id}`, { title: "x", body: "x", updatedAt: seen.body.updatedAt })).status).toBe(403);
    // Only the owner shares, and only within the organization.
    expect((await req(ben, "POST", `/together/entries/${id}/access`, { personIds: [cat.id], level: "view" })).status).toBe(403);
    expect((await req(ann, "POST", `/together/entries/${id}/access`, { personIds: [out.id], level: "view" })).status).toBe(400);
    expect(await kinds(ben)).toContain("together.shared");
  });

  it("asks to edit, edits with a version kept, and catches an old copy", async () => {
    const id = await entry(ann, "Plan");
    await req(ann, "POST", `/together/entries/${id}/access`, { personIds: [ben.id], level: "comment" });
    await req(ben, "POST", `/together/entries/${id}/ask-to-edit`);
    const list = (await req(ann, "GET", `/together/entries/${id}/access`)).body.access;
    expect(list[0].wantsEdit).toBe(true);
    await req(ann, "PATCH", `/together/entries/${id}/access/${list[0].id}`, { level: "edit" });
    const now = (await req(ben, "GET", `/together/entries/${id}`)).body;
    expect((await req(ben, "PUT", `/together/entries/${id}`, { title: "Plan", body: "Better words", updatedAt: now.updatedAt })).body.body).toBe("Better words");
    expect((await req(ben, "PUT", `/together/entries/${id}`, { title: "Plan", body: "Stale", updatedAt: now.updatedAt })).status).toBe(409);
    expect((await req(ann, "GET", `/journal/${id}/versions`)).body[0].body).toBe("Private words");
  });

  it("reaches a Space's members, who can leave on their own, and ends with membership or deletion", async () => {
    const id = await entry(ann, "For the team");
    await req(ann, "POST", `/together/entries/${id}/access`, { spaceIds: [space], level: "comment", post: true });
    expect((await req(cat, "GET", `/together/entries/${id}`)).status).toBe(200);
    expect((await req(dan, "GET", `/together/entries/${id}`)).status).toBe(404);
    expect((await req(cat, "GET", "/together/shared-with-me")).body.map((x: any) => x.id)).toContain(id);
    await ownerDb.updateTable("membership").set({ status: "pending" }).where("person_id", "=", cat.id).execute();
    expect((await req(cat, "GET", `/together/entries/${id}`)).status).toBe(404);
    await ownerDb.updateTable("membership").set({ status: "approved" }).where("person_id", "=", cat.id).execute();
    await req(cat, "POST", `/together/entries/${id}/leave`);
    expect((await req(cat, "GET", `/together/entries/${id}`)).status).toBe(404);

    const gone = await entry(ann, "Deleted");
    await req(ann, "POST", `/together/entries/${gone}/access`, { personIds: [ben.id], level: "view" });
    await req(ann, "DELETE", `/journal/${gone}`);
    expect((await req(ben, "GET", `/together/entries/${gone}`)).status).toBe(404);
    await req(ann, "POST", `/journal/${gone}/restore`);
    expect((await req(ben, "GET", `/together/entries/${gone}`)).status).toBe(404);
  });

  it("threads comments, mentions only members, and resolves", async () => {
    const id = await entry(ann, "Talk");
    await req(ann, "POST", `/together/entries/${id}/access`, { personIds: [dan.id], level: "comment" });
    const c = (await req(dan, "POST", `/together/entries/${id}/comments`, { body: "Can we move this?", quote: "Friday" })).body;
    await req(ann, "POST", `/together/entries/${id}/comments`, { body: "Yes", parentId: c[0].id, mentions: [dan.id, out.id] });
    expect(await kinds(dan)).toContain("together.mention");
    expect(await kinds(out)).not.toContain("together.mention");
    const done = (await req(dan, "PUT", `/together/comments/${c[0].id}/resolved`, { resolved: true })).body;
    expect(done[0].resolved).toBe(true);
    expect((await req(out, "DELETE", `/together/comments/${c[0].id}`)).status).toBe(404);
  });

  it("refuses to share with someone who blocked me", async () => {
    await req(dan, "POST", "/blocks", { personId: ben.id });
    const id = await entry(ben, "To Dan");
    expect((await req(ben, "POST", `/together/entries/${id}/access`, { personIds: [dan.id], level: "view" })).status).toBe(400);
    expect((await req(ben, "GET", "/together/people?q=")).body.people.map((p: any) => p.personId)).not.toContain(dan.id);
    await req(dan, "DELETE", `/blocks/${ben.id}`);
  });
});

describe("projects", () => {
  it("shares tasks and chosen entries with members, and nothing else", async () => {
    const p = (await req(ann, "POST", "/projects", { title: "Campus launch", org: true, template: "launch" })).body;
    expect(p.tasks.length).toBe(5);
    await req(ann, "POST", `/together/items/${p.id}/access`, { personIds: [ben.id], level: "view" });
    const [shared, kept] = [await entry(ann, "Shared"), await entry(ann, "Kept")];
    expect((await req(ben, "POST", `/projects/${p.id}/entries`, { entryIds: [shared] })).status).toBe(403);
    await req(ann, "POST", `/projects/${p.id}/entries`, { entryIds: [shared] });
    expect((await req(ben, "GET", `/together/entries/${shared}`)).body.level).toBe("view");
    expect((await req(ben, "GET", `/together/entries/${kept}`)).status).toBe(404);
    expect((await req(dan, "GET", `/projects/${p.id}`)).status).toBe(404);

    // The assignee moves their task but cannot rewrite it.
    const t = (await req(ann, "POST", `/together/items/${p.id}/tasks`, { title: "Draft post", assigneeId: ben.id, due: { on: "2030-01-02" } })).body;
    expect(t.accepted).toBe("waiting");
    expect((await req(ann, "POST", `/together/items/${p.id}/tasks`, { title: "x", assigneeId: dan.id })).status).toBe(400);
    expect((await req(ben, "POST", `/tasks/${t.id}/answer`, { accept: true })).body.accepted).toBe("accepted");
    expect((await req(ben, "PATCH", `/tasks/${t.id}`, { status: "doing" })).body.status).toBe("doing");
    expect((await req(ben, "PATCH", `/tasks/${t.id}`, { title: "Mine now" })).status).toBe(403);
    expect((await req(ben, "GET", "/tasks/mine")).body.map((x: any) => x.id)).toContain(t.id);
    // Leaving frees the task.
    await req(ben, "POST", `/together/items/${p.id}/leave`);
    expect((await req(ann, "GET", `/tasks/${t.id}`)).body.task.assignee).toBeNull();
    expect((await req(ben, "GET", `/tasks/${t.id}`)).status).toBe(404);
  });

  it("keeps a personal project to its owner", async () => {
    const p = (await req(out, "POST", "/projects", { title: "Album" })).body;
    expect((await req(out, "POST", `/together/items/${p.id}/access`, { personIds: [ann.id], level: "view" })).status).toBe(409);
  });
});

describe("vision boards", () => {
  it("orders cards, follows renamed areas, and copies without private links", async () => {
    let b = (await req(ann, "POST", "/boards", { title: "My Year", year: 2027, areas: ["Faith", "Work"] })).body;
    const goal = (await req(ann, "POST", "/journal", { kind: "goal", title: "Team", body: "Team" })).body.id;
    for (const [title, area] of [["One", "Faith"], ["Two", "Work"], ["Three", "Work"]]) b = (await req(ann, "POST", `/boards/${b.id}/cards`, { kind: "statement", title, area, goalId: goal, sensitive: title === "Two" })).body;
    const order = () => b.items.map((c: any) => c.title).join();
    b = (await req(ann, "PATCH", `/boards/${b.id}/cards/${b.items[2].id}`, { move: "earlier" })).body;
    expect(order()).toBe("One,Three,Two");
    b = (await req(ann, "PATCH", `/boards/${b.id}/cards/${b.items[0].id}`, { move: "later" })).body;
    expect(order()).toBe("Three,One,Two");
    b = (await req(ann, "PATCH", `/boards/${b.id}`, { areas: ["Career"], renamed: { Work: "Career" } })).body;
    expect(b.items.map((c: any) => c.area)).toEqual(["Career", null, "Career"]);
    const copy = (await req(ann, "POST", "/boards", { title: "Our Family", group: "family", copy: { boardId: b.id, cardIds: [b.items[0].id] } })).body;
    expect(copy.items).toHaveLength(1);
    expect(copy.items[0].goal).toBeNull();
    await req(ann, "POST", `/together/items/${copy.id}/access`, { personIds: [ben.id], level: "edit" });
    expect((await req(ben, "GET", `/boards/${copy.id}`)).body.items).toHaveLength(1);
    expect((await req(ben, "GET", `/boards/${b.id}`)).status).toBe(404);
    // Someone else's goal cannot be linked.
    expect((await req(ben, "POST", `/boards/${copy.id}/cards`, { kind: "goal", title: "x", goalId: goal })).status).toBe(400);
  });

  it("keeps the memory of an achieved dream in my own Journal", async () => {
    let b = (await req(ben, "POST", "/boards", { title: "B", areas: [] })).body;
    b = (await req(ben, "POST", `/boards/${b.id}/cards`, { kind: "statement", title: "Launch" })).body;
    b = (await req(ben, "POST", `/boards/${b.id}/cards/${b.items[0].id}/achieved`, { on: "2026-11-30", memory: { kind: "testimony", story: "God did it" } })).body;
    expect(b.items[0]).toMatchObject({ status: "achieved", achievedOn: "2026-11-30" });
    const e = (await req(ben, "GET", "/journal?tag=testimony")).body.entries;
    expect(e[0]).toMatchObject({ title: "Launch", kind: "win", sharedWith: null, others: 0 });
  });
});

describe("team notes", () => {
  it("catches two people saving the same section, and restores", async () => {
    const n = (await req(ann, "POST", "/team-notes", { title: "Sync", template: "meeting" })).body;
    expect(n.sections.map((s: any) => s.name)).toEqual(["Agenda", "Decisions", "Actions"]);
    await req(ann, "POST", `/together/items/${n.id}/access`, { personIds: [ben.id], level: "edit" });
    const s = n.sections[1];
    const url = `/team-notes/${n.id}/sections/${s.id}`;
    expect((await req(ann, "PUT", `${url}/text`, { body: "Every Thursday", revision: 1 })).body.revision).toBe(2);
    expect((await req(ben, "PUT", `${url}/text`, { body: "Every Monday", revision: 1 })).status).toBe(409);
    expect((await req(ben, "PUT", `${url}/text`, { body: "Every Friday", revision: 2 })).body.revision).toBe(3);
    const here = (await req(ben, "POST", `/team-notes/${n.id}/here`, { sectionId: s.id, editing: true })).body;
    expect(here.here).toMatchObject([{ name: "Ben", editing: true, me: true }]);
    const v = (await req(ann, "GET", `/team-notes/${n.id}/versions`)).body;
    expect(v[0].sections[0].body).toBe("Every Thursday");
    const back = (await req(ann, "POST", `/team-notes/${n.id}/versions/${v[0].id}/restore`, {})).body;
    expect(back.sections[1]).toMatchObject({ body: "Every Thursday", revision: 4 });
    // A removed section comes back from history.
    await req(ann, "DELETE", url);
    const gone = (await req(ann, "GET", `/team-notes/${n.id}/versions`)).body[0];
    expect((await req(ann, "POST", `/team-notes/${n.id}/versions/${gone.id}/restore`, {})).body.sections.map((x: any) => x.name)).toContain("Decisions");
    expect((await req(dan, "GET", `/team-notes/${n.id}`)).status).toBe(404);
  });
});

describe("materials and files", () => {
  it("opens a file only through something the person can open, never by naming it", async () => {
    const f = await ownerDb.insertInto("journal_file").values({ person_id: ann.id, name: "a.png", mime: "image/png", size_bytes: 4, storage_key: `k${seq}`, status: "ready" }).returning("id").executeTakeFirstOrThrow();
    // Ben names Ann's photo in his own entry: it stays closed.
    await req(ben, "POST", "/journal", { kind: "win", body: "x", details: { photoId: f.id } });
    expect((await req(ben, "GET", `/journal-files/${f.id}/download`)).status).toBe(404);
    expect((await req(ben, "POST", "/boards", { title: "b" })).status).toBe(201);
    const id = await entry(ann, "Session");
    expect((await req(ben, "POST", `/journal/${id}/materials`, { kind: "link", title: "t", url: "https://example.com" })).status).toBe(404);
    const m = (await req(ann, "POST", `/journal/${id}/materials`, { kind: "link", title: "Site", url: "https://example.com" })).body;
    const d = (await req(ann, "POST", `/materials/entry/${m[0].id}/notes`, { body: "Use this", seconds: 75 })).body;
    expect(d.notes[0]).toMatchObject({ body: "Use this", seconds: 75 });
    // Sharing the entry shows the material, not my notes on it.
    await req(ann, "POST", `/together/entries/${id}/access`, { personIds: [ben.id], level: "view" });
    expect((await req(ben, "GET", `/materials/entry/${m[0].id}`)).body.notes).toEqual([]);
    expect((await req(ann, "POST", `/journal/${id}/materials`, { kind: "link", title: "t", url: "javascript:alert(1)" })).status).toBe(400);
  });
});

describe("official events", () => {
  it("needs the plan, then runs joining, check-in, corrections and release times", async () => {
    const body = { name: "Leaders", kind: "conference", venue: "Main hall", startsOn: "2030-05-01", endsOn: "2030-05-02" };
    expect((await req(ben, "POST", "/events", body)).status).toBe(403);
    expect((await req(ann, "POST", "/events", body)).body.error.code).toBe("PLAN_NEEDED");
    await ownerDb.updateTable("church").set({ plan: "standard" }).where("id", "=", grace).execute();
    let e = (await req(ann, "POST", "/events", body)).body;
    await req(ann, "PATCH", `/events/${e.id}`, { approval: true, capacity: 1 });

    // Anyone with the code can ask, from outside the organization too.
    expect((await req(out, "POST", "/events/join", { code: "WRONG123" })).status).toBe(400);
    expect((await req(out, "POST", "/events/join", { code: e.manage.code.toLowerCase() })).body.status).toBe("requested");
    expect((await req(out, "GET", `/events/${e.id}`)).body.materials).toEqual([]);
    await req(ann, "PUT", `/events/${e.id}/people/${out.id}`, { accept: true });
    expect((await req(ben, "POST", "/events/join", { code: e.manage.code })).body.error.code).toBe("FULL");
    expect((await req(ben, "GET", `/events/${e.id}`)).status).toBe(404);

    e = (await req(ann, "POST", `/events/${e.id}/sessions`, { title: "Session 1", startsAt: new Date(Date.now() + 60_000).toISOString(), minutes: 45, host: "Ann", place: "in_person", venue: "Hall" })).body;
    const s = e.sessions[0].id;
    expect((await req(out, "POST", `/events/sessions/${s}/check-in`, { code: currentCode(s).code })).body.error.code).toBe("CHECKIN_CLOSED");
    await req(ann, "POST", `/events/sessions/${s}/code`, { open: true });
    expect((await req(out, "POST", `/events/sessions/${s}/check-in`, { code: "000000" })).status).toBe(400);
    const first = (await req(out, "POST", `/events/sessions/${s}/check-in`, { code: currentCode(s).code })).body.at;
    expect((await req(out, "POST", `/events/sessions/${s}/check-in`, { code: currentCode(s).code })).body.at).toBe(first);
    expect((await req(out, "GET", `/events/sessions/${s}/attendance`)).status).toBe(403);
    expect((await req(ann, "PUT", `/events/sessions/${s}/attendance`, { marks: [{ personId: out.id, present: false }] })).body.error.code).toBe("REASON");
    expect((await req(ann, "PUT", `/events/sessions/${s}/attendance`, { marks: [{ personId: out.id, present: false }], reason: "Left early" })).body[0].present).toBe(false);
    const csv = await req(ann, "GET", `/events/${e.id}/attendance.csv`);
    expect(csv.body).toContain('"Out Sider","Absent"');

    // A locked meeting lets nobody new in, and only a host may lock it.
    expect((await req(out, "POST", `/events/sessions/${s}/lock`, { locked: true })).status).toBe(403);
    expect((await req(ann, "POST", `/events/sessions/${s}/lock`, { locked: true })).body).toEqual({ locked: true });
    expect((await req(ann, "GET", `/events/${e.id}`)).body.sessions[0].locked).toBe(true);
    expect((await req(ann, "POST", `/events/sessions/${s}/lock`, { locked: false })).body).toEqual({ locked: false });

    // A material that opens later is listed but locked.
    e = (await req(ann, "POST", `/events/${e.id}/materials`, { title: "Manual", url: "https://example.com/m", release: "at", opensAt: "2030-05-01T08:00:00.000Z" })).body;
    await req(ann, "POST", `/events/${e.id}/materials`, { title: "Draft", url: "https://example.com/d", release: "draft" });
    const seen = (await req(out, "GET", `/events/${e.id}`)).body;
    expect(seen.materials.map((m: any) => [m.title, m.open])).toEqual([["Manual", false]]);
    expect(seen.manage).toBeNull();
    expect((await req(out, "GET", `/materials/event/${seen.materials[0].id}`)).status).toBe(403);
    expect((await req(out, "POST", `/events/${e.id}/materials`, { title: "Mine", url: "https://example.com/x", release: "now" })).status).toBe(403);
    // Removed people lose it all.
    await req(ann, "PUT", `/events/${e.id}/people/${out.id}`, { accept: false });
    expect((await req(out, "GET", `/events/${e.id}`)).status).toBe(404);
  });
});

describe("look-backs and reports", () => {
  it("counts the month, saves up to five highlights, and copies only what is chosen", async () => {
    const month = new Date().toISOString().slice(0, 7);
    const pr = (await req(cat, "POST", "/journal", { kind: "prayer", title: "Wisdom", body: "Lord, help" })).body;
    expect((await req(cat, "PATCH", `/journal/${pr.id}`, { prayer: "answered" })).body.details.answeredOn).toContain(month);
    await req(cat, "POST", "/journal", { kind: "win", title: "Shipped", body: "We did" });
    const l = (await req(cat, "GET", `/lookbacks/${month}`)).body;
    expect(l).toMatchObject({ wins: 1, prayers: 1, entries: 2, saved: null });
    const saved = (await req(cat, "PUT", `/lookbacks/${month}`, { highlights: l.choices.slice(0, 1), well: "Private part", next: "Rest" })).body;
    expect(saved.saved.next).toBe("Rest");
    expect((await req(cat, "GET", "/lookbacks")).body[0]).toMatchObject({ month, saved: true });
    const { entryId } = (await req(cat, "POST", `/lookbacks/${month}/copy`, { parts: ["highlights", "next"] })).body;
    const copy = (await req(cat, "GET", `/journal/${entryId}`)).body.entry.body;
    expect(copy).toContain("Rest");
    expect(copy).not.toContain("Private part");
    expect((await req(cat, "PATCH", `/journal/${pr.id}`, { prayer: "praying" })).body.details.answeredOn).toBeUndefined();
  });

  it("never tells the person reported, even when they are an administrator", async () => {
    await req(ben, "POST", "/reports", { reason: "harassment", aboutId: ann.id, targetType: "person", tellAdmins: true });
    expect(await kinds(ann)).not.toContain("admin.report");
    expect((await req(ann, "GET", "/church/reports")).body).toEqual([]);
    await req(ben, "POST", "/reports", { reason: "spam", aboutId: dan.id, targetType: "person", tellAdmins: true });
    expect(await kinds(ann)).toContain("admin.report");
    expect((await req(ann, "GET", "/church/reports")).body).toHaveLength(1);
    expect((await req(ben, "GET", "/staff/reports")).status).toBe(403);
  });
});
