// Announcements from DaveUp (migration 0035; V3 prototype Release 7).
//
// Staff with `draft` write an announcement; a second staff member with
// `approve` publishes it, sends it back with a note, or later unpublishes it.
// Nobody approves their own. Members see live announcements meant for them on
// the Announcements page, and one at a time as a card on Home (critical first,
// then important, then the newest). Cards close with ×; critical notices can't
// be closed, people press Got it, and they send a push alert when they go live.
//
// Who an announcement is for: everyone (people with no organization too), one
// organization, leaders and admins or members (in any organization they are
// approved in), or organizations on one plan. Works across organizations, so
// it runs on the owner connection.
import type { FastifyInstance } from "fastify";
import { sql, type Expression, type RawBuilder, type Selectable } from "kysely";
import { z } from "zod";
import {
  AnnouncementAudienceSchema,
  AnnouncementDraftSchema,
  AnnouncementReviewSchema,
  announcementAudienceLabel,
  type AnnouncementAudience,
  type AnnouncementDto,
  type AnnouncementState,
  type AnnouncementsDto,
  type StaffAnnouncementDto,
} from "@daveup/shared";
import { ownerDb } from "../db/pool";
import type { AnnouncementTable } from "../db/types";
import { audit } from "../lib/audit";
import { requireAuth, requireStaff } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { queuePush } from "../lib/push";

const DAY = 86_400_000;
type Row = Selectable<AnnouncementTable>;

/** Approved, started and not yet expired. */
const LIVE = sql<boolean>`(a.status = 'approved' and a.starts_at <= now() and a.starts_at + a.expires_days * interval '1 day' > now())`;

/**
 * True when the person matches the audience. The audience parts are SQL
 * values: columns of a stored announcement, or the values of a draft.
 */
function matches(person: Expression<unknown> | RawBuilder<unknown>, kind: RawBuilder<unknown>, church: RawBuilder<unknown>, role: RawBuilder<unknown>, plan: RawBuilder<unknown>) {
  return sql<boolean>`(${kind} = 'all' or exists (
    select 1 from membership m join church c on c.id = m.church_id
    where m.person_id = ${person} and m.status = 'approved' and (
      (${kind} = 'org' and m.church_id = ${church})
      or (${kind} = 'plan' and c.plan = ${plan})
      or (${kind} = 'role' and ${role} = case when m.is_admin or exists (
            select 1 from discipler_status d where d.church_id = m.church_id and d.person_id = m.person_id and d.status = 'approved'
          ) then 'leaders' else 'members' end)
    )))`;
}
const storedMatch = (person: RawBuilder<unknown>) => matches(person, sql`a.audience`, sql`a.audience_church_id`, sql`a.audience_role`, sql`a.audience_plan`);
const columnsOf = (a: AnnouncementAudience) => ({
  audience: a.kind,
  audience_church_id: a.kind === "org" ? a.churchId : null,
  audience_role: a.kind === "role" ? a.role : null,
  audience_plan: a.kind === "plan" ? a.plan : null,
});
const draftMatch = (person: RawBuilder<unknown>, a: AnnouncementAudience) => {
  const c = columnsOf(a);
  return matches(person, sql`${c.audience}::text`, sql`${c.audience_church_id}::uuid`, sql`${c.audience_role}::text`, sql`${c.audience_plan}::text`);
};

function audienceOf(r: Pick<Row, "audience" | "audience_church_id" | "audience_role" | "audience_plan">): AnnouncementAudience {
  if (r.audience === "org") return { kind: "org", churchId: r.audience_church_id! };
  if (r.audience === "role") return { kind: "role", role: r.audience_role! };
  if (r.audience === "plan") return { kind: "plan", plan: r.audience_plan! };
  return { kind: "all" };
}

function stateOf(r: Pick<Row, "status" | "starts_at" | "expires_days">, now = Date.now()): AnnouncementState {
  if (r.status !== "approved") return r.status;
  const start = r.starts_at.getTime();
  if (now < start) return "scheduled";
  return now >= start + r.expires_days * DAY ? "expired" : "live";
}

