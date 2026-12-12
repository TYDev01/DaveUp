// "Your Line" on Home: GET /line and GET /line/:personId, through the HTTP API
// against the daveup_test database (reset before the run). Relationships are
// inserted directly: the request and baseline flow is covered in core-flow.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender } from "../src/lib/email";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
let phoneSeq = 0;
type P = { token: string; personId: string };

async function call(token: string, url: string) {
  const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function post(token: string | null, url: string, payload: unknown) {
  const res = await app.inject({ method: "POST", url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function send(token: string, url: string, payload: unknown) {
  const res = await app.inject({ method: "PUT", url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function signIn(name: string): Promise<P> {
  const phone = `0806${String(++phoneSeq).padStart(7, "0")}`;
  await post(null, "/auth/otp/request", { phone });
  const v = await post(null, "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  await app.inject({ method: "PATCH", url: "/me", payload: { fullName: name }, headers: { authorization: `Bearer ${v.body.token}` } });
  return { token: v.body.token, personId: v.body.personId };
}

async function church(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await post(admin.token, "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  const people: Record<string, P> = {};
  for (const n of names) {
    const p = await signIn(n);
    expect((await post(p.token, "/churches/join", { code: c.body.church.joinCode, participation: "both" })).status).toBe(201);
    people[n] = p;
  }
  for (const m of (await call(admin.token, "/admin/approvals")).body.members) await post(admin.token, `/admin/members/${m.membershipId}/approve`, {});
  return { churchId: c.body.church.id as string, people };
}

async function rel(churchId: string, discipler: P, disciple: P, status: "requested" | "accepted_baseline_pending" | "active" | "paused" | "ended" = "active") {
  await ownerDb
    .insertInto("relationship")
    .values({ church_id: churchId, discipler_id: discipler.personId, disciple_id: disciple.personId, status, initiated_by: "discipler", accepted_at: status === "requested" ? null : new Date() })
    .execute();
}

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void sentCodes.set(phone, code) });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("your line (V3 Home)", () => {
  let g: Awaited<ReturnType<typeof church>>;
  let p: Record<string, P>;

  it("builds a line three generations deep", async () => {
    g = await church("Line Chapel", ["Maya", "You", "Samuel", "Priya", "Lucia", "Tomas", "Kwame", "Ruth", "Ines", "Asked", "Ended"]);
    p = g.people;
    await rel(g.churchId, p.Maya!, p.You!);
    await rel(g.churchId, p.You!, p.Samuel!);
    await rel(g.churchId, p.You!, p.Priya!, "accepted_baseline_pending");
    await rel(g.churchId, p.You!, p.Lucia!, "paused");
    await rel(g.churchId, p.Priya!, p.Tomas!);
    await rel(g.churchId, p.Priya!, p.Kwame!);
    await rel(g.churchId, p.Tomas!, p.Ruth!);
    await rel(g.churchId, p.Samuel!, p.Ines!);
    // Not part of a line: an open request and an ended relationship.
    await rel(g.churchId, p.You!, p.Asked!, "requested");
    await rel(g.churchId, p.Lucia!, p.Ended!, "ended");
  });

  it("returns your discipler, your line and the stats", async () => {
    const r = await call(p.You!.token, "/line");
    expect(r.status).toBe(200);
    expect(r.body.discipler).toMatchObject({ personId: p.Maya!.personId, fullName: "Maya", status: "active" });
    expect(r.body.line.map((x: any) => [x.fullName, x.disciples])).toEqual([
      ["Samuel", 1],
      ["Priya", 2],
      ["Lucia", 0],
    ]);
    expect(r.body.line.every((x: any) => typeof x.relationshipId === "string")).toBe(true);
    // Line 3 of 12; Samuel and Priya disciple others; Ruth is 3 levels down; 7 people in all.
    expect(r.body.stats).toEqual({ line: 3, cap: 12, reproducing: 2, generations: 3, trybe: 7, trybeMax: 1728 });
  });

  it("opens the line of someone below you, without relationship ids", async () => {
    const r = await call(p.You!.token, `/line/${p.Priya!.personId}`);
    expect(r.status).toBe(200);
    expect(r.body.person).toEqual({ personId: p.Priya!.personId, fullName: "Priya", generation: 1 });
    expect(r.body.parent).toMatchObject({ fullName: "You", isMe: true });
    expect(r.body.line.map((x: any) => [x.fullName, x.disciples, x.relationshipId])).toEqual([
      ["Kwame", 0, null],
      ["Tomas", 1, null],
    ]);
    expect(r.body.stats).toMatchObject({ line: 2, reproducing: 1, generations: 2, trybe: 3 });

    const deeper = await call(p.You!.token, `/line/${p.Tomas!.personId}`);
    expect(deeper.body.person.generation).toBe(2);
    expect(deeper.body.parent).toMatchObject({ fullName: "Priya", isMe: false });
  });

  it("does not open lines above you, beside you or outside your line", async () => {
    expect((await call(p.You!.token, `/line/${p.Maya!.personId}`)).status).toBe(404);
    expect((await call(p.You!.token, `/line/${p.Asked!.personId}`)).status).toBe(404);
    expect((await call(p.Priya!.token, `/line/${p.Samuel!.personId}`)).status).toBe(404);
    expect((await call(p.Samuel!.token, `/line/${p.Ruth!.personId}`)).status).toBe(404);
    const other = await church("Other Church", ["Outsider"]);
    expect((await call(other.people.Outsider!.token, `/line/${p.Priya!.personId}`)).status).toBe(404);
  });

  it("shows an empty line for someone new", async () => {
    const r = await call(p.Ruth!.token, "/line");
    expect(r.body.discipler.fullName).toBe("Tomas");
    expect(r.body.line).toEqual([]);
    expect(r.body.stats).toMatchObject({ line: 0, reproducing: 0, generations: 0, trybe: 0 });
  });

  it("keeps inner-ring favourites on the server", async () => {
    expect((await call(p.You!.token, "/line")).body.favorites).toBeNull();
    const ids = [p.Lucia!.personId, p.Samuel!.personId];
    const put = await send(p.You!.token, "/line/favorites", { personIds: ids });
    expect(put.status).toBe(200);
    expect(put.body.favorites).toEqual(ids);
    // Another device (same person, read again) sees the same order.
    expect((await call(p.You!.token, "/line")).body.favorites).toEqual(ids);
    // Cleared on purpose is an empty list, not "never chosen".
    expect((await send(p.You!.token, "/line/favorites", { personIds: [] })).status).toBe(200);
    expect((await call(p.You!.token, "/line")).body.favorites).toEqual([]);
    // Other people's favourites are their own.
    expect((await call(p.Priya!.token, "/line")).body.favorites).toBeNull();
  });

  it("only accepts people from your own line, at most three, each once", async () => {
    const bad = async (personIds: string[]) => (await send(p.You!.token, "/line/favorites", { personIds })).status;
    expect(await bad([p.Tomas!.personId])).toBe(400); // deeper in the line
    expect(await bad([p.Maya!.personId])).toBe(400); // your discipler
    expect(await bad([p.Asked!.personId])).toBe(400); // only requested
    expect(await bad([p.Samuel!.personId, p.Samuel!.personId])).toBe(400);
    expect(await bad([p.Samuel!.personId, p.Priya!.personId, p.Lucia!.personId, p.Tomas!.personId])).toBe(400);
    expect(await bad([p.Samuel!.personId, p.Priya!.personId, p.Lucia!.personId])).toBe(200);
  });

  it("drops favourites who leave your line", async () => {
    await ownerDb.updateTable("relationship").set({ status: "ended" }).where("discipler_id", "=", p.You!.personId).where("disciple_id", "=", p.Lucia!.personId).execute();
    expect((await call(p.You!.token, "/line")).body.favorites).toEqual([p.Samuel!.personId, p.Priya!.personId]);
    await ownerDb.updateTable("relationship").set({ status: "paused" }).where("discipler_id", "=", p.You!.personId).where("disciple_id", "=", p.Lucia!.personId).execute();
  });

  it("returns scores only for your own line, once there is a baseline", async () => {
    // No baselines in this line yet: nothing to show, and nobody else's relationships leak in.
    const r = await call(p.You!.token, "/line/scores");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({});
    expect((await call(p.Ruth!.token, "/line/scores")).body).toEqual({});
  });

  it("survives a loop in the data", async () => {
    await rel(g.churchId, p.Ruth!, p.Maya!);
    const r = await call(p.You!.token, "/line");
    expect(r.status).toBe(200);
    // Ruth now disciples Maya, who disciples You: You is cut from your own tree.
    expect(r.body.stats.trybe).toBe(8);
  });
});
