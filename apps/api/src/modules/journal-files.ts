// Files people keep in their Journal (photos, recordings, documents), the
// materials attached to an entry, and private notes linked to a page or a
// moment of a material. Opening a file needs access to something it is in.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { FILE_MAX_BYTES, JOURNAL_STORAGE_BYTES, JournalUploadSchema, MaterialNoteSchema, MaterialSchema, type JournalFileDto, type JournalStorageDto, type LibraryUploadTicketDto, type MaterialDetailDto, type MaterialDto, type MaterialKind, type MaterialNoteDto } from "@daveup/shared";
import { fileLocked, livePayment } from "../lib/paid-items";
import { ownerDb } from "../db/pool";
import { currentMembership, requireAuth } from "../lib/context";
import { AppError, badRequest, conflict, notFound, parse } from "../lib/errors";
import { getStorage, LocalStorage } from "../lib/storage";
import { serveFile } from "../lib/serve";
import { entryFor, fileHref, itemFor, ownFile } from "../lib/together";
import { eventMaterialFor } from "./events";

const IdParam = z.object({ id: z.string().uuid() });
const storageOr503 = () => {
  const s = getStorage();
  if (!s) throw new AppError(503, "FILES_UNAVAILABLE", "File sharing is not set up on this server yet");
  return s;
};
const cleanName = (n: string) => (n.split(/[\\/]/).pop() ?? "file").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "file";
const cleanMime = (m: string) => {
  const t = m.toLowerCase().split(";")[0]!.trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(t) ? t : "application/octet-stream";
};
const fileDto = (f: { id: string; name: string; mime: string; size_bytes: string }): JournalFileDto => ({ id: f.id, name: f.name, mime: f.mime, size: Number(f.size_bytes), url: fileHref(f.id) });

async function usedBy(personId: string): Promise<number> {
  const r = await ownerDb.selectFrom("journal_file").select(sql<string>`coalesce(sum(size_bytes), 0)`.as("n")).where("person_id", "=", personId).where((e) => e.or([e("status", "=", "ready"), e("created_at", ">", new Date(Date.now() - 3_600_000))])).executeTakeFirstOrThrow();
  return Number(r.n);
}

/** Can this person open the file through something they can open? */
async function mayOpen(personId: string, file: { id: string; person_id: string }): Promise<{ ok: boolean; download: boolean }> {
  const fileId = file.id;
  const yes = { ok: true, download: true };
  const ok = async (p: Promise<unknown>) => p.then(() => true, () => false);
  const cards = await ownerDb.selectFrom("board_card").select("board_id").where("photo_id", "=", fileId).execute();
  for (const c of cards) if (await ok(itemFor(personId, c.board_id))) return yes;
  const pf = await ownerDb.selectFrom("project_file").select("project_id").where("file_id", "=", fileId).execute();
  for (const p of pf) if (await ok(itemFor(personId, p.project_id))) return yes;
  const entries = await sql<{ id: string }>`
    select entry_id as id from journal_material where file_id = ${fileId}
    -- Only its owner's entries count: naming someone else's file in mine opens nothing.
    union select id from journal_entry where person_id = ${file.person_id} and (details->>'photoId' = ${fileId} or details->>'voiceId' = ${fileId})`.execute(ownerDb);
  for (const e of entries.rows) if (await ok(entryFor(personId, e.id))) return yes;
  const ev = await ownerDb.selectFrom("event_material_version").select("material_id").where("file_id", "=", fileId).execute();
  for (const m of ev) {
    const found = await eventMaterialFor(personId, m.material_id).catch(() => null);
    if (found) return { ok: true, download: found.dto.download || found.team };
  }
  return { ok: false, download: false };
}

export function kindOf(mime: string | null | undefined, url: string | null): MaterialKind {
  if (url) return "link";
  return mime?.startsWith("audio/") ? "audio" : mime?.startsWith("video/") ? "video" : "file";
}