const memberDto = (r: Pick<Row, "id" | "title" | "body" | "level" | "starts_at">): AnnouncementDto => ({ id: r.id, title: r.title, body: r.body, level: r.level, startsAt: r.starts_at.toISOString() });

async function staffDtos(id?: string): Promise<StaffAnnouncementDto[]> {
  let q = ownerDb
    .selectFrom("announcement as a")
    .leftJoin("person as w", "w.id", "a.created_by")
    .leftJoin("person as d", "d.id", "a.decided_by")
    .leftJoin("church as c", "c.id", "a.audience_church_id")
    .selectAll("a")
    .select([
      "w.full_name as author_name",
      "d.full_name as decider_name",
      "c.name as org_name",
      sql<number>`(select count(*) from announcement_seen s where s.announcement_id = a.id and s.acknowledged)::int`.as("acks"),
      sql<number>`(select count(*) from announcement_seen s where s.announcement_id = a.id and not s.acknowledged)::int`.as("dismissals"),
    ])
    .orderBy("a.created_at", "desc")
    .limit(200);
  if (id) q = q.where("a.id", "=", id);
  const rows = await q.execute();
  return rows.map((r) => {
    const audience = audienceOf(r);
    return {
      ...memberDto(r),
      state: stateOf(r),
      onHome: r.on_home,
      onList: r.on_list,
      audience,
      audienceLabel: announcementAudienceLabel(audience, r.org_name),
      expiresDays: r.expires_days,
      expiresAt: new Date(r.starts_at.getTime() + r.expires_days * DAY).toISOString(),
      createdAt: r.created_at.toISOString(),
      author: r.created_by ? { id: r.created_by, name: r.author_name ?? "Former staff member" } : null,
      decidedBy: r.decided_by ? { id: r.decided_by, name: r.decider_name ?? "Former staff member" } : null,
      reviewNote: r.review_note,
      acknowledged: r.acks,
      dismissed: r.dismissals,
    };
  });
}
async function staffDto(id: string): Promise<StaffAnnouncementDto> {
  const [d] = await staffDtos(id);
  if (!d) throw notFound("Announcement not found");
  return d;
}

/** Check a draft and turn it into columns. */
async function columns(d: z.infer<typeof AnnouncementDraftSchema>) {
  if (d.audience.kind === "org") {
    const c = await ownerDb.selectFrom("church").select("id").where("id", "=", d.audience.churchId).executeTakeFirst();
    if (!c) throw badRequest("NO_ORGANIZATION", "Choose an organization");
  }
  let startsAt = new Date();
  if (d.startsAt) {
    startsAt = new Date(d.startsAt);
    if (startsAt.getTime() < Date.now() - 60_000) throw badRequest("IN_THE_PAST", "Pick a time in the future");
  }
  const critical = d.level === "critical";
  return {
    title: d.title,
    body: d.body,
    level: d.level,
    on_home: critical ? true : d.onHome,
    on_list: d.onList,
    ...columnsOf(d.audience),
    starts_at: startsAt,
    expires_days: d.expiresDays,
  };
}

/**
 * Send the push alert for critical notices that have gone live. Safe on
 * several instances: each announcement is claimed once.
 */
export async function pushDueAnnouncements(): Promise<number> {
  const due = await sql<{ id: string; title: string; body: string }>`
    update announcement set pushed_at = now()
    where id in (
      select a.id from announcement a
      where a.level = 'critical' and a.pushed_at is null and ${LIVE}
      for update skip locked
    )
    returning id, title, body`.execute(ownerDb);
  for (const a of due.rows) {
    const people = await sql<{ id: string }>`
      select p.id from person p, announcement a
      where a.id = ${a.id} and p.deleted_at is null and ${storedMatch(sql`p.id`)}`.execute(ownerDb);
    await queuePush(
      ownerDb,
      people.rows.map((p) => p.id),
      { title: a.title, body: a.body, url: "/announcements", tag: `announcement-${a.id}`.slice(0, 32), kind: "announcement" },
      true,
    );
  }
  return due.rows.length;
}

