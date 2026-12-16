// Certificates: designs, issuing, and the public check. A certificate keeps
// what was true when it was issued; correcting one issues a new code and
// revokes the old one.
import type { FastifyInstance } from "fastify";
import {
  CertConfigSchema,
  CertDesignSchema,
  ReissueSchema,
  RevokeSchema,
  type CertConfig,
  type CertDesignDto,
  type CertificateCheckDto,
  type CertificateDto,
} from "@daveup/shared";
import { z } from "zod";
import { config } from "../config";
import { ownerDb, type Tx } from "../db/pool";
import type { CertificateTable } from "../db/types";
import type { Selectable } from "kysely";
import { audit } from "../lib/audit";
import { requireAuth } from "../lib/context";
import { newJoinCode } from "../lib/crypto";
import { notify } from "../lib/notify";
import { conflict, forbidden, notFound, parse } from "../lib/errors";
import { IdParam, viewer, type Viewer } from "./learning";

const newCode = () => {
  const c = newJoinCode(8);
  return `DU-${c.slice(0, 4)}-${c.slice(4)}`;
};

const dto = (c: Selectable<CertificateTable>): CertificateDto => ({
  id: c.id,
  code: c.code,
  personName: c.person_name,
  courseTitle: c.course_title,
  issuer: c.issuer,
  completedOn: c.completed_on,
  steps: c.steps,
  revoked: !!c.revoked_at,
  design: CertConfigSchema.parse(c.design ?? {}),
});

/** Issue inside the transaction that completed the course. Returns its code, or that of the valid one they already hold. */
export async function issueCertificate(tx: Tx, course: { id: string; title: string; church_id: string | null; design_id: string | null }, personId: string, by: string | null): Promise<string> {
  const [person, church, steps, design] = [
    await tx.selectFrom("person").select("full_name").where("id", "=", personId).executeTakeFirstOrThrow(),
    course.church_id ? await tx.selectFrom("church").select("name").where("id", "=", course.church_id).executeTakeFirst() : null,
    await tx.selectFrom("lesson").select((e) => e.fn.countAll<string>().as("n")).where("course_id", "=", course.id).executeTakeFirstOrThrow(),
    await tx
      .selectFrom("certificate_design")
      .select("config")
      .where((e) => (course.design_id ? e("id", "=", course.design_id) : e.and([e("is_default", "=", true), e("church_id", course.church_id ? "=" : "is", course.church_id)])))
      .executeTakeFirst(),
  ];
  const held = await tx.selectFrom("certificate").select("code").where("course_id", "=", course.id).where("person_id", "=", personId).where("revoked_at", "is", null).executeTakeFirst();
  if (held) return held.code;
  const code = newCode();
  await tx
    .insertInto("certificate")
    .values({
      code,
      church_id: course.church_id,
      course_id: course.id,
      person_id: personId,
      person_name: person.full_name ?? "Learner",
      course_title: course.title,
      issuer: church?.name ?? "DaveUp",
      design: JSON.stringify(CertConfigSchema.parse(design?.config ?? {})),
      steps: Number(steps.n),
      completed_on: new Date().toLocaleDateString("en-CA", { timeZone: config.timeZone }),
      issued_by: by,
    })
    .execute();
  return code;
}

/** A completion was undone: its certificate stops being valid. */
export async function withdrawCertificate(tx: Tx, courseId: string, personId: string, by: string): Promise<void> {
  await tx.updateTable("certificate").set({ revoked_at: new Date(), revoked_by: by, revoke_reason: "Completion undone" }).where("course_id", "=", courseId).where("person_id", "=", personId).where("revoked_at", "is", null).execute();
}

/** Whose certificates this person manages: their organization's, or DaveUp's. */
function managed(v: Viewer): string | null {
  if (v.isAdmin && v.churchId) return v.churchId;
  if (v.staff) return null;
  throw forbidden("Only administrators manage certificates");
}

