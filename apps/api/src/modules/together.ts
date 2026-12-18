// Sharing a journal entry, project, board or team note with people or a Space
// in your organization; comments on them; and reporting something.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  CommentSchema,
  ReportSchema,
  REPORT_REASON_LABEL,
  ShareAddSchema,
  ShareLevelSchema,
  SharedEntryEditSchema,
  type AccessDto,
  type CommunityKind,
  type AccessRowDto,
  type CommentDto,
  type PickDto,
  type ReportDto,
  type SharedEntryDto,
  type SharedItemDto,
  type ShareTarget,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { audit } from "../lib/audit";
import { blockedEitherWay, postMessage } from "../lib/chat";
import { requireAuth, requireMember, requireStaff, staffIdsWith } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { accessRows, atLeast, entryFor, membersOf, nameOf, targetFor } from "../lib/together";
import { contentOf } from "./community";

const Target = z.object({ target: z.enum(["entries", "items"]), id: z.string().uuid() });
const RowParam = Target.extend({ accessId: z.string().uuid() });
const IdParam = z.object({ id: z.string().uuid() });

export async function togetherRoutes(app: FastifyInstance) {
  /** People and Spaces I could add, in my current organization. */
  app.get("/together/people", async (req): Promise<PickDto> => {
    const { personId, membership } = await requireMember(req);
    const { q } = parse(z.object({ q: z.string().trim().max(80).default("") }), req.query);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const blocked = await blockedEitherWay(personId);
    const [people, spaces] = await Promise.all([
      ownerDb
        .selectFrom("membership as m")
        .innerJoin("person as p", "p.id", "m.person_id")
        .select(["p.id", "p.full_name"])
        .where("m.church_id", "=", membership.churchId)
        .where("m.status", "=", "approved")
        .where("p.id", "!=", personId)
        .where("p.full_name", "ilike", like)
        .orderBy("p.full_name")
        .limit(40)
        .execute(),
      ownerDb
        .selectFrom("conversation as c")
        .innerJoin("conversation_member as me", (j) => j.onRef("me.conversation_id", "=", "c.id").on("me.person_id", "=", personId))
        .select(["c.id", "c.name", sql<string>`(select count(*) from conversation_member x where x.conversation_id = c.id)`.as("n")])
        .where("c.church_id", "=", membership.churchId)
        .where("c.kind", "=", "cell")
        .where("c.archived_at", "is", null)
        .where("c.name", "ilike", like)
        .orderBy("c.name")
        .limit(20)
        .execute(),
    ]);
    return { people: people.filter((p) => !blocked.has(p.id)).map((p) => ({ personId: p.id, name: p.full_name ?? "Member" })), spaces: spaces.map((s) => ({ spaceId: s.id, name: s.name ?? "Space", people: Number(s.n) })) };
  });

  async function accessDto(personId: string, target: ShareTarget, id: string): Promise<AccessDto> {
    const t = await targetFor(personId, target, id);
    const rows =
      t.access !== "owner"
        ? []
        : await ownerDb
            .selectFrom("collab_access as a")
            .leftJoin("person as p", "p.id", "a.person_id")
            .leftJoin("conversation as c", "c.id", "a.conversation_id")
            .select(["a.id", "a.person_id", "a.conversation_id", "a.level", "a.wants_edit", "p.full_name", "c.name", sql<string>`(select count(*) from conversation_member x where x.conversation_id = a.conversation_id)`.as("n")])
            .where(t.ref.item_id ? "a.item_id" : "a.entry_id", "=", id)
            .orderBy("a.created_at")
            .execute();
    const church = t.churchId ? await ownerDb.selectFrom("church").select("name").where("id", "=", t.churchId).executeTakeFirst() : null;
    return {
      title: t.title,
      type: t.type,
      ownerId: t.ownerId,
      ownerName: await nameOf(t.ownerId),
      mine: t.access,
      churchName: church?.name ?? null,
      access: rows.map((r): AccessRowDto => ({ id: r.id, personId: r.person_id, spaceId: r.conversation_id, name: (r.person_id ? r.full_name : r.name) ?? "Member", people: r.person_id ? 1 : Number(r.n), level: r.level, wantsEdit: r.wants_edit })),
    };
  }

  app.get("/together/:target/:id/access", async (req) => {
    const { target, id } = parse(Target, req.params);
    return accessDto(requireAuth(req).personId, target, id);
  });

  /** Everyone who can open a project, board or note: to assign a task or mention them. */
  app.get("/together/items/:id/people", async (req) => {
    const t = await targetFor(requireAuth(req).personId, "items", parse(IdParam, req.params).id);
    return membersOf(t.ref, t.ownerId);
  });

  /** Add people or Spaces. Only the owner can; everyone must be in the same organization. */
  app.post("/together/:target/:id/access", async (req, reply): Promise<AccessDto> => {
    const { personId, membership } = await requireMember(req);
    const { target, id } = parse(Target, req.params);
    const b = parse(ShareAddSchema, req.body);
    const t = await targetFor(personId, target, id, "owner");
    if (target === "items" && !t.churchId) throw conflict("PERSONAL_ITEM", "This is personal. Create it under your organization to add people.");
    const churchId = t.churchId ?? membership.churchId;
    if (churchId !== membership.churchId) throw conflict("OTHER_ORG", "This belongs to another organization. Switch to it to add people.");
    const blocked = await blockedEitherWay(personId);
    const wanted = [...new Set(b.personIds)].filter((p) => p !== personId);
    const people = wanted.length ? await ownerDb.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("status", "=", "approved").where("person_id", "in", wanted).execute() : [];
    if (people.length !== wanted.length || wanted.some((p) => blocked.has(p))) throw badRequest("NOT_A_MEMBER", "Someone you chose is outside this organization. Choose a member.");
    const spaceIds = [...new Set(b.spaceIds)];
    const spaces = spaceIds.length
      ? await ownerDb
          .selectFrom("conversation as c")
          .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "c.id").on("cm.person_id", "=", personId))
          .select("c.id")
          .where("c.id", "in", spaceIds)
          .where("c.church_id", "=", churchId)
          .where("c.kind", "=", "cell")
          .where("c.archived_at", "is", null)
          .execute()
      : [];
    if (spaces.length !== spaceIds.length) throw badRequest("NO_SPACE", "Choose a Space you are in");
    const me = await nameOf(personId);
    await ownerDb.transaction().execute(async (tx) => {
      const rows = [...wanted.map((person_id) => ({ person_id, conversation_id: null })), ...spaceIds.map((conversation_id) => ({ person_id: null, conversation_id }))];
      for (const r of rows)
        await tx
          .insertInto("collab_access")
          .values({ ...t.ref, ...r, church_id: churchId, level: b.level, added_by: personId })
          .onConflict((oc) => oc.columns(["item_id", "entry_id", "person_id", "conversation_id"]).doUpdateSet({ level: b.level, wants_edit: false }))
          .execute();
      // Inviting someone again brings back what they left.
      if (wanted.length) await tx.deleteFrom("collab_left").where("person_id", "in", wanted).where("access_id", "in", (e) => e.selectFrom("collab_access").select("id").where(t.ref.item_id ? "item_id" : "entry_id", "=", id)).execute();
      const inSpaces = spaceIds.length ? await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "in", spaceIds).execute() : [];
      const tell = [...new Set([...wanted, ...inSpaces.map((x) => x.person_id)])].filter((p) => p !== personId && !blocked.has(p));
      await notify(tx, churchId, tell, "together.shared", { byName: me, title: t.title, what: t.type, level: b.level, note: b.message || null, path: t.path });
      if (b.post) for (const s of spaceIds) await postMessage(tx, { churchId, conversationId: s, senderId: personId, kind: "text", body: `${b.message ? `${b.message}\n` : ""}${t.title}\n${config.appUrl}${t.path}` });
    });
    reply.code(201);
    return accessDto(personId, target, id);
  });

  app.patch("/together/:target/:id/access/:accessId", async (req): Promise<AccessDto> => {
    const { personId } = requireAuth(req);
    const { target, id, accessId } = parse(RowParam, req.params);
    const { level } = parse(ShareLevelSchema, req.body);
    const t = await targetFor(personId, target, id, "owner");
    const was = await ownerDb.selectFrom("collab_access").select(["wants_edit", "person_id", "church_id"]).where("id", "=", accessId).where(t.ref.item_id ? "item_id" : "entry_id", "=", id).executeTakeFirst();
    if (!was) throw notFound("They no longer have access");
    await ownerDb.updateTable("collab_access").set({ level, wants_edit: false }).where("id", "=", accessId).execute();
    if (was.wants_edit && was.person_id) await notify(ownerDb, was.church_id, [was.person_id], "together.edit_answer", { title: t.title, approved: level === "edit", path: t.path });
    return accessDto(personId, target, id);
  });

  /** Remove someone, or stop sharing with a Space. Tasks they had are free again. */
  app.delete("/together/:target/:id/access/:accessId", async (req): Promise<AccessDto> => {
    const { personId } = requireAuth(req);
    const { target, id, accessId } = parse(RowParam, req.params);
    const t = await targetFor(personId, target, id, "owner");
    const r = await ownerDb.deleteFrom("collab_access").where("id", "=", accessId).where(t.ref.item_id ? "item_id" : "entry_id", "=", id).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw notFound("They no longer have access");
    if (target === "items") await freeTasks(id, t.ownerId);
    return accessDto(personId, target, id);
  });

  async function freeTasks(itemId: string, ownerId: string) {
    const still = (await membersOf({ item_id: itemId, entry_id: null }, ownerId)).map((m) => m.personId);
    await ownerDb.updateTable("collab_task").set({ assignee_id: null, accepted: "none" }).where("item_id", "=", itemId).where("assignee_id", "is not", null).where("assignee_id", "not in", still).execute();
  }

  /** Ask the owner to let me edit. */
  app.post("/together/:target/:id/ask-to-edit", async (req) => {
    const { personId } = requireAuth(req);
    const { target, id } = parse(Target, req.params);
    const t = await targetFor(personId, target, id);
    if (atLeast(t.access, "edit")) throw conflict("CAN_EDIT", "You can already edit this");
    const rows = await accessRows(personId, target === "items" ? { itemId: id } : { entryId: id });
    if (!rows[0]) throw forbidden("Ask the project owner to share this with you");
    let mine = rows.find((r) => r.person_id);
    const full = await ownerDb.selectFrom("collab_access").select(["church_id", "wants_edit"]).where("id", "=", rows[0].id).executeTakeFirstOrThrow();
    // Through a Space: the request is mine alone, so it gets its own row.
    if (!mine) {
      const made = await ownerDb.insertInto("collab_access").values({ ...t.ref, person_id: personId, conversation_id: null, church_id: full.church_id, level: rows[0].level, added_by: t.ownerId, wants_edit: true }).returning("id").executeTakeFirstOrThrow();
      mine = { ...rows[0], id: made.id };
    } else {
      const r = await ownerDb.updateTable("collab_access").set({ wants_edit: true }).where("id", "=", mine.id).where("wants_edit", "=", false).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) return { asked: true };
    }
    await notify(ownerDb, full.church_id, [t.ownerId], "together.edit_request", { byName: await nameOf(personId), title: t.title, path: `/journal/share/${target}/${id}` });
    return { asked: true };
  });

  /** Leave something shared with me. My comments stay, with my name. */
  app.post("/together/:target/:id/leave", async (req) => {
    const { personId } = requireAuth(req);
    const { target, id } = parse(Target, req.params);
    const t = await targetFor(personId, target, id);
    if (t.access === "owner") throw conflict("OWNER", "You own this. Delete it instead.");
    const rows = await accessRows(personId, target === "items" ? { itemId: id } : { entryId: id });
    if (!rows.length) throw conflict("VIA_PROJECT", "This is shared through a project. Leave the project instead.");
    for (const r of rows) {
      if (r.person_id) await ownerDb.deleteFrom("collab_access").where("id", "=", r.id).execute();
      else await ownerDb.insertInto("collab_left").values({ person_id: personId, access_id: r.id }).onConflict((oc) => oc.doNothing()).execute();
    }
    if (target === "items") await freeTasks(id, t.ownerId);
    return { ok: true };
  });

  app.get("/together/shared-with-me", async (req): Promise<SharedItemDto[]> => {
    const { personId } = requireAuth(req);
    const rows = await accessRows(personId);
    const level = new Map<string, SharedItemDto["level"]>();
    for (const r of rows) {
      const k = (r.item_id ?? r.entry_id)!;
      const had = level.get(k);
      if (!had || atLeast(r.level, had)) level.set(k, r.level);
    }
    const ids = [...level.keys()];
    if (!ids.length) return [];
    const [items, entries] = await Promise.all([
      ownerDb.selectFrom("collab_item as i").innerJoin("person as p", "p.id", "i.owner_id").select(["i.id", "i.type", "i.title", "i.updated_at", "p.full_name"]).where("i.id", "in", ids).where("i.owner_id", "!=", personId).where("i.archived_at", "is", null).execute(),
      ownerDb.selectFrom("journal_entry as j").innerJoin("person as p", "p.id", "j.person_id").select(["j.id", "j.kind", "j.title", "j.updated_at", "p.full_name"]).where("j.id", "in", ids).where("j.person_id", "!=", personId).where("j.deleted_at", "is", null).execute(),
    ]);
    return [
      ...items.map((i): SharedItemDto => ({ target: "items", id: i.id, type: i.type, kind: null, title: i.title, ownerName: i.full_name ?? "Member", level: level.get(i.id)!, updatedAt: i.updated_at.toISOString() })),
      ...entries.map((e): SharedItemDto => ({ target: "entries", id: e.id, type: "entry", kind: e.kind, title: e.title || "Untitled entry", ownerName: e.full_name ?? "Member", level: level.get(e.id)!, updatedAt: e.updated_at.toISOString() })),
    ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });

  // ---- An entry someone shared ----

  const sharedEntry = async (personId: string, id: string): Promise<SharedEntryDto> => {
    const { entry: e, access } = await entryFor(personId, id);
    return { id: e.id, kind: e.kind, title: e.title, body: e.body, details: e.details ?? {}, ownerId: e.person_id, ownerName: e.owner_name ?? "Member", level: access === "owner" ? "edit" : access, people: await membersOf({ item_id: null, entry_id: id }, e.person_id), createdAt: e.created_at.toISOString(), updatedAt: e.updated_at.toISOString() };
  };
  app.get("/together/entries/:id", async (req) => sharedEntry(requireAuth(req).personId, parse(IdParam, req.params).id));

  /** Someone with edit access changes the words. What it said before stays in the version history. */
  app.put("/together/entries/:id", async (req): Promise<SharedEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(SharedEntryEditSchema, req.body);
    const { entry } = await entryFor(personId, id, "edit");
    await ownerDb.transaction().execute(async (tx) => {
      const now = await tx.selectFrom("journal_entry").select(["updated_at", "kind", "title", "body", "details"]).where("id", "=", id).forUpdate().executeTakeFirstOrThrow();
      if (now.updated_at.toISOString() !== b.updatedAt) throw conflict("CHANGED", "Someone changed this while you were writing. Copy your words, then reload.");
      await tx.insertInto("journal_entry_version").values({ entry_id: id, kind: entry.kind, title: now.title, body: now.body, details: JSON.stringify(now.details ?? {}) }).execute();
      await tx.updateTable("journal_entry").set({ title: b.title || null, body: b.body, updated_at: new Date() }).where("id", "=", id).execute();
    });
    return sharedEntry(personId, id);
  });

  // ---- Comments ----

  const Within = z.object({ taskId: z.string().uuid().optional(), cardId: z.string().uuid().optional() });
  async function comments(personId: string, target: ShareTarget, id: string, w: z.infer<typeof Within>): Promise<CommentDto[]> {
    let q = ownerDb
      .selectFrom("collab_comment as c")
      .innerJoin("person as p", "p.id", "c.author_id")
      .select(["c.id", "c.parent_id", "c.author_id", "c.quote", "c.body", "c.resolved_at", "c.created_at", "p.full_name"])
      .where(target === "items" ? "c.item_id" : "c.entry_id", "=", id)
      .orderBy("c.created_at")
      .limit(1000);
    q = w.taskId ? q.where("c.task_id", "=", w.taskId) : w.cardId ? q.where("c.card_id", "=", w.cardId) : q.where("c.task_id", "is", null).where("c.card_id", "is", null);
    const blocked = await blockedEitherWay(personId);
    return (await q.execute())
      .filter((c) => !blocked.has(c.author_id))
      .map((c) => ({ id: c.id, parentId: c.parent_id, authorId: c.author_id, authorName: c.full_name ?? "Member", quote: c.quote, body: c.body, resolved: !!c.resolved_at, createdAt: c.created_at.toISOString(), mine: c.author_id === personId }));
  }

  app.get("/together/:target/:id/comments", async (req) => {
    const { personId } = requireAuth(req);
    const { target, id } = parse(Target, req.params);
    await targetFor(personId, target, id);
    return comments(personId, target, id, parse(Within, req.query));
  });

  app.post("/together/:target/:id/comments", async (req, reply): Promise<CommentDto[]> => {
    const { personId } = requireAuth(req);
    const { target, id } = parse(Target, req.params);
    const b = parse(CommentSchema, req.body);
    const t = await targetFor(personId, target, id, "comment");
    const within = { task_id: b.taskId ?? null, card_id: b.cardId ?? null };
    let taskPeople: string[] = [];
    let path = t.path;
    if (b.taskId) {
      const task = await ownerDb.selectFrom("collab_task").select(["assignee_id", "created_by"]).where("id", "=", b.taskId).where("item_id", "=", id).executeTakeFirst();
      if (!task) throw notFound("Task not found");
      taskPeople = [task.assignee_id, task.created_by].filter((x): x is string => !!x);
      path = `/journal/tasks/${b.taskId}`;
    }
    if (b.cardId) {
      if (!(await ownerDb.selectFrom("board_card").select("id").where("id", "=", b.cardId).where("board_id", "=", id).executeTakeFirst())) throw notFound("Card not found");
      path = `${t.path}/card/${b.cardId}`;
    }
    let thread: string[] = [];
    if (b.parentId) {
      const parent = await ownerDb.selectFrom("collab_comment").select(["id", "parent_id", "author_id", "task_id", "card_id"]).where("id", "=", b.parentId).where(target === "items" ? "item_id" : "entry_id", "=", id).executeTakeFirst();
      if (!parent || parent.parent_id || parent.task_id !== within.task_id || parent.card_id !== within.card_id) throw badRequest("NO_THREAD", "That comment is no longer there");
      thread = (await ownerDb.selectFrom("collab_comment").select("author_id").where((e) => e.or([e("id", "=", b.parentId!), e("parent_id", "=", b.parentId!)])).execute()).map((x) => x.author_id);
    }
    const [members, blocked, me] = await Promise.all([membersOf(t.ref, t.ownerId), blockedEitherWay(personId), nameOf(personId)]);
    const can = new Set(members.map((m) => m.personId).filter((p) => p !== personId && !blocked.has(p)));
    const mentioned = [...new Set(b.mentions)].filter((m) => can.has(m));
    const others = [...new Set([t.ownerId, ...thread, ...taskPeople])].filter((p) => can.has(p) && !mentioned.includes(p));
    await ownerDb.transaction().execute(async (tx) => {
      await tx.insertInto("collab_comment").values({ ...t.ref, ...within, parent_id: b.parentId ?? null, author_id: personId, quote: b.quote || null, body: b.body }).execute();
      // A reply opens the thread again.
      if (b.parentId) await tx.updateTable("collab_comment").set({ resolved_at: null }).where("id", "=", b.parentId).execute();
      await notify(tx, t.churchId, mentioned, "together.mention", { byName: me, title: t.title, path });
      await notify(tx, t.churchId, others, "together.comment", { byName: me, title: t.title, path });
    });
    reply.code(201);
    return comments(personId, target, id, b);
  });

  const commentRow = async (id: string) => {
    const c = await ownerDb.selectFrom("collab_comment").selectAll().where("id", "=", id).executeTakeFirst();
    if (!c) throw notFound("Comment not found");
    return { c, target: (c.item_id ? "items" : "entries") as ShareTarget, on: (c.item_id ?? c.entry_id)! };
  };
  app.put("/together/comments/:id/resolved", async (req) => {
    const { personId } = requireAuth(req);
    const { c, target, on } = await commentRow(parse(IdParam, req.params).id);
    const { resolved } = parse(z.object({ resolved: z.boolean() }), req.body);
    await targetFor(personId, target, on, "comment");
    if (c.parent_id) throw badRequest("NOT_A_THREAD", "Resolve the first comment in the thread");
    await ownerDb.updateTable("collab_comment").set({ resolved_at: resolved ? new Date() : null }).where("id", "=", c.id).execute();
    return comments(personId, target, on, { taskId: c.task_id ?? undefined, cardId: c.card_id ?? undefined });
  });
  /** Its writer, or the owner of what it is on, can delete a comment. */
  app.delete("/together/comments/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { c, target, on } = await commentRow(parse(IdParam, req.params).id);
    const t = await targetFor(personId, target, on);
    if (c.author_id !== personId && t.access !== "owner") throw forbidden("Only its writer or the owner can delete a comment");
    await ownerDb.deleteFrom("collab_comment").where("id", "=", c.id).execute();
    return comments(personId, target, on, { taskId: c.task_id ?? undefined, cardId: c.card_id ?? undefined });
  });

  // ---- Reports ----

  /** Report something. DaveUp staff always get it; the reporter's administrators only if asked, and never the person reported. */
  app.post("/reports", async (req, reply) => {
    const ctx = requireAuth(req);
    const b = parse(ReportSchema, req.body);
    // Community content: the report is about whoever wrote it, never told to an organization.
    if (b.targetType.startsWith("community_")) {
      const c = b.targetId ? await contentOf(b.targetType.slice("community_".length) as CommunityKind, b.targetId) : null;
      if (!c || c.removed) throw notFound("Not found");
      b.aboutId = c.author_id;
      b.tellAdmins = false;
    }
    if (b.aboutId === ctx.personId) throw badRequest("SELF", "Choose someone else");
    const recent = await ownerDb.selectFrom("content_report").select(sql<string>`count(*)`.as("n")).where("reporter_id", "=", ctx.personId).where("created_at", ">", new Date(Date.now() - 3_600_000)).executeTakeFirstOrThrow();
    if (Number(recent.n) >= 10) throw conflict("TOO_MANY", "You have sent several reports. DaveUp Support will look at them.");
    const member = await requireMember(req).catch(() => null);
    const churchId = member?.membership.churchId ?? null;
    const { id } = await ownerDb
      .insertInto("content_report")
      .values({ reporter_id: ctx.personId, about_id: b.aboutId, church_id: churchId, reason: b.reason, details: b.details, target_type: b.targetType, target_id: b.targetId, tell_admins: b.tellAdmins && !!churchId })
      .returning("id")
      .executeTakeFirstOrThrow();
    const staff = await staffIdsWith(ownerDb, "mod");
    await notify(ownerDb, null, staff.filter((s) => s !== b.aboutId), "staff.report", { reason: REPORT_REASON_LABEL[b.reason] });
    if (b.tellAdmins && churchId) {
      const admins = await ownerDb.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("status", "=", "approved").where("is_admin", "=", true).execute();
      await notify(ownerDb, churchId, admins.map((a) => a.person_id).filter((a) => a !== b.aboutId && a !== ctx.personId), "admin.report", { reason: REPORT_REASON_LABEL[b.reason] });
    }
    reply.code(201);
    return { id };
  });

  const reports = async (churchId: string | null, me: string): Promise<ReportDto[]> => {
    let q = ownerDb
      .selectFrom("content_report as r")
      .innerJoin("person as p", "p.id", "r.reporter_id")
      .leftJoin("person as a", "a.id", "r.about_id")
      .leftJoin("church as c", "c.id", "r.church_id")
      .select(["r.id", "r.reason", "r.details", "r.target_type", "r.target_id", "r.created_at", "r.handled_at", "p.full_name as reporter", "a.full_name as about", "c.name as church"])
      .orderBy(sql`r.handled_at is not null`)
      .orderBy("r.created_at", "desc")
      .limit(200);
    if (churchId) q = q.where("r.church_id", "=", churchId).where("r.tell_admins", "=", true).where((e) => e.or([e("r.about_id", "is", null), e("r.about_id", "!=", me)]));
    return (await q.execute()).map((r) => ({ id: r.id, reason: r.reason, details: r.details, targetType: r.target_type, targetId: r.target_id, reporterName: r.reporter ?? "Member", aboutName: r.about, churchName: r.church, createdAt: r.created_at.toISOString(), handledAt: r.handled_at?.toISOString() ?? null }));
  };
  app.get("/staff/reports", async (req) => reports(null, (await requireStaff(req, "mod")).personId));
  app.put("/staff/reports/:id", async (req) => {
    const { personId } = await requireStaff(req, "mod");
    const { id } = parse(IdParam, req.params);
    const { handled } = parse(z.object({ handled: z.boolean() }), req.body);
    const r = await ownerDb.updateTable("content_report").set({ handled_at: handled ? new Date() : null, handled_by: handled ? personId : null }).where("id", "=", id).returning(["id", "church_id"]).executeTakeFirst();
    if (!r) throw notFound("Report not found");
    await audit(ownerDb, { churchId: r.church_id, actorId: personId, action: handled ? "report.handled" : "report.reopened", targetType: "report", targetId: id });
    return reports(null, personId);
  });
  /** Reports whose sender asked for the organization to be told. */
  app.get("/church/reports", async (req) => {
    const { personId, membership } = await requireMember(req);
    if (!membership.isAdmin) throw forbidden("Only organization administrators can do this");
    return reports(membership.churchId, personId);
  });
}
