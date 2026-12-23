// Leader insight: what needs a leader's attention, about the people they
// disciple and the spaces they lead. And the weekly brief, on Monday morning.
//
// It gathers only what the leader could already see by opening each chat and
// relationship, and never says what anyone wrote, answered or scored:
//
// - someone you disciple: ticked a practice, wrote a reflection, held a
//   one-to-one, sent you a message or finished an assessment with you
// - someone in a space you lead: wrote there, checked in to a meeting there or
//   answered a check-in there. Not what they do anywhere else, and not private
//   channels you are not in.
//
// Whether people are online, or have read something, is never used.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { chatPrefs, hasInsight, INSIGHT_AHEAD_DAYS, QUIET_DAYS, QUIET_LOOK_BACK_DAYS, type BriefCounts, type LateCheckDto, type LeaderInsightDto, type QuietPersonDto, type WaitingDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { blockedEitherWay, isOrgLeader } from "../lib/chat";
import { requireMember } from "../lib/context";
import { conflict, forbidden } from "../lib/errors";
import { notify } from "../lib/notify";
import { meetings, oneToOnes } from "./calendar";

const DAY = 86_400_000;
interface Leader {
  me: string;
  churchId: string;
  admin: boolean;
}
const localDay = (now: Date) => now.toLocaleDateString("en-CA", { timeZone: config.timeZone });

