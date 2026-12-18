// DaveUp staff roles and permissions (migration 0034): what each built-in
// role can open, custom roles, the rules for giving roles, and who staff
// emails go to. End to end through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;

async function person(name: string, role: string | null = null): Promise<P> {
  const { id } = await ownerDb
    .insertInto("person")
    .values({ full_name: name, email: `s${++seq}@roles.test`, email_verified_at: new Date(), staff_role_id: role ? staffRole(role) : null })
    .returning("id")
    .executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}

const req = (p: P, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${p.token}` } }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));

let superA: P, superB: P, agent: P, billing: P, safety: P, moderator: P, analyst: P, admin: P;
let orgId: string;
const roleId = async (key: string) => (await ownerDb.selectFrom("staff_role").select("id").where("key", "=", key).executeTakeFirstOrThrow()).id;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  superA = await person("Ada Super", "super_admin");
  superB = await person("Bola Super", "super_admin");
  agent = await person("Chi Agent", "support_agent");
  billing = await person("Dayo Billing", "billing_finance");
  safety = await person("Efe Safety", "safety");
  moderator = await person("Femi Moderator", "moderator");
  analyst = await person("Gozie Analyst", "analyst");
  admin = await person("Org Admin");
  const g = await req(admin, "POST", "/churches", { email: "org@roles.test", acceptTerms: true, name: "Roles Chapel", city: "Uyo" });
  orgId = g.body.church.id;
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("built-in roles", () => {
  it("are the prototype's eleven, with Super Admin holding all sixteen permissions", async () => {
    const roles = (await req(superA, "GET", "/staff/roles")).body;
    expect(roles.map((r: any) => r.name)).toEqual(["Super Admin", "Support Agent", "Support Lead", "Billing and Finance", "Safety", "Community Manager", "Moderator", "Technical", "Content", "Partnerships", "Analyst"]);
    expect(roles[0]).toMatchObject({ key: "super_admin", builtIn: true, people: 2 });
    expect(roles[0].permissions).toHaveLength(16);
  });

  it("show on /me", async () => {
    const me = (await req(agent, "GET", "/me")).body.person;
    expect(me).toMatchObject({ isSuperAdmin: false, staff: { roleName: "Support Agent", permissions: ["tickets", "acct", "stats"], superAdmin: false } });
    expect((await req(admin, "GET", "/me")).body.person.staff).toBeNull();
  });

  it("open only what each role allows", async () => {
    const can = async (p: P, method: "GET" | "POST" | "PUT", url: string, body?: unknown) => (await req(p, method, url, body)).status;
    // Everyone on staff sees the overview; people who are not staff do not.
    for (const p of [agent, billing, safety, moderator, analyst]) expect(await can(p, "GET", "/staff/overview")).toBe(200);
    expect(await can(admin, "GET", "/staff/overview")).toBe(403);
    // Support inbox: tickets.
    expect(await can(agent, "GET", "/staff/support")).toBe(200);
    expect(await can(billing, "GET", "/staff/support")).toBe(403);
    // Organizations: people who work with them.
    expect(await can(agent, "GET", "/staff/churches")).toBe(200);
    expect(await can(moderator, "GET", "/staff/churches")).toBe(403);
    expect(await can(analyst, "GET", "/staff/churches")).toBe(403);
    // Coupons and plans: billing and plans.
    expect(await can(billing, "GET", "/staff/coupons")).toBe(200);
    expect(await can(agent, "GET", "/staff/coupons")).toBe(403);
    expect(await can(billing, "POST", `/staff/churches/${orgId}/plan`, { plan: "pro", seats: 5 })).toBe(200);
    expect(await can(safety, "POST", `/staff/churches/${orgId}/plan`, { plan: "pro", seats: 5 })).toBe(403);
    // Verifying needs verify; suspending and reinstating need safety.
    expect(await can(billing, "POST", `/staff/churches/${orgId}/status`, { status: "verified" })).toBe(403);
    expect(await can(safety, "POST", `/staff/churches/${orgId}/status`, { status: "verified" })).toBe(200);
    expect(await can(safety, "POST", `/staff/churches/${orgId}/status`, { status: "suspended", reason: "Test" })).toBe(200);
    expect(await can(safety, "POST", `/staff/churches/${orgId}/status`, { status: "verified" })).toBe(200);
    // Reports about content: mod. Figures: stats. Staff and roles: roles.
    expect(await can(moderator, "GET", "/staff/reports")).toBe(200);
    expect(await can(agent, "GET", "/staff/reports")).toBe(403);
    expect(await can(analyst, "GET", "/staff/visits")).toBe(200);
    expect(await can(moderator, "GET", "/staff/visits")).toBe(403);
    expect(await can(agent, "GET", "/staff/audit")).toBe(403);
    expect(await can(agent, "GET", "/staff/roles")).toBe(403);
    expect(await can(superA, "GET", "/staff/audit")).toBe(200);
  });
});

describe("custom roles", () => {
  let managerRole: string;
  let manager: P;

  it("can be made by staff with roles, only from permissions they have", async () => {
    const r = await req(superA, "POST", "/staff/roles", { name: "Role Manager", description: "Gives analyst roles", permissions: ["stats", "roles", "acct", "stats"] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: "Role Manager", builtIn: false, key: null, permissions: ["acct", "stats", "roles"], people: 0 });
    managerRole = r.body.id;
    expect((await req(superA, "POST", "/staff/roles", { name: "role manager", permissions: ["stats"] })).body.error.code).toBe("NAME_TAKEN");
    manager = await person("Halima Manager");
    expect((await req(superA, "PUT", `/staff/people/${manager.id}/role`, { roleId: managerRole })).status).toBe(200);
    // The manager cannot make a role with more than they have.
    expect((await req(manager, "POST", "/staff/roles", { name: "Coupons", permissions: ["billing"] })).status).toBe(403);
  });

  it("let a role manager give only roles within their own permissions, to people within them", async () => {
    const someone = await person("Ifeoma New");
    expect((await req(manager, "PUT", `/staff/people/${someone.id}/role`, { roleId: await roleId("analyst") })).status).toBe(200);
    expect((await req(manager, "PUT", `/staff/people/${someone.id}/role`, { roleId: await roleId("support_agent") })).status).toBe(403);
    expect((await req(manager, "PUT", `/staff/people/${someone.id}/role`, { roleId: await roleId("super_admin") })).status).toBe(403);
    // Nor change someone who can do more than they can.
    expect((await req(manager, "PUT", `/staff/people/${billing.id}/role`, { roleId: null })).status).toBe(403);
    const list = (await req(manager, "GET", "/staff/people?staff=1")).body;
    expect(list.find((p: any) => p.personId === someone.id).staffRole).toMatchObject({ name: "Analyst" });
  });

  it("can be changed and deleted, unlike built-in roles", async () => {
    expect((await req(superA, "PUT", `/staff/roles/${await roleId("analyst")}`, { name: "Analyst", permissions: ["stats", "billing"] })).body.error.code).toBe("BUILT_IN");
    expect((await req(superA, "DELETE", `/staff/roles/${await roleId("moderator")}`)).body.error.code).toBe("BUILT_IN");
    const changed = await req(superA, "PUT", `/staff/roles/${managerRole}`, { name: "Role Manager", permissions: ["roles", "acct"] });
    expect(changed.body.permissions).toEqual(["acct", "roles"]);
    expect((await req(superA, "DELETE", `/staff/roles/${managerRole}`)).body.error.code).toBe("ROLE_IN_USE");
    await req(superA, "PUT", `/staff/people/${manager.id}/role`, { roleId: null });
    expect((await req(superA, "DELETE", `/staff/roles/${managerRole}`)).status).toBe(200);
    const log = (await req(superA, "GET", "/staff/audit")).body.map((a: any) => a.action);
    expect(log).toEqual(expect.arrayContaining(["staff.role_created", "staff.role_updated", "staff.role_deleted", "staff.granted", "staff.revoked"]));
  });
});

describe("Super Admins", () => {
  it("never drop below two", async () => {
    expect((await req(superA, "PUT", `/staff/people/${superB.id}/role`, { roleId: await roleId("support_lead") })).body.error.code).toBe("MIN_SUPER_ADMINS");
    const third = await person("Jide Third");
    expect((await req(superA, "PUT", `/staff/people/${third.id}/role`, { roleId: await roleId("super_admin") })).status).toBe(200);
    expect((await req(superA, "PUT", `/staff/people/${superB.id}/role`, { roleId: await roleId("support_lead") })).status).toBe(200);
    expect((await req(superB, "GET", "/me")).body.person).toMatchObject({ isSuperAdmin: false, staff: { roleName: "Support Lead" } });
  });
});

describe("staff emails", () => {
  it("go to staff whose role handles them", async () => {
    await ownerDb.deleteFrom("notification").execute();
    const r = await req(admin, "POST", "/billing/enquiry", { plan: "network", message: "We are a network of 12 churches." });
    expect(r.status).toBe(200);
    const to = (await ownerDb.selectFrom("notification").select("person_id").where("kind", "=", "staff.plan_enquiry").execute()).map((n) => n.person_id);
    expect(to).toEqual(expect.arrayContaining([superA.id, billing.id, superB.id]));
    expect(to).not.toContain(moderator.id);
    expect(to).not.toContain(agent.id);
  });
});
