// Organization reports (homepage: "Organization reports" and "Shared reporting
// across organizations"). Administrators see totals and trends for their
// organization or one of its spaces, on Pro and Network.
//
// - Counts only: never names, message text, answers or scores.
// - Direct and group chats are left out completely.
// - A space's report covers what happens in that space. Discipleship and
//   growth figures are for the whole organization only, because in a small
//   cell they would point at one person.
// - A Network owner sees members, leaders and seats for each organization,
//   and nothing about what people do there.
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";
import {
  CAPACITY_STATUSES,
  NetworkReportQuerySchema,
  OrgReportQuerySchema,
  hasReports,
  type NetworkReportDto,
  type OrgReportDto,
  type SpaceReportRow,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb, withTenant } from "../db/pool";
import type { DB } from "../db/types";
import { requireAdmin } from "../lib/context";
import { conflict, notFound, parse } from "../lib/errors";
import { ownerCtx } from "./network";

const n = (v: unknown) => Number(v ?? 0);
const tz = config.timeZone;
const today = sql`(now() at time zone ${tz})::date`;
/** The local day a moment falls on. */
const dayOf = (col: string) => sql`(${sql.ref(col)} at time zone ${tz})::date`;
/** Midnight, local time, `days` days ago (as a moment, so indexes work). */
const midnight = (days: number) => sql`((${today} - ${days}::int)::timestamp at time zone ${tz})`;

/** Every space with its channels and topics, each row pointing at the space. */
const tree = (churchId: string) => sql`
  tree as (
    select id as space_id, id from conversation where church_id = ${churchId} and kind in ('general', 'dept', 'cell')
    union all
    select t.space_id, c.id from conversation c join tree t on c.parent_id = t.id where c.church_id = ${churchId}
  )`;

const joined = sql`coalesce(m.decided_at, m.created_at)`;

/**
 * What members did, one row per person, day and place. Growth ticks have no
 * space. Runs on the owner connection (growth_log has no church policy), so
 * every table is limited to the church here.
 */
const acts = (churchId: string, days: number) => sql`
  acts as (
    select t.space_id, x.sender_id as person_id, ${dayOf("x.created_at")} as day
      from message x join tree t on t.id = x.conversation_id
      where x.church_id = ${churchId} and x.kind in ('text', 'file') and x.sender_id is not null and x.deleted_at is null and x.created_at >= ${midnight(days * 2 - 1)}
    union
    select t.space_id, p.person_id, ${dayOf("p.present_at")}
      from space_meeting_person p join space_meeting s on s.id = p.meeting_id join tree t on t.id = s.conversation_id
      where p.church_id = ${churchId} and p.present_at >= ${midnight(days * 2 - 1)}
    union
    select null, r.disciple_id, l.day
      from practice_log l join plan_practice pp on pp.id = l.practice_id join growth_plan g on g.id = pp.plan_id join relationship r on r.id = g.relationship_id
      where l.church_id = ${churchId} and l.day > ${today} - ${days * 2}::int
    union
    select null, l.person_id, l.day
      from growth_log l join growth_item i on i.id = l.item_id
      where i.church_id = ${churchId} and l.day > ${today} - ${days * 2}::int
  )`;

async function activity(churchId: string, days: number, spaceId: string | null) {
  const inScope = spaceId ? sql`a.space_id = ${spaceId}` : sql`true`;
  const rows = await sql<{ date: string | null; active: string; before: string }>`
    with recursive ${tree(churchId)}, ${acts(churchId, days)},
    mine as (
      select a.person_id, a.day from acts a
      join membership m on m.person_id = a.person_id and m.church_id = ${churchId} and m.status = 'approved'
      where ${inScope} and a.day <= ${today}
    )
    select d::date::text as date, count(distinct mine.person_id) as active, 0 as before
      from generate_series(${today} - ${days - 1}::int, ${today}, interval '1 day') d
      left join mine on mine.day = d::date
      group by d
    union all
    select null,
      count(distinct person_id) filter (where day > ${today} - ${days}::int),
      count(distinct person_id) filter (where day <= ${today} - ${days}::int)
      from mine
    order by 1 nulls last
  `.execute(ownerDb);
  const total = rows.rows.find((r) => r.date === null)!;
  return {
    active: { now: n(total.active), before: n(total.before) },
    daily: rows.rows.filter((r) => r.date !== null).map((r) => ({ date: r.date!, active: n(r.active) })),
  };
}

