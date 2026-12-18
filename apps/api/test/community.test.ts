// DaveUp Community (migration 0036): the rules, ideas and votes, help with
// answers and solutions, chat, hiding, reports and moderation, and What's new.
// End to end through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { shortName } from "../src/modules/community";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;

async function person(name: string, role: string | null = null): Promise<P> {
  const { id } = await ownerDb
    .insertInto("person")
    .values({ full_name: name, email: `c${++seq}@community.test`, email_verified_at: new Date(), staff_role_id: role ? staffRole(role) : null })
    .returning("id")
    .executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}
const req = (p: P, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${p.token}` } }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));
const kinds = async (p: P) => (await ownerDb.selectFrom("notification").select("kind").where("person_id", "=", p.id).execute()).map((n) => n.kind);

let ada: P, bola: P, chidi: P, agent: P, manager: P, moderator: P;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  ada = await person("Ada Okafor");
  bola = await person("Bola Adeyemi");
  chidi = await person("Chidi");
  agent = await person("Sam Support", "support_agent");
  manager = await person("Amaka Manager", "community_manager");
  moderator = await person("Femi Moderator", "moderator");
  for (const p of [ada, bola]) expect((await req(p, "POST", "/community/agree")).status).toBe(200);
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("the rules", () => {
  it("must be agreed before posting; reading needs only a sign-in", async () => {
    expect((await req(chidi, "GET", "/community/me")).body).toMatchObject({ agreed: false, canModerate: false });
    expect((await req(chidi, "GET", "/community/ideas")).status).toBe(200);
    const r = await req(chidi, "POST", "/community/chat", { body: "Hello" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("RULES");
    await req(chidi, "POST", "/community/agree");
    expect((await req(chidi, "GET", "/community/me")).body.agreed).toBe(true);
    expect((await req(moderator, "GET", "/community/me")).body).toMatchObject({ canModerate: true, canSetStatus: false, canAnswerAsStaff: true });
    expect((await req(manager, "GET", "/community/me")).body).toMatchObject({ canModerate: true, canSetStatus: true });
  });

  it("shows first names and an initial", () => {
    expect(shortName("Ada Okafor")).toBe("Ada O.");
    expect(shortName("Chidi")).toBe("Chidi");
    expect(shortName(null)).toBe("Someone");
  });
});

describe("ideas", () => {
  it("are suggested with the author's vote, voted on, commented on, and sorted", async () => {
    const a = await req(ada, "POST", "/community/ideas", { title: "Dark mode schedule", body: "Switch at night." });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ votes: 1, voted: true, mine: true, status: "under_review", author: { name: "Ada O." } });
    const b = await req(bola, "POST", "/community/ideas", { title: "Bigger text option" });
    await req(chidi, "PUT", `/community/ideas/${b.body.id}/vote`, { on: true });
    const top = (await req(chidi, "GET", "/community/ideas")).body;
    expect(top.map((i: any) => i.title)).toEqual(["Bigger text option", "Dark mode schedule"]);
    expect((await req(chidi, "GET", "/community/ideas?sort=new")).body[0].title).toBe("Bigger text option");
    expect((await req(chidi, "GET", "/community/ideas?q=dark")).body.map((i: any) => i.title)).toEqual(["Dark mode schedule"]);
    // Voting twice counts once; un-voting removes it.
    await req(chidi, "PUT", `/community/ideas/${b.body.id}/vote`, { on: true });
    expect((await req(chidi, "PUT", `/community/ideas/${b.body.id}/vote`, { on: false })).body).toMatchObject({ votes: 1, voted: false });

    const c = await req(bola, "POST", `/community/ideas/${a.body.id}/comments`, { body: "Yes please" });
    expect(c.body.commentList).toEqual([expect.objectContaining({ body: "Yes please", author: { name: "Bola A.", staff: false }, mine: true })]);
    expect((await req(ada, "GET", "/community/ideas")).body.find((i: any) => i.id === a.body.id).comments).toBe(1);
  });

  it("allows three waiting for review per person", async () => {
    await req(chidi, "POST", "/community/ideas", { title: "Idea one" });
    await req(chidi, "POST", "/community/ideas", { title: "Idea two" });
    await req(chidi, "POST", "/community/ideas", { title: "Idea three" });
    const r = await req(chidi, "POST", "/community/ideas", { title: "Idea four" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("OPEN_IDEAS");
  });

  it("get a status from staff with ideas, and the author and voters hear about it", async () => {
    const idea = (await req(ada, "GET", "/community/ideas?q=dark")).body[0];
    await req(bola, "PUT", `/community/ideas/${idea.id}/vote`, { on: true });
    expect((await req(moderator, "PUT", `/staff/community/ideas/${idea.id}/status`, { status: "planned" })).status).toBe(403);
    const r = await req(manager, "PUT", `/staff/community/ideas/${idea.id}/status`, { status: "planned", note: "Coming in January" });
    expect(r.body).toMatchObject({ status: "planned", statusNote: "Coming in January" });
    expect(await kinds(ada)).toContain("community.idea_status");
    expect(await kinds(bola)).toContain("community.idea_status");
  });
});

describe("help", () => {
  it("asks, answers, finds similar solved questions, and marks the solution", async () => {
    const q = await req(ada, "POST", "/community/questions", { title: "I cannot add a leader", body: "It says no seats left." });
    expect(q.status).toBe(201);
    const a1 = await req(bola, "POST", `/community/questions/${q.body.id}/answers`, { body: "Add seats in Plan and billing." });
    expect(a1.body.answerList[0]).toMatchObject({ author: { name: "Bola A." }, verified: false, solution: false });
    expect(await kinds(ada)).toContain("community.answer");
    // Someone else can't pick the solution; the asker can.
    const answerId = a1.body.answerList[0].id;
    expect((await req(chidi, "PUT", `/community/answers/${answerId}/solution`, { on: true })).status).toBe(403);
    const s = await req(ada, "PUT", `/community/answers/${answerId}/solution`, { on: true });
    expect(s.body).toMatchObject({ solved: true });
    expect(s.body.answerList[0].solution).toBe(true);
    // Similar solved questions for the Ask form.
    expect((await req(chidi, "GET", "/community/questions?q=leader%20seats&solved=true")).body.map((x: any) => x.title)).toEqual(["I cannot add a leader"]);
    expect((await req(chidi, "GET", "/community/questions?q=video&solved=true")).body).toEqual([]);
  });

  it("lets support answer as DaveUp, verified, and verify others' answers", async () => {
    const q = await req(bola, "POST", "/community/questions", { title: "Video is blurry on my phone" });
    expect((await req(ada, "POST", `/community/questions/${q.body.id}/answers`, { body: "Hmm", asStaff: true })).status).toBe(403);
    expect((await req(agent, "GET", "/staff/community/questions")).body.map((x: any) => x.title)).toContain("Video is blurry on my phone");
    const r = await req(agent, "POST", `/community/questions/${q.body.id}/answers`, { body: "Turn off Save data in the call mixer.", asStaff: true });
    expect(r.body.answerList[0]).toMatchObject({ author: { name: "DaveUp Support", staff: true }, verified: true });
    expect(r.body.verified).toBe(true);
    expect((await req(agent, "GET", "/staff/community/questions")).body.map((x: any) => x.title)).not.toContain("Video is blurry on my phone");

    const q2 = await req(ada, "POST", "/community/questions", { title: "How do I leave a Space?" });
    const a = await req(chidi, "POST", `/community/questions/${q2.body.id}/answers`, { body: "Open the Space, then Leave." });
    expect((await req(chidi, "PUT", `/staff/community/answers/${a.body.answerList[0].id}/verified`, { verified: true })).status).toBe(403);
    const v = await req(agent, "PUT", `/staff/community/answers/${a.body.answerList[0].id}/verified`, { verified: true });
    expect(v.body).toMatchObject({ solved: true, verified: true });
  });
});

describe("chat, hiding and deleting", () => {
  it("posts in order, slows down fast senders, hides for one person, deletes your own", async () => {
    await req(ada, "POST", "/community/chat", { body: "Good morning everyone" });
    const r = await req(bola, "POST", "/community/chat", { body: "Morning!" });
    expect(r.body.map((m: any) => m.body)).toEqual(["Good morning everyone", "Morning!"]);
    for (let i = 0; i < 3; i++) await req(chidi, "POST", "/community/chat", { body: `Hi ${i}` });
    await req(chidi, "POST", "/community/chat", { body: "Hi 3" });
    await req(chidi, "POST", "/community/chat", { body: "Hi 4" });
    expect((await req(chidi, "POST", "/community/chat", { body: "Too fast" })).status).toBe(409);

    const first = r.body[0];
    await req(bola, "POST", "/community/hide", { kind: "chat", id: first.id });
    expect((await req(bola, "GET", "/community/chat")).body.map((m: any) => m.body)).not.toContain("Good morning everyone");
    expect((await req(chidi, "GET", "/community/chat")).body.map((m: any) => m.body)).toContain("Good morning everyone");

    expect((await req(bola, "DELETE", `/community/chat/${first.id}`)).status).toBe(403);
    expect((await req(ada, "DELETE", `/community/chat/${first.id}`)).status).toBe(200);
    expect((await req(chidi, "GET", "/community/chat")).body.map((m: any) => m.body)).not.toContain("Good morning everyone");
  });
});

describe("reports and moderation", () => {
  it("shows reported words to moderators, who remove, warn or dismiss", async () => {
    const spam = (await req(chidi, "GET", "/community/chat")).body.find((m: any) => m.body === "Hi 4");
    const rep = await req(ada, "POST", "/reports", { reason: "spam", aboutId: chidi.id, targetType: "community_chat", targetId: spam.id });
    expect(rep.status).toBe(201);
    // The server fills in who wrote it; nobody reports themselves.
    await req(bola, "POST", "/reports", { reason: "spam", targetType: "community_chat", targetId: spam.id });
    expect((await req(chidi, "POST", "/reports", { reason: "spam", targetType: "community_chat", targetId: spam.id })).status).toBe(400);
    expect((await ownerDb.selectFrom("content_report").select("about_id").where("target_id", "=", spam.id).execute()).map((r) => r.about_id)).toEqual([chidi.id, chidi.id]);
    expect((await req(agent, "GET", "/staff/community/reports")).status).toBe(403);
    const list = (await req(moderator, "GET", "/staff/community/reports")).body;
    expect(list[0]).toMatchObject({ kind: "chat", text: "Hi 4", authorName: "Chidi", removed: false, reason: "Spam" });

    // Warn: removed, author told, both reports closed.
    const after = await req(moderator, "POST", `/staff/community/reports/${list[0].id}`, { action: "warn" });
    expect(after.body).toEqual([]);
    expect((await req(ada, "GET", "/community/chat")).body.map((m: any) => m.body)).not.toContain("Hi 4");
    expect(await kinds(chidi)).toContain("community.warned");
    expect((await ownerDb.selectFrom("community_member").select("warnings").where("person_id", "=", chidi.id).executeTakeFirstOrThrow()).warnings).toBe(1);

    // Dismiss keeps it.
    const idea = (await req(ada, "GET", "/community/ideas?q=bigger")).body[0];
    await req(ada, "POST", "/reports", { reason: "other", aboutId: bola.id, targetType: "community_idea", targetId: idea.id });
    const r2 = (await req(moderator, "GET", "/staff/community/reports")).body[0];
    expect(r2.link).toBe(`/community/ideas/${idea.id}`);
    await req(moderator, "POST", `/staff/community/reports/${r2.id}`, { action: "dismiss" });
    expect((await req(ada, "GET", "/community/ideas?q=bigger")).body).toHaveLength(1);
    // Removing directly, and restoring.
    await req(moderator, "PUT", `/staff/community/idea/${idea.id}/removed`, { removed: true });
    expect((await req(ada, "GET", "/community/ideas?q=bigger")).body).toHaveLength(0);
    await req(moderator, "PUT", `/staff/community/idea/${idea.id}/removed`, { removed: false });
    expect((await req(ada, "GET", "/community/ideas?q=bigger")).body).toHaveLength(1);

    const actions = (await ownerDb.selectFrom("audit_log").select("action").where("action", "like", "staff.community%").execute()).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["staff.community_warned", "staff.community_report_dismissed", "staff.community_removed", "staff.community_restored"]));
  });
});

describe("what's new", () => {
  it("is posted by staff with ideas and read by everyone", async () => {
    const body = { title: "Release 5", newItems: ["Community for everyone"], improvedItems: ["Better waiting room"], fixedItems: [] };
    expect((await req(moderator, "POST", "/staff/community/releases", body)).status).toBe(403);
    expect((await req(manager, "POST", "/staff/community/releases", { title: "Empty" })).status).toBe(400);
    const r = await req(manager, "POST", "/staff/community/releases", body);
    expect(r.status).toBe(201);
    expect((await req(ada, "GET", "/community/releases")).body).toEqual([expect.objectContaining({ title: "Release 5", newItems: ["Community for everyone"], improvedItems: ["Better waiting room"], fixedItems: [] })]);
    expect((await req(manager, "DELETE", `/staff/community/releases/${r.body.id}`)).status).toBe(200);
    expect((await req(ada, "GET", "/community/releases")).body).toEqual([]);
  });
});
