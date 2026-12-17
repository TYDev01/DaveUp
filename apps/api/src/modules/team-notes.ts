// Team notes: one note, written together in sections. Each section has a
// revision, so a save made from old words is caught and shown side by side
// instead of overwriting someone. Screens ask for the note every few seconds,
// which also says who is here.
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import {
  NOTE_HERE_SECONDS,
  NOTE_TEMPLATE_SECTIONS,
  PresenceSchema,
  SectionAddSchema,
  SectionInfoSchema,
  SectionTextSchema,
  TeamNoteSchema,
  type NoteTemplate,
  type NoteVersionDto,
  type TeamNoteCardDto,
  type TeamNoteDto,
} from "@daveup/shared";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { requireAuth, requireMember } from "../lib/context";
import { AppError, badRequest, conflict, notFound, parse } from "../lib/errors";
import { itemFor, membersOf, nameOf, requireMemberOf, touch } from "../lib/together";
import { myItems, tasksOf } from "./projects";

const IdParam = z.object({ id: z.string().uuid() });
const SectionParam = IdParam.extend({ sectionId: z.string().uuid() });
const SECTIONS_MAX = 40;
/** Changes by one person to one section within this time are one version. */
const VERSION_MINUTES = 10;
const VERSIONS_KEPT_DAYS = 90;
const since = () => new Date(Date.now() - NOTE_HERE_SECONDS * 1000);

