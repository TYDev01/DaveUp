// Journal: each person's private entries. Only the writer can read an entry,
// unless they share it with the discipler of one of their discipleship
// relationships. Entries belong to the person (not an organization), so the
// owner connection is used with explicit person checks.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  JOURNAL_KINDS,
  JOURNAL_PAGE,
  JOURNAL_PLAN_KINDS,
  JournalDoneSchema,
  JournalEntrySchema,
  JournalShareSchema,
  type JournalDue,
  type JournalEntryDto,
  type JournalKind,
  type JournalListDto,
  type SharedJournalEntryDto,
} from "@daveup/shared";
import { sql, type RawBuilder } from "kysely";
import { ownerDb } from "../db/pool";
import { config } from "../config";
import { requireAuth } from "../lib/context";
import { badRequest, forbidden, notFound, parse } from "../lib/errors";

const IdParam = z.object({ id: z.string().uuid() });
const ListQuery = z.object({ before: z.string().datetime().optional(), kind: z.enum(JOURNAL_KINDS).optional() });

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
      "r.id as rel_id",
      "d.full_name as discipler_name",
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
  };
}

/** The writing streak, entries this month and the last seven days, in the app's time zone. */
async function journalStats(personId: string): Promise<{ streak: number; thisMonth: number; lastSeven: boolean[] }> {
  const tz = config.timeZone;
  const days = await sql<{ d: string }>`
    select distinct to_char((created_at at time zone ${tz})::date, 'YYYY-MM-DD') as d
    from journal_entry where person_id = ${personId} and created_at > now() - interval '400 days'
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
    where person_id = ${personId} and to_char((created_at at time zone ${tz})::date, 'YYYY-MM') = ${today.rows[0]!.m}`.execute(ownerDb);
  const lastSeven = Array.from({ length: 7 }, (_, i) => set.has(shift(todayStr, i - 6)));
  return { streak, thisMonth: Number(month.rows[0]!.n), lastSeven };
}

/** Check a relationship can receive shared entries from this person. */
async function assertShareTarget(personId: string, relationshipId: string) {
  const r = await ownerDb.selectFrom("relationship").select(["disciple_id", "status"]).where("id", "=", relationshipId).executeTakeFirst();
  if (!r || r.disciple_id !== personId) throw badRequest("NOT_YOUR_DISCIPLER", "You can share entries only with your own discipler");
  if (!(OPEN as readonly string[]).includes(r.status)) throw badRequest("RELATIONSHIP_CLOSED", "That discipleship relationship is not active");
}

async function ownEntry(personId: string, id: string): Promise<EntryRow> {
  const e = await entryQuery().where("j.id", "=", id).where("j.person_id", "=", personId).executeTakeFirst();
  if (!e) throw notFound("Entry not found");
  return e;
}

export async function journalRoutes(app: FastifyInstance) {
  /** My entries, newest first, with the disciplers I could share with. */
  app.get("/journal", async (req): Promise<JournalListDto> => {
    const { personId } = requireAuth(req);
    const { before, kind } = parse(ListQuery, req.query);
    let q = entryQuery().where("j.person_id", "=", personId).orderBy("j.created_at", "desc").limit(JOURNAL_PAGE + 1);
    if (before) q = q.where("j.created_at", "<", new Date(before));
    if (kind) q = q.where("j.kind", "=", kind);
    const rows = await q.execute();
    const more = rows.length > JOURNAL_PAGE;
    const page = rows.slice(0, JOURNAL_PAGE);
    const open = () => entryQuery().where("j.person_id", "=", personId).where("j.done_at", "is", null);
    const [dueToday, plans, counts] = await Promise.all([
      open().where("j.due_at", "is not", null).where("j.due_at", "<", endOfToday()).orderBy("j.due_at").limit(50).execute(),
      open()
        .where("j.kind", "in", JOURNAL_PLAN_KINDS)
        .orderBy(sql`j.due_at is null`)
        .orderBy("j.due_at")
        .orderBy("j.created_at", "desc")
        .limit(100)
        .execute(),
      ownerDb.selectFrom("journal_entry").select(["kind", sql<string>`count(*)`.as("n")]).where("person_id", "=", personId).groupBy("kind").execute(),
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
      nextBefore: more ? page.at(-1)!.created_at.toISOString() : null,
      stats: await journalStats(personId),
      shareTargets: targets.map((t) => ({ relationshipId: t.id, disciplerName: t.full_name ?? "Your discipler", churchName: t.name })),
    };
  });

  app.post("/journal", async (req, reply): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { title, body, kind, aboutFaith, aboutImpact, shareWith, details, due, action } = parse(JournalEntrySchema, req.body);
    if (shareWith) await assertShareTarget(personId, shareWith);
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
          })
          .execute();
      }
      return id;
    });
    reply.code(201);
    return toDto(await ownEntry(personId, id));
  });

  app.put("/journal/:id", async (req): Promise<JournalEntryDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { title, body, kind, aboutFaith, aboutImpact, details, due, action } = parse(JournalEntrySchema, req.body);
    if (action) throw badRequest("ACTION_ON_CREATE_ONLY", "Add an action step as a new task instead");
    await ownEntry(personId, id);
    await ownerDb
      .updateTable("journal_entry")
      .set({
        title: title || null,
        body,
        kind,
        about_faith: aboutFaith,
        about_impact: aboutImpact,
        // Leaving details or due out keeps what is there; null clears the due date.
        ...(details !== undefined ? { details: JSON.stringify(details) } : {}),
        ...(due !== undefined ? { due_at: due ? dueAt(due) : null, due_all_day: due ? !due.at : true } : {}),
        updated_at: new Date(),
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
      .set({ done_at: done ? new Date() : null })
      .where("id", "=", id)
      .where("person_id", "=", personId)
      .execute();
    return toDto(await ownEntry(personId, id));
  });

  app.delete("/journal/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await ownEntry(personId, id);
    await ownerDb.deleteFrom("journal_entry").where("id", "=", id).where("person_id", "=", personId).execute();
    return { ok: true };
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
      .orderBy("shared_at", "desc")
      .limit(100)
      .execute();
    return rows.map((e) => ({ id: e.id, title: e.title, body: e.body, createdAt: e.created_at.toISOString(), sharedAt: e.shared_at!.toISOString() }));
  });
}
