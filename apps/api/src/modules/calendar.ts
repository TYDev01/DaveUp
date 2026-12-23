// The team calendar: space meetings, official events, classes, shared tasks
// with a due date, one-to-ones and celebrations, for the organization the
// person is looking at. Each part follows the rules of the screen it comes
// from, so nothing shows here that the person could not already open:
//
// - meetings: conversations they are in
// - events: ones they joined, and their organization's for administrators
// - classes: courses they are enrolled in or made
// - tasks: projects, boards and notes shared in this organization that they
//   can open. Personal ones, outside any organization, stay in their Journal.
// - one-to-ones: only the two people, and never the agenda or the record
// - celebrations: birthdays and anniversaries people chose to share
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { CalendarQuerySchema, type CalendarItemDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { blockedEitherWay, titleOf } from "../lib/chat";
import { requireMember } from "../lib/context";
import { parse } from "../lib/errors";
import { accessRows } from "../lib/together";
import { nextOccurrence } from "./care";

const DAY = 86_400_000;
const LIMIT = 500;

interface Span {
  me: string;
  churchId: string;
  admin: boolean;
  from: string;
  to: string;
  /** A day wider each side, so every time zone's days are covered. The screen puts each moment on its own local day. */
  start: Date;
  end: Date;
}

const item = (i: Pick<CalendarItemDto, "id" | "kind" | "title" | "detail" | "href"> & Partial<CalendarItemDto>): CalendarItemDto => ({ startsAt: null, minutes: null, on: null, until: null, done: false, mine: false, ...i });

export async function meetings(tx: Tx, s: Span): Promise<CalendarItemDto[]> {
  const rows = await tx
    .selectFrom("space_meeting as m")
    .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "m.conversation_id").on("cm.person_id", "=", s.me))
    .innerJoin("conversation as c", "c.id", "m.conversation_id")
    .select(["m.id", "m.title", "m.starts_at", "m.minutes", "m.host_id", "m.conversation_id"])
    .where("m.cancelled_at", "is", null)
    .where("c.archived_at", "is", null)
    .where("m.starts_at", ">=", s.start)
    .where("m.starts_at", "<", s.end)
    .orderBy("m.starts_at")
    .limit(LIMIT)
    .execute();
  const places = new Map<string, string>();
  for (const id of new Set(rows.map((r) => r.conversation_id))) {
    places.set(id, await titleOf(tx, await tx.selectFrom("conversation").selectAll().where("id", "=", id).executeTakeFirstOrThrow(), s.me));
  }
  return rows.map((r) => item({ id: r.id, kind: "meeting", title: r.title, detail: places.get(r.conversation_id)!, startsAt: r.starts_at.toISOString(), minutes: r.minutes, mine: r.host_id === s.me, href: `/messages/meetings/${r.id}` }));
}

export async function oneToOnes(tx: Tx, s: Span): Promise<CalendarItemDto[]> {
  const rows = await tx
    .selectFrom("meeting as m")
    .innerJoin("relationship as r", "r.id", "m.relationship_id")
    .innerJoin("person as p", (j) => j.on((e) => e("p.id", "=", e.case().when("r.discipler_id", "=", s.me).then(e.ref("r.disciple_id")).else(e.ref("r.discipler_id")).end())))
    .select(["m.id", "m.relationship_id", "m.scheduled_at", "p.full_name"])
    .where((e) => e.or([e("r.discipler_id", "=", s.me), e("r.disciple_id", "=", s.me)]))
    .where("r.status", "in", ["accepted_baseline_pending", "active", "paused"])
    .where("m.status", "in", ["scheduled", "held"])
    .where("m.scheduled_at", ">=", s.start)
    .where("m.scheduled_at", "<", s.end)
    .orderBy("m.scheduled_at")
    .limit(LIMIT)
    .execute();
  return rows.map((r) => item({ id: r.id, kind: "one_to_one", title: `One-to-one with ${r.full_name ?? "a member"}`, detail: "Only the two of you see this", startsAt: r.scheduled_at.toISOString(), mine: true, href: `/relationships/${r.relationship_id}#meetings` }));
}

async function celebrations(tx: Tx, s: Span, hidden: Set<string>): Promise<CalendarItemDto[]> {
  const rows = await tx
    .selectFrom("membership as m")
    .innerJoin("person as p", "p.id", "m.person_id")
    .select(["p.id", "p.full_name", "p.birth_month", "p.birth_day", "p.wedding_on"])
    .where("m.status", "=", "approved")
    .where("p.birthday_visible", "=", true)
    .execute();
  const first = new Date(`${s.from}T00:00:00Z`);
  const out: CalendarItemDto[] = [];
  const add = (r: (typeof rows)[number], what: string, month: number, day: number, since?: number) => {
    const on = nextOccurrence(month, day, first).on;
    const date = on.toISOString().slice(0, 10);
    if (date > s.to || (since !== undefined && on.getUTCFullYear() <= since)) return;
    out.push(item({ id: `${r.id}-${what}`, kind: "celebration", title: r.full_name ?? "Member", detail: what, on: date, until: date, mine: r.id === s.me, href: "/celebrations" }));
  };
  for (const r of rows) {
    if (hidden.has(r.id)) continue;
    if (r.birth_month && r.birth_day) add(r, "Birthday", r.birth_month, r.birth_day);
    if (r.wedding_on) {
      const [year, month, day] = r.wedding_on.split("-").map(Number) as [number, number, number];
      add(r, "Wedding anniversary", month, day, year);
    }
  }
  return out;
}

