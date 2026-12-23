// Organization setup: the administrator's checklist (profile, plan, admins,
// departments and cells, content, first disciplers, invites), the
// organization's profile and type, and its departments. Every step is worked
// out from what is really there, so the checklist cannot drift from the data.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { DepartmentSchema, OrgProfileSchema, OrgRenameSchema, PLAN_NAME, SetupStructureSchema, type DepartmentDto, type OrgSetupDto, type SetupStepDto } from "@daveup/shared";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { audit } from "../lib/audit";
import { requireAdmin, requireAuth } from "../lib/context";
import { newJoinCode } from "../lib/crypto";
import { conflict, isUniqueViolation, notFound, parse } from "../lib/errors";
import { insertCell } from "./cells";

const IdParam = z.object({ id: z.string().uuid() });

async function departmentsOf(tx: Tx): Promise<DepartmentDto[]> {
  const rows = await tx
    .selectFrom("department as d")
    .select(["d.id", "d.name"])
    .select((eb) =>
      eb
        .selectFrom("membership as m")
        .select(sql<string>`count(*)`.as("n"))
        .where("m.status", "=", "approved")
        .whereRef(sql`lower(m.department)`, "=", sql`lower(d.name)`)
        .as("members"),
    )
    .orderBy(sql`lower(d.name)`)
    .execute();
  return rows.map((r) => ({ id: r.id, name: r.name, members: Number(r.members ?? 0) }));
}

/** Department names, for people choosing one when they join. */
export async function departmentNames(churchId: string): Promise<string[]> {
  const rows = await ownerDb.selectFrom("department").select("name").where("church_id", "=", churchId).orderBy(sql`lower(name)`).execute();
  return rows.map((r) => r.name);
}

