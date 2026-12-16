// Journal: each person's private entries. Only the writer can read an entry,
// unless they share it with the discipler of one of their discipleship
// relationships. Entries belong to the person (not an organization), so the
// owner connection is used with explicit person checks.
//
// V3 adds folders (one level of subfolders), tags, pinned and favourites, a
// 30-day Recently deleted bin, version history, tasks with priority and status,
// goals with milestones, tasks linked to a goal or project, a weekly goal the
// person chooses, and export of one entry.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  JOURNAL_BIN_DAYS,
  JOURNAL_KIND_LABEL,
  JOURNAL_PAGE,
  JOURNAL_PLAN_KINDS,
  JournalDoneSchema,
  JournalEntrySchema,
  JournalFolderSchema,
  JournalFolderUpdateSchema,
  JournalListQuerySchema,
  JournalMetaSchema,
  JournalShareSchema,
  JournalWeekGoalSchema,
  templateOf,
  type JournalDue,
  type JournalEntryDetailDto,
  type JournalEntryDto,
  type JournalFolderDto,
  type JournalFoldersDto,
  type JournalKind,
  type JournalListDto,
  type JournalVersionDto,
  type SharedJournalEntryDto,
} from "@daveup/shared";
import { sql, type RawBuilder } from "kysely";
import { ownerDb } from "../db/pool";
import { config } from "../config";
import { requireAuth } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";

const IdParam = z.object({ id: z.string().uuid() });
const VersionParam = z.object({ id: z.string().uuid(), versionId: z.string().uuid() });
const ExportQuery = z.object({ format: z.enum(["txt", "doc"]).default("txt") });
const DAY = 86_400_000;
/** Calendar ranges can be at most this long. */
const MAX_RANGE_DAYS = 62;
const MAX_FOLDERS = 200;

/** Relationships that can still see shared entries. */
const OPEN = ["accepted_baseline_pending", "active", "paused"] as const;

/** A due day and optional time, read in the app's time zone. All-day items are due at the start of the day. */
function dueAt(due: JournalDue): RawBuilder<Date> {
  return sql<Date>`(${`${due.on} ${due.at ?? "00:00"}`}::timestamp at time zone ${config.timeZone})`;
}

/** The start of tomorrow in the app's time zone: anything due before it is due today (or overdue). */
const endOfToday = () => sql<Date>`((now() at time zone ${config.timeZone})::date + 1)::timestamp at time zone ${config.timeZone}`;

function entryQuery() {
  return ownerDb
    .selectFrom("journal_entry as j")
    .leftJoin("relationship as r", (j) => j.onRef("r.id", "=", "j.shared_relationship_id").on("r.status", "in", OPEN))
    .leftJoin("person as d", "d.id", "r.discipler_id")
    .leftJoin("journal_entry as pe", (j) => j.onRef("pe.id", "=", "j.parent_id").onRef("pe.person_id", "=", "j.person_id").on("pe.deleted_at", "is", null))
    .select([
      "j.id",
      "j.kind",
      "j.about_faith",
      "j.about_impact",
      "j.title",
      "j.body",
      "j.details",
      "j.due_at",
      "j.due_all_day",
      "j.done_at",
      "j.source_entry_id",
      "j.created_at",
      "j.updated_at",
      "j.shared_at",
      "j.folder_id",
      "j.tags",
      "j.pinned",
      "j.favourite",
      "j.deleted_at",
      "j.priority",
      "j.doing",
      "r.id as rel_id",
      "d.full_name as discipler_name",
      "pe.id as parent_id",
      "pe.kind as parent_kind",
      "pe.title as parent_title",
      // People, Spaces and projects it is shared with.
      sql<string>`(select count(*) from collab_access a where a.entry_id = j.id) + (select count(*) from project_entry p where p.entry_id = j.id)`.as("others"),
    ]);
}

type EntryRow = Awaited<ReturnType<ReturnType<typeof entryQuery>["executeTakeFirstOrThrow"]>>;

function toDto(e: EntryRow): JournalEntryDto {
  return {
    id: e.id,
    kind: e.kind,
    aboutFaith: e.about_faith,
    aboutImpact: e.about_impact,
    title: e.title,
    body: e.body,
    details: e.details ?? {},
    due: e.due_at ? { at: e.due_at.toISOString(), allDay: e.due_all_day } : null,
    doneAt: e.done_at?.toISOString() ?? null,
    sourceEntryId: e.source_entry_id,
    createdAt: e.created_at.toISOString(),
    updatedAt: e.updated_at.toISOString(),
    sharedWith: e.rel_id && e.shared_at ? { relationshipId: e.rel_id, disciplerName: e.discipler_name ?? "Your discipler", sharedAt: e.shared_at.toISOString() } : null,
    folderId: e.folder_id,
    tags: e.tags ?? [],
    pinned: e.pinned,
    favourite: e.favourite,
    deletedAt: e.deleted_at?.toISOString() ?? null,
    priority: e.priority,
    doing: e.doing,
    others: Number(e.others),
    parent: e.parent_id ? { id: e.parent_id, kind: e.parent_kind!, title: e.parent_title } : null,
  };
}