async function events(s: Span): Promise<CalendarItemDto[]> {
  const mine = await ownerDb
    .selectFrom("event as e")
    .innerJoin("church as c", "c.id", "e.church_id")
    .leftJoin("event_member as em", (j) => j.onRef("em.event_id", "=", "e.id").on("em.person_id", "=", s.me))
    .select(["e.id", "e.name", "e.venue", "e.starts_on", "e.ends_on"])
    .where("c.status", "!=", "suspended")
    .where((e) => e.or([e("em.status", "=", "joined"), ...(s.admin ? [e("e.church_id", "=", s.churchId)] : [])]))
    .where("e.starts_on", "<=", s.to)
    .where("e.ends_on", ">=", s.from)
    .orderBy("e.starts_on")
    .limit(LIMIT)
    .execute();
  if (!mine.length) return [];
  const sessions = await ownerDb
    .selectFrom("event_session")
    .select(["id", "event_id", "title", "starts_at", "minutes"])
    .where("event_id", "in", mine.map((e) => e.id))
    .where("starts_at", ">=", s.start)
    .where("starts_at", "<", s.end)
    .orderBy("starts_at")
    .limit(LIMIT)
    .execute();
  const name = new Map(mine.map((e) => [e.id, e.name]));
  return [
    ...mine.map((e) => item({ id: e.id, kind: "event", title: e.name, detail: e.venue, on: e.starts_on, until: e.ends_on, href: `/journal/events/${e.id}` })),
    ...sessions.map((x) => item({ id: x.id, kind: "event", title: x.title, detail: name.get(x.event_id)!, startsAt: x.starts_at.toISOString(), minutes: x.minutes, href: `/journal/events/${x.event_id}` })),
  ];
}

async function classes(s: Span): Promise<CalendarItemDto[]> {
  const rows = await ownerDb
    .selectFrom("class_session as x")
    .innerJoin("course as c", "c.id", "x.course_id")
    .leftJoin("course_enrolment as e", (j) => j.onRef("e.course_id", "=", "c.id").on("e.person_id", "=", s.me).on("e.status", "in", ["enrolled", "completed"]))
    .select(["x.id", "x.title", "x.starts_at", "x.course_id", "c.title as course", "c.created_by"])
    .where((e) => e.or([e("c.church_id", "is", null), e("c.church_id", "=", s.churchId)]))
    .where("c.archived_at", "is", null)
    // In-person classes belong to one intake; live lessons to everyone enrolled.
    .where((e) => e.or([e("c.created_by", "=", s.me), e.and([e("e.person_id", "is not", null), e.or([e("x.intake_id", "is", null), e("x.intake_id", "=", e.ref("e.intake_id"))])])]))
    .where("x.starts_at", ">=", s.start)
    .where("x.starts_at", "<", s.end)
    .orderBy("x.starts_at")
    .limit(LIMIT)
    .execute();
  return rows.map((r) => item({ id: r.id, kind: "class", title: r.title, detail: r.course, startsAt: r.starts_at.toISOString(), mine: r.created_by === s.me, href: `/resources/academy/${r.course_id}` }));
}

async function tasks(s: Span): Promise<CalendarItemDto[]> {
  const shared = [...new Set((await accessRows(s.me)).map((a) => a.item_id).filter((id): id is string => !!id))];
  const rows = await ownerDb
    .selectFrom("collab_task as t")
    .innerJoin("collab_item as i", "i.id", "t.item_id")
    .leftJoin("person as a", "a.id", "t.assignee_id")
    .select(["t.id", "t.title", "t.status", "t.due_at", "t.due_all_day", "t.assignee_id", "t.accepted", "i.title as place", "a.full_name", sql<string>`to_char(t.due_at at time zone ${config.timeZone}, 'YYYY-MM-DD')`.as("due_on")])
    .where("i.church_id", "=", s.churchId)
    .where("i.archived_at", "is", null)
    .where((e) => e.or([e("i.owner_id", "=", s.me), ...(shared.length ? [e("i.id", "in", shared)] : [])]))
    .where("t.due_at", ">=", s.start)
    .where("t.due_at", "<", s.end)
    .orderBy("t.due_at")
    .limit(LIMIT)
    .execute();
  return rows.map((t) => {
    const taken = t.assignee_id && t.accepted !== "declined";
    const who = !taken ? "No one yet" : t.assignee_id === s.me ? "You" : (t.full_name ?? "Member");
    const when = t.due_all_day ? { on: t.due_on, until: t.due_on } : { startsAt: t.due_at!.toISOString() };
    return item({ id: t.id, kind: "task", title: t.title, detail: `${who} · ${t.place}`, ...when, done: t.status === "done", mine: !!taken && t.assignee_id === s.me, href: `/journal/tasks/${t.id}` });
  });
}

export async function calendarRoutes(app: FastifyInstance) {
  app.get("/calendar", async (req): Promise<CalendarItemDto[]> => {
    const ctx = await requireMember(req);
    const { from, to } = parse(CalendarQuerySchema, req.query);
    const s: Span = { me: ctx.personId, churchId: ctx.membership.churchId, admin: ctx.membership.isAdmin, from, to, start: new Date(Date.parse(from) - DAY), end: new Date(Date.parse(to) + 2 * DAY) };
    const hidden = await blockedEitherWay(s.me);
    const [inside, ev, cl, ta] = await Promise.all([
      withTenant(s.churchId, async (tx) => [...(await meetings(tx, s)), ...(await oneToOnes(tx, s)), ...(await celebrations(tx, s, hidden))]),
      events(s),
      classes(s),
      tasks(s),
    ]);
    // Whole days first, then by time.
    const key = (i: CalendarItemDto) => (i.on ? `${i.on}T` : i.startsAt!);
    return [...inside, ...ev, ...cl, ...ta].sort((a, b) => key(a).localeCompare(key(b)) || a.title.localeCompare(b.title));
  });
}
