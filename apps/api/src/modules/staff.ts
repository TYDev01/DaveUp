// DaveUp staff console (super administrators): every church on the platform.
// Verify, suspend and reinstate churches, change plans, find people, and
// give or remove staff access. Works across churches, so it runs on the owner
// connection; every change is written to the audit log.
//
// Staff see who belongs where and how much the platform is used. They never
// see message text, files, assessment answers, reflections or meeting notes.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  ChurchStatusSchema,
  MIN_SUPER_ADMINS,
  OrgRenameSchema,
  STAFF_PERMISSIONS,
  TwoFactorResetSchema,
  SUPER_ADMIN_ROLE,
  StaffAssignSchema,
  StaffRoleSchema,
  type StaffPermission,
  type StaffRoleDto,
  type StaffAuditDto,
  type StaffChurchDetailDto,
  type StaffChurchDto,
  type StaffOverviewDto,
  type StaffPersonDto,
} from "@daveup/shared";
import { config } from "../config";
import { signOutDevices } from "./two-factor";
import { ownerDb } from "../db/pool";
import { audit } from "../lib/audit";
import { lastBackup } from "../lib/backups";
import { isConfigSuperAdmin, requireStaff, staffAccess, type StaffAccess } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";

const IdParam = z.object({ id: z.string().uuid() });
const ChurchQuery = z.object({
  status: z.enum(["unverified", "verified", "suspended"]).optional(),
  q: z.string().trim().max(100).optional(),
});
const PeopleQuery = z.object({ q: z.string().trim().max(100).optional(), staff: z.enum(["1"]).optional() });

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
const n = (v: unknown) => Number(v ?? 0);

async function churchRows(where: { id?: string; status?: string; q?: string }): Promise<StaffChurchDto[]> {
  let q = ownerDb
    .selectFrom("church as c")
    .select([
      "c.id",
      "c.name",
      "c.city",
      "c.status",
      "c.plan",
      "c.created_at",
      "c.verified_at",
      (eb) => eb.selectFrom("membership").select((e) => e.fn.countAll<string>().as("n")).whereRef("church_id", "=", "c.id").where("status", "=", "approved").as("members"),
      (eb) => eb.selectFrom("membership").select((e) => e.fn.countAll<string>().as("n")).whereRef("church_id", "=", "c.id").where("status", "=", "pending").as("pending"),
      (eb) => eb.selectFrom("conversation").select((e) => e.fn.countAll<string>().as("n")).whereRef("church_id", "=", "c.id").where("kind", "=", "cell").where("archived_at", "is", null).as("cells"),
    ])
    .orderBy(sql`case c.status when 'unverified' then 0 when 'suspended' then 1 else 2 end`)
    .orderBy("c.created_at", "desc")
    .limit(500);
  if (where.id) q = q.where("c.id", "=", where.id);
  if (where.status) q = q.where("c.status", "=", where.status as "verified");
  if (where.q) q = q.where((e) => e.or([e("c.name", "ilike", like(where.q!)), e("c.city", "ilike", like(where.q!))]));
  const rows = await q.execute();
  if (rows.length === 0) return [];
  const admins = await ownerDb
    .selectFrom("membership as m")
    .innerJoin("person as p", "p.id", "m.person_id")
    .select(["m.church_id", "p.id", "p.full_name", "p.email", "p.phone"])
    .where("m.church_id", "in", rows.map((r) => r.id))
    .where("m.is_admin", "=", true)
    .where("m.status", "=", "approved")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    status: r.status,
    plan: r.plan,
    createdAt: r.created_at.toISOString(),
    verifiedAt: r.verified_at?.toISOString() ?? null,
    members: n(r.members),
    pending: n(r.pending),
    cells: n(r.cells),
    admins: admins.filter((a) => a.church_id === r.id).map((a) => ({ personId: a.id, fullName: a.full_name, email: a.email, phone: a.phone })),
  }));
}

async function churchAdminIds(churchId: string): Promise<string[]> {
  const rows = await ownerDb.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("is_admin", "=", true).where("status", "=", "approved").execute();
  return rows.map((r) => r.person_id);
}

/** Built-in roles in the order the console lists them (migration 0034). */
const BUILT_IN_ORDER = ["super_admin", "support_agent", "support_lead", "billing_finance", "safety", "community_manager", "moderator", "technical", "content", "partnerships", "analyst"];

/** Staff who work with organizations can see them. */
const ORG_VIEW: StaffPermission[] = ["acct", "plans", "billing", "safety", "verify"];