export async function setupRoutes(app: FastifyInstance) {
  app.get("/admin/setup", async (req): Promise<OrgSetupDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    const c = await ownerDb
      .selectFrom("church")
      .select(["name", "city", "contact_email", "plan", "seats", "org_type", "join_code"])
      .where("id", "=", churchId)
      .executeTakeFirstOrThrow();
    // Training and resources belong to no tenant table policy, so they are counted directly.
    const content = await ownerDb
      .selectFrom("resource")
      .select(sql<string>`count(*)`.as("n"))
      .where("church_id", "=", churchId)
      .executeTakeFirstOrThrow();
    const courses = await ownerDb.selectFrom("course").select(sql<string>`count(*)`.as("n")).where("church_id", "=", churchId).executeTakeFirstOrThrow();

    return withTenant(churchId, async (tx) => {
      const m = await tx
        .selectFrom("membership")
        .select((eb) => [
          eb.fn.countAll<string>().filterWhere("is_admin", "=", true).as("admins"),
          eb.fn.countAll<string>().filterWhere("is_admin", "=", false).as("members"),
        ])
        .where("status", "=", "approved")
        .executeTakeFirstOrThrow();
      const d = await tx.selectFrom("discipler_status").select(sql<string>`count(*)`.as("n")).where("status", "=", "approved").executeTakeFirstOrThrow();
      const cells = await tx.selectFrom("conversation").select(sql<string>`count(*)`.as("n")).where("kind", "=", "cell").where("archived_at", "is", null).executeTakeFirstOrThrow();
      const departments = await departmentsOf(tx);

      const admins = Number(m.admins);
      const members = Number(m.members);
      const disciplers = Number(d.n);
      const cellCount = Number(cells.n);
      const contentCount = Number(content.n) + Number(courses.n);
      const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

      const steps: SetupStepDto[] = [
        { key: "profile", done: !!(c.name && c.city && c.contact_email), optional: false, minutes: 2, status: c.contact_email ? "Done" : "Add your organization's email" },
        { key: "plan", done: true, optional: false, minutes: 2, status: c.plan === "basic" ? "Basic (free)" : `${PLAN_NAME[c.plan]} active, ${n(c.seats, "leader")}` },
        { key: "admins", done: admins >= 2, optional: false, minutes: 3, status: admins >= 2 ? `${n(admins, "administrator")}` : "At least two administrators" },
        {
          key: "structure",
          done: departments.length + cellCount > 0,
          optional: false,
          minutes: 8,
          status: departments.length + cellCount > 0 ? `${n(departments.length, "department")}, ${n(cellCount, "cell")}` : "Add them or import a list",
        },
        { key: "content", done: contentCount > 0, optional: true, minutes: 5, status: contentCount > 0 ? `${n(contentCount, "item")} added` : "Optional. Used only if you add it" },
        { key: "disciplers", done: disciplers > 0, optional: false, minutes: 3, status: disciplers > 0 ? `${n(disciplers, "discipler")} approved` : "Pilot group of 1 to 3" },
        { key: "invite", done: members > 0, optional: false, minutes: 3, status: members > 0 ? `${n(members, "member")} joined` : "Join code, link, QR or list" },
      ];
      return {
        orgType: c.org_type,
        name: c.name,
        city: c.city,
        email: c.contact_email,
        plan: c.plan,
        joinCode: c.join_code,
        steps,
        departments,
        cells: cellCount,
      };
    });
  });

  /** Name, city, email and type of the organization. */
  app.put("/admin/organization", async (req) => {
    const ctx = await requireAdmin(req);
    const body = parse(OrgProfileSchema, req.body);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("church").set({ name: body.name, city: body.city, contact_email: body.email, org_type: body.orgType }).where("id", "=", churchId).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "church.profile_updated", targetType: "church", targetId: churchId, data: { orgType: body.orgType } });
    });
    return { ok: true };
  });

  /** Rename the organization. */
  app.put("/admin/organization/name", async (req) => {
    const ctx = await requireAdmin(req);
    const { name } = parse(OrgRenameSchema, req.body);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const before = await tx.selectFrom("church").select("name").where("id", "=", churchId).forUpdate().executeTakeFirstOrThrow();
      if (before.name === name) return;
      await tx.updateTable("church").set({ name }).where("id", "=", churchId).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "church.renamed", targetType: "church", targetId: churchId, data: { from: before.name, to: name } });
    });
    return { name };
  });

  /** A new organization code. The old code, and links and QR codes with it, stop working at once. Members and requests stay. */
  app.post("/admin/organization/code", async (req): Promise<{ joinCode: string }> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    for (let attempt = 0; attempt < 5; attempt++) {
      const joinCode = newJoinCode();
      try {
        await ownerDb.transaction().execute(async (tx) => {
          await tx.updateTable("church").set({ join_code: joinCode }).where("id", "=", churchId).execute();
          await audit(tx, { churchId, actorId: ctx.personId, action: "church.code_changed", targetType: "church", targetId: churchId });
        });
        return { joinCode };
      } catch (err) {
        if (!isUniqueViolation(err, "church_join_code_key")) throw err;
      }
    }
    throw new Error("Could not allocate an organization code");
  });

  app.post("/admin/departments", async (req, reply): Promise<DepartmentDto> => {
    const ctx = await requireAdmin(req);
    const { name } = parse(DepartmentSchema, req.body);
    const churchId = ctx.membership.churchId;
    const out = await withTenant(churchId, async (tx) => {
      try {
        const d = await tx.insertInto("department").values({ church_id: churchId, name, created_by: ctx.personId }).returning(["id", "name"]).executeTakeFirstOrThrow();
        await audit(tx, { churchId, actorId: ctx.personId, action: "department.added", targetType: "department", targetId: d.id, data: { name: d.name } });
        return { ...d, members: 0 };
      } catch (err) {
        if (isUniqueViolation(err, "department_church_name_idx")) throw conflict("DEPARTMENT_EXISTS", `${name} is already on the list`);
        throw err;
      }
    });
    reply.code(201);
    return out;
  });

  /** Take a department off the list. Members keep the department written on their profile. */
  app.delete("/admin/departments/:id", async (req) => {
    const ctx = await requireAdmin(req);
    const { id } = parse(IdParam, req.params);
    const churchId = ctx.membership.churchId;
    const gone = await withTenant(churchId, async (tx) => {
      const d = await tx.deleteFrom("department").where("id", "=", id).returning("name").executeTakeFirst();
      if (d) await audit(tx, { churchId, actorId: ctx.personId, action: "department.removed", targetType: "department", targetId: id, data: { name: d.name } });
      return d;
    });
    if (!gone) throw notFound("Department not found");
    return { ok: true };
  });

  /**
   * Add several departments and cells at once (typed in, or read from a
   * spreadsheet in the browser). Names already there are skipped. New cells
   * are led by the organization's owner until leaders are chosen.
   */
  app.post("/admin/setup/structure", async (req) => {
    const ctx = await requireAdmin(req);
    const body = parse(SetupStructureSchema, req.body);
    const churchId = ctx.membership.churchId;
    return withTenant(churchId, async (tx) => {
      const key = (s: string) => s.trim().toLowerCase();
      const haveDepts = new Set((await tx.selectFrom("department").select("name").execute()).map((r) => key(r.name)));
      const haveCells = new Set((await tx.selectFrom("conversation").select("name").where("kind", "=", "cell").where("archived_at", "is", null).execute()).map((r) => key(r.name ?? "")));
      let departmentsAdded = 0;
      let cellsAdded = 0;
      let skipped = 0;
      for (const name of body.departments) {
        if (haveDepts.has(key(name))) {
          skipped++;
          continue;
        }
        haveDepts.add(key(name));
        await tx.insertInto("department").values({ church_id: churchId, name: name.trim(), created_by: ctx.personId }).execute();
        departmentsAdded++;
      }
      for (const name of body.cells) {
        if (haveCells.has(key(name))) {
          skipped++;
          continue;
        }
        haveCells.add(key(name));
        await insertCell(tx, churchId, ctx.personId, { name: name.trim(), leaderIds: [], memberIds: [] });
        cellsAdded++;
      }
      if (departmentsAdded + cellsAdded > 0) await audit(tx, { churchId, actorId: ctx.personId, action: "church.structure_added", targetType: "church", targetId: churchId, data: { departments: departmentsAdded, cells: cellsAdded } });
      return { departmentsAdded, cellsAdded, skipped };
    });
  });

  /** Departments of an organization someone is about to join (listed ones, found in search). */
  app.get("/organizations/:id/departments", async (req): Promise<string[]> => {
    requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const c = await ownerDb.selectFrom("church").select("id").where("id", "=", id).where("listed", "=", true).where("status", "!=", "suspended").executeTakeFirst();
    if (!c) throw notFound("Organization not found");
    return departmentNames(id);
  });
}
