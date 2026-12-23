// Request identity: who is signed in, and their current church membership.
import type { FastifyReply, FastifyRequest } from "fastify";
import { sql, type Kysely } from "kysely";
import { SUPER_ADMIN_ROLE, STAFF_PERMISSIONS, staffCan, type StaffPermission } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { AppError, forbidden, unauthorized } from "./errors";
import { hmac } from "./crypto";

export const SESSION_COOKIE = "daveup_session";

export interface Membership {
  id: string;
  churchId: string;
  status: "pending" | "approved";
  isAdmin: boolean;
  participation: "grow" | "disciple" | "both";
  department: string | null;
  churchStatus: "unverified" | "verified" | "suspended";
  /** An administrator who may not act as one until they turn on two-factor sign-in (`isAdmin` is false meanwhile). */
  needsTwoFactor: boolean;
}

export interface Auth {
  personId: string;
  sessionId: string;
  /** The organization this session is looking at, when the person belongs to several. */
  activeChurchId: string | null;
  /** "Personal use": no organization, whatever the person belongs to. */
  personal: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: Auth | null;
    /** Signed in with the first step only: good for nothing but entering the second code. */
    halfAuth: { personId: string; sessionId: string } | null;
  }
}

function tokenFrom(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return req.cookies?.[SESSION_COOKIE] ?? null;
}

/** onRequest hook: resolve the session token (cookie for web, bearer for mobile). */
export async function resolveAuth(req: FastifyRequest): Promise<void> {
  req.auth = null;
  req.halfAuth = null;
  const token = tokenFrom(req);
  if (!token) return;
  const s = await ownerDb
    .selectFrom("session")
    .select(["id", "person_id", "active_church_id", "personal", "pending"])
    .where("token_hash", "=", hmac(token))
    .where("revoked_at", "is", null)
    .where("expires_at", ">", new Date())
    .executeTakeFirst();
  if (s?.pending) req.halfAuth = { personId: s.person_id, sessionId: s.id };
  else if (s) req.auth = { personId: s.person_id, sessionId: s.id, activeChurchId: s.active_church_id, personal: s.personal };
}