/** True when every permission in `perms` is one `staff` has. */
const within = (perms: readonly string[], staff: StaffAccess) => perms.every((p) => staff.permissions.includes(p as StaffPermission));

/** Permissions in their usual order, without repeats. */
const ordered = (perms: readonly StaffPermission[]) => STAFF_PERMISSIONS.filter((p) => perms.includes(p));

/** Super Admins: the role, plus verified emails named in SUPER_ADMIN_EMAILS. */
async function superAdminCount(db: typeof ownerDb): Promise<number> {
  const emails = config.superAdminEmails;
  const r = await db
    .selectFrom("person as p")
    .leftJoin("staff_role as r", "r.id", "p.staff_role_id")
    .select(sql<string>`count(*)`.as("n"))
    .where((e) => (emails.length ? e.or([e("r.key", "=", SUPER_ADMIN_ROLE), e.and([e(sql<string>`lower(p.email)`, "in", emails), e("p.email_verified_at", "is not", null)])]) : e("r.key", "=", SUPER_ADMIN_ROLE)))
    .executeTakeFirstOrThrow();
  return Number(r.n);
}

async function roleDtos(id?: string): Promise<StaffRoleDto[]> {
  let q = ownerDb
    .selectFrom("staff_role as r")
    .select(["r.id", "r.key", "r.name", "r.description", "r.permissions", "r.created_at", sql<string>`(select count(*) from person p where p.staff_role_id = r.id)`.as("people")]);
  if (id) q = q.where("r.id", "=", id);
  const rows = await q.orderBy(sql`array_position(${sql.val(BUILT_IN_ORDER)}::text[], r.key) nulls last`).orderBy("r.created_at").orderBy("r.name").execute();
  return rows.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, permissions: r.permissions as StaffPermission[], builtIn: !!r.key, people: Number(r.people) }));
}