export async function teamNoteRoutes(app: FastifyInstance) {
  async function note(personId: string, id: string): Promise<TeamNoteDto> {
    const { item, access } = await itemFor(personId, id, "view", "note");
    const [sections, here, people, open, tasks, project] = await Promise.all([
      ownerDb
        .selectFrom("note_section as s")
        .leftJoin("person as o", "o.id", "s.owner_id")
        .leftJoin("person as u", "u.id", "s.updated_by")
        .selectAll("s")
        .select(["o.full_name as owner_name", "u.full_name as by_name"])
        .where("s.note_id", "=", id)
        .orderBy("s.position")
        .execute(),
      ownerDb.selectFrom("note_presence").selectAll().where("note_id", "=", id).where("seen_at", ">", since()).execute(),
      membersOf({ item_id: id, entry_id: null }, item.owner_id),
      ownerDb.selectFrom("collab_comment").select(sql<string>`count(*)`.as("n")).where("item_id", "=", id).where("parent_id", "is", null).where("resolved_at", "is", null).executeTakeFirstOrThrow(),
      tasksOf(id, personId, access),
      item.project_id ? itemFor(personId, item.project_id).then((p) => ({ id: p.item.id, title: p.item.title }), () => null) : null,
    ]);
    return {
      id,
      title: item.title,
      mine: access,
      ownerName: await nameOf(item.owner_id),
      project,
      sections: sections.map((s) => ({ id: s.id, name: s.name, body: s.body, owner: s.owner_id ? { personId: s.owner_id, name: s.owner_name ?? "Member" } : null, status: s.status, reviewOn: s.review_on, revision: s.revision, updatedBy: s.by_name, updatedAt: s.updated_at.toISOString() })),
      here: here.flatMap((h) => {
        const m = people.find((p) => p.personId === h.person_id);
        return m ? [{ personId: m.personId, name: m.name, sectionId: h.section_id, editing: h.editing, level: m.level, me: m.personId === personId }] : [];
      }),
      people,
      openComments: Number(open.n),
      tasks,
    };
  }

  app.get("/team-notes", async (req): Promise<TeamNoteCardDto[]> => {
    const { personId } = requireAuth(req);
    const items = (await myItems(personId, "note")).map((n) => n.item);
    if (!items.length) return [];
    const ids = items.map((i) => i.id);
    const [here, mine, projects] = await Promise.all([
      ownerDb.selectFrom("note_presence").select(["note_id", sql<string>`count(*)`.as("n")]).where("note_id", "in", ids).where("seen_at", ">", since()).groupBy("note_id").execute(),
      ownerDb.selectFrom("note_section").select("note_id").distinct().where("note_id", "in", ids).where("owner_id", "=", personId).execute(),
      ownerDb.selectFrom("collab_item").select(["id", "title"]).where("id", "in", [...items.map((i) => i.project_id).filter((p): p is string => !!p), ids[0]!]).execute(),
    ]);
    return items.map((i) => ({ id: i.id, title: i.title, project: i.project_id ? (projects.find((p) => p.id === i.project_id)?.title ?? null) : null, template: (i.config as { template: NoteTemplate }).template, here: Number(here.find((h) => h.note_id === i.id)?.n ?? 0), updatedAt: i.updated_at.toISOString(), mySection: mine.some((m) => m.note_id === i.id) }));
  });

  app.post("/team-notes", async (req, reply): Promise<TeamNoteDto> => {
    const { personId, membership } = await requireMember(req);
    const b = parse(TeamNoteSchema, req.body);
    if (b.projectId) {
      const { item } = await itemFor(personId, b.projectId, "edit", "project");
      if (item.church_id !== membership.churchId) throw badRequest("PERSONAL_PROJECT", "That project does not belong to this organization");
    }
    const names = b.template === "blank" ? [b.firstSection] : NOTE_TEMPLATE_SECTIONS[b.template];
    const id = await ownerDb.transaction().execute(async (tx) => {
      const { id } = await tx.insertInto("collab_item").values({ type: "note", owner_id: personId, church_id: membership.churchId, title: b.title, project_id: b.projectId, config: JSON.stringify({ template: b.template }) }).returning("id").executeTakeFirstOrThrow();
      await tx.insertInto("note_section").values(names.map((name, i) => ({ note_id: id, name, position: i + 1, owner_id: i === 0 ? personId : null, updated_by: personId }))).execute();
      return id;
    });
    reply.code(201);
    return note(personId, id);
  });

  app.get("/team-notes/:id", async (req) => note(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.patch("/team-notes/:id", async (req): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { title } = parse(z.object({ title: z.string().trim().min(1, "Add a title").max(120) }), req.body);
    await itemFor(personId, id, "edit", "note");
    await ownerDb.updateTable("collab_item").set({ title, updated_at: new Date() }).where("id", "=", id).execute();
    return note(personId, id);
  });

  /** "I am here", and where. Answers with the whole note. */
  app.post("/team-notes/:id/here", async (req): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(PresenceSchema, req.body ?? {});
    await itemFor(personId, id, "view", "note");
    const set = { section_id: b.sectionId, editing: b.editing, seen_at: new Date() };
    await ownerDb.insertInto("note_presence").values({ note_id: id, person_id: personId, ...set }).onConflict((oc) => oc.columns(["note_id", "person_id"]).doUpdateSet(set)).execute();
    return note(personId, id);
  });
  app.post("/team-notes/:id/away", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await ownerDb.deleteFrom("note_presence").where("note_id", "=", id).where("person_id", "=", personId).execute();
    return { ok: true };
  });

  const sectionRow = async (noteId: string, sectionId: string, db: Kysely<DB> = ownerDb, lock = false) => {
    let q = db.selectFrom("note_section").selectAll().where("id", "=", sectionId).where("note_id", "=", noteId);
    if (lock) q = q.forUpdate();
    const s = await q.executeTakeFirst();
    if (!s) throw notFound("This section was removed. It can be restored from version history.");
    return s;
  };
  type Section = Awaited<ReturnType<typeof sectionRow>>;
  /** Keep what a section said before this change. One person's quick run of saves is one version. */
  async function keep(tx: Kysely<DB>, s: Section, by: string, always = false) {
    if (!always) {
      const last = await tx.selectFrom("note_version").select(["by_id", "created_at"]).where("note_id", "=", s.note_id).where("section_id", "=", s.id).orderBy("created_at", "desc").limit(1).executeTakeFirst();
      if (last && last.by_id === by && last.created_at.getTime() > Date.now() - VERSION_MINUTES * 60_000) return;
    }
    await tx.insertInto("note_version").values({ note_id: s.note_id, section_id: s.id, by_id: by, sections: JSON.stringify([{ id: s.id, name: s.name, body: s.body }]) }).execute();
    await tx.deleteFrom("note_version").where("note_id", "=", s.note_id).where("name", "is", null).where("created_at", "<", new Date(Date.now() - VERSIONS_KEPT_DAYS * 86_400_000)).execute();
  }

  app.post("/team-notes/:id/sections", async (req, reply): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { name } = parse(SectionAddSchema, req.body);
    await itemFor(personId, id, "edit", "note");
    const at = await ownerDb.selectFrom("note_section").select([sql<number>`coalesce(max(position), 0)`.as("max"), sql<string>`count(*)`.as("n")]).where("note_id", "=", id).executeTakeFirstOrThrow();
    if (Number(at.n) >= SECTIONS_MAX) throw conflict("FULL", `A note can have up to ${SECTIONS_MAX} sections`);
    await ownerDb.insertInto("note_section").values({ note_id: id, name, position: at.max + 1, updated_by: personId }).execute();
    await touch(ownerDb, id);
    reply.code(201);
    return note(personId, id);
  });

  /** Save a section's words. If someone saved first, nothing changes and both are kept for comparing. */
  app.put("/team-notes/:id/sections/:sectionId/text", async (req): Promise<{ revision: number }> => {
    const { personId } = requireAuth(req);
    const { id, sectionId } = parse(SectionParam, req.params);
    const b = parse(SectionTextSchema, req.body);
    await itemFor(personId, id, "edit", "note");
    return ownerDb.transaction().execute(async (tx) => {
      const s = await sectionRow(id, sectionId, tx, true);
      if (s.body === b.body) return { revision: s.revision };
      if (s.revision !== b.revision) throw new AppError(409, "CHANGED", "Someone changed this section. Compare both before saving.");
      await keep(tx, s, personId);
      await tx.updateTable("note_section").set({ body: b.body, revision: s.revision + 1, updated_by: personId, updated_at: new Date() }).where("id", "=", sectionId).execute();
      await touch(tx, id);
      return { revision: s.revision + 1 };
    });
  });

  app.patch("/team-notes/:id/sections/:sectionId", async (req): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id, sectionId } = parse(SectionParam, req.params);
    const b = parse(SectionInfoSchema, req.body);
    const { item } = await itemFor(personId, id, "edit", "note");
    await sectionRow(id, sectionId);
    if (b.ownerId) await requireMemberOf(item, b.ownerId);
    await ownerDb
      .updateTable("note_section")
      .set({ ...(b.name !== undefined ? { name: b.name } : {}), ...(b.ownerId !== undefined ? { owner_id: b.ownerId } : {}), ...(b.status !== undefined ? { status: b.status } : {}), ...(b.reviewOn !== undefined ? { review_on: b.reviewOn } : {}) })
      .where("id", "=", sectionId)
      .execute();
    await touch(ownerDb, id);
    return note(personId, id);
  });

  app.delete("/team-notes/:id/sections/:sectionId", async (req): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id, sectionId } = parse(SectionParam, req.params);
    await itemFor(personId, id, "edit", "note");
    await ownerDb.transaction().execute(async (tx) => {
      const all = await tx.selectFrom("note_section").select("id").where("note_id", "=", id).forUpdate().execute();
      if (all.length < 2) throw conflict("LAST_SECTION", "A note needs at least one section");
      const s = await sectionRow(id, sectionId, tx);
      await keep(tx, s, personId, true);
      await tx.deleteFrom("note_section").where("id", "=", sectionId).execute();
    });
    await touch(ownerDb, id);
    return note(personId, id);
  });

  // ---- Versions ----

  const versions = async (id: string): Promise<NoteVersionDto[]> =>
    (await ownerDb.selectFrom("note_version as v").leftJoin("person as p", "p.id", "v.by_id").selectAll("v").select("p.full_name").where("v.note_id", "=", id).orderBy("v.created_at", "desc").limit(100).execute()).map((v) => ({ id: v.id, name: v.name, sectionId: v.section_id, sections: v.sections as unknown as NoteVersionDto["sections"], by: v.full_name ?? "Former member", createdAt: v.created_at.toISOString() }));

  app.get("/team-notes/:id/versions", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await itemFor(personId, id, "view", "note");
    return versions(id);
  });

  /** Save the whole note as it is now, under a name. Named versions are kept. */
  app.post("/team-notes/:id/versions", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { name } = parse(z.object({ name: z.string().trim().min(1, "Add a name").max(60) }), req.body);
    await itemFor(personId, id, "edit", "note");
    const all = await ownerDb.selectFrom("note_section").select(["id", "name", "body"]).where("note_id", "=", id).orderBy("position").execute();
    await ownerDb.insertInto("note_version").values({ note_id: id, name, by_id: personId, sections: JSON.stringify(all) }).execute();
    reply.code(201);
    return versions(id);
  });

  /** Bring back one section, or every section in the version. What is there now becomes a version too. */
  app.post("/team-notes/:id/versions/:versionId/restore", async (req): Promise<TeamNoteDto> => {
    const { personId } = requireAuth(req);
    const { id, versionId } = parse(IdParam.extend({ versionId: z.string().uuid() }), req.params);
    const { sectionId } = parse(z.object({ sectionId: z.string().uuid().optional() }), req.body ?? {});
    await itemFor(personId, id, "edit", "note");
    const v = await ownerDb.selectFrom("note_version").selectAll().where("id", "=", versionId).where("note_id", "=", id).executeTakeFirst();
    if (!v) throw notFound("Version not found");
    const want = (v.sections as unknown as NoteVersionDto["sections"]).filter((s) => !sectionId || s.id === sectionId);
    if (!want.length) throw notFound("That section is not in this version");
    await ownerDb.transaction().execute(async (tx) => {
      for (const w of want) {
        const now = await tx.selectFrom("note_section").selectAll().where("id", "=", w.id).where("note_id", "=", id).forUpdate().executeTakeFirst();
        if (now) {
          if (now.body === w.body && now.name === w.name) continue;
          await keep(tx, now, personId, true);
          await tx.updateTable("note_section").set({ body: w.body, name: w.name, revision: now.revision + 1, updated_by: personId, updated_at: new Date() }).where("id", "=", w.id).execute();
        } else {
          const { max } = await tx.selectFrom("note_section").select(sql<number>`coalesce(max(position), 0)`.as("max")).where("note_id", "=", id).executeTakeFirstOrThrow();
          await tx.insertInto("note_section").values({ id: w.id, note_id: id, name: w.name, body: w.body, position: max + 1, updated_by: personId }).execute();
        }
      }
    });
    await touch(ownerDb, id);
    return note(personId, id);
  });
}