/** Everyone they disciple or lead, with the last sign of each that they can see. */
async function people(tx: Tx, { me }: Leader, now: Date, hidden: Set<string>) {
  const from = new Date(now.getTime() - QUIET_LOOK_BACK_DAYS * DAY);
  const daysSince = (d: Date) => Math.floor((now.getTime() - d.getTime()) / DAY);

  const { rows: disciples } = await sql<{ id: string; person_id: string; full_name: string | null; since: Date; last: Date | null }>`
    select r.id, r.disciple_id as person_id, p.full_name, coalesce(r.activated_at, r.created_at) as since,
      greatest(
        (select max(l.done_at) from practice_log l join plan_practice pp on pp.id = l.practice_id join growth_plan g on g.id = pp.plan_id where g.relationship_id = r.id),
        (select max(f.updated_at) from reflection f where f.relationship_id = r.id and f.author_id = r.disciple_id),
        (select max(m.scheduled_at) from meeting m where m.relationship_id = r.id and m.status = 'held'),
        (select max(a.submitted_at) from assessment a where a.relationship_id = r.id and a.respondent_id = r.disciple_id),
        (select max(x.created_at) from message x
          join conversation c on c.id = x.conversation_id and c.kind = 'direct'
          join conversation_member mine on mine.conversation_id = c.id and mine.person_id = ${me}
          where x.sender_id = r.disciple_id and x.kind in ('text', 'file') and x.deleted_at is null and x.created_at >= ${from})
      ) as last
    from relationship r
    join person p on p.id = r.disciple_id
    join membership ms on ms.person_id = r.disciple_id and ms.church_id = r.church_id and ms.status = 'approved'
    where r.discipler_id = ${me} and r.status = 'active'`.execute(tx);

  const { rows: members } = await sql<{ space_id: string; space: string; made: Date; person_id: string; full_name: string | null; since: Date; last: Date | null }>`
    with recursive led as (
      select c.id, c.name, c.created_at from conversation_member cm
      join conversation c on c.id = cm.conversation_id
      where cm.person_id = ${me} and cm.role = 'leader' and c.kind in ('cell', 'dept') and c.archived_at is null
    ),
    tree as (
      select id, id as root from led
      union all
      select c.id, t.root from conversation c join tree t on c.parent_id = t.id
      where c.everyone or c.open or exists (select 1 from conversation_member x where x.conversation_id = c.id and x.person_id = ${me})
    ),
    seen as (
      select t.root, x.sender_id as person_id, x.created_at as at from message x join tree t on t.id = x.conversation_id
        where x.kind in ('text', 'file') and x.deleted_at is null and x.created_at >= ${from}
      union all
      select t.root, p.person_id, p.present_at from space_meeting_person p
        join space_meeting s on s.id = p.meeting_id join tree t on t.id = s.conversation_id where p.present_at >= ${from}
      union all
      select t.root, a.person_id, a.answered_at from space_answer a
        join space_question q on q.id = a.question_id join tree t on t.id = q.conversation_id where a.answered_at >= ${from}
    ),
    lasts as (select root, person_id, max(at) as at from seen group by root, person_id)
    select led.id as space_id, led.name as space, led.created_at as made, cm.person_id, p.full_name, cm.added_at as since, l.at as last
    from led
    join conversation_member cm on cm.conversation_id = led.id
    join person p on p.id = cm.person_id
    join membership ms on ms.person_id = cm.person_id and ms.church_id = cm.church_id and ms.status = 'approved'
    left join lasts l on l.root = led.id and l.person_id = cm.person_id
    order by led.name`.execute(tx);

  // A space where nothing happens at all is one thing to know, not one per member.
  const quietSpaces: LeaderInsightDto["quietSpaces"] = [];
  const still = new Set<string>();
  for (const id of new Set(members.map((m) => m.space_id))) {
    const here = members.filter((m) => m.space_id === id);
    if (here.length < 2) continue;
    const last = new Date(Math.max(here[0]!.made.getTime(), ...here.map((m) => m.last?.getTime() ?? 0)));
    if (daysSince(last) < QUIET_DAYS) continue;
    still.add(id);
    quietSpaces.push({ id, name: here[0]!.space, days: daysSince(last) });
  }

  type Seen = { fullName: string; since: number; last: number; relationshipId: string | null; spaces: string[]; watch: boolean };
  const all = new Map<string, Seen>();
  const add = (id: string, name: string | null, since: Date, last: Date | null, to: Partial<Pick<Seen, "relationshipId">> & { space?: string; watch: boolean }) => {
    if (id === me || hidden.has(id)) return;
    const p = all.get(id) ?? { fullName: name ?? "Member", since: 0, last: 0, relationshipId: null, spaces: [], watch: false };
    // Someone new in one place has not had time to go quiet.
    p.since = Math.max(p.since, since.getTime());
    p.last = Math.max(p.last, last?.getTime() ?? 0);
    p.relationshipId ??= to.relationshipId ?? null;
    if (to.space) p.spaces.push(to.space);
    p.watch ||= to.watch;
    all.set(id, p);
  };
  for (const d of disciples) add(d.person_id, d.full_name, d.since, d.last, { relationshipId: d.id, watch: true });
  for (const m of members) add(m.person_id, m.full_name, m.since, m.last, { space: m.space, watch: !still.has(m.space_id) });

  const quiet: QuietPersonDto[] = [];
  for (const [personId, p] of all) {
    const days = daysSince(new Date(Math.max(p.since, p.last)));
    if (!p.watch || days < QUIET_DAYS) continue;
    quiet.push({ personId, fullName: p.fullName, lastAt: p.last ? new Date(p.last).toISOString() : null, days, relationshipId: p.relationshipId, spaces: p.spaces });
  }
  quiet.sort((a, b) => Number(!!b.relationshipId) - Number(!!a.relationshipId) || b.days - a.days || a.fullName.localeCompare(b.fullName));
  quietSpaces.sort((a, b) => b.days - a.days);
  return { quiet, quietSpaces, people: all.size };
}

