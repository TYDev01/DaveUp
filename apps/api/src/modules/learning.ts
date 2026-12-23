// The Library (documents, videos and links) and the files behind it. Courses
// are in academy.ts, which shares the access rules written here.
//
// Every item is DaveUp's (church_id NULL: seen by everyone signed in, managed
// by DaveUp staff) or one organization's (seen by its approved members,
// managed by its administrators). DaveUp content has no organization, so this
// module uses the owner connection with the checks written out here.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { join } from "node:path";
import { z } from "zod";
import {
  FILE_MAX_BYTES,
  LibraryUploadSchema,
  OffSaleSchema,
  ResourceSchema,
  type LibraryFileDto,
  type LibraryRightsDto,
  type LibraryScope,
  type LibraryUploadTicketDto,
  type ResourceDto,
  type ResourceListDto,
  libraryItemType,
  staffCan,
} from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { currentMembership, requireAuth, staffAccess } from "../lib/context";
import { assertStorage, UPLOAD_HOLD_MS, warnStorage } from "../lib/limits";
import { AppError, badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { LocalStorage, contentDisposition, getStorage, isInlineSafe, isS3 } from "../lib/storage";
import { audit } from "../lib/audit";
import { accessTo, assertNoBuyers, fileLocked, saleDto, saleValues, selling, type Access } from "../lib/paid-items";

export const IdParam = z.object({ id: z.string().uuid() });
const DownloadQuery = z.object({ inline: z.enum(["0", "1"]).optional() });

export interface Viewer {
  personId: string;
  /** The organization whose content they see (approved members only). */
  churchId: string | null;
  orgName: string | null;
  isAdmin: boolean;
  /** Approved to teach in this organization. */
  instructor: boolean;
  staff: boolean;
}

/**
 * Members see DaveUp's and their organization's content; DaveUp staff see
 * DaveUp's even without an organization. With `open` (the Library), anyone
 * signed in sees DaveUp's content, organization or not.
 */
export async function viewer(req: FastifyRequest, open = false): Promise<Viewer> {
  const { personId, activeChurchId, personal } = requireAuth(req);
  const [m, staff] = await Promise.all([currentMembership(personId, activeChurchId, personal), staffAccess(personId).then((a) => staffCan(a, "learn"))]);
  const member = m && m.status === "approved" && m.churchStatus !== "suspended" ? m : null;
  if (!member && !staff && !open) throw forbidden("Join your organization first");
  const teaches = member ? await ownerDb.selectFrom("church_instructor").select("person_id").where("church_id", "=", member.churchId).where("person_id", "=", personId).executeTakeFirst() : null;
  const org = member ? await ownerDb.selectFrom("church").select("name").where("id", "=", member.churchId).executeTakeFirst() : null;
  return { personId, churchId: member?.churchId ?? null, orgName: org?.name ?? null, isAdmin: !!member?.isAdmin, instructor: !!teaches, staff };
}

export const rights = (v: Viewer): LibraryRightsDto => ({ daveup: v.staff, org: v.isAdmin, orgName: v.orgName });
export const canEdit = (v: Viewer, churchId: string | null) => (churchId === null ? v.staff : v.isAdmin && v.churchId === churchId);
export const canSee = (v: Viewer, churchId: string | null) => churchId === null || churchId === v.churchId;
export const scopeOf = (churchId: string | null): LibraryScope => (churchId === null ? "daveup" : "org");

/** The organization a new item belongs to, after checking the viewer may add there. */
export function churchFor(v: Viewer, scope: LibraryScope): string | null {
  if (scope === "daveup") {
    if (!v.staff) throw forbidden("Only DaveUp staff can add content for every organization");
    return null;
  }
  if (!v.isAdmin || !v.churchId) throw forbidden("Only your organization's administrators can add content");
  return v.churchId;
}

function requireStorage() {
  const s = getStorage();
  if (!s) throw new AppError(503, "FILES_UNAVAILABLE", "File uploads are not set up on this server yet");
  return s;
}

const cleanName = (name: string) => (name.split(/[\\/]/).pop() ?? "file").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "file";
const cleanMime = (mime: string) => {
  const m = mime.toLowerCase().split(";")[0]!.trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(m) ? m : "application/octet-stream";
};

export function fileDto(f: { id: string; name: string; mime: string; size_bytes: string | number } | null | undefined): LibraryFileDto | null {
  return f ? { id: f.id, name: f.name, mime: f.mime, size: Number(f.size_bytes), url: `/api/library/${f.id}/download` } : null;
}

/** A ready file in the same place (DaveUp or the organization) as the item it is attached to. */
export async function attachable(fileId: string | null | undefined, churchId: string | null): Promise<string | null> {
  if (!fileId) return null;
  const f = await ownerDb.selectFrom("library_file").select(["church_id", "status"]).where("id", "=", fileId).executeTakeFirst();
  if (!f || f.status !== "ready" || f.church_id !== churchId) throw badRequest("FILE_NOT_READY", "That file is not uploaded yet. Please add it again.");
  return fileId;
}

// ---- Queries ----

function resourceQuery() {
  return ownerDb
    .selectFrom("resource as r")
    .leftJoin("library_file as f", "f.id", "r.file_id")
    .select(["r.id", "r.church_id", "r.title", "r.description", "r.category", "r.kind", "r.url", "r.created_at", "r.price_kobo", "r.access_months", "r.refund_terms", "r.off_sale", "f.id as f_id", "f.name as f_name", "f.mime as f_mime", "f.size_bytes as f_size"]);
}

type ResourceRow = Awaited<ReturnType<ReturnType<typeof resourceQuery>["executeTakeFirstOrThrow"]>>;

async function resourceDtos(rows: ResourceRow[], v: Viewer): Promise<ResourceDto[]> {
  const paid = rows.filter((r) => r.price_kobo).map((r) => r.id);
  const [bought, sells] = await Promise.all([accessTo(v.personId, "resource", paid), paid.length ? selling(v.churchId) : { ok: false }]);
  return rows
    .filter((r) => !r.off_sale || canEdit(v, r.church_id) || bought.get(r.id)?.state === "active")
    .map((r) => resourceDto(r, v, sells.ok && !r.off_sale, bought.get(r.id)));
}

function resourceDto(r: ResourceRow, v: Viewer, onSale: boolean, access: Access | undefined): ResourceDto {
  const locked = !!r.price_kobo && !canEdit(v, r.church_id) && access?.state !== "active";
  return {
    id: r.id,
    scope: scopeOf(r.church_id),
    title: r.title,
    description: r.description,
    category: r.category,
    kind: r.kind,
    type: libraryItemType({ kind: r.kind, file: r.f_mime ? { mime: r.f_mime } : null }),
    url: locked ? null : r.url,
    file: r.f_id && !locked ? fileDto({ id: r.f_id, name: r.f_name!, mime: r.f_mime!, size_bytes: r.f_size! }) : null,
    createdAt: r.created_at.toISOString(),
    canEdit: canEdit(v, r.church_id),
    sale: saleDto(r, onSale, access),
    locked,
    offSale: r.off_sale,
  };
}

const oneResource = async (id: string, v: Viewer) => (await resourceDtos([await resourceQuery().where("r.id", "=", id).executeTakeFirstOrThrow()], v))[0]!;

/** A paid item this person can see, with what they need to buy it. */
export async function resourceToBuy(v: Viewer, id: string): Promise<{ churchId: string; dto: ResourceDto }> {
  const r = await resourceQuery().where("r.id", "=", id).executeTakeFirst();
  const [dto] = r && canSee(v, r.church_id) ? await resourceDtos([r], v) : [];
  if (!r?.church_id || !dto?.sale) throw notFound("Resource not found");
  return { churchId: r.church_id, dto };
}

export async function learningRoutes(app: FastifyInstance) {
  // ---- Files for resources and lessons ----

  app.post("/library/uploads", async (req, reply): Promise<LibraryUploadTicketDto> => {
    const v = await viewer(req, true);
    const body = parse(LibraryUploadSchema, req.body);
    if (body.size > FILE_MAX_BYTES) throw badRequest("TOO_LARGE", `Files can be up to ${Math.round(FILE_MAX_BYTES / 1024 / 1024)} MB`);
    // Instructors upload lesson files; only administrators add to the Library itself.
    const churchId = body.scope === "org" && v.instructor ? v.churchId : churchFor(v, body.scope);
    const storage = requireStorage();
    const id = crypto.randomUUID();
    const key = join("library", churchId ?? "daveup", id);
    const mime = cleanMime(body.mime);
    await ownerDb.transaction().execute(async (tx) => {
      // DaveUp's own Library has no limit.
      if (churchId) await assertStorage(tx, churchId, body.size, tx);
      await tx.insertInto("library_file").values({ id, church_id: churchId, uploader_id: v.personId, name: cleanName(body.name), mime, size_bytes: body.size, storage_key: key }).execute();
    });
    const target = storage.uploadTarget(id, key, mime);
    reply.code(201);
    // Local storage receives the bytes through this API (see below), not the chat upload address.
    return { fileId: id, uploadUrl: storage instanceof LocalStorage ? `/api/library/${id}/content` : target.url, headers: target.headers };
  });

  // Local storage only: receive the bytes through the API, as a raw stream.
  await app.register(async (raw) => {
    raw.removeAllContentTypeParsers();
    raw.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
    raw.put("/library/:id/content", { bodyLimit: FILE_MAX_BYTES + 1024 }, async (req): Promise<{ ok: true }> => {
      const { personId } = requireAuth(req);
      const { id } = parse(IdParam, req.params);
      const storage = requireStorage();
      if (!(storage instanceof LocalStorage)) throw notFound();
      const f = await ownerDb.selectFrom("library_file").selectAll().where("id", "=", id).executeTakeFirst();
      if (!f || f.uploader_id !== personId) throw notFound();
      if (f.status !== "pending") throw conflict("ALREADY_UPLOADED", "This file is already uploaded");
      try {
        await storage.write(f.storage_key, req.body as NodeJS.ReadableStream as never, Number(f.size_bytes));
      } catch (err) {
        if (err instanceof Error && err.message === "TOO_LARGE") throw badRequest("SIZE_MISMATCH", "The file is bigger than declared");
        throw err;
      }
      return { ok: true };
    });
  });

  app.post("/library/:id/complete", async (req): Promise<LibraryFileDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const storage = requireStorage();
    const f = await ownerDb.selectFrom("library_file").selectAll().where("id", "=", id).executeTakeFirst();
    if (!f || f.uploader_id !== personId) throw notFound();
    if (f.status === "pending") {
      const stored = await storage.size(f.storage_key);
      if (stored === null) throw badRequest("NOT_UPLOADED", "The upload did not finish. Please try again.");
      if (stored !== Number(f.size_bytes)) {
        await storage.remove(f.storage_key).catch(() => {});
        throw badRequest("SIZE_MISMATCH", "The uploaded file does not match. Please try again.");
      }
      await ownerDb.transaction().execute(async (tx) => {
        // Its room was held for an hour; after that it has to fit again.
        if (f.church_id && Date.now() - f.created_at.getTime() > UPLOAD_HOLD_MS) await assertStorage(tx, f.church_id, Number(f.size_bytes), tx);
        await tx.updateTable("library_file").set({ status: "ready" }).where("id", "=", id).execute();
      });
      if (f.church_id) await warnStorage(f.church_id).catch((err) => req.log.warn({ err }, "could not check how full storage is"));
    }
    return fileDto(f)!;
  });

  app.get("/library/:id/download", async (req, reply) => {
    const v = await viewer(req, true);
    const { id } = parse(IdParam, req.params);
    const { inline } = parse(DownloadQuery, req.query);
    const storage = requireStorage();
    const f = await ownerDb.selectFrom("library_file").selectAll().where("id", "=", id).executeTakeFirst();
    if (!f || f.status !== "ready" || !canSee(v, f.church_id)) throw notFound("File not found");
    if (await fileLocked(v.personId, id)) throw forbidden("Buy this to open it");
    const show = inline === "1" && isInlineSafe(f.mime);
    reply.header("cache-control", "private, max-age=300");
    reply.header("x-content-type-options", "nosniff");
    if (isS3(storage)) return reply.redirect(storage.downloadUrl(f.storage_key, f.name, f.mime, show), 302);
    const local = storage as LocalStorage;
    if ((await local.size(f.storage_key)) === null) throw notFound("File not found");
    reply.header("content-type", show ? f.mime : "application/octet-stream");
    reply.header("content-length", String(f.size_bytes));
    reply.header("content-disposition", contentDisposition(f.name, show));
    reply.header("content-security-policy", "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    return reply.send(local.read(f.storage_key));
  });

  // ---- Resource Centre ----

  app.get("/resources", async (req): Promise<ResourceListDto> => {
    const v = await viewer(req, true);
    const rows = await resourceQuery()
      .where((e) => (v.churchId ? e.or([e("r.church_id", "is", null), e("r.church_id", "=", v.churchId)]) : e("r.church_id", "is", null)))
      .orderBy("r.created_at", "desc")
      .execute();
    return { resources: await resourceDtos(rows, v), rights: rights(v) };
  });

  app.post("/resources", async (req, reply): Promise<ResourceDto> => {
    const v = await viewer(req, true);
    const b = parse(ResourceSchema, req.body);
    const churchId = churchFor(v, b.scope);
    const sale = await saleValues(churchId, b.sale);
    const fileId = b.kind === "file" ? await attachable(b.fileId, churchId) : null;
    const { id } = await ownerDb
      .insertInto("resource")
      .values({ church_id: churchId, title: b.title, description: b.description || null, category: b.category, kind: b.kind, url: b.kind === "file" ? null : b.url!, file_id: fileId, created_by: v.personId, ...sale })
      .returning("id")
      .executeTakeFirstOrThrow();
    await audit(ownerDb, { churchId, actorId: v.personId, action: "resource.added", targetType: "resource", targetId: id, data: { title: b.title } }).catch(() => {});
    reply.code(201);
    return oneResource(id, v);
  });

  app.put("/resources/:id", async (req): Promise<ResourceDto> => {
    const v = await viewer(req, true);
    const { id } = parse(IdParam, req.params);
    const r = await ownerDb.selectFrom("resource").select(["church_id", "price_kobo", "access_months", "refund_terms"]).where("id", "=", id).executeTakeFirst();
    if (!r || !canSee(v, r.church_id)) throw notFound("Resource not found");
    if (!canEdit(v, r.church_id)) throw forbidden("You cannot change this resource");
    const b = parse(ResourceSchema, { ...(req.body as object), scope: scopeOf(r.church_id) });
    const sale = await saleValues(r.church_id, b.sale, r);
    const fileId = b.kind === "file" ? await attachable(b.fileId, r.church_id) : null;
    await ownerDb
      .updateTable("resource")
      .set({ title: b.title, description: b.description || null, category: b.category, kind: b.kind, url: b.kind === "file" ? null : b.url!, file_id: fileId, ...sale, updated_at: new Date() })
      .where("id", "=", id)
      .execute();
    if (b.sale !== undefined && (r.price_kobo ?? null) !== (sale.price_kobo ?? null))
      await audit(ownerDb, { churchId: r.church_id, actorId: v.personId, action: "resource.price_changed", targetType: "resource", targetId: id, data: { from: r.price_kobo, to: sale.price_kobo ?? null } });
    return oneResource(id, v);
  });

  /** Stop (or go back to) showing an item to people who have not bought it. */
  app.put("/resources/:id/off-sale", async (req): Promise<ResourceDto> => {
    const v = await viewer(req, true);
    const { id } = parse(IdParam, req.params);
    const { off } = parse(OffSaleSchema, req.body);
    const r = await ownerDb.selectFrom("resource").select("church_id").where("id", "=", id).executeTakeFirst();
    if (!r || !canSee(v, r.church_id)) throw notFound("Resource not found");
    if (!canEdit(v, r.church_id)) throw forbidden("You cannot change this resource");
    await ownerDb.updateTable("resource").set({ off_sale: off, updated_at: new Date() }).where("id", "=", id).execute();
    await audit(ownerDb, { churchId: r.church_id, actorId: v.personId, action: off ? "resource.off_sale" : "resource.on_sale", targetType: "resource", targetId: id });
    return oneResource(id, v);
  });

  app.delete("/resources/:id", async (req) => {
    const v = await viewer(req, true);
    const { id } = parse(IdParam, req.params);
    const r = await ownerDb.selectFrom("resource").select(["church_id", "title"]).where("id", "=", id).executeTakeFirst();
    if (!r || !canSee(v, r.church_id)) throw notFound("Resource not found");
    if (!canEdit(v, r.church_id)) throw forbidden("You cannot remove this resource");
    await assertNoBuyers("resource", id, "Take it off sale instead, or refund them first.");
    await ownerDb.deleteFrom("resource").where("id", "=", id).execute();
    await audit(ownerDb, { churchId: r.church_id, actorId: v.personId, action: "resource.removed", targetType: "resource", targetId: id, data: { title: r.title } }).catch(() => {});
    return { ok: true };
  });
}