export async function staffRoutes(app: FastifyInstance) {
  app.get("/staff/overview", async (req): Promise<StaffOverviewDto> => {
    await requireStaff(req);
    const r = await sql<Record<string, string>>`
      select
        (select count(*) from church) as churches,
        (select count(*) from church where status = 'unverified') as unverified,
        (select count(*) from church where status = 'verified') as verified,
        (select count(*) from church where status = 'suspended') as suspended,
        (select count(*) from person where deleted_at is null) as people,
        (select count(*) from membership where status = 'approved') as approved,
        (select count(*) from membership where status = 'pending') as pending,
        (select count(*) from conversation where kind = 'cell' and archived_at is null) as cells,
        (select count(*) from message where created_at > now() - interval '7 days' and kind in ('text','file')) as messages7,
        (select count(*) from call_session where started_at > now() - interval '7 days') as calls7,
        (select coalesce(sum(size_bytes), 0) from shared_file where status = 'ready') as bytes
    `.execute(ownerDb);
    const x = r.rows[0]!;
    return {
      backup: await lastBackup(),
      churches: { total: n(x.churches), unverified: n(x.unverified), verified: n(x.verified), suspended: n(x.suspended) },
      people: n(x.people),
      approvedMembers: n(x.approved),
      pendingMembers: n(x.pending),
      cells: n(x.cells),
      messagesLast7Days: n(x.messages7),
      callsLast7Days: n(x.calls7),
      filesStoredBytes: n(x.bytes),
    };
  });

  app.get("/staff/churches", async (req): Promise<StaffChurchDto[]> => {
    await requireStaff(req, ...ORG_VIEW);
    const { status, q } = parse(ChurchQuery, req.query);
    return churchRows({ status, q });
  });

  app.get("/staff/churches/:id", async (req): Promise<StaffChurchDetailDto> => {
    await requireStaff(req, ...ORG_VIEW);
    const { id } = parse(IdParam, req.params);
    const [base] = await churchRows({ id });
    if (!base) throw notFound("Organization not found");
    const extra = await sql<Record<string, string>>`
      select
        (select join_code from church where id = ${id}) as join_code,
        (select count(*) from discipler_status where church_id = ${id} and status = 'approved') as disciplers,
        (select count(*) from relationship where church_id = ${id} and status = 'active') as relationships,
        (select count(*) from message where church_id = ${id} and created_at > now() - interval '30 days' and kind in ('text','file')) as messages30
    `.execute(ownerDb);
    const x = extra.rows[0]!;
    const activity = await ownerDb
      .selectFrom("audit_log as a")
      .leftJoin("person as p", "p.id", "a.actor_id")
      .select(["a.action", "p.full_name", "a.created_at", "a.data"])
      .where("a.church_id", "=", id)
      .orderBy("a.created_at", "desc")
      .limit(30)
      .execute();
    return {
      ...base,
      joinCode: x.join_code!,
      disciplers: n(x.disciplers),
      activeRelationships: n(x.relationships),
      messagesLast30Days: n(x.messages30),
      recentActivity: activity.map((a) => ({ action: a.action, actorName: a.full_name, at: a.created_at.toISOString(), data: a.data })),
    };
  });

  /**
   * Verify, suspend or reinstate a church. Its administrators are told by
   * email. Verifying (or undoing it) needs `verify`; suspending and
   * reinstating need `safety`.
   */
  app.post("/staff/churches/:id/status", async (req): Promise<StaffChurchDto> => {
    const auth = await requireStaff(req, "verify", "safety");
    const { id } = parse(IdParam, req.params);
    const { status, reason } = parse(ChurchStatusSchema, req.body);
    const current = await ownerDb.selectFrom("church").select("status").where("id", "=", id).executeTakeFirst();
    const need: StaffPermission = status === "suspended" || current?.status === "suspended" ? "safety" : "verify";
    if (!auth.staff.permissions.includes(need)) throw forbidden(need === "safety" ? "Suspending and reinstating need the Safety permission" : "Verifying needs the Verification permission");
    if (status === "suspended" && !reason) throw badRequest("REASON_REQUIRED", "Give a reason for suspending this organization");
    await ownerDb.transaction().execute(async (tx) => {
      const c = await tx.selectFrom("church").select(["status", "name"]).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!c) throw notFound("Organization not found");
      if (c.status === status) throw conflict("NO_CHANGE", `This organization is already ${status}`);
      await tx
        .updateTable("church")
        .set({ status, ...(status === "verified" ? { verified_at: new Date() } : status === "unverified" ? { verified_at: null } : {}) })
        .where("id", "=", id)
        .execute();
      await audit(tx, { churchId: id, actorId: auth.personId, action: `staff.church_${status}`, targetType: "church", targetId: id, data: { from: c.status, to: status, ...(reason ? { reason } : {}) } });
      const admins = await churchAdminIds(id);
      if (status === "suspended") await notify(tx, id, admins, "church.suspended", { churchName: c.name });
      else if (c.status === "suspended") await notify(tx, id, admins, "church.reinstated", { churchName: c.name });
      else if (status === "verified") await notify(tx, id, admins, "church.verified", { churchName: c.name });
    });
    return (await churchRows({ id }))[0]!;
  });

  /** Rename an organization. */
  app.put("/staff/churches/:id/name", async (req): Promise<StaffChurchDto> => {
    const auth = await requireStaff(req, "acct");
    const { id } = parse(IdParam, req.params);
    const { name } = parse(OrgRenameSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const c = await tx.selectFrom("church").select("name").where("id", "=", id).forUpdate().executeTakeFirst();
      if (!c) throw notFound("Organization not found");
      if (c.name === name) return;
      await tx.updateTable("church").set({ name }).where("id", "=", id).execute();
      await audit(tx, { churchId: id, actorId: auth.personId, action: "staff.church_renamed", targetType: "church", targetId: id, data: { from: c.name, to: name } });
    });
    return (await churchRows({ id }))[0]!;
  });

  /** Find people across the platform by name, email or phone. ?staff=1 lists staff. */
  app.get("/staff/people", async (req): Promise<StaffPersonDto[]> => {
    await requireStaff(req, "acct", "roles");
    const { q, staff } = parse(PeopleQuery, req.query);
    let query = ownerDb
      .selectFrom("person as p")
      .leftJoin("membership as m", (j) => j.onRef("m.person_id", "=", "p.id").on("m.status", "in", ["pending", "approved"]))
      .leftJoin("church as c", "c.id", "m.church_id")
      .leftJoin("staff_role as r", "r.id", "p.staff_role_id")
      .select(["p.id", "p.full_name", "p.email", "p.email_verified_at", "p.phone", "p.created_at", "r.id as role_id", "r.key as role_key", "r.name as role_name", "c.id as church_id", "c.name as church_name", "c.status as church_status", "m.is_admin", sql<boolean>`exists (select 1 from two_factor t where t.person_id = p.id and t.enabled_at is not null)`.as("two_factor")])
      .where("p.deleted_at", "is", null)
      .orderBy("p.full_name")
      .limit(100);
    if (staff) {
      const emails = config.superAdminEmails;
      query = query.where((e) => (emails.length ? e.or([e("p.staff_role_id", "is not", null), e.and([e("p.email", "in", emails), e("p.email_verified_at", "is not", null)])]) : e("p.staff_role_id", "is not", null)));
    } else if (q) {
      query = query.where((e) => e.or([e("p.full_name", "ilike", like(q)), e("p.email", "ilike", like(q)), e("p.phone", "ilike", like(q))]));
    } else {
      query = query.orderBy("p.created_at", "desc");
    }
    // Someone in several organizations is listed once, with the first of them.
    const seen = new Set<string>();
    const rows = (await query.execute()).filter((r) => !seen.has(r.id) && !!seen.add(r.id));
    return rows.map((r) => {
      const fromConfig = isConfigSuperAdmin(r.email, r.email_verified_at);
      return {
        personId: r.id,
        fullName: r.full_name,
        email: r.email,
        emailVerified: !!r.email_verified_at,
        phone: r.phone,
        createdAt: r.created_at.toISOString(),
        church: r.church_id ? { id: r.church_id, name: r.church_name!, status: r.church_status!, isAdmin: !!r.is_admin } : null,
        isSuperAdmin: r.role_key === SUPER_ADMIN_ROLE || fromConfig,
        superAdminFromConfig: fromConfig,
        staffRole: fromConfig ? { id: r.role_id, name: "Super Admin" } : r.role_id ? { id: r.role_id, name: r.role_name! } : null,
        twoFactor: r.two_factor,
      };
    });
  });

  /**
   * Give a person a staff role, change it, or take staff access away. Only
   * with `roles`, never for yourself, never more than you can do yourself,
   * and never leaving DaveUp with fewer than two Super Admins.
   */
  app.put("/staff/people/:id/role", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "roles");
    const { id } = parse(IdParam, req.params);
    const { roleId } = parse(StaffAssignSchema, req.body);
    if (id === auth.personId) throw badRequest("SELF", "You cannot change your own staff role");
    await ownerDb.transaction().execute(async (tx) => {
      const p = await tx.selectFrom("person").select(["email", "email_verified_at", "staff_role_id"]).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!p) throw notFound("Person not found");
      if (isConfigSuperAdmin(p.email, p.email_verified_at)) throw conflict("FROM_CONFIG", "This person is a Super Admin through the server setting SUPER_ADMIN_EMAILS. Change it there.");
      if ((p.staff_role_id ?? null) === roleId) return;
      const current = await staffAccess(id);
      if (current && !within(current.permissions, auth.staff)) throw forbidden("This person can do things your role cannot, so you cannot change their role");
      const role = roleId ? await tx.selectFrom("staff_role").selectAll().where("id", "=", roleId).executeTakeFirst() : null;
      if (roleId && !role) throw notFound("Role not found");
      if (role && !p.email_verified_at) throw badRequest("EMAIL_NOT_VERIFIED", "Staff must have a verified email address");
      if (role && !within(role.permissions, auth.staff)) throw forbidden("You can only give roles with permissions you have yourself");
      if (current?.superAdmin && role?.key !== SUPER_ADMIN_ROLE) {
        await sql`select pg_advisory_xact_lock(hashtext('staff-super-admins'))`.execute(tx);
        if ((await superAdminCount(tx)) <= MIN_SUPER_ADMINS) {
          throw conflict("MIN_SUPER_ADMINS", `DaveUp keeps at least ${MIN_SUPER_ADMINS} Super Admins. Make someone else a Super Admin first.`);
        }
      }
      await tx.updateTable("person").set({ staff_role_id: roleId, updated_at: new Date() }).where("id", "=", id).execute();
      const from = p.staff_role_id ? (await tx.selectFrom("staff_role").select("name").where("id", "=", p.staff_role_id).executeTakeFirst())?.name ?? null : null;
      await audit(tx, {
        churchId: null,
        actorId: auth.personId,
        action: !role ? "staff.revoked" : !from ? "staff.granted" : "staff.role_changed",
        targetType: "person",
        targetId: id,
        data: { from, to: role?.name ?? null },
      });
    });
    return { ok: true };
  });

  /**
   * Turn off two-factor sign-in for someone who lost both their phone and
   * their recovery codes, once support has checked who they are. They are
   * signed out everywhere and told by email.
   */
  app.post("/staff/people/:id/two-factor/reset", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "acct");
    const { id } = parse(IdParam, req.params);
    const { reason } = parse(TwoFactorResetSchema, req.body);
    if (id === auth.personId) throw badRequest("SELF", "Ask another staff member to do this for you");
    const target = await staffAccess(id);
    if (target && (!within(target.permissions, auth.staff) || (target.superAdmin && !auth.staff.superAdmin))) throw forbidden("This person can do things your role cannot, so ask a Super Admin");
    await ownerDb.transaction().execute(async (tx) => {
      const gone = await tx.deleteFrom("two_factor").where("person_id", "=", id).where("enabled_at", "is not", null).returning("person_id").executeTakeFirst();
      if (!gone) throw notFound("Two-factor sign-in is not on for this person");
      await signOutDevices(tx, id);
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.two_factor_reset", targetType: "person", targetId: id, data: { reason } });
      await notify(tx, null, [id], "account.two_factor_off", { byStaff: true });
    });
    return { ok: true };
  });

  // ---------- Roles ----------

  /** Every role, with how many people have it. */
  app.get("/staff/roles", async (req): Promise<StaffRoleDto[]> => {
    await requireStaff(req, "roles");
    return roleDtos();
  });

  app.post("/staff/roles", async (req, reply): Promise<StaffRoleDto> => {
    const auth = await requireStaff(req, "roles");
    const b = parse(StaffRoleSchema, req.body);
    const permissions = ordered(b.permissions);
    if (!within(permissions, auth.staff)) throw forbidden("A role can only have permissions you have yourself");
    const taken = await ownerDb.selectFrom("staff_role").select("id").where(sql`lower(name)`, "=", b.name.toLowerCase()).executeTakeFirst();
    if (taken) throw conflict("NAME_TAKEN", "There is already a role with that name");
    const row = await ownerDb.insertInto("staff_role").values({ name: b.name, description: b.description || null, permissions, created_by: auth.personId }).returning("id").executeTakeFirstOrThrow();
    await audit(ownerDb, { churchId: null, actorId: auth.personId, action: "staff.role_created", targetType: "staff_role", targetId: row.id, data: { name: b.name, permissions } });
    reply.code(201);
    return (await roleDtos(row.id))[0]!;
  });

  app.put("/staff/roles/:id", async (req): Promise<StaffRoleDto> => {
    const auth = await requireStaff(req, "roles");
    const { id } = parse(IdParam, req.params);
    const b = parse(StaffRoleSchema, req.body);
    const permissions = ordered(b.permissions);
    if (!within(permissions, auth.staff)) throw forbidden("A role can only have permissions you have yourself");
    await ownerDb.transaction().execute(async (tx) => {
      const role = await tx.selectFrom("staff_role").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
      if (!role) throw notFound("Role not found");
      if (role.key) throw conflict("BUILT_IN", "Built-in roles cannot be changed. Make a custom role instead.");
      if (!within(role.permissions, auth.staff)) throw forbidden("This role can do things your role cannot, so you cannot change it");
      const taken = await tx.selectFrom("staff_role").select("id").where(sql`lower(name)`, "=", b.name.toLowerCase()).where("id", "<>", id).executeTakeFirst();
      if (taken) throw conflict("NAME_TAKEN", "There is already a role with that name");
      await tx.updateTable("staff_role").set({ name: b.name, description: b.description || null, permissions, updated_at: new Date() }).where("id", "=", id).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.role_updated", targetType: "staff_role", targetId: id, data: { name: b.name, from: role.permissions, to: permissions } });
    });
    return (await roleDtos(id))[0]!;
  });

  app.delete("/staff/roles/:id", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "roles");
    const { id } = parse(IdParam, req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const role = await tx.selectFrom("staff_role").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
      if (!role) throw notFound("Role not found");
      if (role.key) throw conflict("BUILT_IN", "Built-in roles cannot be deleted");
      const used = await tx.selectFrom("person").select("id").where("staff_role_id", "=", id).executeTakeFirst();
      if (used) throw conflict("ROLE_IN_USE", "Some staff have this role. Give them another role first.");
      await tx.deleteFrom("staff_role").where("id", "=", id).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.role_deleted", targetType: "staff_role", targetId: id, data: { name: role.name } });
    });
    return { ok: true };
  });

  /** Recent staff actions across the platform. */
  app.get("/staff/audit", async (req): Promise<StaffAuditDto[]> => {
    await requireStaff(req, "roles");
    const rows = await ownerDb
      .selectFrom("audit_log as a")
      .leftJoin("person as p", "p.id", "a.actor_id")
      .leftJoin("church as c", "c.id", "a.church_id")
      .select(["a.action", "p.full_name", "c.name as church_name", "a.target_type", "a.created_at", "a.data"])
      .where("a.action", "like", "staff.%")
      .orderBy("a.created_at", "desc")
      .limit(100)
      .execute();
    return rows.map((r) => ({ action: r.action, actorName: r.full_name, churchName: r.church_name, targetType: r.target_type, at: r.created_at.toISOString(), data: r.data }));
  });
}