/** My entries outside Recently deleted. */
const live = (personId: string) => entryQuery().where("j.person_id", "=", personId).where("j.deleted_at", "is", null);

/** Tags as typed, without duplicates (ignoring case) or a leading #. */
function cleanTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags.map((x) => x.replace(/^#+/, "").trim()).filter(Boolean)) if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  return out;
}

/** Escape LIKE wildcards in what the person typed. */
const likeTerm = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function assertFolder(personId: string, folderId: string | null | undefined) {
  if (!folderId) return;
  const f = await ownerDb.selectFrom("journal_folder").select("id").where("id", "=", folderId).where("person_id", "=", personId).executeTakeFirst();
  if (!f) throw badRequest("NO_FOLDER", "That folder does not exist");
}

/** A folder that can hold subfolders: mine, and not itself a subfolder. */
async function assertTopFolder(personId: string, parentId: string | null | undefined) {
  if (!parentId) return;
  const p = await ownerDb.selectFrom("journal_folder").select("parent_id").where("id", "=", parentId).where("person_id", "=", personId).executeTakeFirst();
  if (!p) throw badRequest("NO_FOLDER", "That folder does not exist");
  if (p.parent_id) throw badRequest("ONE_LEVEL", "Folders can have one level of subfolders");
}

/** A task, goal or project can belong to one of my goals or projects (not to itself). */
async function assertParent(personId: string, parentId: string | null | undefined, selfId?: string) {
  if (!parentId) return;
  if (parentId === selfId) throw badRequest("BAD_PARENT", "An entry cannot belong to itself");
  const p = await ownerDb
    .selectFrom("journal_entry")
    .select(["kind", "parent_id"])
    .where("id", "=", parentId)
    .where("person_id", "=", personId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  if (!p || (p.kind !== "goal" && p.kind !== "project")) throw badRequest("BAD_PARENT", "Link it to one of your goals or projects");
  if (selfId && p.parent_id === selfId) throw badRequest("BAD_PARENT", "Those two are already linked the other way");
}

/** Empty the bin of anything older than 30 days, and drop old automatic versions. */
async function tidy(personId: string) {
  const cutoff = new Date(Date.now() - JOURNAL_BIN_DAYS * DAY);
  await ownerDb.deleteFrom("journal_entry").where("person_id", "=", personId).where("deleted_at", "<", cutoff).execute();
  await ownerDb
    .deleteFrom("journal_entry_version")
    .where("name", "is", null)
    .where("created_at", "<", cutoff)
    .where("entry_id", "in", (eb) => eb.selectFrom("journal_entry").select("id").where("person_id", "=", personId))
    .execute();
}

/** The writing streak, entries this month, the last seven days and this calendar week, in the app's time zone. */
async function journalStats(personId: string): Promise<JournalListDto["stats"]> {
  const tz = config.timeZone;
  const days = await sql<{ d: string }>`
    select distinct to_char((created_at at time zone ${tz})::date, 'YYYY-MM-DD') as d
    from journal_entry where person_id = ${personId} and deleted_at is null and created_at > now() - interval '400 days'
    order by d desc`.execute(ownerDb);
  const today = await sql<{ d: string; m: string }>`select to_char((now() at time zone ${tz})::date, 'YYYY-MM-DD') as d, to_char((now() at time zone ${tz})::date, 'YYYY-MM') as m`.execute(ownerDb);
  const set = new Set(days.rows.map((r) => r.d));
  const todayStr = today.rows[0]!.d;
  const shift = (iso: string, n: number) => {
    const t = new Date(`${iso}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  };
  // Count back from today, or from yesterday if nothing is written yet today.
  let day = set.has(todayStr) ? todayStr : shift(todayStr, -1);
  let streak = 0;
  while (set.has(day)) {
    streak++;
    day = shift(day, -1);
  }
  const month = await sql<{ n: string }>`
    select count(*) as n from journal_entry
    where person_id = ${personId} and deleted_at is null and to_char((created_at at time zone ${tz})::date, 'YYYY-MM') = ${today.rows[0]!.m}`.execute(ownerDb);
  const lastSeven = Array.from({ length: 7 }, (_, i) => set.has(shift(todayStr, i - 6)));
  // This calendar week, from the day the person's week starts.
  const p = await ownerDb.selectFrom("person").select(["journal_week_goal", "journal_week_start"]).where("id", "=", personId).executeTakeFirstOrThrow();
  const startsOn = p.journal_week_start as 0 | 1 | 6;
  const dow = new Date(`${todayStr}T12:00:00Z`).getUTCDay();
  const startOn = shift(todayStr, -((dow - startsOn + 7) % 7));
  const week = Array.from({ length: 7 }, (_, i) => set.has(shift(startOn, i)));
  return { streak, thisMonth: Number(month.rows[0]!.n), lastSeven, week: { goal: p.journal_week_goal, startsOn, days: week, startOn } };
}

/** Check a relationship can receive shared entries from this person. */
async function assertShareTarget(personId: string, relationshipId: string) {
  const r = await ownerDb.selectFrom("relationship").select(["disciple_id", "status"]).where("id", "=", relationshipId).executeTakeFirst();
  if (!r || r.disciple_id !== personId) throw badRequest("NOT_YOUR_DISCIPLER", "You can share entries only with your own discipler");
  if (!(OPEN as readonly string[]).includes(r.status)) throw badRequest("RELATIONSHIP_CLOSED", "That discipleship relationship is not active");
}

async function ownEntry(personId: string, id: string, opts: { deleted?: boolean } = {}): Promise<EntryRow> {
  let q = entryQuery().where("j.id", "=", id).where("j.person_id", "=", personId);
  if (!opts.deleted) q = q.where("j.deleted_at", "is", null);
  const e = await q.executeTakeFirst();
  if (!e) throw notFound("Entry not found");
  return e;
}

async function foldersOf(personId: string): Promise<JournalFoldersDto> {
  const [folders, counts, smart, tags] = await Promise.all([
    ownerDb.selectFrom("journal_folder").selectAll().where("person_id", "=", personId).orderBy("name").execute(),
    ownerDb
      .selectFrom("journal_entry")
      .select(["folder_id", sql<string>`count(*)`.as("n")])
      .where("person_id", "=", personId)
      .where("deleted_at", "is", null)
      .groupBy("folder_id")
      .execute(),
    sql<{ pinned: string; favourites: string; shared: string; deleted: string }>`
      select count(*) filter (where pinned and deleted_at is null) as pinned,
             count(*) filter (where favourite and deleted_at is null) as favourites,
             count(*) filter (where deleted_at is null and (shared_relationship_id is not null or exists (select 1 from collab_access a where a.entry_id = journal_entry.id) or exists (select 1 from project_entry p where p.entry_id = journal_entry.id))) as shared,
             count(*) filter (where deleted_at is not null) as deleted
      from journal_entry where person_id = ${personId}`.execute(ownerDb),
    sql<{ tag: string; n: string }>`
      select t as tag, count(*) as n from journal_entry, unnest(tags) t
      where person_id = ${personId} and deleted_at is null group by t order by count(*) desc, t limit 100`.execute(ownerDb),
  ]);
  const by = new Map(counts.map((c) => [c.folder_id, Number(c.n)]));
  const sm = smart.rows[0]!;
  return {
    folders: folders.map((f): JournalFolderDto => ({ id: f.id, name: f.name, parentId: f.parent_id, colour: f.colour, count: by.get(f.id) ?? 0 })),
    unfiled: by.get(null) ?? 0,
    pinned: Number(sm.pinned),
    favourites: Number(sm.favourites),
    sharedByMe: Number(sm.shared),
    deleted: Number(sm.deleted),
    tags: tags.rows.map((t) => ({ tag: t.tag, count: Number(t.n) })),
  };
}

/** One entry as plain text, for export. */
function asText(e: JournalEntryDto): string {
  const lines = [
    `${JOURNAL_KIND_LABEL[e.kind]}${e.title ? `: ${e.title}` : ""}`,
    new Date(e.createdAt).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: config.timeZone }),
  ];
  if (e.tags.length) lines.push(`Tags: ${e.tags.join(", ")}`);
  const d = e.details;
  const fields = [
    ["speaker", "Speaker"],
    ["series", "Series"],
    ["scripture", "Scripture"],
    ["takeaway", "Key takeaway"],
    ["measure", "How I will measure it"],
    ["why", "Why it matters"],
  ] as const;
  for (const [k, label] of fields) if (d[k]) lines.push(`${label}: ${d[k]}`);
  const t = templateOf(e.kind, d);
  const answers = t ? [...t.before, ...t.after].map((f) => [f.label, d.fields?.[f.key] ?? ""] as const).filter(([, v]) => v) : [];
  for (const [label, v] of answers.filter(([, v]) => !v.includes("\n") && v !== e.body)) lines.push(`${label}: ${v}`);
  if (d.prayer) lines.push(`Status: ${{ praying: "Praying", waiting: "Waiting", answered: "Answered" }[d.prayer]}${d.answeredOn ? ` (${d.answeredOn})` : ""}`);
  lines.push("", e.body);
  for (const [label, v] of answers.filter(([, v]) => v.includes("\n"))) lines.push("", label, v);
  for (const b of d.blocks ?? []) lines.push("", b.label, b.text);
  (d.options ?? []).forEach((o, i) => lines.push("", `Option ${String.fromCharCode(65 + i)}: ${o.name}`, `Benefit: ${o.benefit}`, `Risk: ${o.risk}`));
  for (const s of d.sessions ?? []) lines.push("", `${s.title}${s.speaker ? ` (${s.speaker})` : ""}`, ...(s.notes ? [s.notes] : []), ...(s.takeaway ? [`Key takeaway: ${s.takeaway}`] : []));
  if (d.steps?.length) lines.push("", "Steps:", ...d.steps.map((s) => `- [${s.doneOn ? "x" : " "}] ${s.title}`));
  if (d.milestones?.length) lines.push("", "Milestones:", ...d.milestones.map((m) => `- [${m.doneOn ? "x" : " "}] ${m.title}${m.due ? ` (due ${m.due})` : ""}`));
  return lines.join("\n");
}

const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A document Word opens (HTML saved as .doc), without an extra library. */
function asDoc(e: JournalEntryDto): string {
  const [head = "", when = "", ...rest] = asText(e).split("\n");
  const body = rest.map((l) => (l ? `<p>${escHtml(l)}</p>` : "")).join("");
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${escHtml(head)}</title></head><body style="font-family:Calibri,Arial,sans-serif"><h1>${escHtml(head)}</h1><p style="color:#555">${escHtml(when)}</p>${body}</body></html>`;
}

const fileName = (e: JournalEntryDto) => (e.title || JOURNAL_KIND_LABEL[e.kind]).replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "entry";

export async function journalRoutes(app: FastifyInstance) {
  /** My entries, newest first, filtered as asked, with Today's lists and the disciplers I could share with. */
  app.get("/journal", async (req): Promise<JournalListDto> => {
    const { personId } = requireAuth(req);
    const f = parse(JournalListQuerySchema, req.query);
    await tidy(personId);
    const ranged = !!(f.from || f.to);
    if (ranged && (!f.from || !f.to)) throw badRequest("RANGE", "Give both from and to");
    if (f.from && f.to && (new Date(f.to).getTime() - new Date(f.from).getTime()) / DAY > MAX_RANGE_DAYS) throw badRequest("RANGE_TOO_LONG", "Choose up to two months at a time");
    let q = entryQuery().where("j.person_id", "=", personId);
    q = f.view === "deleted" ? q.where("j.deleted_at", "is not", null) : q.where("j.deleted_at", "is", null);
    if (f.view === "pinned") q = q.where("j.pinned", "=", true);
    if (f.view === "favourites") q = q.where("j.favourite", "=", true);
    if (f.view === "shared") q = q.where(sql<boolean>`(j.shared_relationship_id is not null or exists (select 1 from collab_access a where a.entry_id = j.id) or exists (select 1 from project_entry p where p.entry_id = j.id))`);
    if (f.kind) q = q.where("j.kind", "=", f.kind);
    if (f.tag) q = q.where(sql<boolean>`lower(${f.tag}) = any(select lower(x) from unnest(j.tags) x)`);
    if (f.folder) q = f.folder === "unfiled" ? q.where("j.folder_id", "is", null) : q.where("j.folder_id", "=", f.folder);
    if (f.q) {
      const t = likeTerm(f.q);
      q = q.where(
        sql<boolean>`(coalesce(j.title, '') || ' ' || j.body || ' ' || array_to_string(j.tags, ' ') || ' ' || coalesce(j.details->>'speaker', '') || ' ' || coalesce(j.details->>'scripture', '') || ' ' || coalesce(j.details->>'series', '') || ' ' || coalesce(j.details->>'takeaway', '') || ' ' || coalesce(j.details->>'fields', '') || ' ' || coalesce(j.details->>'blocks', '') || ' ' || coalesce(j.details->>'sessions', '')) ilike ${t}`,
      );
    }
    if (ranged) {
      // The calendar: written on, or due on, a day in the range.
      const tz = config.timeZone;
      q = q.where(
        sql<boolean>`(((j.created_at at time zone ${tz})::date between ${f.from}::date and ${f.to}::date) or ((j.due_at at time zone ${tz})::date between ${f.from}::date and ${f.to}::date))`,
      );
    }
    q = f.view === "deleted" ? q.orderBy("j.deleted_at", "desc") : q.orderBy("j.created_at", "desc");
    if (f.before) q = q.where("j.created_at", "<", new Date(f.before));
    const limit = ranged ? 500 : JOURNAL_PAGE;
    const rows = await q.limit(limit + 1).execute();
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const open = () => live(personId).where("j.done_at", "is", null);
    const [dueToday, plans, counts] = await Promise.all([
      open().where("j.due_at", "is not", null).where("j.due_at", "<", endOfToday()).orderBy("j.due_at").limit(50).execute(),
      open()
        .where("j.kind", "in", JOURNAL_PLAN_KINDS)
        .orderBy(sql`j.due_at is null`)
        .orderBy("j.due_at")
        .orderBy("j.created_at", "desc")
        .limit(100)
        .execute(),
      ownerDb.selectFrom("journal_entry").select(["kind", sql<string>`count(*)`.as("n")]).where("person_id", "=", personId).where("deleted_at", "is", null).groupBy("kind").execute(),
    ]);
    const kindCounts: Partial<Record<JournalKind, number>> = {};
    for (const c of counts) kindCounts[c.kind] = Number(c.n);
    const targets = await ownerDb
      .selectFrom("relationship as r")
      .innerJoin("person as d", "d.id", "r.discipler_id")
      .innerJoin("church as c", "c.id", "r.church_id")
      .select(["r.id", "d.full_name", "c.name"])
      .where("r.disciple_id", "=", personId)
      .where("r.status", "in", OPEN)
      .orderBy("r.created_at")
      .execute();
    return {
      entries: page.map(toDto),
      dueToday: dueToday.map(toDto),
      plans: plans.map(toDto),
      kindCounts,
      // The bin is ordered by when things were deleted, so it is one page.
      nextBefore: more && f.view !== "deleted" ? page.at(-1)!.created_at.toISOString() : null,
      stats: await journalStats(personId),
      shareTargets: targets.map((t) => ({ relationshipId: t.id, disciplerName: t.full_name ?? "Your discipler", churchName: t.name })),
    };
  });

  /** Every task, goal and project, open first (the Plans tab). */
  app.get("/journal/plans", async (req): Promise<JournalEntryDto[]> => {
    const { personId } = requireAuth(req);
    const rows = await live(personId)
      .where("j.kind", "in", JOURNAL_PLAN_KINDS)
      .orderBy(sql`j.done_at is not null`)
      .orderBy(sql`j.due_at is null`)
      .orderBy("j.due_at")
      .orderBy("j.created_at", "desc")
      .limit(500)
      .execute();
    return rows.map(toDto);
  });

  /** Folders with counts, smart views and tags. */
  app.get("/journal/folders", async (req): Promise<JournalFoldersDto> => {
    const { personId } = requireAuth(req);
    return foldersOf(personId);
  });

  app.post("/journal/folders", async (req, reply): Promise<JournalFoldersDto> => {
    const { personId } = requireAuth(req);
    const { name, parentId, colour } = parse(JournalFolderSchema, req.body);
    await assertTopFolder(personId, parentId);
    const n = await ownerDb.selectFrom("journal_folder").select(sql<string>`count(*)`.as("n")).where("person_id", "=", personId).executeTakeFirstOrThrow();
    if (Number(n.n) >= MAX_FOLDERS) throw badRequest("TOO_MANY_FOLDERS", `You can have up to ${MAX_FOLDERS} folders`);
    await ownerDb.insertInto("journal_folder").values({ person_id: personId, name, parent_id: parentId ?? null, colour: colour ?? null }).execute();
    reply.code(201);
    return foldersOf(personId);
  });

  app.patch("/journal/folders/:id", async (req): Promise<JournalFoldersDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const u = parse(JournalFolderUpdateSchema, req.body);
    const f = await ownerDb.selectFrom("journal_folder").select("id").where("id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    if (!f) throw notFound("Folder not found");
    if (u.parentId) {
      if (u.parentId === id) throw badRequest("BAD_FOLDER", "A folder cannot be inside itself");
      await assertTopFolder(personId, u.parentId);
      const kids = await ownerDb.selectFrom("journal_folder").select("id").where("parent_id", "=", id).executeTakeFirst();
      if (kids) throw badRequest("ONE_LEVEL", "This folder has subfolders, so it cannot go inside another folder");
    }
    await ownerDb
      .updateTable("journal_folder")
      .set({
        ...(u.name !== undefined ? { name: u.name } : {}),
        ...(u.parentId !== undefined ? { parent_id: u.parentId } : {}),
        ...(u.colour !== undefined ? { colour: u.colour } : {}),
      })
      .where("id", "=", id)
      .execute();
    return foldersOf(personId);
  });

  /** Delete a folder and its subfolders. Their entries move to Unfiled: nothing is deleted or shared. */
  app.delete("/journal/folders/:id", async (req): Promise<JournalFoldersDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const r = await ownerDb.deleteFrom("journal_folder").where("id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    if (!r.numDeletedRows) throw notFound("Folder not found");
    return foldersOf(personId);
  });

  /** "Your week": how many days to aim for (0 turns it off) and the day the week starts. */
  app.put("/journal/week-goal", async (req): Promise<JournalListDto["stats"]["week"]> => {
    const { personId } = requireAuth(req);
    const { days, startsOn } = parse(JournalWeekGoalSchema, req.body);
    await ownerDb.updateTable("person").set({ journal_week_goal: days, journal_week_start: startsOn }).where("id", "=", personId).execute();
    return (await journalStats(personId)).week;
  });

  /** One entry (also from Recently deleted), with what is linked to it and how many earlier versions it has. */
  app.get("/journal/:id", async (req): Promise<JournalEntryDetailDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const e = await ownEntry(personId, id, { deleted: true });
    const [linked, versions] = await Promise.all([
      live(personId)
        .where((w) => w.or([w("j.parent_id", "=", id), w("j.source_entry_id", "=", id)]))
        .orderBy(sql`j.done_at is not null`)
        .orderBy("j.created_at")
        .limit(200)
        .execute(),
      ownerDb.selectFrom("journal_entry_version").select(sql<string>`count(*)`.as("n")).where("entry_id", "=", id).executeTakeFirstOrThrow(),
    ]);
    const source = e.source_entry_id ? await live(personId).where("j.id", "=", e.source_entry_id).executeTakeFirst() : undefined;
    return {
      entry: toDto(e),
      linked: linked.map(toDto),
      source: source ? { id: source.id, kind: source.kind, title: source.title } : null,
      versions: Number(versions.n),
    };
  });

  app.post("/journal", async (req, reply): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { title, body, kind, aboutFaith, aboutImpact, shareWith, details, due, action, folderId, tags, priority, doing, parentId } = parse(JournalEntrySchema, req.body);
    if (shareWith) await assertShareTarget(personId, shareWith);
    await assertFolder(personId, folderId);
    await assertParent(personId, parentId);
    // The entry and its action step are saved together, or not at all.
    const id = await ownerDb.transaction().execute(async (tx) => {
      const { id } = await tx
        .insertInto("journal_entry")
        .values({
          person_id: personId,
          title: title || null,
          body,
          kind,
          about_faith: aboutFaith,
          about_impact: aboutImpact,
          details: JSON.stringify(details ?? {}),
          due_at: due ? dueAt(due) : null,
          due_all_day: due ? !due.at : true,
          shared_relationship_id: shareWith ?? null,
          shared_at: shareWith ? new Date() : null,
          folder_id: folderId ?? null,
          tags: cleanTags(tags ?? []),
          priority: priority ?? null,
          doing: doing ?? false,
          parent_id: parentId ?? null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (action) {
        await tx
          .insertInto("journal_entry")
          .values({
            person_id: personId,
            title: action.text,
            body: action.text,
            kind: "task",
            about_faith: aboutFaith,
            about_impact: aboutImpact,
            due_at: dueAt(action.due),
            due_all_day: !action.due.at,
            source_entry_id: id,
            folder_id: folderId ?? null,
          })
          .execute();
      }
      return id;
    });
    reply.code(201);
    return toDto(await ownEntry(personId, id));
  });

  /** Rewrite an entry. What it said before is kept as an automatic version. */
  app.put("/journal/:id", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { title, body, kind, aboutFaith, aboutImpact, details, due, action, folderId, tags, priority, doing, parentId } = parse(JournalEntrySchema, req.body);
    if (action) throw badRequest("ACTION_ON_CREATE_ONLY", "Add an action step as a new task instead");
    const before = await ownEntry(personId, id);
    await assertFolder(personId, folderId);
    await assertParent(personId, parentId, id);
    const changed =
      before.title !== (title || null) || before.body !== body || before.kind !== kind || (details !== undefined && JSON.stringify(before.details ?? {}) !== JSON.stringify(details));
    await ownerDb.transaction().execute(async (tx) => {
      if (changed)
        await tx
          .insertInto("journal_entry_version")
          .values({ entry_id: id, kind: before.kind, title: before.title, body: before.body, details: JSON.stringify(before.details ?? {}) })
          .execute();
      await tx
        .updateTable("journal_entry")
        .set({
          title: title || null,
          body,
          kind,
          about_faith: aboutFaith,
          about_impact: aboutImpact,
          // Leaving a field out keeps what is there; null clears a due date, folder or link.
          ...(details !== undefined ? { details: JSON.stringify(details) } : {}),
          ...(due !== undefined ? { due_at: due ? dueAt(due) : null, due_all_day: due ? !due.at : true } : {}),
          ...(folderId !== undefined ? { folder_id: folderId } : {}),
          ...(tags !== undefined ? { tags: cleanTags(tags) } : {}),
          ...(priority !== undefined ? { priority } : {}),
          ...(doing !== undefined ? { doing } : {}),
          ...(parentId !== undefined ? { parent_id: parentId } : {}),
          updated_at: new Date(),
        })
        .where("id", "=", id)
        .where("person_id", "=", personId)
        .execute();
    });
    return toDto(await ownEntry(personId, id));
  });

  /** Pin, favourite, file, tag, prioritise or link an entry, without a new version. */
  app.patch("/journal/:id", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const m = parse(JournalMetaSchema, req.body);
    const e = await ownEntry(personId, id);
    if ((m.milestones !== undefined || m.current !== undefined) && e.kind !== "goal") throw badRequest("NOT_A_GOAL", "Only goals have milestones and progress");
    if (m.prayer !== undefined && e.kind !== "prayer") throw badRequest("NOT_A_PRAYER", "Only prayers have this status");
    const today = new Date().toLocaleDateString("en-CA", { timeZone: config.timeZone });
    const progress = {
      ...(m.milestones !== undefined ? { milestones: m.milestones } : {}),
      ...(m.current !== undefined ? { current: m.current } : {}),
      ...(m.steps !== undefined ? { steps: m.steps } : {}),
      // The day it was answered is kept with it.
      ...(m.prayer !== undefined ? { prayer: m.prayer, ...(m.prayer === "answered" ? { answeredOn: e.details?.answeredOn ?? today } : {}) } : {}),
    };
    await assertFolder(personId, m.folderId);
    await assertParent(personId, m.parentId, id);
    await ownerDb
      .updateTable("journal_entry")
      .set({
        ...(m.folderId !== undefined ? { folder_id: m.folderId } : {}),
        ...(m.tags !== undefined ? { tags: cleanTags(m.tags) } : {}),
        ...(m.pinned !== undefined ? { pinned: m.pinned } : {}),
        ...(m.favourite !== undefined ? { favourite: m.favourite } : {}),
        ...(m.priority !== undefined ? { priority: m.priority } : {}),
        // Starting a task opens it again if it was done.
        ...(m.doing !== undefined ? { doing: m.doing, ...(m.doing ? { done_at: null } : {}) } : {}),
        ...(m.parentId !== undefined ? { parent_id: m.parentId } : {}),
        ...(Object.keys(progress).length ? { details: sql<string>`(case when ${!!m.prayer && m.prayer !== "answered"}::boolean then details - 'answeredOn' else details end) || ${JSON.stringify(progress)}::jsonb` } : {}),
      })
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .execute();
    return toDto(await ownEntry(personId, id));
  });

  /** Tick an item off ("Due today", Plans), or open it again. */
  app.put("/journal/:id/done", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { done } = parse(JournalDoneSchema, req.body);
    await ownEntry(personId, id);
    await ownerDb
      .updateTable("journal_entry")
      .set({ done_at: done ? new Date() : null, ...(done ? { doing: false } : {}) })
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .execute();
    return toDto(await ownEntry(personId, id));
  });

  /** Move to Recently deleted (kept 30 days). It stops being shared. */
  app.delete("/journal/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await ownEntry(personId, id);
    await ownerDb.deleteFrom("collab_access").where("entry_id", "=", id).execute();
    await ownerDb.deleteFrom("project_entry").where("entry_id", "=", id).execute();
    await ownerDb
      .updateTable("journal_entry")
      .set({ deleted_at: new Date(), shared_relationship_id: null, shared_at: null, pinned: false })
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .execute();
    return { ok: true };
  });

  /** Back from Recently deleted, to its folder (or Unfiled if the folder is gone). Still only me. */
  app.post("/journal/:id/restore", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const e = await ownEntry(personId, id, { deleted: true });
    if (!e.deleted_at) throw conflict("NOT_DELETED", "This entry is not in Recently deleted");
    await ownerDb.updateTable("journal_entry").set({ deleted_at: null }).where("id", "=", id).where("person_id", "=", personId).execute();
    return toDto(await ownEntry(personId, id));
  });

  /** Delete for good, from Recently deleted. */
  app.delete("/journal/:id/forever", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const e = await ownEntry(personId, id, { deleted: true });
    if (!e.deleted_at) throw conflict("NOT_DELETED", "Move it to Recently deleted first");
    await ownerDb.deleteFrom("journal_entry").where("id", "=", id).where("person_id", "=", personId).execute();
    return { ok: true };
  });

  /** Earlier versions, newest first. */
  app.get("/journal/:id/versions", async (req): Promise<JournalVersionDto[]> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await ownEntry(personId, id);
    const rows = await ownerDb.selectFrom("journal_entry_version").selectAll().where("entry_id", "=", id).orderBy("created_at", "desc").limit(100).execute();
    return rows.map((v) => ({ id: v.id, kind: v.kind as JournalKind, title: v.title, body: v.body, name: v.name, createdAt: v.created_at.toISOString() }));
  });

  /** Name a version so it is kept while the entry exists (null makes it automatic again). */
  app.put("/journal/:id/versions/:versionId", async (req): Promise<JournalVersionDto> => {
    const { personId } = requireAuth(req);
    const { id, versionId } = parse(VersionParam, req.params);
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(60).nullable() }), req.body);
    await ownEntry(personId, id);
    const v = await ownerDb.updateTable("journal_entry_version").set({ name }).where("id", "=", versionId).where("entry_id", "=", id).returningAll().executeTakeFirst();
    if (!v) throw notFound("Version not found");
    return { id: v.id, kind: v.kind as JournalKind, title: v.title, body: v.body, name: v.name, createdAt: v.created_at.toISOString() };
  });

  /** Restore an earlier version as the newest one. What it says now becomes a version too: nothing is overwritten. */
  app.post("/journal/:id/versions/:versionId/restore", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id, versionId } = parse(VersionParam, req.params);
    const now = await ownEntry(personId, id);
    const v = await ownerDb.selectFrom("journal_entry_version").selectAll().where("id", "=", versionId).where("entry_id", "=", id).executeTakeFirst();
    if (!v) throw notFound("Version not found");
    await ownerDb.transaction().execute(async (tx) => {
      await tx
        .insertInto("journal_entry_version")
        .values({ entry_id: id, kind: now.kind, title: now.title, body: now.body, details: JSON.stringify(now.details ?? {}) })
        .execute();
      await tx
        .updateTable("journal_entry")
        .set({ kind: v.kind as JournalKind, title: v.title, body: v.body, details: JSON.stringify(v.details ?? {}), updated_at: new Date() })
        .where("id", "=", id)
        .where("person_id", "=", personId)
        .execute();
    });
    return toDto(await ownEntry(personId, id));
  });

  /** A copy of one entry to keep or send: plain text, or a document Word opens. */
  app.get("/journal/:id/export", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { format } = parse(ExportQuery, req.query);
    const e = toDto(await ownEntry(personId, id));
    reply.header("cache-control", "no-store");
    reply.header("content-disposition", `attachment; filename="${fileName(e)}.${format}"`);
    reply.type(format === "doc" ? "application/msword; charset=utf-8" : "text/plain; charset=utf-8");
    return format === "doc" ? asDoc(e) : asText(e);
  });

  /** Share one entry with my discipler in a relationship, or stop sharing it. */
  app.put("/journal/:id/share", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { relationshipId } = parse(JournalShareSchema, req.body);
    await ownEntry(personId, id);
    if (relationshipId) await assertShareTarget(personId, relationshipId);
    await ownerDb
      .updateTable("journal_entry")
      .set({ shared_relationship_id: relationshipId, shared_at: relationshipId ? new Date() : null })
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .execute();
    return toDto(await ownEntry(personId, id));
  });

  /** A discipler reads the entries their disciple shared in this relationship. */
  app.get("/relationships/:id/journal", async (req): Promise<SharedJournalEntryDto[]> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const r = await ownerDb.selectFrom("relationship").select(["discipler_id", "disciple_id", "status"]).where("id", "=", id).executeTakeFirst();
    if (!r || (r.discipler_id !== personId && r.disciple_id !== personId)) throw notFound("Relationship not found");
    if (!(OPEN as readonly string[]).includes(r.status)) return [];
    if (r.discipler_id !== personId) throw forbidden("Only the discipler sees entries shared with them");
    const rows = await ownerDb
      .selectFrom("journal_entry")
      .select(["id", "title", "body", "created_at", "shared_at"])
      .where("shared_relationship_id", "=", id)
      .where("person_id", "=", r.disciple_id)
      .where("deleted_at", "is", null)
      .orderBy("shared_at", "desc")
      .limit(100)
      .execute();
    return rows.map((e) => ({ id: e.id, title: e.title, body: e.body, createdAt: e.created_at.toISOString(), sharedAt: e.shared_at!.toISOString() }));
  });
}