export async function certificateRoutes(app: FastifyInstance) {
  app.get("/certificates", async (req): Promise<CertificateDto[]> => {
    const { personId } = requireAuth(req);
    const rows = await ownerDb.selectFrom("certificate").selectAll().where("person_id", "=", personId).orderBy("created_at", "desc").execute();
    return rows.map(dto);
  });

  /** Public: anyone with the code can check it. */
  app.get("/certificates/check/:code", async (req): Promise<CertificateCheckDto> => {
    const { code } = parse(z.object({ code: z.string().trim().max(40) }), req.params);
    const c = await ownerDb.selectFrom("certificate").selectAll().where("code", "=", code.toUpperCase()).executeTakeFirst();
    if (!c) return { found: false, revoked: false, certificate: null };
    if (c.revoked_at) return { found: true, revoked: true, certificate: null };
    const { id: _id, revoked: _revoked, ...certificate } = dto(c);
    return { found: true, revoked: false, certificate };
  });

  app.get("/teach/certificates", async (req): Promise<CertificateDto[]> => {
    const churchId = managed(await viewer(req));
    const rows = await ownerDb.selectFrom("certificate").selectAll().where("church_id", churchId ? "=" : "is", churchId).orderBy("created_at", "desc").limit(1000).execute();
    return rows.map(dto);
  });

  async function held(v: Viewer, id: string) {
    const churchId = managed(v);
    const c = await ownerDb.selectFrom("certificate").selectAll().where("id", "=", id).executeTakeFirst();
    if (!c || c.church_id !== churchId) throw notFound("Certificate not found");
    if (c.revoked_at) throw conflict("REVOKED", "This certificate is already revoked");
    return c;
  }

  app.post("/teach/certificates/:id/revoke", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const c = await held(v, parse(IdParam, req.params).id);
    const { reason } = parse(RevokeSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const r = await tx.updateTable("certificate").set({ revoked_at: new Date(), revoked_by: v.personId, revoke_reason: reason }).where("id", "=", c.id).where("revoked_at", "is", null).executeTakeFirst();
      if (Number(r.numUpdatedRows) === 1) await notify(tx, c.church_id, [c.person_id], "certificate.revoked", { courseTitle: c.course_title, issuer: c.issuer });
    });
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "certificate.revoked", targetType: "certificate", targetId: c.id, data: { code: c.code } }).catch(() => {});
    return { ok: true };
  });

  app.post("/teach/certificates/:id/reissue", async (req): Promise<CertificateDto> => {
    const v = await viewer(req);
    const c = await held(v, parse(IdParam, req.params).id);
    const { personName } = parse(ReissueSchema, req.body);
    const fresh = await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("certificate").set({ revoked_at: new Date(), revoked_by: v.personId, revoke_reason: "Corrected and reissued" }).where("id", "=", c.id).execute();
      return tx
        .insertInto("certificate")
        .values({ code: newCode(), church_id: c.church_id, course_id: c.course_id, person_id: c.person_id, person_name: personName, course_title: c.course_title, issuer: c.issuer, design: JSON.stringify(c.design), steps: c.steps, completed_on: c.completed_on, issued_by: v.personId })
        .returningAll()
        .executeTakeFirstOrThrow();
    });
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "certificate.reissued", targetType: "certificate", targetId: fresh.id, data: { from: c.code, to: fresh.code } }).catch(() => {});
    return dto(fresh);
  });

  // ---- Designs ----

  const designs = async (churchId: string | null): Promise<CertDesignDto[]> => {
    const rows = await ownerDb
      .selectFrom("certificate_design as d")
      .selectAll("d")
      .select((e) => e.selectFrom("course as c").select((x) => x.fn.countAll<string>().as("n")).whereRef("c.design_id", "=", "d.id").as("n"))
      .where("d.church_id", churchId ? "=" : "is", churchId)
      .orderBy("d.is_default", "desc")
      .orderBy("d.created_at")
      .execute();
    return rows.map((d) => ({ id: d.id, name: d.name, isDefault: d.is_default, config: CertConfigSchema.parse(d.config ?? {}) as CertConfig, courses: Number(d.n ?? 0) }));
  };

  // Instructors choose a design for their course; only administrators change them.
  app.get("/teach/designs", async (req): Promise<CertDesignDto[]> => {
    const v = await viewer(req);
    if (!v.staff && !v.isAdmin && !v.instructor) throw forbidden();
    return designs(v.isAdmin || v.instructor ? v.churchId : null);
  });

  async function saveDesign(v: Viewer, id: string | null, body: unknown): Promise<CertDesignDto[]> {
    const churchId = managed(v);
    const b = parse(CertDesignSchema, body);
    await ownerDb.transaction().execute(async (tx) => {
      const any = await tx.selectFrom("certificate_design").select("id").where("church_id", churchId ? "=" : "is", churchId).where("is_default", "=", true).forUpdate().executeTakeFirst();
      // The first design is the default.
      const isDefault = b.isDefault || !any || any.id === id;
      if (isDefault && any && any.id !== id) await tx.updateTable("certificate_design").set({ is_default: false }).where("id", "=", any.id).execute();
      const values = { name: b.name, config: JSON.stringify(b.config), is_default: isDefault };
      if (!id) return void (await tx.insertInto("certificate_design").values({ church_id: churchId, ...values }).execute());
      const r = await tx.updateTable("certificate_design").set({ ...values, updated_at: new Date() }).where("id", "=", id).where("church_id", churchId ? "=" : "is", churchId).executeTakeFirst();
      if (Number(r.numUpdatedRows) !== 1) throw notFound("Design not found");
    });
    return designs(churchId);
  }
  app.post("/teach/designs", async (req) => saveDesign(await viewer(req), null, req.body));
  app.put("/teach/designs/:id", async (req) => saveDesign(await viewer(req), parse(IdParam, req.params).id, req.body));
}