/** Members, messages, meetings and active people of every current space. */
async function spaceRows(db: Kysely<DB>, churchId: string, days: number): Promise<SpaceReportRow[]> {
  const rows = await sql<{ id: string; name: string; kind: SpaceReportRow["kind"]; members: string; active: string; messages: string; meetings: string }>`
    with recursive ${tree(churchId)},
    msgs as (
      select t.space_id, x.sender_id from message x join tree t on t.id = x.conversation_id
      where x.church_id = ${churchId} and x.kind in ('text', 'file') and x.deleted_at is null and x.created_at >= ${midnight(days - 1)}
    ),
    met as (
      select t.space_id, s.id from space_meeting s join tree t on t.id = s.conversation_id
      where s.church_id = ${churchId} and s.cancelled_at is null and s.starts_at >= ${midnight(days - 1)} and s.starts_at <= now()
    ),
    did as (
      select space_id, sender_id as person_id from msgs
      union
      select t.space_id, p.person_id from space_meeting_person p join space_meeting s on s.id = p.meeting_id join tree t on t.id = s.conversation_id
        where p.church_id = ${churchId} and p.present_at >= ${midnight(days - 1)}
    )
    select c.id, c.name, c.kind,
      (select count(*) from conversation_member cm join membership m on m.person_id = cm.person_id and m.church_id = c.church_id and m.status = 'approved' where cm.conversation_id = c.id) as members,
      (select count(*) from did d join membership m on m.person_id = d.person_id and m.church_id = c.church_id and m.status = 'approved' where d.space_id = c.id) as active,
      (select count(*) from msgs where space_id = c.id) as messages,
      (select count(*) from met where space_id = c.id) as meetings
    from conversation c
    where c.church_id = ${churchId} and c.kind in ('general', 'dept', 'cell') and c.archived_at is null
    order by active desc, messages desc, c.name
  `.execute(db);
  return rows.rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, members: n(r.members), active: n(r.active), messages: n(r.messages), meetings: n(r.meetings) }));
}

