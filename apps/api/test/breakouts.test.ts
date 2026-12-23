// Breakout rooms: a group call split into rooms of its own, and brought back.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { config } from "../src/config";
import { sweepCalls } from "../src/modules/calls";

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
  vi.restoreAllMocks();
  Object.assign(config.livekit, { url: "", apiKey: "", apiSecret: "" });
  await app.close();
  await closeDbs();
});

const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());

describe("breakout rooms", () => {
  const rooms = new Map<string, string[]>();
  let closed: string[] = [];
  let muted: string[] = [];
  let id: string;
  const enter = (p: P, room: number) => req(p, "POST", `/calls/${id}/breakouts/enter`, { room });
  const start = (p: P, people: [P, number][], n = 2) => req(p, "POST", `/calls/${id}/breakouts`, { rooms: n, people: people.map(([x, room]) => ({ personId: x.id, room })) });

  beforeAll(async () => {
    Object.assign(config.livekit, { url: "wss://livekit.test", apiKey: "APIkey", apiSecret: "secret-for-tests-only" });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (!url.startsWith("https://livekit.test/twirp/")) throw new Error(`unexpected fetch ${url}`);
      const body = JSON.parse(String(init?.body));
      if (url.endsWith("/ListParticipants")) return new Response(JSON.stringify({ participants: (rooms.get(body.room) ?? []).map((identity) => ({ identity })) }));
      if (url.endsWith("/GetParticipant")) return new Response(JSON.stringify({ tracks: [{ sid: "TR", source: "MICROPHONE" }] }));
      if (url.endsWith("/MutePublishedTrack")) muted.push(`${body.room}:${body.identity}`);
      if (url.endsWith("/DeleteRoom")) closed.push(body.room);
      return new Response("{}");
    });
    id = (await ok(ben, "POST", `/conversations/${cell}/calls`, { media: "video" })).call.id;
    await ok(cat, "POST", `/calls/${id}/join`);
  });

  it("are opened by a leader, for people who are in the call", async () => {
    expect(await ok(cat, "GET", `/calls/${id}/breakouts`)).toEqual({ rooms: 0, round: 0, mine: 0, people: [] });
    expect((await start(cat, [[cat, 1]])).status).toBe(403);
    expect((await req(out, "GET", `/calls/${id}/breakouts`)).status).toBe(404);
    expect((await start(ben, [[cat, 3]])).status).toBe(400);
    expect((await start(ben, [[dan, 1]])).status).toBe(400); // not in the call
    expect((await enter(cat, 1)).status).toBe(409);
    const r = await start(ben, [[cat, 1], [dan, 2]]);
    expect(r.body).toMatchObject({ rooms: 2, round: 1, mine: 0 });
    expect(r.body.people.map((p: any) => [p.fullName, p.room])).toEqual([["Ben Obi", 0], ["Cat Eno", 1]]);
    expect((await start(ben, [[cat, 1]])).status).toBe(409);
  });

  it("let members into their own room only, and leaders into any", async () => {
    expect((await req(dan, "GET", `/calls/${id}/breakouts`)).status).toBe(403);
    await ok(dan, "POST", `/calls/${id}/join`);
    expect(await ok(dan, "GET", `/calls/${id}/breakouts`)).toMatchObject({ rooms: 2, mine: 0, people: [] });
    expect((await enter(dan, 2)).status).toBe(403);
    expect((await ok(ben, "POST", `/calls/${id}/breakouts/move`, { personId: dan.id, room: 2 })).people.find((p: any) => p.personId === dan.id).room).toBe(2);
    expect((await req(cat, "POST", `/calls/${id}/breakouts/move`, { personId: cat.id, room: 2 })).status).toBe(403);
    const mine = await enter(dan, 2);
    expect(claims(mine.body.token)).toMatchObject({ sub: dan.id, video: { room: `daveup-${id}-1-2` } });
    expect(JSON.parse(claims(mine.body.token).metadata)).toEqual({ leader: false });
    expect((await enter(dan, 1)).status).toBe(403);
    expect((await enter(ben, 1)).body.room).toBe(1);
    expect((await enter(ben, 3)).status).toBe(409);
    expect(claims((await enter(dan, 0)).body.token).video.room).toBe(`daveup-${id}`);
    // Members see who shares their room, not the others.
    expect((await ok(dan, "GET", `/calls/${id}/breakouts`)).people.map((p: any) => p.fullName)).toEqual(["Dan Udo"]);
  });

  it("keep the call going while everyone is in them, and are muted one at a time", async () => {
    await ownerDb.updateTable("call_session").set({ started_at: new Date(Date.now() - 120_000) }).where("id", "=", id).execute();
    rooms.set(`daveup-${id}-1-1`, [ben.id, cat.id]);
    rooms.set(`daveup-${id}-1-2`, [dan.id]);
    expect(await sweepCalls()).toBe(0);
    expect(await ok(ben, "POST", `/calls/${id}/mute`, { room: 1 })).toEqual({ muted: 1 });
    expect(await ok(ben, "POST", `/calls/${id}/mute`)).toEqual({ muted: 0 });
    expect(muted).toEqual([`daveup-${id}-1-1:${cat.id}`]);
  });

  it("close for everyone, and open again under new names", async () => {
    expect((await req(cat, "POST", `/calls/${id}/breakouts/close`)).status).toBe(403);
    expect((await ok(ben, "POST", `/calls/${id}/breakouts/close`)).rooms).toBe(0);
    expect(closed.sort()).toEqual([`daveup-${id}-1-1`, `daveup-${id}-1-2`]);
    expect((await enter(cat, 1)).status).toBe(409);
    expect((await enter(cat, 0)).status).toBe(200);
    expect((await start(ben, [[cat, 1]])).body.round).toBe(2);
    expect(claims((await enter(cat, 1)).body.token).video.room).toBe(`daveup-${id}-2-1`);
  });

  it("end with the call", async () => {
    closed = [];
    rooms.clear();
    expect(await sweepCalls()).toBe(1);
    expect(closed.sort()).toEqual([`daveup-${id}`, `daveup-${id}-2-1`, `daveup-${id}-2-2`]);
    expect(await ownerDb.selectFrom("call_breakout").selectAll().execute()).toEqual([]);
    expect((await enter(cat, 0)).status).toBe(409);
  });

  it("are not for one-to-one calls", async () => {
    const dm = (await ok(ben, "POST", "/conversations/direct", { personId: cat.id })).id;
    id = (await ok(ben, "POST", `/conversations/${dm}/calls`, { media: "audio" })).call.id;
    expect((await start(ben, [[cat, 1]])).status).toBe(403);
    await ok(ben, "POST", `/calls/${id}/leave`);
  });
});
