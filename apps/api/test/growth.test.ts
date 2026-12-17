// The daily growth plan through the HTTP API: who can see and change it,
// approval, group tasks, updates, live scores, reminders and personal use.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { areaDomain, growthBonus, isoDay, livePercent, addDays } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";

let app: FastifyInstance;
const codes = new Map<string, string>();
let seq = 0;
type P = { token: string; id: string };
const req = async (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
async function signIn(name: string): Promise<P> {
  const phone = `0807${String(++seq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  const p = { token: v.body.token, id: v.body.personId };
  await req(p, "PATCH", "/me", { fullName: name });
  return p;
}
let ann: P, ben: P, cee: P, solo: P, church: string;
const today = isoDay(new Date());
const kinds = async (p: P) => (await ownerDb.selectFrom("notification").select("kind").where("person_id", "=", p.id).execute()).map((n) => n.kind).filter((k) => k.startsWith("growth."));

beforeAll(async () => {
  await migrate();
  setOtpSender({ send: async (to: string, code: string) => void codes.set(to, code) } as any);
  app = await buildServer();
  [ann, ben, cee, solo] = [await signIn("Ann Lead"), await signIn("Ben Disciple"), await signIn("Cee Member"), await signIn("Solo Person")];
  const c = await req(ann, "POST", "/churches", { name: "Growth Chapel", city: "Uyo", email: "g@daveup.test", acceptTerms: true, participation: "both" });
  church = c.body.church.id;
  for (const p of [ben, cee]) await req(p, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "both" });
  for (const m of (await req(ann, "GET", "/admin/approvals")).body.members) await req(ann, "POST", `/admin/members/${m.membershipId}/approve`, {});
  await ownerDb.insertInto("relationship").values({ church_id: church, discipler_id: ann.id, disciple_id: ben.id, status: "active", initiated_by: "discipler", accepted_at: new Date() }).execute();
});
afterAll(async () => { await app.close(); await closeDbs(); });

describe("the daily growth plan", () => {
  it("keeps a disciple's idea waiting until the discipler answers", async () => {
    let v = (await req(ben, "POST", "/growth/me/items", { title: "Pray at noon", area: 4 })).body;
    const id = v.items[0].id;
    expect(v.items[0]).toMatchObject({ status: "pending", from: "self" });
    expect((await req(ben, "PUT", `/growth/items/${id}/days/${today}`, { done: true })).body.error.code).toBe("NOT_APPROVED");
    expect((await req(ben, "POST", `/growth/items/${id}/answer`, { approve: true })).status).toBe(403);
    expect((await req(cee, "POST", `/growth/items/${id}/answer`, { approve: true })).status).toBe(404);
    v = (await req(ann, "POST", `/growth/items/${id}/answer`, { approve: false, note: "Say how long" })).body;
    expect(v.items[0]).toMatchObject({ status: "changes", note: "Say how long" });
    v = (await req(ben, "PATCH", `/growth/items/${id}`, { title: "Pray ten minutes at noon", area: 4 })).body;
    expect(v.items[0]).toMatchObject({ status: "pending", note: null });
    await req(ann, "POST", `/growth/items/${id}/answer`, { approve: true });
    v = (await req(ben, "PUT", `/growth/items/${id}/days/${today}`, { done: true })).body;
    expect(v.items[0].doneToday).toBe(true);
    expect(v.streak).toBe(1);
    expect(await kinds(ann)).toEqual(["growth.idea", "growth.idea", "growth.done"]);
  });

  it("shows a plan only to the person and their discipler", async () => {
    expect((await req(ann, "GET", `/growth/${ben.id}`)).body).toMatchObject({ view: "disciple", person: { name: "Ben Disciple" } });
    expect((await req(cee, "GET", `/growth/${ben.id}`)).status).toBe(404);
    expect((await req(ben, "GET", `/growth/${ann.id}`)).status).toBe(404);
    expect((await req(cee, "POST", `/growth/${ben.id}/items`, { title: "x", area: 1 })).status).toBe(404);
    expect((await req(cee, "POST", `/growth/${ben.id}/updates`, { body: "hi" })).status).toBe(404);
  });

  it("sends tasks, group tasks and updates to disciples only", async () => {
    expect((await req(cee, "POST", "/growth/group/items", { title: "x", area: 1 })).body.error.code).toBe("NO_DISCIPLES");
    const own = (await req(ann, "POST", `/growth/${ben.id}/items`, { title: "Read one chapter", area: 3 })).body.items.at(-1);
    const g = (await req(ann, "POST", "/growth/group/items", { title: "Serve someone", area: 7 })).body;
    expect(g).toMatchObject({ view: "group", disciples: 1 });
    await req(ann, "POST", "/growth/group/updates", { body: "Keep going" });
    const v = (await req(ben, "GET", "/growth/me")).body;
    expect(v.items.map((i: any) => [i.title, i.from, i.status])).toContainEqual(["Serve someone", "group", "ok"]);
    expect(v.updates[0]).toMatchObject({ body: "Keep going", group: true });
    // A discipler's task is theirs to change.
    expect((await req(ben, "DELETE", `/growth/items/${own.id}`)).status).toBe(403);
    expect((await req(ben, "DELETE", `/growth/items/${g.items[0].id}`)).status).toBe(404);
    expect((await req(cee, "GET", "/growth/me")).body.items).toEqual([]);
    // The discipler does not do the group task themselves.
    expect((await req(ann, "PUT", `/growth/items/${g.items[0].id}/days/${today}`, { done: true })).status).toBe(404);
  });

  it("takes only today, and counts practice into live points", async () => {
    const v = (await req(ben, "GET", "/growth/me")).body;
    const item = v.items.find((i: any) => i.status === "ok").id;
    expect((await req(ben, "PUT", `/growth/items/${item}/days/${addDays(today, -5)}`, { done: true })).body.error.code).toBe("NOT_TODAY");
    for (let d = 0; d < 14; d++) await ownerDb.insertInto("growth_log").values({ item_id: item, person_id: ben.id, day: addDays(today, -d) }).onConflict((oc) => oc.doNothing()).execute();
    const after = (await req(ben, "GET", "/growth/me")).body;
    expect(after.bonus.areas[4]).toBe(4);
    expect(after.bonus.priest).toBe(4);
    expect(after.streak).toBe(14);
    expect(after.scores).toBeNull();
  });

  it("reminds at most once a day, and only a disciple of mine", async () => {
    expect((await req(ann, "POST", `/growth/${ben.id}/remind`)).body).toEqual({ ok: true });
    expect((await req(ann, "POST", `/growth/${ben.id}/remind`)).body.error.code).toBe("ALREADY_REMINDED");
    expect((await req(ann, "POST", `/growth/${cee.id}/remind`)).status).toBe(404);
  });

  it("closes to the discipler, and stops waiting, when the discipleship ends", async () => {
    await req(ben, "POST", "/growth/me/items", { title: "New idea", area: 2 });
    await ownerDb.updateTable("relationship").set({ status: "ended" }).where("disciple_id", "=", ben.id).execute();
    expect((await req(ann, "GET", `/growth/${ben.id}`)).status).toBe(404);
    const v = (await req(ben, "GET", "/growth/me")).body;
    expect(v.items.map((i: any) => i.title)).toEqual(["Pray ten minutes at noon", "Read one chapter", "New idea"]);
    expect(v.items.every((i: any) => i.status === "ok")).toBe(true);
    expect(v.updates).toEqual([]);
  });

  it("works in personal use, with nobody to approve", async () => {
    const v = (await req(solo, "POST", "/growth/me/items", { title: "Walk and pray", area: 4 })).body;
    expect(v).toMatchObject({ discipler: null, items: [{ status: "ok" }] });
    expect((await req(solo, "PUT", `/growth/items/${v.items[0].id}/days/${today}`, { done: true })).body.items[0].doneToday).toBe(true);
    expect((await req(solo, "GET", "/growth/group")).status).toBe(404);
    expect((await req(ben, "PATCH", `/growth/items/${v.items[0].id}`, { title: "x", area: 1 })).status).toBe(404);
  });
});

describe("live points", () => {
  it("averages an area, caps each side, and never passes 100 percent", () => {
    expect(growthBonus([{ area: 4, rate: 1 }, { area: 4, rate: 0 }]).areas[4]).toBe(2);
    expect(growthBonus([{ area: 4, rate: 9 }]).priest).toBe(4);
    expect(areaDomain(11)).toBe("king");
    expect(livePercent(98, 40)).toBe(100);
  });
});