export async function reportRoutes(app: FastifyInstance) {
  app.get("/admin/report", async (req): Promise<OrgReportDto> => {
    const ctx = await requireAdmin(req);
    const { days, spaceId } = parse(OrgReportQuerySchema, req.query);
    const churchId = ctx.membership.churchId;
    const church = await ownerDb.selectFrom("church").select("plan").where("id", "=", churchId).executeTakeFirstOrThrow();
    if (!hasReports(church.plan)) throw conflict("PLAN_NEEDED", "Organization reports are part of the Pro and Network plans. You can change plan under Plan and billing.");

    const report = await withTenant(churchId, async (tx) => {
      const space = spaceId
        ? await tx.selectFrom("conversation").select(["id", "name"]).where("id", "=", spaceId).where("kind", "in", ["general", "dept", "cell"]).where("archived_at", "is", null).executeTakeFirst()
        : null;
      if (space === undefined) throw notFound("Space not found");
      const inSpace = space ? sql`t.space_id = ${space.id}` : sql`true`;

      const people = (
        await (space
          ? sql<Record<string, string>>`
              select count(*) as members,
                count(*) filter (where cm.added_at >= ${midnight(days - 1)}) as joined,
                count(*) filter (where cm.added_at >= ${midnight(days * 2 - 1)} and cm.added_at < ${midnight(days - 1)}) as joined_before
              from conversation_member cm join membership m on m.person_id = cm.person_id and m.church_id = ${churchId} and m.status = 'approved'
              where cm.conversation_id = ${space.id}`
          : sql<Record<string, string>>`
              select count(*) as members,
                count(*) filter (where ${joined} >= ${midnight(days - 1)}) as joined,
                count(*) filter (where ${joined} >= ${midnight(days * 2 - 1)} and ${joined} < ${midnight(days - 1)}) as joined_before
              from membership m where m.church_id = ${churchId} and m.status = 'approved'`
        ).execute(tx)
      ).rows[0]!;

      const messages = (
        await sql<Record<string, string>>`
          with recursive ${tree(churchId)}
          select count(*) filter (where x.created_at >= ${midnight(days - 1)}) as now,
            count(*) filter (where x.created_at < ${midnight(days - 1)}) as before
          from message x join tree t on t.id = x.conversation_id
          where x.church_id = ${churchId} and ${inSpace} and x.kind in ('text', 'file') and x.deleted_at is null and x.created_at >= ${midnight(days * 2 - 1)}
        `.execute(tx)
      ).rows[0]!;

      const meetings = (
        await sql<{ held: string; average: string | null }>`
          with recursive ${tree(churchId)}
          select count(*) as held,
            avg((select count(*) from space_meeting_person p where p.meeting_id = s.id and p.present_at is not null)) filter (where s.checkin) as average
          from space_meeting s join tree t on t.id = s.conversation_id
          where s.church_id = ${churchId} and ${inSpace} and s.cancelled_at is null and s.starts_at >= ${midnight(days - 1)} and s.starts_at <= now()
        `.execute(tx)
      ).rows[0]!;

      const d = space
        ? null
        : (
            await sql<Record<string, string>>`
              with people as (select person_id from membership where church_id = ${churchId} and status = 'approved')
              select
                (select count(distinct r.disciple_id) from relationship r join people p on p.person_id = r.disciple_id where r.status in (${sql.join([...CAPACITY_STATUSES])})) as with_discipler,
                (select count(*) from relationship r where r.status in ('active', 'paused')) as pairs,
                (select count(*) from discipler_status where status = 'approved') as leaders,
                (select count(distinct a.respondent_id) from assessment a join people p on p.person_id = a.respondent_id where a.version = 'B' and a.status = 'submitted' and a.cycle_id is null) as assessed,
                (select count(*) from meeting where status = 'held' and scheduled_at >= ${midnight(days - 1)} and scheduled_at <= now()) as one_to_ones
            `.execute(tx)
          ).rows[0]!;

      return {
        days,
        space: space ? { id: space.id, name: space.name! } : null,
        members: n(people.members),
        newMembers: { now: n(people.joined), before: n(people.joined_before) },
        messages: { now: n(messages.now), before: n(messages.before) },
        meetings: { held: n(meetings.held), averageCheckedIn: meetings.average === null ? null : Math.round(Number(meetings.average) * 10) / 10 },
        discipleship: d && { withDiscipler: n(d.with_discipler), pairs: n(d.pairs), leaders: n(d.leaders), assessed: n(d.assessed), oneToOnes: n(d.one_to_ones) },
        spaces: space ? [] : await spaceRows(tx, churchId, days),
      };
    });
    return { ...report, ...(await activity(churchId, days, spaceId ?? null)) };
  });

  /** The whole Network, for its owner: members, leaders and seats by organization. */
  app.get("/network/report", async (req): Promise<NetworkReportDto> => {
    const { networkId, pool } = await ownerCtx(req);
    const { days } = parse(NetworkReportQuerySchema, req.query);
    const rows = await sql<{ church_id: string; name: string; seats: number; members: string; joined: string; joined_before: string; leaders: string }>`
      select nm.church_id, c.name, nm.seats,
        count(m.id) as members,
        count(m.id) filter (where ${joined} >= ${midnight(days - 1)}) as joined,
        count(m.id) filter (where ${joined} >= ${midnight(days * 2 - 1)} and ${joined} < ${midnight(days - 1)}) as joined_before,
        (select count(*) from discipler_status d where d.church_id = nm.church_id and d.status = 'approved') as leaders
      from network_member nm
      join church c on c.id = nm.church_id
      left join membership m on m.church_id = nm.church_id and m.status = 'approved'
      where nm.network_id = ${networkId}
      group by nm.church_id, c.name, nm.seats
      order by (nm.church_id = ${networkId}) desc, c.name
    `.execute(ownerDb);
    const organizations = rows.rows.map((r) => ({
      churchId: r.church_id,
      name: r.name,
      isOwner: r.church_id === networkId,
      members: n(r.members),
      newMembers: { now: n(r.joined), before: n(r.joined_before) },
      leaders: n(r.leaders),
      seats: pool === 0 ? null : r.seats,
    }));
    const sum = (f: (o: (typeof organizations)[number]) => number) => organizations.reduce((t, o) => t + f(o), 0);
    return {
      days,
      members: sum((o) => o.members),
      newMembers: { now: sum((o) => o.newMembers.now), before: sum((o) => o.newMembers.before) },
      leaders: sum((o) => o.leaders),
      organizations,
    };
  });
}
