// Projects: tasks, entries, files and notes that get something done, alone or
// with members of an organization. Tasks on boards and team notes use the same
// routes, because they are the same thing to the person doing them.
import type { FastifyInstance } from "fastify";
import { sql, type RawBuilder } from "kysely";
import { z } from "zod";
import {
  PROJECT_TEMPLATE_TASKS,
  ProjectAddSchema,
  ProjectFileSchema,
  ProjectSchema,
  ProjectUpdateSchema,
  TaskAnswerSchema,
  TeamTaskSchema,
  TeamTaskUpdateSchema,
  type Access,
  type JournalDue,
  type ProjectCardDto,
  type ProjectConfig,
  type ProjectDto,
  type TeamTaskDto,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { requireAuth, requireMember } from "../lib/context";
import { badRequest, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { accessRows, atLeast, fileHref, itemFor, itemPath, membersOf, nameOf, ownFile, requireMemberOf, touch, type ItemRow } from "../lib/together";

const IdParam = z.object({ id: z.string().uuid() });
const dueAt = (d: JournalDue): RawBuilder<Date> => sql<Date>`(${`${d.on} ${d.at ?? "00:00"}`}::timestamp at time zone ${config.timeZone})`;

const taskQuery = () =>
  ownerDb
    .selectFrom("collab_task as t")
    .innerJoin("collab_item as i", "i.id", "t.item_id")
    .leftJoin("person as a", "a.id", "t.assignee_id")
    .select(["t.id", "t.item_id", "t.card_id", "t.title", "t.description", "t.assignee_id", "t.accepted", "t.due_at", "t.due_all_day", "t.priority", "t.status", "t.created_by", "i.type", "i.title as item_title", "a.full_name", sql<string>`(select count(*) from collab_comment c where c.task_id = t.id)`.as("n")]);
type TaskRow = Awaited<ReturnType<ReturnType<typeof taskQuery>["executeTakeFirstOrThrow"]>>;
const taskDto = (t: TaskRow, me: string, access: Access): TeamTaskDto => ({
  id: t.id,
  itemId: t.item_id,
  itemType: t.type,
  itemTitle: t.item_title,
  cardId: t.card_id,
  title: t.title,
  description: t.description,
  assignee: t.assignee_id ? { personId: t.assignee_id, name: t.full_name ?? "Member" } : null,
  accepted: t.accepted,
  due: t.due_at ? { at: t.due_at.toISOString(), allDay: t.due_all_day } : null,
  priority: t.priority,
  status: t.status,
  mine: t.assignee_id === me,
  canEdit: atLeast(access, "edit"),
  comments: Number(t.n),
});
export async function tasksOf(itemId: string, me: string, access: Access): Promise<TeamTaskDto[]> {
  return (await taskQuery().where("t.item_id", "=", itemId).orderBy(sql`t.due_at is null`).orderBy("t.due_at").orderBy("t.created_at").execute()).map((t) => taskDto(t, me, access));
}

/** "Mine": alone or owned. Shared ones come through collab_access. */
export async function myItems(personId: string, type: ItemRow["type"]): Promise<{ item: ItemRow; access: Access }[]> {
  const rows = await accessRows(personId);
  const level = new Map<string, Access>();
  for (const r of rows) if (r.item_id && (!level.has(r.item_id) || atLeast(r.level, level.get(r.item_id)!))) level.set(r.item_id, r.level);
  const ids = [...level.keys()];
  const items = (await ownerDb
    .selectFrom("collab_item")
    .selectAll()
    .where("type", "=", type)
    .where((e) => (ids.length ? e.or([e("owner_id", "=", personId), e("id", "in", ids)]) : e("owner_id", "=", personId)))
    .orderBy("updated_at", "desc")
    .limit(300)
    .execute()) as ItemRow[];
  return items.map((item) => ({ item, access: item.owner_id === personId ? "owner" : level.get(item.id)! }));
}

export async function projectRoutes(app: FastifyInstance) {
  const card = async (item: ItemRow, mine: Access): Promise<ProjectCardDto> => {
    const c = item.config as ProjectConfig;
    const n = await ownerDb.selectFrom("collab_task").select([sql<string>`count(*)`.as("total"), sql<string>`count(*) filter (where status = 'done')`.as("done")]).where("item_id", "=", item.id).executeTakeFirstOrThrow();
    return { id: item.id, title: item.title, mine, members: item.church_id ? (await membersOf({ item_id: item.id, entry_id: null }, item.owner_id)).length : 1, done: Number(n.done), total: Number(n.total), targetOn: c.targetOn ?? null, archived: !!item.archived_at, ownerName: await nameOf(item.owner_id) };
  };

  async function project(personId: string, id: string): Promise<ProjectDto> {
    const { item, access } = await itemFor(personId, id, "view", "project");
    const c = item.config as ProjectConfig;
    const [base, people, tasks, entries, files, notes, church] = await Promise.all([
      card(item, access),
      membersOf({ item_id: id, entry_id: null }, item.owner_id),
      tasksOf(id, personId, access),
      ownerDb.selectFrom("project_entry as pe").innerJoin("journal_entry as j", "j.id", "pe.entry_id").select(["j.id", "j.kind", "j.title", "j.person_id"]).where("pe.project_id", "=", id).where("j.deleted_at", "is", null).orderBy("pe.created_at", "desc").execute(),
      ownerDb
        .selectFrom("project_file as f")
        .innerJoin("person as p", "p.id", "f.added_by")
        .leftJoin("journal_file as jf", "jf.id", "f.file_id")
        .select(["f.id", "f.title", "f.url", "f.added_by", "p.full_name", "jf.id as fid", "jf.name", "jf.mime", "jf.size_bytes"])
        .where("f.project_id", "=", id)
        .orderBy("f.created_at", "desc")
        .execute(),
      myItems(personId, "note"),
      item.church_id ? ownerDb.selectFrom("church").select("name").where("id", "=", item.church_id).executeTakeFirst() : null,
    ]);
    return {
      ...base,
      purpose: c.purpose ?? "",
      startOn: c.startOn ?? null,
      churchName: church?.name ?? null,
      people,
      tasks,
      entries: entries.map((e) => ({ id: e.id, kind: e.kind, title: e.title || "Untitled entry", mine: e.person_id === personId })),
      files: files.map((f) => ({ id: f.id, title: f.title, url: f.url ?? fileHref(f.fid!), file: f.fid ? { id: f.fid, name: f.name!, mime: f.mime!, size: Number(f.size_bytes), url: fileHref(f.fid) } : null, addedBy: f.full_name ?? "Member", canRemove: f.added_by === personId || access === "owner" })),
      notes: notes.filter((n) => n.item.project_id === id).map((n) => ({ id: n.item.id, title: n.item.title, updatedAt: n.item.updated_at.toISOString() })),
    };
  }

  app.get("/projects", async (req): Promise<ProjectCardDto[]> => {
    const { personId } = requireAuth(req);
    return Promise.all((await myItems(personId, "project")).map((p) => card(p.item, p.access)));
  });

  app.post("/projects", async (req, reply): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const b = parse(ProjectSchema, req.body);
    if (b.startOn && b.targetOn && b.targetOn < b.startOn) throw badRequest("DATES", "The target date cannot be before the start date");
    const churchId = b.org ? (await requireMember(req)).membership.churchId : null;
    const id = await ownerDb.transaction().execute(async (tx) => {
      const cfg: ProjectConfig = { purpose: b.purpose, startOn: b.startOn, targetOn: b.targetOn };
      const { id } = await tx.insertInto("collab_item").values({ type: "project", owner_id: personId, church_id: churchId, title: b.title, config: JSON.stringify(cfg) }).returning("id").executeTakeFirstOrThrow();
      const tasks = PROJECT_TEMPLATE_TASKS[b.template];
      // A moment apart, so they keep their order.
      if (tasks.length) await tx.insertInto("collab_task").values(tasks.map((title, i) => ({ item_id: id, title, created_by: personId, created_at: new Date(Date.now() + i) }))).execute();
      return id;
    });
    reply.code(201);
    return project(personId, id);
  });

  app.get("/projects/:id", async (req) => project(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.patch("/projects/:id", async (req): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(ProjectUpdateSchema, req.body);
    const { item } = await itemFor(personId, id, b.archived !== undefined ? "owner" : "edit", "project");
    const c = item.config as ProjectConfig;
    const next: ProjectConfig = { purpose: b.purpose ?? c.purpose, startOn: b.startOn !== undefined ? b.startOn : c.startOn, targetOn: b.targetOn !== undefined ? b.targetOn : c.targetOn };
    if (next.startOn && next.targetOn && next.targetOn < next.startOn) throw badRequest("DATES", "The target date cannot be before the start date");
    await ownerDb.updateTable("collab_item").set({ title: b.title ?? item.title, config: JSON.stringify(next), updated_at: new Date(), ...(b.archived !== undefined ? { archived_at: b.archived ? new Date() : null } : {}) }).where("id", "=", id).execute();
    return project(personId, id);
  });

  /** Delete a project, board or team note for everyone. Entries shared with it stay in their owner's Journal. */
  app.delete("/together/items/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await itemFor(personId, id, "owner");
    await ownerDb.deleteFrom("collab_item").where("id", "=", id).execute();
    return { ok: true };
  });

  /** Add my own entries. Every member can then read them, and only them. */
  app.post("/projects/:id/entries", async (req): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { entryIds } = parse(ProjectAddSchema, req.body);
    await itemFor(personId, id, "edit", "project");
    const mine = await ownerDb.selectFrom("journal_entry").select("id").where("id", "in", entryIds).where("person_id", "=", personId).where("deleted_at", "is", null).execute();
    if (mine.length !== new Set(entryIds).size) throw badRequest("NOT_YOURS", "You can add only your own entries");
    await ownerDb.insertInto("project_entry").values(mine.map((m) => ({ project_id: id, entry_id: m.id }))).onConflict((oc) => oc.doNothing()).execute();
    await touch(ownerDb, id);
    return project(personId, id);
  });
  app.delete("/projects/:id/entries/:entryId", async (req): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const { id, entryId } = parse(IdParam.extend({ entryId: z.string().uuid() }), req.params);
    const { access } = await itemFor(personId, id, "view", "project");
    const e = await ownerDb.selectFrom("journal_entry").select("person_id").where("id", "=", entryId).executeTakeFirst();
    if (access !== "owner" && e?.person_id !== personId) throw forbidden("Only its writer or the project owner can remove an entry");
    await ownerDb.deleteFrom("project_entry").where("project_id", "=", id).where("entry_id", "=", entryId).execute();
    return project(personId, id);
  });

  app.post("/projects/:id/files", async (req, reply): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(ProjectFileSchema, req.body);
    await itemFor(personId, id, "edit", "project");
    await ownerDb.insertInto("project_file").values({ project_id: id, title: b.title, file_id: await ownFile(personId, b.fileId), url: b.url ?? null, added_by: personId }).execute();
    await touch(ownerDb, id);
    reply.code(201);
    return project(personId, id);
  });
  app.delete("/projects/:id/files/:fileId", async (req): Promise<ProjectDto> => {
    const { personId } = requireAuth(req);
    const { id, fileId } = parse(IdParam.extend({ fileId: z.string().uuid() }), req.params);
    const { access } = await itemFor(personId, id, "view", "project");
    const f = await ownerDb.selectFrom("project_file").select("added_by").where("id", "=", fileId).where("project_id", "=", id).executeTakeFirst();
    if (!f) throw notFound("File not found");
    if (access !== "owner" && f.added_by !== personId) throw forbidden("Only the person who added it or the owner can remove it");
    await ownerDb.deleteFrom("project_file").where("id", "=", fileId).execute();
    return project(personId, id);
  });

  // ---- Tasks ----

  const taskFor = async (personId: string, id: string) => {
    const t = await taskQuery().where("t.id", "=", id).executeTakeFirst();
    if (!t) throw notFound("Task not found");
    const { item, access } = await itemFor(personId, t.item_id);
    return { t, item, access };
  };
  const one = async (personId: string, id: string) => {
    const { t, access } = await taskFor(personId, id);
    return taskDto(t, personId, access);
  };
  async function tell(item: ItemRow, taskId: string, title: string, by: string, assignee: string) {
    if (assignee !== by) await notify(ownerDb, item.church_id, [assignee], "together.task", { byName: await nameOf(by), taskTitle: title, itemTitle: item.title, path: `/journal/tasks/${taskId}` });
  }

  /** Open tasks people gave me, in every project, board and note I can open. */
  app.get("/tasks/mine", async (req): Promise<TeamTaskDto[]> => {
    const { personId } = requireAuth(req);
    const rows = await taskQuery()
      .where("t.assignee_id", "=", personId)
      .where("t.accepted", "!=", "declined")
      .where("i.archived_at", "is", null)
      .where((e) => e.or([e("t.status", "!=", "done"), e("t.done_at", ">", new Date(Date.now() - 86_400_000))]))
      .orderBy(sql`t.due_at is null`)
      .orderBy("t.due_at")
      .limit(200)
      .execute();
    const out: TeamTaskDto[] = [];
    const seen = new Map<string, Access | null>();
    for (const t of rows) {
      if (!seen.has(t.item_id)) seen.set(t.item_id, await itemFor(personId, t.item_id).then((x) => x.access, () => null));
      const a = seen.get(t.item_id);
      if (a) out.push(taskDto(t, personId, a));
    }
    return out;
  });

  app.post("/together/items/:id/tasks", async (req, reply): Promise<TeamTaskDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(TeamTaskSchema, req.body);
    const { item } = await itemFor(personId, id, "edit");
    if (b.assigneeId) await requireMemberOf(item, b.assigneeId);
    if (b.cardId && !(await ownerDb.selectFrom("board_card").select("id").where("id", "=", b.cardId).where("board_id", "=", id).executeTakeFirst())) throw notFound("Card not found");
    const { id: taskId } = await ownerDb
      .insertInto("collab_task")
      .values({ item_id: id, card_id: b.cardId, title: b.title, description: b.description, assignee_id: b.assigneeId, accepted: !b.assigneeId ? "none" : b.assigneeId === personId ? "accepted" : "waiting", due_at: b.due ? dueAt(b.due) : null, due_all_day: !b.due?.at, priority: b.priority, created_by: personId })
      .returning("id")
      .executeTakeFirstOrThrow();
    await touch(ownerDb, id);
    if (b.assigneeId) await tell(item, taskId, b.title, personId, b.assigneeId);
    reply.code(201);
    return one(personId, taskId);
  });

  app.get("/tasks/:id", async (req): Promise<{ task: TeamTaskDto; people: ProjectDto["people"]; mine: Access; path: string }> => {
    const { personId } = requireAuth(req);
    const { t, item, access } = await taskFor(personId, parse(IdParam, req.params).id);
    return { task: taskDto(t, personId, access), people: await membersOf({ item_id: item.id, entry_id: null }, item.owner_id), mine: access, path: itemPath(item.type, item.id) };
  });

  /** Editors change anything. The person it is assigned to can always move it. */
  app.patch("/tasks/:id", async (req): Promise<TeamTaskDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(TeamTaskUpdateSchema, req.body);
    const { t, item, access } = await taskFor(personId, id);
    const onlyStatus = Object.entries(b).every(([k, v]) => k === "status" || v === undefined);
    if (!atLeast(access, "edit") && !(onlyStatus && t.assignee_id === personId)) throw forbidden("Only people who can edit may change this task");
    const reassigned = b.assigneeId !== undefined && b.assigneeId !== t.assignee_id;
    if (reassigned && b.assigneeId) await requireMemberOf(item, b.assigneeId);
    await ownerDb
      .updateTable("collab_task")
      .set({
        ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.description !== undefined ? { description: b.description } : {}),
        ...(reassigned ? { assignee_id: b.assigneeId, accepted: !b.assigneeId ? "none" : b.assigneeId === personId ? "accepted" : "waiting" } : {}),
        ...(b.due !== undefined ? { due_at: b.due ? dueAt(b.due) : null, due_all_day: !b.due?.at } : {}),
        ...(b.priority !== undefined ? { priority: b.priority } : {}),
        ...(b.status !== undefined ? { status: b.status, done_at: b.status === "done" ? new Date() : null } : {}),
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .execute();
    await touch(ownerDb, item.id);
    if (reassigned && b.assigneeId) await tell(item, id, b.title ?? t.title, personId, b.assigneeId);
    return one(personId, id);
  });

  app.delete("/tasks/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { t, access } = await taskFor(personId, parse(IdParam, req.params).id);
    if (!atLeast(access, "edit")) throw forbidden("Only people who can edit may delete this task");
    await ownerDb.deleteFrom("collab_task").where("id", "=", t.id).execute();
    return { ok: true };
  });

  /** Accept or decline a task someone gave me. */
  app.post("/tasks/:id/answer", async (req): Promise<TeamTaskDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { accept } = parse(TaskAnswerSchema, req.body);
    const { t, item } = await taskFor(personId, id);
    if (t.assignee_id !== personId) throw forbidden("This task is not assigned to you");
    await ownerDb.updateTable("collab_task").set({ accepted: accept ? "accepted" : "declined" }).where("id", "=", id).execute();
    if (t.created_by !== personId) await notify(ownerDb, item.church_id, [t.created_by], "together.task_answer", { byName: await nameOf(personId), taskTitle: t.title, accepted: accept, path: `/journal/tasks/${id}` });
    return one(personId, id);
  });
}