export function requireAuth(req: FastifyRequest): Auth {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/** Two-factor sign-in is on for this person. */
export async function hasTwoFactor(personId: string): Promise<boolean> {
  return !!(await ownerDb.selectFrom("two_factor").select("person_id").where("person_id", "=", personId).where("enabled_at", "is not", null).executeTakeFirst());
}

/** Every organization the person belongs to or has asked to join. */
export async function memberships(personId: string): Promise<(Membership & { churchName: string; churchCity: string })[]> {
  const rows = await ownerDb
    .selectFrom("membership")
    .innerJoin("church", "church.id", "membership.church_id")
    .select([
      "membership.id",
      "membership.church_id",
      "membership.status",
      "membership.is_admin",
      "membership.participation",
      "membership.department",
      "membership.created_at",
      "church.status as church_status",
      "church.name as church_name",
      "church.city as church_city",
      "church.admin_two_factor",
    ])
    .where("membership.person_id", "=", personId)
    .where("membership.status", "in", ["pending", "approved"])
    .orderBy("membership.created_at")
    .execute();
  const missing = rows.some((m) => m.is_admin && m.admin_two_factor) && !(await hasTwoFactor(personId));
  return rows.map((m) => ({
    id: m.id,
    churchId: m.church_id,
    status: m.status as "pending" | "approved",
    isAdmin: m.is_admin && !(m.admin_two_factor && missing),
    needsTwoFactor: m.is_admin && m.admin_two_factor && missing,
    participation: m.participation,
    department: m.department,
    churchStatus: m.church_status,
    churchName: m.church_name,
    churchCity: m.church_city,
  }));
}

/**
 * The membership a request acts in: the session's chosen organization when the
 * person still belongs to it, otherwise their first approved one (or a pending
 * request if that is all they have).
 */
export async function currentMembership(personId: string, preferChurchId?: string | null, personal = false): Promise<Membership | null> {
  if (personal) return null;
  const all = await memberships(personId);
  const pick =
    (preferChurchId ? all.find((m) => m.churchId === preferChurchId) : undefined) ??
    all.find((m) => m.status === "approved" && m.churchStatus !== "suspended") ??
    all.find((m) => m.status === "approved") ??
    all[0];
  if (!pick) return null;
  const { churchName: _n, churchCity: _c, ...m } = pick;
  return m;
}

/** Signed in AND an approved member of a church. */
export async function requireMember(req: FastifyRequest): Promise<Auth & { membership: Membership }> {
  const auth = requireAuth(req);
  const membership = await currentMembership(auth.personId, auth.activeChurchId, auth.personal);
  if (!membership) throw forbidden("Join your organization first");
  if (membership.status !== "approved") throw forbidden("Your organization has not approved your membership yet");
  if (membership.churchStatus === "suspended") {
    throw new AppError(403, "CHURCH_SUSPENDED", "Your organization's DaveUp access is paused. Please contact your organization administrator.");
  }
  return { ...auth, membership };
}

/** A staff member's role and permissions. */
export interface StaffAccess {
  roleId: string | null;
  roleName: string;
  permissions: StaffPermission[];
  superAdmin: boolean;
  /** A Super Admin through SUPER_ADMIN_EMAILS (changed only on the server). */
  fromConfig: boolean;
}

const ALL_PERMISSIONS = [...STAFF_PERMISSIONS];

/** DaveUp staff access: the person's staff role, or Super Admin when SUPER_ADMIN_EMAILS names their verified email. Null for everyone else. */
export async function staffAccess(personId: string): Promise<StaffAccess | null> {
  const p = await ownerDb
    .selectFrom("person as p")
    .leftJoin("staff_role as r", "r.id", "p.staff_role_id")
    .select(["p.email", "p.email_verified_at", "r.id as role_id", "r.key", "r.name", "r.permissions"])
    .where("p.id", "=", personId)
    .executeTakeFirst();
  if (!p) return null;
  if (isConfigSuperAdmin(p.email, p.email_verified_at)) return { roleId: p.role_id, roleName: "Super Admin", permissions: ALL_PERMISSIONS, superAdmin: true, fromConfig: true };
  if (!p.role_id) return null;
  return { roleId: p.role_id, roleName: p.name!, permissions: (p.permissions ?? []) as StaffPermission[], superAdmin: p.key === SUPER_ADMIN_ROLE, fromConfig: false };
}

export function isConfigSuperAdmin(email: string | null, verifiedAt: Date | null): boolean {
  return !!email && !!verifiedAt && config.superAdminEmails.includes(email.toLowerCase());
}

/** DaveUp requires two-factor sign-in of its staff, and this one has not turned it on. */
export async function staffLocked(personId: string): Promise<boolean> {
  return config.staffTwoFactor && !(await hasTwoFactor(personId));
}

/** Staff access that may be used now: null for people who are not staff, or are locked. */
export async function activeStaff(personId: string): Promise<StaffAccess | null> {
  const staff = await staffAccess(personId);
  return staff && !(await staffLocked(personId)) ? staff : null;
}

/** Any DaveUp staff member, whatever their role. */
export async function isStaff(personId: string): Promise<boolean> {
  return !!(await activeStaff(personId));
}

/**
 * Signed in as DaveUp staff with any of `need` (or any staff role, when
 * none is given). Throws 403 otherwise.
 */
export async function requireStaff(req: FastifyRequest, ...need: StaffPermission[]): Promise<Auth & { staff: StaffAccess }> {
  const auth = requireAuth(req);
  const staff = await staffAccess(auth.personId);
  if (!staff) throw forbidden("Only DaveUp staff can do this");
  if (await staffLocked(auth.personId)) throw new AppError(403, "TWO_FACTOR_NEEDED", "Turn on two-factor sign-in to use the staff console.");
  if (!staffCan(staff, ...need)) throw forbidden("Your staff role does not include this");
  return { ...auth, staff };
}

/** Everyone whose staff role has any of `need`, Super Admins named in server settings included. */
export async function staffIdsWith(db: Kysely<DB>, ...need: StaffPermission[]): Promise<string[]> {
  const emails = config.superAdminEmails;
  const rows = await db
    .selectFrom("person as p")
    .leftJoin("staff_role as r", "r.id", "p.staff_role_id")
    .select("p.id")
    .where((eb) => {
      const parts = [eb(sql<boolean>`r.permissions && ${sql.val(need)}::text[]`, "=", true)];
      if (emails.length) parts.push(eb.and([eb(sql<string>`lower(p.email)`, "in", emails), eb("p.email_verified_at", "is not", null)]));
      return eb.or(parts);
    })
    .execute();
  return rows.map((r) => r.id);
}

export async function requireAdmin(req: FastifyRequest): Promise<Auth & { membership: Membership }> {
  const ctx = await requireMember(req);
  if (ctx.membership.needsTwoFactor) throw new AppError(403, "TWO_FACTOR_NEEDED", "Your organization requires two-factor sign-in for administrators. Turn it on to continue.");
  if (!ctx.membership.isAdmin) throw forbidden("Only organization administrators can do this");
  return ctx;
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    path: "/",
    maxAge: config.sessionDays * 24 * 60 * 60,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}
