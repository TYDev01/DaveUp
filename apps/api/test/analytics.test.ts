// Renaming organizations, "How did you know about DaveUp?", and site visits.
// End to end through the HTTP API against the daveup_test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { cleanPath } from "../src/modules/analytics";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;
const UA = { "user-agent": "Mozilla/5.0 (Macintosh) Chrome/131" };

async function person(name: string, staff = false): Promise<P> {
  const { id } = await ownerDb
    .insertInto("person")
    .values({ full_name: name, email: `a${++seq}@visits.test`, email_verified_at: new Date(), staff_role_id: staff ? staffRole() : null })
    .returning("id")
    .executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}

const req = (p: P | null, method: "GET" | "POST" | "PUT", url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, payload: payload as any, headers: { ...headers, ...(p ? { authorization: `Bearer ${p.token}` } : {}) } }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));

let admin: P, staff: P, member: P, orgId: string;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  admin = await person("Ada Obi");
  staff = await person("Sam Staff", true);
  member = await person("Ben Eze");
  const g = await req(admin, "POST", "/churches", { email: "org@daveup.test", acceptTerms: true, name: "Grace Chapel", city: "Uyo" });
  orgId = g.body.church.id;
  await req(member, "POST", "/churches/join", { code: g.body.church.joinCode });
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("renaming an organization", () => {
  it("lets its administrator rename it, and no one else", async () => {
    expect((await req(admin, "PUT", "/admin/organization/name", { name: "Grace Hub" })).body).toEqual({ name: "Grace Hub" });
    expect((await req(admin, "GET", "/me")).body.membership.churchName).toBe("Grace Hub");
    expect((await req(admin, "PUT", "/admin/organization/name", { name: "GH" })).status).toBe(400);
    expect((await req(member, "PUT", "/admin/organization/name", { name: "Mine now" })).status).toBe(403);
  });

  it("lets DaveUp staff rename any organization", async () => {
    expect((await req(admin, "PUT", `/staff/churches/${orgId}/name`, { name: "Nope" })).status).toBe(403);
    const r = await req(staff, "PUT", `/staff/churches/${orgId}/name`, { name: "Grace Network" });
    expect(r.body.name).toBe("Grace Network");
    const log = (await req(staff, "GET", `/staff/churches/${orgId}`)).body.recentActivity.map((a: any) => a.action);
    expect(log).toEqual(expect.arrayContaining(["staff.church_renamed", "church.renamed"]));
  });
});

describe("how did you know about DaveUp", () => {
  it("is saved on the organization and totalled for staff", async () => {
    expect((await req(admin, "GET", "/billing")).body.heardAbout).toBeNull();
    const b = await req(admin, "PUT", "/billing/heard-about", { source: "referral", detail: "Pastor John, 0803 000 0000" });
    expect(b.body.heardAbout).toBe("referral");
    expect((await req(admin, "PUT", "/billing/heard-about", { source: "tv" })).status).toBe(400);
    expect((await req(admin, "GET", "/staff/marketing")).status).toBe(403);
    const m = (await req(staff, "GET", "/staff/marketing")).body;
    expect(m.channels).toEqual([{ source: "referral", organizations: 1 }]);
    expect(m.details).toEqual([expect.objectContaining({ churchName: "Grace Network", source: "referral", detail: "Pastor John, 0803 000 0000" })]);
  });

  it("keeps no detail for channels that have none", async () => {
    await req(admin, "PUT", "/billing/heard-about", { source: "instagram", detail: "ignored" });
    const m = (await req(staff, "GET", "/staff/marketing")).body;
    expect(m.channels).toEqual([{ source: "instagram", organizations: 1 }]);
    expect(m.details).toEqual([]);
  });
});

describe("site visits", () => {
  it("cleans paths", () => {
    expect(cleanPath("/messages/3f2b1c4d-1111-4222-8333-444455556666?x=1#y")).toBe("/messages/:id");
    expect(cleanPath("/")).toBe("/");
    expect(cleanPath("/pricing/")).toBe("/pricing");
    expect(cleanPath("https://evil.example/")).toBeNull();
  });

  it("counts page views and unique visitors, and shows them only to staff", async () => {
    const visit = (body: object, headers = UA) => req(null, "POST", "/visits", body, headers);
    expect((await visit({ path: "/", visitorId: "visitor-aaaa", referrer: "https://www.instagram.com/p/1" })).status).toBe(204);
    await visit({ path: "/signup", visitorId: "visitor-aaaa" });
    await visit({ path: "/?utm_source=x", visitorId: "visitor-bbbb", utmSource: "WhatsApp" });
    // Bots, bad ids and staff pages are not counted.
    await visit({ path: "/", visitorId: "visitor-cccc" }, { "user-agent": "Googlebot/2.1" });
    await visit({ path: "/", visitorId: "x" });
    await visit({ path: "/staff/visits", visitorId: "visitor-aaaa" });
    // Signed in.
    await req(admin, "POST", "/visits", { path: "/home", visitorId: "visitor-dddd" }, UA);

    expect((await req(admin, "GET", "/staff/visits")).status).toBe(403);
    const v = (await req(staff, "GET", "/staff/visits?days=7")).body;
    expect(v.today).toEqual({ views: 4, visitors: 3 });
    expect(v.range).toEqual({ views: 4, visitors: 3 });
    expect(v.rangeSignedOut).toEqual({ views: 3, visitors: 2 });
    expect(v.daily).toHaveLength(7);
    expect(v.daily.at(-1)).toMatchObject({ views: 4, visitors: 3 });
    expect(v.topPages[0]).toEqual({ path: "/", views: 2, visitors: 2 });
    expect(v.topSources).toEqual(expect.arrayContaining([{ source: "instagram.com", visitors: 1 }, { source: "whatsapp", visitors: 1 }]));
  });
});
