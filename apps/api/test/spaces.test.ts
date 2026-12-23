// Spaces: General, departments, cells, channels and topics; what people do
// with messages; sending later; meetings, check-ins, presence, celebrations.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { currentCode } from "../src/lib/checkin";
import { config } from "../src/config";
import { sendDue } from "../src/modules/outbox";
import { remindMeetings } from "../src/modules/space-meetings";
import { greetToday } from "../src/modules/celebrations";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;
async function person(name: string): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email: `s${++seq}@spaces.test`, email_verified_at: new Date() }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}
async function org(name: string, admin: P, members: P[]) {
  const c = await ownerDb.insertInto("church").values({ name, city: "Uyo", join_code: `S${++seq}XYZ`, created_by: admin.id, plan: "pro" }).returning("id").executeTakeFirstOrThrow();
  await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: admin.id, status: "approved", participation: "both", is_admin: true }).execute();
  for (const m of members) await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: m.id, status: "approved", participation: "grow" }).execute();
  return c.id;
}
const req = async (p: P, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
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
const say = (p: P, id: string, body: string, more: object = {}) => ok(p, "POST", `/conversations/${id}/messages`, { body, ...more });
const list = (p: P) => ok(p, "GET", "/conversations") as Promise<any[]>;
const texts = async (p: P, id: string) => ((await ok(p, "GET", `/conversations/${id}/messages`)).messages as any[]).filter((m) => m.kind !== "system").map((m) => m.body);
const told = async (p: P, kind: string) => (await ownerDb.selectFrom("notification").select("data").where("person_id", "=", p.id).where("kind", "=", kind).execute()).map((n) => n.data as any);
const soon = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

let ann: P, ben: P, cat: P, dan: P, out: P;
let general: string, cell: string, choir: string;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  [ann, ben, cat, dan, out] = [await person("Ann Ade"), await person("Ben Obi"), await person("Cat Eno"), await person("Dan Udo"), await person("Out Sider")];
  await org("Grace", ann, [ben, cat, dan]);
  await org("Hope", out, []);
  general = (await list(ben)).find((c) => c.kind === "general")!.id;
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("spaces", () => {
  it("puts every approved member in General, led by administrators", async () => {
    const g = await ok(ann, "GET", `/spaces/${general}`);
    expect(g.members.map((m: any) => [m.fullName, m.role])).toEqual([["Ann Ade", "leader"], ["Ben Obi", "member"], ["Cat Eno", "member"], ["Dan Udo", "member"]]);
    expect((await req(out, "GET", `/spaces/${general}`)).status).toBe(404);
    expect((await req(ben, "PATCH", `/spaces/${general}`, { adminsOnly: true })).status).toBe(403);
  });

  it("lets leaders and administrators create; others cannot", async () => {
    expect((await req(ben, "POST", "/spaces", { kind: "cell", name: "Launch" })).status).toBe(403);
    cell = (await ok(ann, "POST", "/spaces", { kind: "cell", name: "Launch team", visibility: "org" })).id;
    choir = (await ok(ann, "POST", "/spaces", { kind: "dept", name: "Choir", headId: ben.id })).id;
    expect((await req(ben, "POST", "/spaces", { kind: "dept", name: "Media" })).status).toBe(403);
    expect(await ok(ben, "GET", "/spaces/can")).toEqual({ lead: true, admin: false });
    expect((await req(ann, "POST", "/spaces", { kind: "dept", name: "choir" })).status).toBe(409);
  });

  it("joins open cells at once, and departments after a leader agrees", async () => {
    const browse = await ok(cat, "GET", "/spaces/browse");
    expect(browse.map((b: any) => [b.name, b.join])).toEqual([["Choir", "ask"], ["Launch team", "open"]]);
    expect(await ok(cat, "POST", `/spaces/${cell}/join`)).toEqual({ status: "joined" });
    expect(await ok(cat, "POST", `/spaces/${choir}/join`)).toEqual({ status: "waiting" });
    expect(await ok(cat, "POST", `/spaces/${choir}/join`)).toEqual({ status: "waiting" });
    expect(await told(ben, "space.request")).toHaveLength(1);
    const asked = (await ok(ben, "GET", "/activity")).items.find((i: any) => i.kind === "space.request");
    expect(asked.request).toEqual({ spaceId: choir, personId: cat.id });
    expect((await req(cat, "POST", `/spaces/${choir}/requests/${cat.id}`, { approve: true })).status).toBe(404);
    await ok(ben, "POST", `/spaces/${choir}/requests/${cat.id}`, { approve: true });
    expect((await req(ann, "POST", `/spaces/${choir}/requests/${cat.id}`, { approve: true })).status).toBe(409);
    expect((await told(cat, "space.decision"))[0].approved).toBe(true);
    expect((await ok(ben, "GET", "/activity")).items.find((i: any) => i.kind === "space.request").request).toBeNull();
    expect((await list(cat)).some((c) => c.id === choir)).toBe(true);
  });

  it("joins by code, inside the same organization only", async () => {
    const { code } = await ok(ben, "GET", `/spaces/${choir}`);
    expect((await ok(cat, "GET", `/spaces/${choir}`)).code).toBeNull();
    expect((await req(out, "POST", "/spaces/join-code", { code })).status).toBe(404);
    expect((await ok(dan, "POST", "/spaces/join-code", { code: code.toLowerCase() })).id).toBe(choir);
    // Leaders manage who is in a department.
    expect((await req(dan, "DELETE", `/spaces/${choir}/people/${dan.id}`)).status).toBe(403);
    await ok(ben, "DELETE", `/spaces/${choir}/people/${dan.id}`);
    expect((await list(dan)).some((c) => c.id === choir)).toBe(false);
  });

  it("keeps channels and topics to the people who are in them", async () => {
    const open = await ok(ben, "POST", `/spaces/${choir}/channels`, { name: "Sunday Songs", topics: true });
    expect(open.name).toBe("sunday-songs");
    const closed = await ok(ben, "POST", `/spaces/${choir}/channels`, { name: "leads", everyone: false });
    expect((await list(cat)).map((c) => c.title)).toContain("sunday-songs");
    expect((await list(cat)).map((c) => c.title)).not.toContain("leads");
    expect((await req(cat, "GET", `/conversations/${closed.id}/messages`)).status).toBe(404);
    expect((await req(cat, "POST", `/channels/${closed.id}/join`)).status).toBeGreaterThanOrEqual(400);
    const topic = await ok(cat, "POST", `/channels/${open.id}/topics`, { name: "Keys", emoji: "📌" });
    await say(ben, topic.id, "G major");
    expect(await texts(cat, topic.id)).toEqual(["G major"]);
    expect((await req(dan, "GET", `/conversations/${topic.id}/messages`)).status).toBe(404);
    expect((await ok(cat, "GET", `/channels/${open.id}`)).topics[0]).toMatchObject({ name: "Keys", unread: 1 });
    expect((await req(cat, "DELETE", `/channels/${open.id}`)).status).toBe(403);
  });

  it("follows the space's rules", async () => {
    await ok(ann, "PATCH", `/spaces/${general}`, { adminsOnly: true, reactions: false });
    expect((await req(ben, "POST", `/conversations/${general}/messages`, { body: "Hi" })).status).toBe(403);
    const m = await say(ann, general, "Welcome");
    expect((await req(ben, "PUT", `/messages/${m.id}/reactions`, { emoji: "👍" })).status).toBe(403);
    await say(ben, general, "Thank you", { threadId: m.id });
    await ok(ann, "PATCH", `/spaces/${general}`, { adminsOnly: false, reactions: true });
  });

  it("keeps each person's list to themselves", async () => {
    expect((await ok(cat, "PUT", `/conversations/${cell}/mine`, { pinned: true, favourite: true, muteHours: 8 }))).toMatchObject({ pinned: true, favourite: true, muted: true });
    expect((await list(ann)).find((c) => c.id === cell)).toMatchObject({ pinned: false, favourite: false, muted: false });
    const before = (await ok(cat, "GET", "/conversations/unread")).total;
    await say(ann, cell, "Muted words");
    expect((await ok(cat, "GET", "/conversations/unread")).total).toBe(before);
    await ok(cat, "PUT", `/conversations/${cell}/mine`, { muteHours: 0 });
    expect((await ok(cat, "GET", "/conversations/unread")).total).toBe(before + 1);
    expect((await req(cat, "PUT", `/conversations/${general}/mine`, { shelf: "archived" })).status).toBe(400);
  });

  it("archives a cell with everything in it, and reopens it", async () => {
    await ok(ann, "POST", `/spaces/${cell}/archive`);
    expect((await req(cat, "POST", `/conversations/${cell}/messages`, { body: "Hi" })).status).toBe(403);
    await ok(ann, "POST", `/spaces/${cell}/restore`);
    await say(cat, cell, "Back");
  });
});

describe("messages", () => {
  it("reacts, answers in threads, pins and saves", async () => {
    const m = await say(ann, cell, "Who is coming?");
    expect((await ok(cat, "PUT", `/messages/${m.id}/reactions`, { emoji: "🎉" })).reactions).toEqual([{ emoji: "🎉", count: 1, mine: true }]);
    expect((await ok(cat, "PUT", `/messages/${m.id}/reactions`, { emoji: "🎉" })).reactions).toEqual([]);
    await say(cat, cell, "Me", { threadId: m.id });
    expect(await texts(ann, cell)).not.toContain("Me");
    const t = await ok(ann, "GET", `/messages/${m.id}/thread`);
    expect([t.message.thread.count, t.replies[0].body]).toEqual([1, "Me"]);
    expect((await told(ann, "space.thread")).at(-1)).toMatchObject({ messageId: m.id });
    expect((await req(cat, "POST", `/messages/${m.id}/pin`)).status).toBe(403);
    await ok(ann, "POST", `/messages/${m.id}/pin`);
    expect(await ok(cat, "GET", `/conversations/${cell}/pins`)).toHaveLength(1);
    expect(await ok(cat, "POST", `/messages/${m.id}/save`)).toEqual({ saved: true });
    expect((await ok(cat, "GET", "/messages/saved")).map((s: any) => s.text)).toEqual(["Who is coming?"]);
    expect(await ok(ann, "GET", "/messages/saved")).toEqual([]);
    expect((await req(dan, "GET", `/messages/${m.id}/thread`)).status).toBe(404);
  });

  it("tells people who are named, but only those in the conversation", async () => {
    const n = (await told(cat, "space.mention")).length;
    const m = await say(ann, cell, "Thanks @Cat Eno and @Dan Udo", { mentions: [cat.id, dan.id] });
    expect(m.mentions.map((x: any) => x.name)).toEqual(["Cat Eno"]);
    expect(await told(cat, "space.mention")).toHaveLength(n + 1);
    expect(await told(dan, "space.mention")).toHaveLength(0);
    expect((await list(cat)).find((c) => c.id === cell).mentioned).toBe(true);
    await ok(cat, "PATCH", "/me/chat-prefs", { mentions: false });
    await say(ann, cell, "Again @Cat Eno", { mentions: [cat.id] });
    expect(await told(cat, "space.mention")).toHaveLength(n + 1);
    await ok(cat, "PATCH", "/me/chat-prefs", { mentions: true });
  });

  it("replies privately only to the writer, and only about what both can see", async () => {
    const m = await say(cat, cell, "I need a ride");
    const withCat = (await ok(ann, "POST", "/conversations/direct", { personId: cat.id })).id;
    expect((await say(ann, withCat, "I can help", { replyTo: m.id })).reply).toMatchObject({ name: "Cat", text: "I need a ride", source: "Launch team" });
    const withBen = (await ok(ann, "POST", "/conversations/direct", { personId: ben.id })).id;
    expect((await req(ann, "POST", `/conversations/${withBen}/messages`, { body: "See", replyTo: m.id })).status).toBe(400);
    expect((await req(ben, "POST", `/conversations/${withBen}/messages`, { body: "See", replyTo: m.id })).status).toBe(404);
  });

  it("shows ticks, unless receipts are off", async () => {
    const id = (await ok(ann, "POST", "/conversations/direct", { personId: dan.id })).id;
    const m = await say(ann, id, "Hello");
    const status = async () => (await ok(ann, "GET", `/messages/${m.id}`)).status;
    expect(await status()).toBe("sent");
    await ok(dan, "GET", "/conversations/unread");
    expect(await status()).toBe("delivered");
    await ok(dan, "PATCH", "/me/chat-prefs", { receipts: false });
    await ok(dan, "POST", `/conversations/${id}/read`, { seq: m.seq });
    expect(await status()).toBe("delivered");
    expect((await ok(ann, "GET", `/messages/${m.id}/details`)).read).toEqual([]);
    await ok(dan, "PATCH", "/me/chat-prefs", { receipts: true });
    expect(await status()).toBe("read");
  });

  it("searches only your own conversations", async () => {
    expect((await ok(cat, "GET", "/spaces/search?q=ride")).messages).toHaveLength(1);
    expect((await ok(dan, "GET", "/spaces/search?q=ride")).messages).toHaveLength(0);
  });
});

describe("one message to many", () => {
  it("posts to spaces and writes to people by their own names", async () => {
    await ok(ann, "PUT", `/people/${cat.id}/names`, { title: "Sis.", name: "Cathy" });
    expect((await req(dan, "PUT", `/people/${cat.id}/names`, { title: "", name: "X" })).status).toBe(403);
    const r = await ok(ann, "POST", "/broadcast", { body: "Hello {title_name}", spaceIds: [general], peopleIds: [cat.id, dan.id] });
    expect(r).toMatchObject({ posted: 1, sent: 2 });
    expect((await texts(dan, general)).at(-1)).toBe("Hello everyone");
    const direct = (await ok(cat, "POST", "/conversations/direct", { personId: ann.id })).id;
    expect((await texts(cat, direct)).at(-1)).toBe("Hello Sis. Cathy");
  });

  it("messages the members of a space one by one, for its leaders only", async () => {
    const body = { body: "Practice moved", members: [{ spaceId: choir, personIds: [cat.id, dan.id] }] };
    expect((await req(cat, "POST", "/broadcast", body)).status).toBe(403);
    // Dan is not in the choir, so only Cat gets it.
    expect(await ok(ben, "POST", "/broadcast", body)).toMatchObject({ sent: 1 });
  });

  it("makes one group chat when asked", async () => {
    const { groupId } = await ok(ben, "POST", "/broadcast", { body: "Lunch?", peopleIds: [cat.id, dan.id], group: true });
    expect((await list(dan)).find((c) => c.id === groupId)).toMatchObject({ kind: "group", memberCount: 3 });
    expect((await req(ann, "GET", `/conversations/${groupId}`)).status).toBe(404);
    await ok(dan, "POST", `/conversations/${groupId}/leave`);
    expect((await list(dan)).some((c) => c.id === groupId)).toBe(false);
  });

  it("sends later, once, as things stand then", async () => {
    expect((await req(ben, "POST", "/scheduled", { sendAt: soon(-5), message: { body: "Late", spaceIds: [choir] } })).status).toBe(400);
    const a = await ok(ben, "POST", "/scheduled", { sendAt: soon(60), message: { body: "Later words", spaceIds: [choir] } });
    const b = await ok(cat, "POST", "/scheduled", { sendAt: soon(60), message: { body: "From Cat", spaceIds: [choir] } });
    expect(a.label).toBe("Choir");
    expect((await req(cat, "DELETE", `/scheduled/${a.id}`)).status).toBe(404);
    expect(await sendDue()).toEqual({ sent: 0, failed: 0 });
    // Cat loses the right to post before it goes out.
    await ok(ben, "PATCH", `/spaces/${choir}`, { adminsOnly: true });
    const at = new Date(Date.now() + 61 * 60_000);
    const both = await Promise.all([sendDue(at), sendDue(at)]);
    expect(both[0].sent + both[1].sent).toBe(1);
    expect((await texts(cat, choir)).filter((t) => t === "Later words")).toHaveLength(1);
    expect((await ok(cat, "GET", "/scheduled"))[0]).toMatchObject({ id: b.id, error: expect.stringContaining("Only admins") });
    expect(await told(cat, "space.unsent")).toHaveLength(1);
    await ok(ben, "PATCH", `/spaces/${choir}`, { adminsOnly: false });
    await ok(cat, "POST", `/scheduled/${b.id}/send`);
    expect(await ok(cat, "GET", "/scheduled")).toEqual([]);
  });
});

describe("meetings", () => {
  let id: string;
  it("is scheduled by leaders, and answered by members", async () => {
    expect((await req(cat, "POST", "/space-meetings", { spaceId: choir, title: "Prep", startsAt: soon(60), minutes: 30 })).status).toBe(403);
    id = (await ok(ben, "POST", "/space-meetings", { spaceId: choir, title: "Prep", startsAt: soon(60), minutes: 30 })).id;
    expect(await told(cat, "space.meeting")).toHaveLength(1);
    expect((await req(dan, "GET", `/space-meetings/${id}`)).status).toBe(404);
    expect((await req(cat, "GET", `/space-meetings/${id}/invitations`)).status).toBe(403);
    await ok(cat, "GET", `/space-meetings/${id}`);
    const state = async () => (await ok(ben, "GET", `/space-meetings/${id}/invitations`)).people.find((p: any) => p.personId === cat.id).state;
    expect(await state()).toBe("seen");
    await ok(cat, "PUT", `/space-meetings/${id}/answer`, { answer: "maybe" });
    expect(await state()).toBe("maybe");
    expect((await ok(cat, "GET", "/space-meetings")).upcoming.map((m: any) => m.title)).toEqual(["Prep"]);
  });

  it("has an agenda that can be shared in the chat", async () => {
    expect((await req(cat, "PUT", `/space-meetings/${id}/agenda`, { items: [] })).status).toBe(403);
    expect((await req(ben, "PUT", `/space-meetings/${id}/agenda`, { items: [{ title: "Songs", minutes: 10, personId: dan.id }] })).status).toBe(400);
    const m = await ok(ben, "PUT", `/space-meetings/${id}/agenda`, { items: [{ title: "Songs", minutes: 10, personId: cat.id }] });
    expect(m.agenda[0].personName).toBe("Cat Eno");
    await ok(ben, "POST", `/space-meetings/${id}/agenda/share`);
    expect((await ok(cat, "GET", `/conversations/${choir}/messages`)).messages.at(-1).card).toEqual({ type: "agenda", id });
  });

  it("nudges once, then reminds 10 minutes before", async () => {
    expect((await ok(ben, "POST", `/space-meetings/${id}/nudge`)).told).toBeGreaterThanOrEqual(1);
    expect((await req(ben, "POST", `/space-meetings/${id}/nudge`)).status).toBe(409);
    expect(await remindMeetings()).toBe(0);
    await ok(cat, "PATCH", "/me/chat-prefs", { meetings: false });
    expect(await remindMeetings(new Date(Date.now() + 45 * 60_000))).toBe(0);
    await remindMeetings(new Date(Date.now() + 51 * 60_000));
    expect(await told(ben, "space.meeting_soon")).toHaveLength(1);
    expect(await told(cat, "space.meeting_soon")).toHaveLength(0);
    expect(await remindMeetings(new Date(Date.now() + 52 * 60_000))).toBe(0);
  });

  it("checks people in with the changing code, when it is time", async () => {
    expect((await req(cat, "POST", `/space-meetings/${id}/check-in`, { code: currentCode(id).code })).status).toBe(409);
    await ownerDb.updateTable("space_meeting").set({ starts_at: new Date() }).where("id", "=", id).execute();
    expect((await req(cat, "GET", `/space-meetings/${id}/code`)).status).toBe(403);
    const { code } = await ok(ben, "GET", `/space-meetings/${id}/code`);
    expect((await req(cat, "POST", `/space-meetings/${id}/check-in`, { code: code === "000000" ? "111111" : "000000" })).status).toBe(400);
    expect(await ok(cat, "POST", `/space-meetings/${id}/check-in`, { code })).toMatchObject({ present: true, presentCount: 1 });
  });

  it("can be cancelled by those who run it", async () => {
    expect((await req(cat, "POST", `/space-meetings/${id}/cancel`)).status).toBe(403);
    await ok(ben, "POST", `/space-meetings/${id}/cancel`);
    expect((await ok(cat, "GET", "/space-meetings")).upcoming).toEqual([]);
  });
});

describe("check-ins", () => {
  it("keeps answers for leaders only", async () => {
    const ask = { question: "How are you, {preferred_name}?", options: [{ text: "Well" }, { text: "Please call", flag: true }] };
    expect((await req(cat, "POST", `/conversations/${choir}/questions`, ask)).status).toBe(403);
    const q = await ok(ben, "POST", `/conversations/${choir}/questions`, ask);
    expect((await ok(cat, "GET", `/questions/${q.id}`)).question).toBe("How are you, Cathy?");
    expect((await req(dan, "GET", `/questions/${q.id}`)).status).toBe(404);
    const mine = await ok(cat, "PUT", `/questions/${q.id}/answer`, { choice: 1, note: "Tonight" });
    expect(mine).toMatchObject({ mine: { choice: 1, note: "Tonight" }, answered: null, flagged: null });
    expect((await req(cat, "GET", `/questions/${q.id}/results`)).status).toBe(403);
    const r = await ok(ben, "GET", `/questions/${q.id}/results`);
    expect([r.answers[0].note, r.flagged]).toEqual(["Tonight", 1]);
    expect(r.waiting.map((w: any) => w.fullName)).toEqual(["Ann Ade"]);
    expect(JSON.stringify(await ok(cat, "GET", `/conversations/${choir}/messages`))).not.toContain("Tonight");
    await ok(ben, "POST", `/questions/${q.id}/close`);
    expect((await req(cat, "PUT", `/questions/${q.id}/answer`, { choice: 0 })).status).toBe(409);
  });
});

describe("presence", () => {
  it("shows who is here, both ways or not at all", async () => {
    await ownerDb.insertInto("person_presence").values([{ person_id: ben.id, state: "online" }, { person_id: cat.id, state: "away" }, { person_id: out.id, state: "online" }]).onConflict((c) => c.column("person_id").doUpdateSet({ seen_at: new Date() })).execute();
    expect(Object.keys(await ok(ann, "GET", "/presence")).sort()).toEqual([ben.id, cat.id].sort());
    await ok(ben, "PATCH", "/me/chat-prefs", { online: false });
    expect(Object.keys(await ok(ann, "GET", "/presence"))).toEqual([cat.id]);
    expect(await ok(ben, "GET", "/presence")).toEqual({});
    await ownerDb.updateTable("person_presence").set({ seen_at: new Date(Date.now() - 300_000) }).where("person_id", "=", cat.id).execute();
    expect((await ok(ann, "GET", "/presence"))[cat.id].state).toBe("offline");
  });
});

describe("celebrations", () => {
  const local = new Date().toLocaleDateString("en-CA", { timeZone: config.timeZone });
  const [, mm, dd] = local.split("-").map(Number) as [number, number, number];
  it("lists birthdays and anniversaries people share", async () => {
    await ok(cat, "PATCH", "/me", { birthday: { month: mm, day: dd }, birthdayVisible: true, weddingOn: `2015-${local.slice(5) === "02-29" ? "02-28" : local.slice(5)}` });
    await ok(dan, "PATCH", "/me", { birthday: { month: mm, day: dd }, birthdayVisible: false });
    const l = await ok(ben, "GET", "/celebrations");
    expect(l.map((c: any) => [c.fullName, c.kind])).toEqual([["Cat Eno", "birthday"], ["Cat Eno", "anniversary"]]);
    expect(l[0].state).toBeNull();
    expect(l[1].years).toBeGreaterThan(5);
  });

  it("greets automatically once, and tells administrators about the rest", async () => {
    expect((await req(ben, "PUT", "/celebrations/settings", {})).status).toBe(403);
    const s = await ok(ann, "GET", "/celebrations/settings");
    await ok(ann, "PUT", "/celebrations/settings", { ...s, birthdays: true, general: true, hour: 0, birthdayText: "Happy birthday, {title_name}!" });
    const both = await Promise.all([greetToday(), greetToday()]);
    expect(both[0].greeted + both[1].greeted).toBe(1);
    expect(both[0].told + both[1].told).toBe(1);
    const direct = (await ok(cat, "POST", "/conversations/direct", { personId: ann.id })).id;
    expect((await texts(cat, direct)).filter((t) => t.startsWith("Happy birthday"))).toEqual(["Happy birthday, Sis. Cathy!"]);
    expect((await texts(dan, general)).at(-1)).toBe("🎂 Happy birthday to Sis. Cathy!");
    expect((await ok(ann, "GET", "/celebrations")).map((c: any) => c.state)).toEqual(["sent", null]);
    await ok(ann, "POST", "/celebrations/greet", { personId: cat.id, kind: "anniversary", action: "send", text: "Happy {years}!" });
    expect((await texts(cat, direct)).at(-1)).toMatch(/^Happy \d+!$/);
  });

  it("lets a member greet, but not schedule or skip", async () => {
    expect((await req(ben, "POST", "/celebrations/greet", { personId: cat.id, kind: "birthday", action: "skip" })).status).toBe(403);
    await ok(ben, "POST", "/celebrations/greet", { personId: cat.id, kind: "birthday", action: "send", text: "Enjoy your day" });
    expect((await req(ben, "POST", "/celebrations/greet", { personId: dan.id, kind: "birthday", action: "send", text: "Hi" })).status).toBe(404);
  });

  it("schedules a greeting for the morning, and puts it back", async () => {
    const d = new Date(Date.now() + 10 * 86_400_000);
    await ok(ben, "PATCH", "/me", { birthday: { month: d.getUTCMonth() + 1, day: d.getUTCDate() } });
    await ok(ann, "POST", "/celebrations/greet", { personId: ben.id, kind: "birthday", action: "schedule", text: "Happy day, {first_name}" });
    expect(await ok(ann, "GET", "/scheduled")).toHaveLength(1);
    await ok(ann, "POST", "/celebrations/greet", { personId: ben.id, kind: "birthday", action: "skip" });
    expect(await ok(ann, "GET", "/scheduled")).toHaveLength(0);
    const state = async () => (await ok(ann, "GET", "/celebrations")).find((c: any) => c.personId === ben.id).state;
    expect(await state()).toBe("skipped");
    await ok(ann, "POST", "/celebrations/greet", { personId: ben.id, kind: "birthday", action: "include" });
    expect(await state()).toBe("automatic");
  });
});

describe("a person's profile", () => {
  it("shows shared spaces and files, and how leaders address them", async () => {
    const mine = await ok(ann, "GET", `/people/${cat.id}/profile`);
    expect(mine.shared.map((c: any) => c.id)).toContain(general);
    expect(mine.chatId).toBeTruthy();
    expect(mine.called.title).toBe("Sis.");
    expect((await ok(dan, "GET", `/people/${cat.id}/profile`)).called).toBeNull();
    expect((await ok(cat, "GET", `/people/${cat.id}/profile`)).waitingFor).toEqual([]);
  });
  it("is hidden from other organizations and from people they blocked", async () => {
    expect((await req(out, "GET", `/people/${cat.id}/profile`)).status).not.toBe(200);
    await ok(cat, "POST", "/blocks", { personId: dan.id });
    expect((await req(dan, "GET", `/people/${cat.id}/profile`)).status).toBe(404);
    expect((await ok(cat, "GET", `/people/${dan.id}/profile`)).blockedByMe).toBe(true);
    await ok(cat, "DELETE", `/blocks/${dan.id}`);
  });
});