export async function announcementRoutes(app: FastifyInstance): Promise<void> {
  // ---- Members ----

  app.get("/announcements", async (req): Promise<AnnouncementsDto> => {
    const { personId } = requireAuth(req);
    const live = await sql<Pick<Row, "id" | "title" | "body" | "level" | "starts_at" | "on_home" | "on_list"> & { closed: boolean }>`
      select a.id, a.title, a.body, a.level, a.starts_at, a.on_home, a.on_list,
        exists (select 1 from announcement_seen s where s.announcement_id = a.id and s.person_id = ${personId}) as closed
      from announcement a
      where ${LIVE} and ${storedMatch(sql`${personId}::uuid`)}
      order by a.starts_at desc
      limit 50`.execute(ownerDb);
    const rank = { critical: 0, important: 1, info: 2 } as const;
    const home = live.rows.filter((r) => r.on_home && !r.closed).sort((a, b) => rank[a.level] - rank[b.level] || b.starts_at.getTime() - a.starts_at.getTime())[0];
    return { home: home ? memberDto(home) : null, list: live.rows.filter((r) => r.on_list).map(memberDto) };
  });

  /** Close a card with × (Info and Important), or press Got it (Critical). */
  app.post("/announcements/:id/:act", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    const { id, act } = parse(z.object({ id: z.string().uuid(), act: z.enum(["dismiss", "acknowledge"]) }), req.params);
    const a = await sql<{ level: string }>`
      select a.level from announcement a
      where a.id = ${id} and ${LIVE} and ${storedMatch(sql`${personId}::uuid`)}`.execute(ownerDb);
    const level = a.rows[0]?.level;
    if (!level) throw notFound("Announcement not found");
    if (act === "dismiss" && level === "critical") throw conflict("NEEDS_ACK", "Critical notices are closed with Got it");
    await ownerDb
      .insertInto("announcement_seen")
      .values({ announcement_id: id, person_id: personId, acknowledged: act === "acknowledge" })
      .onConflict((oc) => oc.columns(["announcement_id", "person_id"]).doNothing())
      .execute();
    return { ok: true };
  });

  // ---- Staff ----

  app.get("/staff/announcements", async (req): Promise<StaffAnnouncementDto[]> => {
    await requireStaff(req, "draft", "approve");
    return staffDtos();
  });

  /** How many people an audience reaches today. */
  app.post("/staff/announcements/reach", async (req): Promise<{ people: number }> => {
    await requireStaff(req, "draft", "approve");
    const audience = parse(AnnouncementAudienceSchema, req.body);
    const r = await sql<{ n: number }>`select count(*)::int as n from person p where p.deleted_at is null and ${draftMatch(sql`p.id`, audience)}`.execute(ownerDb);
    return { people: r.rows[0]?.n ?? 0 };
  });

  /** Organizations to choose from for a one-organization announcement. */
  app.get("/staff/announcements/organizations", async (req): Promise<{ id: string; name: string; city: string }[]> => {
    await requireStaff(req, "draft", "approve");
    const { q } = parse(z.object({ q: z.string().trim().max(80).optional() }), req.query);
    let query = ownerDb.selectFrom("church").select(["id", "name", "city"]).orderBy("name").limit(20);
    if (q) query = query.where("name", "ilike", `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    return query.execute();
  });

  app.post("/staff/announcements", async (req, reply): Promise<StaffAnnouncementDto> => {
    const auth = await requireStaff(req, "draft");
    const values = await columns(parse(AnnouncementDraftSchema, req.body));
    const id = await ownerDb.transaction().execute(async (tx) => {
      const r = await tx.insertInto("announcement").values({ ...values, created_by: auth.personId }).returning("id").executeTakeFirstOrThrow();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.announcement_submitted", targetType: "announcement", targetId: r.id, data: { title: values.title, level: values.level } });
      return r.id;
    });
    reply.code(201);
    return staffDto(id);
  });

  /** The writer changes one waiting for approval or sent back; it waits for approval again. */
  app.put("/staff/announcements/:id", async (req): Promise<StaffAnnouncementDto> => {
    const auth = await requireStaff(req, "draft");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const values = await columns(parse(AnnouncementDraftSchema, req.body));
    await ownerDb.transaction().execute(async (tx) => {
      const cur = await tx.selectFrom("announcement").select(["created_by", "status"]).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!cur) throw notFound("Announcement not found");
      if (cur.created_by !== auth.personId) throw forbidden("Only the writer can change it");
      if (cur.status !== "pending" && cur.status !== "sent_back") throw conflict("NOT_EDITABLE", "Only announcements waiting for approval or sent back can be changed");
      await tx.updateTable("announcement").set({ ...values, status: "pending", decided_by: null, decided_at: null, review_note: null, updated_at: new Date() }).where("id", "=", id).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.announcement_edited", targetType: "announcement", targetId: id, data: { title: values.title } });
    });
    return staffDto(id);
  });

  /** The writer withdraws one that hasn't gone out. */
  app.delete("/staff/announcements/:id", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "draft");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const cur = await tx.selectFrom("announcement").select(["created_by", "status", "title"]).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!cur) throw notFound("Announcement not found");
      if (cur.created_by !== auth.personId) throw forbidden("Only the writer can withdraw it");
      if (cur.status !== "pending" && cur.status !== "sent_back") throw conflict("NOT_EDITABLE", "Only announcements waiting for approval or sent back can be withdrawn. Unpublish it instead.");
      await tx.deleteFrom("announcement").where("id", "=", id).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.announcement_withdrawn", targetType: "announcement", targetId: id, data: { title: cur.title } });
    });
    return { ok: true };
  });

  const decide = (path: string, need: "approve" | "either", action: string, from: string, change: (note: string | undefined) => Record<string, unknown>, own: boolean) =>
    app.post(`/staff/announcements/:id/${path}`, async (req): Promise<StaffAnnouncementDto> => {
      const auth = need === "approve" ? await requireStaff(req, "approve") : await requireStaff(req, "draft", "approve");
      const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
      const { note } = parse(AnnouncementReviewSchema, req.body ?? {});
      await ownerDb.transaction().execute(async (tx) => {
        const cur = await tx.selectFrom("announcement").select(["created_by", "status", "title"]).where("id", "=", id).forUpdate().executeTakeFirst();
        if (!cur) throw notFound("Announcement not found");
        if (!own && cur.created_by === auth.personId) throw forbidden("You wrote this, so another staff member must review it");
        if (cur.status !== from) throw conflict("ALREADY_DECIDED", "Someone has already acted on this announcement");
        await tx
          .updateTable("announcement")
          .set({ ...change(note), decided_by: auth.personId, decided_at: new Date(), updated_at: new Date() })
          .where("id", "=", id)
          .execute();
        await audit(tx, { churchId: null, actorId: auth.personId, action, targetType: "announcement", targetId: id, data: { title: cur.title, ...(note ? { note } : {}) } });
      });
      if (path === "approve") await pushDueAnnouncements().catch(() => undefined);
      return staffDto(id);
    });

  // A time that passed while it waited for approval means "now".
  decide("approve", "approve", "staff.announcement_approved", "pending", () => ({ status: "approved", review_note: null, starts_at: sql`greatest(starts_at, now())` }), false);
  decide("send-back", "approve", "staff.announcement_sent_back", "pending", (note) => ({ status: "sent_back", review_note: note || null }), false);
  // Anyone who drafts or approves can take a live or scheduled one down at once.
  decide("unpublish", "either", "staff.announcement_unpublished", "approved", () => ({ status: "unpublished" }), true);
}