async function lateChecks(tx: Tx, { me }: Leader, now: Date): Promise<LateCheckDto[]> {
  const today = localDay(now);
  const rows = await tx
    .selectFrom("assessment_cycle as c")
    .innerJoin("relationship as r", "r.id", "c.relationship_id")
    .innerJoin("person as p", "p.id", "r.disciple_id")
    .select(["c.id", "c.kind", "c.due_on", "r.id as relationship_id", "r.disciple_id", "p.full_name"])
    .where("r.discipler_id", "=", me)
    .where("r.status", "=", "active")
    .where("c.completed_at", "is", null)
    .where("c.due_on", "<", today)
    .orderBy("c.due_on")
    .execute();
  if (!rows.length) return [];
  const done = await tx.selectFrom("assessment").select(["cycle_id", "respondent_id"]).where("cycle_id", "in", rows.map((r) => r.id)).where("status", "=", "submitted").execute();
  return rows.map((r) => {
    const has = (id: string) => done.some((d) => d.cycle_id === r.id && d.respondent_id === id);
    return {
      relationshipId: r.relationship_id,
      personId: r.disciple_id,
      fullName: r.full_name ?? "Member",
      full: r.kind === "full",
      dueOn: r.due_on,
      daysLate: Math.round((Date.parse(today) - Date.parse(r.due_on)) / DAY),
      waitingOn: has(me) ? "them" : has(r.disciple_id) ? "you" : "both",
    };
  });
}

/** Requests only this leader, or another who shares the job, can answer. */
async function waitingFor(tx: Tx, { me, admin }: Leader): Promise<WaitingDto[]> {
  const out: WaitingDto[] = [];
  const asked = await tx
    .selectFrom("relationship as r")
    .innerJoin("person as p", "p.id", "r.disciple_id")
    .select(["r.id", "p.full_name", "r.created_at"])
    .where("r.discipler_id", "=", me)
    .where("r.status", "=", "requested")
    .where("r.initiated_by", "!=", "discipler")
    .where("r.discipler_accepted_at", "is", null)
    .orderBy("r.created_at")
    .execute();
  for (const r of asked) out.push({ kind: "disciple", name: r.full_name ?? "Member", count: 1, since: r.created_at.toISOString(), href: `/relationships/${r.id}` });

  const { rows: spaces } = await sql<{ id: string; name: string; n: string; since: Date }>`
    select c.id, c.name, count(*) as n, min(q.created_at) as since
    from space_request q join conversation c on c.id = q.conversation_id
    where q.status = 'waiting' and c.archived_at is null
      and (exists (select 1 from conversation_member m where m.conversation_id = c.id and m.person_id = ${me} and m.role = 'leader')
        -- a space without a leader asks the administrators, as its notification does
        or (${admin} and not exists (select 1 from conversation_member m where m.conversation_id = c.id and m.role = 'leader')))
    group by c.id, c.name order by 4`.execute(tx);
  for (const s of spaces) out.push({ kind: "space", name: s.name, count: Number(s.n), since: s.since.toISOString(), href: `/messages/spaces/${s.id}/requests` });

  if (admin) {
    const { rows } = await sql<{ kind: "member" | "discipler"; n: string; since: Date | null }>`
      select 'member' as kind, count(*) as n, min(created_at) as since from membership where status = 'pending'
      union all
      select 'discipler', count(*), min(d.requested_at) from discipler_status d
        join membership m on m.person_id = d.person_id and m.church_id = d.church_id and m.status = 'approved' where d.status = 'requested'`.execute(tx);
    for (const r of rows) if (r.since) out.push({ kind: r.kind, name: null, count: Number(r.n), since: r.since.toISOString(), href: "/admin/approvals" });
  }
  return out;
}

async function insightOf(tx: Tx, leader: Leader, now = new Date()): Promise<LeaderInsightDto> {
  const span = { ...leader, from: "", to: "", start: now, end: new Date(now.getTime() + INSIGHT_AHEAD_DAYS * DAY) };
  return {
    ...(await people(tx, leader, now, await blockedEitherWay(leader.me))),
    checks: await lateChecks(tx, leader, now),
    waiting: await waitingFor(tx, leader),
    meetings: [...(await meetings(tx, span)), ...(await oneToOnes(tx, span))].sort((a, b) => a.startsAt!.localeCompare(b.startsAt!)),
  };
}

