// Care and community: birthdays on the profile, Celebrations, and Activity.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender } from "../src/lib/email";
import { nextOccurrence } from "../src/modules/care";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
let phoneSeq = 0;
type P = { token: string; personId: string };


async function req(token: string | null, method: string, url: string, payload?: unknown, contentType?: string) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  if (contentType) headers["content-type"] = contentType;
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers });
  const isJson = (res.headers["content-type"] ?? "").toString().includes("json");
  return { status: res.statusCode, body: isJson && res.body ? JSON.parse(res.body) : null, raw: res.rawPayload, headers: res.headers };
}

async function signIn(name: string): Promise<P> {
  const phone = `0806${String(++phoneSeq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  await req(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}

async function church(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await req(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  const people: Record<string, P> = {};
  for (const n of names) {
    const p = await signIn(n);
    expect((await req(p.token, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "both" })).status).toBe(201);
    people[n] = p;
  }
  for (const m of (await req(admin.token, "GET", "/admin/approvals")).body.members) await req(admin.token, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, people };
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

function inDays(n: number) {
  const d = new Date();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
  return { month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

describe("next birthday", () => {
  it("wraps into next year and moves 29 February in other years", () => {
    expect(nextOccurrence(1, 1, new Date("2026-12-31T10:00:00Z")).days).toBe(1);
    expect(nextOccurrence(12, 31, new Date("2026-12-31T10:00:00Z")).days).toBe(0);
    expect(nextOccurrence(2, 29, new Date("2026-02-01T00:00:00Z")).on.toISOString().slice(0, 10)).toBe("2026-02-28");
  });
});

describe("profile fields", () => {
  it("saves birthday, preferred name and title, and refuses dates that do not exist", async () => {
    const p = await signIn("Ada Obi");
    const r = await req(p.token, "PATCH", "/me", { birthday: { month: 3, day: 14 }, preferredName: "Adaeze", title: "Dr" });
    expect(r.status).toBe(200);
    expect(r.body.person).toMatchObject({ birthday: { month: 3, day: 14 }, birthdayVisible: true, preferredName: "Adaeze", title: "Dr" });
    expect((await req(p.token, "PATCH", "/me", { birthday: { month: 2, day: 30 } })).status).toBe(400);
    const c = await req(p.token, "PATCH", "/me", { birthday: null, title: "" });
    expect(c.body.person).toMatchObject({ birthday: null, title: null, preferredName: "Adaeze" });
  });
});

describe("celebrations", () => {
  it("lists shared birthdays in the current organization, soonest first, and respects hiding and blocks", async () => {
    const { admin, people } = await church("Joy House", ["Bola", "Cara", "Dan"]);
    await req(people.Bola!.token, "PATCH", "/me", { birthday: inDays(3), title: "Pastor" });
    await req(people.Cara!.token, "PATCH", "/me", { birthday: inDays(0) });
    await req(people.Dan!.token, "PATCH", "/me", { birthday: inDays(1), birthdayVisible: false });
    const other = await church("Far Away", ["Eve"]);
    await req(other.people.Eve!.token, "PATCH", "/me", { birthday: inDays(2) });

    const list = (await req(admin.token, "GET", "/celebrations")).body;
    expect(list.map((c: any) => [c.fullName, c.daysUntil])).toEqual([
      ["Cara", 0],
      ["Bola", 3],
    ]);
    expect(list[1].title).toBe("Pastor");

    await req(people.Cara!.token, "POST", "/blocks", { personId: people.Bola!.personId });
    expect((await req(people.Bola!.token, "GET", "/celebrations")).body.map((c: any) => c.fullName)).toEqual(["Bola"]);
    expect((await req(people.Bola!.token, "GET", "/celebrations")).body[0].isMe).toBe(true);
  });

  it("needs an organization", async () => {
    const p = await signIn("Lone Person");
    expect((await req(p.token, "GET", "/celebrations")).status).toBe(403);
  });
});

describe("activity", () => {
  it("shows your own events with links, and clears the unread count when seen", async () => {
    const { people } = await church("Light House", ["Femi"]);
    const a = (await req(people.Femi!.token, "GET", "/activity")).body;
    const welcome = a.items.find((i: any) => i.kind === "member.approved");
    expect(welcome).toMatchObject({ group: "organization", title: "Welcome to Light House", href: "/home", unread: true });
    expect(welcome.text).not.toMatch(/^Hi /);
    expect((await req(people.Femi!.token, "GET", "/activity/unread")).body.unread).toBe(a.unread);
    expect(a.unread).toBeGreaterThan(0);

    await req(people.Femi!.token, "POST", "/activity/seen");
    expect((await req(people.Femi!.token, "GET", "/activity/unread")).body.unread).toBe(0);
    expect((await req(people.Femi!.token, "GET", "/activity")).body.items.every((i: any) => !i.unread)).toBe(true);
  });

  it("never shows someone else's", async () => {
    const p = await signIn("Quiet One");
    expect((await req(p.token, "GET", "/activity")).body).toEqual({ items: [], unread: 0 });
  });
});