export async function journalFileRoutes(app: FastifyInstance) {
  app.post("/journal-files", async (req, reply): Promise<LibraryUploadTicketDto> => {
    const { personId } = requireAuth(req);
    const b = parse(JournalUploadSchema, req.body);
    const storage = storageOr503();
    if (b.size > FILE_MAX_BYTES) throw badRequest("TOO_LARGE", `Files can be up to ${Math.round(FILE_MAX_BYTES / 1024 / 1024)} MB`);
    if ((await usedBy(personId)) + b.size > JOURNAL_STORAGE_BYTES) throw conflict("STORAGE_FULL", "Your Journal storage is full. Remove large files, then try again. Text still saves.");
    const id = crypto.randomUUID();
    const key = `journal/${personId}/${id}`;
    const mime = cleanMime(b.mime);
    await ownerDb.insertInto("journal_file").values({ id, person_id: personId, name: cleanName(b.name), mime, size_bytes: b.size, storage_key: key }).execute();
    const target = storage.uploadTarget(id, key, mime);
    reply.code(201);
    return { fileId: id, uploadUrl: storage instanceof LocalStorage ? `/api/journal-files/${id}/content` : target.url, headers: target.headers };
  });

  // Local storage only: the bytes arrive as a raw stream.
  await app.register(async (raw) => {
    raw.removeAllContentTypeParsers();
    raw.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
    raw.put("/journal-files/:id/content", { bodyLimit: FILE_MAX_BYTES + 1024 }, async (req): Promise<{ ok: true }> => {
      const { personId } = requireAuth(req);
      const { id } = parse(IdParam, req.params);
      const storage = storageOr503();
      const f = await ownerDb.selectFrom("journal_file").selectAll().where("id", "=", id).where("person_id", "=", personId).executeTakeFirst();
      if (!f || !(storage instanceof LocalStorage)) throw notFound();
      if (f.status !== "pending") throw conflict("ALREADY_UPLOADED", "This file is already uploaded");
      try {
        await storage.write(f.storage_key, req.body as never, Number(f.size_bytes));
      } catch (err) {
        if (err instanceof Error && err.message === "TOO_LARGE") throw badRequest("SIZE_MISMATCH", "The file is bigger than declared");
        throw err;
      }
      return { ok: true };
    });
  });

  app.post("/journal-files/:id/complete", async (req): Promise<JournalFileDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const storage = storageOr503();
    const f = await ownerDb.selectFrom("journal_file").selectAll().where("id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    if (!f) throw notFound();
    if (f.status === "pending") {
      const stored = await storage.size(f.storage_key);
      if (stored === null) throw badRequest("NOT_UPLOADED", "The upload did not finish. Please try again.");
      if (stored !== Number(f.size_bytes)) {
        await storage.remove(f.storage_key).catch(() => {});
        throw badRequest("SIZE_MISMATCH", "The uploaded file does not match. Please try again.");
      }
      await ownerDb.updateTable("journal_file").set({ status: "ready" }).where("id", "=", id).execute();
    }
    return fileDto(f);
  });

  app.get("/journal-files", async (req): Promise<JournalStorageDto> => {
    const { personId } = requireAuth(req);
    const rows = await ownerDb.selectFrom("journal_file").selectAll().where("person_id", "=", personId).where("status", "=", "ready").orderBy("size_bytes", "desc").limit(300).execute();
    return { used: await usedBy(personId), limit: JOURNAL_STORAGE_BYTES, files: rows.map((f) => ({ ...fileDto(f), createdAt: f.created_at.toISOString() })) };
  });

  /** Delete one of my files, everywhere it is used. */
  app.delete("/journal-files/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const f = await ownerDb.selectFrom("journal_file").selectAll().where("id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    if (!f) throw notFound("File not found");
    await storageOr503().remove(f.storage_key);
    await ownerDb.deleteFrom("journal_file").where("id", "=", id).execute();
    return { ok: true };
  });

  app.get("/journal-files/:id/download", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { inline } = parse(z.object({ inline: z.enum(["0", "1"]).optional() }), req.query);
    const f = await ownerDb.selectFrom("journal_file").selectAll().where("id", "=", id).where("status", "=", "ready").executeTakeFirst();
    if (!f) throw notFound("File not found");
    let viewOnly = false;
    if (f.person_id !== personId) {
      const may = await mayOpen(personId, f);
      if (!may.ok) throw notFound("File not found");
      viewOnly = !may.download;
    }
    return serveFile(reply, f, inline === "1", viewOnly);
  });

  // ---- Materials in an entry ----

  const materialQuery = () =>
    ownerDb
      .selectFrom("journal_material as m")
      .leftJoin("journal_file as f", "f.id", "m.file_id")
      .leftJoin("library_file as l", "l.id", "m.library_id")
      .select(["m.id", "m.entry_id", "m.session_id", "m.kind", "m.title", "m.speaker", "m.url", "m.file_id", "m.library_id", "f.mime", "f.size_bytes", "l.mime as l_mime", "l.size_bytes as l_size"]);
  type Row = Awaited<ReturnType<ReturnType<typeof materialQuery>["executeTakeFirstOrThrow"]>>;
  const href = (m: Row) => (m.file_id ? fileHref(m.file_id) : m.library_id ? `/api/library/${m.library_id}/download?inline=1` : m.url!);
  const mimeOf = (m: Row) => m.mime ?? m.l_mime ?? null;
  async function materials(personId: string, entryId: string): Promise<MaterialDto[]> {
    const rows = await materialQuery()
      .select((e) => e.selectFrom("material_note as n").select(sql<string>`count(*)`.as("n")).whereRef("n.material_id", "=", "m.id").where("n.person_id", "=", personId).as("notes"))
      .where("m.entry_id", "=", entryId)
      .orderBy("m.created_at")
      .execute();
    return rows.map((m) => ({ id: m.id, entryId: m.entry_id, sessionId: m.session_id, kind: m.kind, title: m.title, speaker: m.speaker, url: href(m), external: !!m.url, mime: mimeOf(m), size: m.size_bytes || m.l_size ? Number(m.size_bytes ?? m.l_size) : null, notes: Number(m.notes ?? 0) }));
  }

  app.get("/journal/:id/materials", async (req): Promise<MaterialDto[]> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await entryFor(personId, id);
    return materials(personId, id);
  });

  app.post("/journal/:id/materials", async (req, reply): Promise<MaterialDto[]> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(MaterialSchema, req.body);
    await entryFor(personId, id, "owner");
    const fileId = await ownFile(personId, b.fileId);
    if (b.libraryId) await libraryVisible(personId, b.libraryId);
    await ownerDb.insertInto("journal_material").values({ entry_id: id, session_id: b.sessionId, kind: b.kind, title: b.title, speaker: b.speaker, file_id: fileId, library_id: b.libraryId ?? null, url: b.url ?? null }).execute();
    reply.code(201);
    return materials(personId, id);
  });

  /** A Resources file I can open: DaveUp's, or my organization's. */
  async function libraryVisible(personId: string, fileId: string) {
    const f = await ownerDb
      .selectFrom("library_file as f")
      .select("f.id")
      .where("f.id", "=", fileId)
      .where("f.status", "=", "ready")
      .where((e) => e.or([e("f.church_id", "is", null), e.exists(e.selectFrom("membership as m").select("m.id").whereRef("m.church_id", "=", "f.church_id").where("m.person_id", "=", personId).where("m.status", "=", "approved"))]))
      .executeTakeFirst();
    if (!f) throw badRequest("NO_FILE", "That file is no longer in the library");
    if (await fileLocked(personId, fileId)) throw badRequest("PAID_ITEM", "Buy this item before adding it to your notes");
  }

  app.delete("/materials/:id", async (req): Promise<MaterialDto[]> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const m = await ownerDb.selectFrom("journal_material").select("entry_id").where("id", "=", id).executeTakeFirst();
    if (!m) throw notFound("Material not found");
    await entryFor(personId, m.entry_id, "owner");
    await ownerDb.deleteFrom("journal_material").where("id", "=", id).execute();
    return materials(personId, m.entry_id);
  });

  // ---- Reading a material, with my own notes. Nobody else can read them. ----

  const MaterialParam = z.object({ from: z.enum(["entry", "event"]), id: z.string().uuid() });
  async function detail(personId: string, from: "entry" | "event", id: string): Promise<MaterialDetailDto> {
    const col = from === "entry" ? "material_id" : "event_material_id";
    const notes = async (): Promise<MaterialNoteDto[]> =>
      (await ownerDb.selectFrom("material_note").selectAll().where(col, "=", id).where("person_id", "=", personId).orderBy("page").orderBy("seconds").orderBy("created_at").execute()).map((n) => ({ id: n.id, body: n.body, page: n.page, seconds: n.seconds, quote: n.quote, version: n.version, createdAt: n.created_at.toISOString() }));
    if (from === "entry") {
      const m = await materialQuery().where("m.id", "=", id).executeTakeFirst();
      if (!m) throw notFound("Material not found");
      await entryFor(personId, m.entry_id);
      return { title: m.title, speaker: m.speaker, url: href(m), external: !!m.url, mime: mimeOf(m), kind: m.kind, download: !m.library_id, version: null, notes: await notes() };
    }
    const { dto, href: at, external } = await eventMaterialFor(personId, id);
    return { title: dto.title, speaker: dto.presenter, url: at, external, mime: dto.mime, kind: dto.kind, download: dto.download, version: dto.version, notes: await notes() };
  }
  app.get("/materials/:from/:id", async (req) => {
    const { from, id } = parse(MaterialParam, req.params);
    return detail(requireAuth(req).personId, from, id);
  });
  app.post("/materials/:from/:id/notes", async (req, reply): Promise<MaterialDetailDto> => {
    const { personId } = requireAuth(req);
    const { from, id } = parse(MaterialParam, req.params);
    const b = parse(MaterialNoteSchema, req.body);
    const m = await detail(personId, from, id);
    await ownerDb.insertInto("material_note").values({ person_id: personId, material_id: from === "entry" ? id : null, event_material_id: from === "event" ? id : null, version: m.version, ...b }).execute();
    reply.code(201);
    return detail(personId, from, id);
  });
  app.delete("/materials/:from/:id/notes/:noteId", async (req): Promise<MaterialDetailDto> => {
    const { personId } = requireAuth(req);
    const { from, id, noteId } = parse(MaterialParam.extend({ noteId: z.string().uuid() }), req.params);
    await ownerDb.deleteFrom("material_note").where("id", "=", noteId).where("person_id", "=", personId).execute();
    return detail(personId, from, id);
  });

  /** Resources files I could add to a note (the picker). */
  app.get("/materials/library", async (req): Promise<{ id: string; title: string; name: string; mime: string; size: number; url: string }[]> => {
    const auth = requireAuth(req);
    const m = await currentMembership(auth.personId, auth.activeChurchId, auth.personal);
    const churchId = m?.status === "approved" ? m.churchId : null;
    const rows = await ownerDb
      .selectFrom("resource as r")
      .innerJoin("library_file as f", "f.id", "r.file_id")
      .select(["f.id", "r.title", "f.name", "f.mime", "f.size_bytes"])
      .where("f.status", "=", "ready")
      // Paid items only once bought.
      .where((e) => e.or([e("r.price_kobo", "is", null), e.exists(e.selectFrom("access_payment as p").select("p.id").whereRef("p.resource_id", "=", "r.id").where("p.person_id", "=", auth.personId).where(livePayment("p"), "=", true))]))
      .where((e) => (churchId ? e.or([e("r.church_id", "is", null), e("r.church_id", "=", churchId)]) : e("r.church_id", "is", null)))
      .orderBy("r.created_at", "desc")
      .limit(300)
      .execute();
    return rows.map((r) => ({ id: r.id, title: r.title, name: r.name, mime: r.mime, size: Number(r.size_bytes), url: `/api/library/${r.id}/download?inline=1` }));
  });
}