export async function insightRoutes(app: FastifyInstance) {
  app.get("/insight", async (req): Promise<LeaderInsightDto> => {
    const ctx = await requireMember(req);
    const leader = { me: ctx.personId, churchId: ctx.membership.churchId, admin: ctx.membership.isAdmin };
    return withTenant(leader.churchId, async (tx) => {
      if (!leader.admin && !(await isOrgLeader(tx, leader.churchId, leader.me))) throw forbidden("Leader insight is for leaders and administrators");
      const { plan } = await tx.selectFrom("church").select("plan").where("id", "=", leader.churchId).executeTakeFirstOrThrow();
      if (!hasInsight(plan)) throw conflict("PLAN_NEEDED", "Leader insight is part of the Pro, Campus and Network plans. An administrator can change plan under Plan and billing.");
      return insightOf(tx, leader);
    });
  });
}

/** Monday, from this hour where DaveUp's clock is set. */
const BRIEF_HOUR = 7;

/**
 * The weekly brief: one per leader for each organization they lead in. Nobody
 * gets one with nothing in it. A Monday that was missed altogether is skipped,
 * because old news is not worth a message.
 */
export async function sendBriefs(now = new Date()): Promise<number> {
  const week = localDay(now);
  if (new Date(`${week}T00:00:00Z`).getUTCDay() !== 1) return 0;
  if (Number(now.toLocaleString("en-GB", { timeZone: config.timeZone, hour: "2-digit", hour12: false }).slice(0, 2)) % 24 < BRIEF_HOUR) return 0;
  const { rows } = await sql<{ church_id: string; name: string; plan: string; person_id: string; is_admin: boolean; chat_prefs: unknown }>`
    select m.church_id, c.name, c.plan, m.person_id, m.is_admin, p.chat_prefs
    from membership m join church c on c.id = m.church_id join person p on p.id = m.person_id
    where m.status = 'approved' and c.status <> 'suspended' and c.plan <> 'basic'
      and (m.is_admin
        or exists (select 1 from discipler_status d where d.church_id = m.church_id and d.person_id = m.person_id and d.status = 'approved')
        or exists (select 1 from conversation_member x join conversation v on v.id = x.conversation_id
          where x.church_id = m.church_id and x.person_id = m.person_id and x.role = 'leader' and v.kind in ('cell', 'dept') and v.archived_at is null))
      and not exists (select 1 from leader_brief b where b.church_id = m.church_id and b.person_id = m.person_id and b.week = ${week}::date)`.execute(ownerDb);
  let sent = 0;
  for (const r of rows) {
    if (!hasInsight(r.plan)) continue;
    try {
      const told = await withTenant(r.church_id, async (tx) => {
        const claim = async (told: boolean) => !!(await tx.insertInto("leader_brief").values({ church_id: r.church_id, person_id: r.person_id, week, sent: told }).onConflict((oc) => oc.doNothing()).returning("week").executeTakeFirst());
        if (!chatPrefs(r.chat_prefs).brief) return void (await claim(false));
        const i = await insightOf(tx, { me: r.person_id, churchId: r.church_id, admin: r.is_admin }, now);
        const counts: BriefCounts = { quiet: i.quiet.length, quietSpaces: i.quietSpaces.length, checks: i.checks.length, waiting: i.waiting.reduce((n, w) => n + w.count, 0), meetings: i.meetings.length };
        const any = Object.values(counts).some((n) => n > 0);
        if (!(await claim(any)) || !any) return;
        await notify(tx, r.church_id, [r.person_id], "leader.brief", { churchName: r.name, ...counts });
        return true;
      });
      if (told) sent += 1;
    } catch (err) {
      // One leader at a time: a problem with one never holds back the rest, and is tried again.
      console.error("[brief] could not send:", err instanceof Error ? err.message : err);
    }
  }
  return sent;
}
