// Official events: conferences, seminars, workshops and trainings an
// organization runs. Anyone with a DaveUp account can join with the code;
// joining opens the event's released materials only, never the organization.
// Attendees' own notes are in their Journal, and organizers cannot read them.
import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  EventAnswerSchema,
  EventCodeSchema,
  EventInviteSchema,
  EventJoinSchema,
  EventMarksSchema,
  EventMaterialSchema,
  EventMaterialVersionSchema,
  EventMistakeSchema,
  EventSchema,
  EventSessionSchema,
  EventUpdateSchema,
  type EventAttendeeDto,
  type EventCardDto,
  type EventCheckinDto,
  type EventDto,
  type EventMaterialDto,
  type EventRole,
  type EventRoomDto,
  type EventSessionDto,
  type EventsHomeDto,
  type MaterialKind,
} from "@daveup/shared";
import { config } from "../config";
import { fileLocked, filePaid } from "../lib/paid-items";
import { ownerDb } from "../db/pool";
import { audit } from "../lib/audit";
import { checkCode, currentCode } from "../lib/checkin";
import { currentMembership, requireAdmin, requireAuth } from "../lib/context";
import { AppError, badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { closeRoom, joinToken, livekitEnabled, muteMicrophone, removeParticipant } from "../lib/livekit";
import { notify } from "../lib/notify";
import { serveFile } from "../lib/serve";
import { nameOf, ownFile } from "../lib/together";

const IdParam = z.object({ id: z.string().uuid() });
/** Plans that include official events (group training). Standard is retired; kept for safety. */
const PLANS = ["standard", "pro", "campus", "network"];
const MIN = 60_000;
/** The online room opens this long before a session starts, and closes this long after it should end. */
const OPENS_BEFORE = 10 * MIN;
const CLOSES_AFTER = 60 * MIN;
/** Longest gap between two "still here" signals that counts as time in the room. */
const BEAT_MAX = 45;

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const kindOfFile = (mime: string | null, url: string | null): MaterialKind => (url ? "link" : mime?.startsWith("audio/") ? "audio" : mime?.startsWith("video/") ? "video" : "file");

type EventRow = { id: string; church_id: string; name: string; kind: EventCardDto["kind"]; venue: string; starts_on: string; ends_on: string; code: string; code_until: string | null; capacity: number; approval: boolean; uploads: boolean; church_name: string };
type Status = "joined" | "requested" | "invited" | "declined" | "left";

const eventQuery = () => ownerDb.selectFrom("event as e").innerJoin("church as c", "c.id", "e.church_id").selectAll("e").select(["c.name as church_name", "c.status as church_status"]);

/** My place in an event. The organization's administrators count as organizers. */
async function eventFor(personId: string, id: string): Promise<{ e: EventRow; role: EventRole; status: Status }> {
  const e = await eventQuery().where("e.id", "=", id).where("c.status", "!=", "suspended").executeTakeFirst();
  if (!e) throw notFound("Event not found");
  const m = await ownerDb.selectFrom("event_member").select(["role", "status"]).where("event_id", "=", id).where("person_id", "=", personId).executeTakeFirst();
  if (m?.role === "organizer" && m.status === "joined") return { e, role: "organizer", status: "joined" };
  const admin = await ownerDb.selectFrom("membership").select("id").where("church_id", "=", e.church_id).where("person_id", "=", personId).where("status", "=", "approved").where("is_admin", "=", true).executeTakeFirst();
  if (admin) return { e, role: "organizer", status: "joined" };
  if (!m || m.status === "declined" || m.status === "left") throw notFound("Event not found");
  return { e, role: m.role, status: m.status };
}
async function joinedTo(personId: string, id: string) {
  const x = await eventFor(personId, id);
  if (x.status !== "joined") throw forbidden(x.status === "requested" ? "The organizer has not approved you yet" : "Accept the invitation first");
  return x;
}
async function organizerOf(personId: string, id: string) {
  const x = await joinedTo(personId, id);
  if (x.role !== "organizer") throw forbidden("Only the event's organizers can do this");
  return x;
}
const organizers = async (eventId: string) => (await ownerDb.selectFrom("event_member").select("person_id").where("event_id", "=", eventId).where("role", "=", "organizer").where("status", "=", "joined").execute()).map((m) => m.person_id);

// ---- Materials ----

const materialQuery = () =>
  ownerDb
    .selectFrom("event_material as m")
    .innerJoin("person as p", "p.id", "m.added_by")
    .leftJoin("event_session as s", "s.id", "m.session_id")
    .leftJoin("journal_file as f", "f.id", "m.file_id")
    .leftJoin("library_file as l", "l.id", "m.library_id")
    .selectAll("m")
    .select(["p.full_name", "s.title as session_title", "s.facilitator_id", "f.mime", "f.size_bytes", "l.mime as l_mime", "l.size_bytes as l_size"]);
type MaterialRow = Awaited<ReturnType<ReturnType<typeof materialQuery>["executeTakeFirstOrThrow"]>>;

/** Organizers change any material; facilitators those of their own sessions, or that they added. */
const mayEdit = (m: Pick<MaterialRow, "added_by" | "facilitator_id">, role: EventRole, me: string) => role === "organizer" || (role === "facilitator" && (m.added_by === me || m.facilitator_id === me));
const isOpen = (m: Pick<MaterialRow, "status" | "opens_at">) => m.status === "published" && (!m.opens_at || m.opens_at <= new Date());

function materialDto(m: MaterialRow, role: EventRole, me: string): EventMaterialDto {
  const mime = m.mime ?? m.l_mime ?? null;
  const size = m.size_bytes ?? m.l_size;
  return { id: m.id, title: m.title, presenter: m.presenter, sessionId: m.session_id, sessionTitle: m.session_title, status: m.status, opensAt: m.opens_at?.toISOString() ?? null, open: isOpen(m), download: m.download, version: m.version, kind: kindOfFile(mime, m.url), mime, size: size ? Number(size) : null, addedBy: m.full_name ?? "Member", canEdit: mayEdit(m, role, me), createdAt: m.created_at.toISOString(), updatedAt: m.updated_at.toISOString() };
}
/** What this person sees in the list: the team, everything; attendees, what is published (opening later is shown, locked) and their own uploads. */
const visible = (m: MaterialRow, role: EventRole, me: string) => role !== "attendee" || m.status === "published" || (m.status === "offered" && m.added_by === me);

/** A material this person can open now. */
export async function eventMaterialFor(personId: string, id: string): Promise<{ dto: EventMaterialDto; href: string; external: boolean; team: boolean; row: MaterialRow }> {
  const m = await materialQuery().where("m.id", "=", id).executeTakeFirst();
  if (!m) throw notFound("Material not found");
  const { role } = await joinedTo(personId, m.event_id);
  if (!visible(m, role, personId)) throw notFound("Material not found");
  const team = role !== "attendee" || m.added_by === personId;
  if (!team && !isOpen(m)) throw forbidden("This is not open yet");
  return { dto: materialDto(m, role, personId), href: m.url ?? `/api/events/materials/${id}/file?v=${m.version}`, external: !!m.url, team, row: m };
}

/** A library file this person may share from: DaveUp's, or their organization's. */
async function reusable(churchId: string, fileId: string | undefined): Promise<string | null> {
  if (!fileId) return null;
  const f = await ownerDb.selectFrom("library_file").select("id").where("id", "=", fileId).where("status", "=", "ready").where((e) => e.or([e("church_id", "is", null), e("church_id", "=", churchId)])).executeTakeFirst();
  if (!f) throw badRequest("NO_FILE", "That file is no longer in the library");
  if (await filePaid(f.id)) throw badRequest("PAID_ITEM", "That is a paid item. Event materials are open to everyone at the event, so upload a separate file to share it.");
  return f.id;
}

export async function eventRoutes(app: FastifyInstance) {
  const cardOf = (e: EventRow, role: EventRole, status: Status): EventCardDto => ({ id: e.id, name: e.name, kind: e.kind, venue: e.venue, startsOn: e.starts_on, endsOn: e.ends_on, churchName: e.church_name, role, status: status as EventCardDto["status"] });

  app.get("/events", async (req): Promise<EventsHomeDto> => {
    const auth = requireAuth(req);
    const m = await currentMembership(auth.personId, auth.activeChurchId, auth.personal);
    const admin = m?.status === "approved" && m.isAdmin && m.churchStatus !== "suspended" ? m : null;
    const org = admin ? await ownerDb.selectFrom("church").select(["name", "plan"]).where("id", "=", admin.churchId).executeTakeFirst() : null;
    const rows = await eventQuery()
      .leftJoin("event_member as em", (j) => j.onRef("em.event_id", "=", "e.id").on("em.person_id", "=", auth.personId))
      .select(["em.role", "em.status"])
      .where("c.status", "!=", "suspended")
      .where((e) => e.or([e("em.status", "in", ["joined", "requested", "invited"]), ...(admin ? [e("e.church_id", "=", admin.churchId)] : [])]))
      .orderBy("e.starts_on", "desc")
      .limit(200)
      .execute();
    return {
      events: rows.map((e) => (admin && e.church_id === admin.churchId ? cardOf(e, "organizer", "joined") : cardOf(e, e.role!, e.status!))),
      canCreate: !!org && PLANS.includes(org.plan),
      needsPlan: !!org && !PLANS.includes(org.plan),
      orgName: org?.name ?? null,
    };
  });

  app.post("/events", async (req, reply): Promise<EventDto> => {
    const { personId, membership } = await requireAdmin(req);
    const b = parse(EventSchema, req.body);
    const c = await ownerDb.selectFrom("church").select("plan").where("id", "=", membership.churchId).executeTakeFirstOrThrow();
    if (!PLANS.includes(c.plan)) throw conflict("PLAN_NEEDED", "Official events need a paid plan (Pro, Campus or Network). An administrator can change it under Plan and billing.");
    const id = await ownerDb.transaction().execute(async (tx) => {
      const { id } = await tx.insertInto("event").values({ church_id: membership.churchId, name: b.name, kind: b.kind, venue: b.venue, starts_on: b.startsOn, ends_on: b.endsOn, code: newCode(), created_by: personId }).returning("id").executeTakeFirstOrThrow();
      await tx.insertInto("event_member").values({ event_id: id, person_id: personId, role: "organizer", status: "joined" }).execute();
      await audit(tx, { churchId: membership.churchId, actorId: personId, action: "event.created", targetType: "event", targetId: id, data: { name: b.name } });
      return id;
    });
    reply.code(201);
    return event(personId, id);
  });

  async function event(personId: string, id: string): Promise<EventDto> {
    const { e, role, status } = await eventFor(personId, id);
    const base = cardOf(e, role, status);
    const lead = await ownerDb.selectFrom("event_member as m").innerJoin("person as p", "p.id", "m.person_id").select("p.full_name").where("m.event_id", "=", id).where("m.role", "=", "organizer").where("m.status", "=", "joined").execute();
    const out: EventDto = { ...base, sessions: [], materials: [], uploads: e.uploads, organizers: lead.map((l) => l.full_name ?? "Member"), manage: null };
    // Waiting or invited: only what the event is.
    if (status !== "joined") return out;
    const [sessions, materials] = await Promise.all([
      ownerDb
        .selectFrom("event_session as s")
        .leftJoin("event_attendance as a", (j) => j.onRef("a.session_id", "=", "s.id").on("a.person_id", "=", personId))
        .selectAll("s")
        .select(["a.present", "a.method", "a.seconds", "a.mistake"])
        .where("s.event_id", "=", id)
        .orderBy("s.starts_at")
        .execute(),
      materialQuery().where("m.event_id", "=", id).orderBy("m.created_at", "desc").execute(),
    ]);
    out.sessions = sessions.map((s): EventSessionDto => ({
      id: s.id,
      title: s.title,
      host: s.host,
      startsAt: s.starts_at.toISOString(),
      minutes: s.minutes,
      place: s.place,
      venue: s.venue,
      waitingRoom: s.waiting_room, locked: s.locked,
      video: s.video,
      attendance: s.attendance,
      minPercent: s.min_percent,
      selfCheckin: s.self_checkin,
      facilitatorId: s.facilitator_id,
      ended: !!s.ended_at,
      checkinOpen: s.self_checkin && !!s.checkin_until && s.checkin_until > new Date(),
      canHost: role === "organizer" || s.facilitator_id === personId,
      mine: s.attendance ? { present: s.present, method: s.method, minutes: Math.floor((s.seconds ?? 0) / 60), mistakeSent: !!s.mistake } : null,
    }));
    out.materials = materials.filter((m) => visible(m, role, personId)).map((m) => materialDto(m, role, personId));
    if (role === "organizer") {
      const people = await ownerDb.selectFrom("event_member as m").innerJoin("person as p", "p.id", "m.person_id").select(["m.person_id", "m.role", "m.status", "p.full_name"]).where("m.event_id", "=", id).where("m.status", "in", ["joined", "requested", "invited"]).orderBy("p.full_name").execute();
      out.manage = { code: e.code, codeUntil: e.code_until, capacity: e.capacity, approval: e.approval, joined: people.filter((p) => p.role === "attendee" && p.status === "joined").length, people: people.map((p) => ({ personId: p.person_id, name: p.full_name ?? "Member", role: p.role, status: p.status as "joined" })) };
    }
    return out;
  }

  app.get("/events/:id", async (req) => event(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.patch("/events/:id", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventUpdateSchema, req.body);
    const { e } = await organizerOf(personId, id);
    const [from, to] = [b.startsOn ?? e.starts_on, b.endsOn ?? e.ends_on];
    if (to < from) throw badRequest("DATES", "The end date cannot be before the start date");
    await ownerDb
      .updateTable("event")
      .set({ starts_on: from, ends_on: to, ...(b.name !== undefined ? { name: b.name } : {}), ...(b.venue !== undefined ? { venue: b.venue } : {}), ...(b.capacity !== undefined ? { capacity: b.capacity } : {}), ...(b.codeUntil !== undefined ? { code_until: b.codeUntil } : {}), ...(b.approval !== undefined ? { approval: b.approval } : {}), ...(b.uploads !== undefined ? { uploads: b.uploads } : {}), ...(b.resetCode ? { code: newCode() } : {}) })
      .where("id", "=", id)
      .execute();
    return event(personId, id);
  });

  app.delete("/events/:id", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { e } = await organizerOf(personId, id);
    await ownerDb.deleteFrom("event").where("id", "=", id).execute();
    await audit(ownerDb, { churchId: e.church_id, actorId: personId, action: "event.deleted", targetType: "event", targetId: id, data: { name: e.name } });
    return { ok: true };
  });

  // ---- Joining ----

  const tries = new Map<string, { n: number; until: number }>();
  app.post("/events/join", async (req): Promise<{ id: string; status: "joined" | "requested" }> => {
    const { personId } = requireAuth(req);
    const { code } = parse(EventJoinSchema, req.body);
    const t = tries.get(personId);
    if (t && t.until > Date.now() && t.n >= 15) throw new AppError(429, "RATE_LIMITED", "Too many tries. Wait a few minutes, then check the code with the organizer.");
    const found = await eventQuery().where("e.code", "=", code.replace(/[\s-]/g, "")).where("c.status", "!=", "suspended").executeTakeFirst();
    if (!found) {
      if (tries.size > 5000) tries.clear();
      tries.set(personId, t && t.until > Date.now() ? { n: t.n + 1, until: t.until } : { n: 1, until: Date.now() + 5 * MIN });
      throw badRequest("NO_EVENT", "That code does not match an event. Check it with the organizer.");
    }
    const status = await ownerDb.transaction().execute(async (tx) => {
      const e = await tx.selectFrom("event").selectAll().where("id", "=", found.id).forUpdate().executeTakeFirstOrThrow();
      const m = await tx.selectFrom("event_member").select(["status", "role"]).where("event_id", "=", e.id).where("person_id", "=", personId).executeTakeFirst();
      if (m?.status === "joined") return "joined" as const;
      if (m?.status === "requested") return "requested" as const;
      const today = (await sql<{ d: string }>`select to_char((now() at time zone ${config.timeZone})::date, 'YYYY-MM-DD') as d`.execute(tx)).rows[0]!.d;
      if (e.code_until && e.code_until < today) throw conflict("CODE_EXPIRED", "This code has expired. Ask the organizer for a new one.");
      if (m?.status === "declined") throw conflict("DECLINED", "The organizer did not approve your request. Contact them if this is a mistake.");
      const n = await tx.selectFrom("event_member").select(sql<string>`count(*)`.as("n")).where("event_id", "=", e.id).where("role", "=", "attendee").where("status", "=", "joined").executeTakeFirstOrThrow();
      if (Number(n.n) >= e.capacity) throw conflict("FULL", "This event is full. Contact the organizer.");
      const status = e.approval ? ("requested" as const) : ("joined" as const);
      await tx.insertInto("event_member").values({ event_id: e.id, person_id: personId, role: m?.role === "facilitator" ? "facilitator" : "attendee", status }).onConflict((oc) => oc.columns(["event_id", "person_id"]).doUpdateSet({ status })).execute();
      return status;
    });
    if (status === "requested" && !(await ownerDb.selectFrom("notification").select("id").where("kind", "=", "event.request").where(sql<boolean>`data->>'eventId' = ${found.id} and data->>'personId' = ${personId}`).executeTakeFirst()))
      await notify(ownerDb, found.church_id, await organizers(found.id), "event.request", { eventId: found.id, eventName: found.name, personId, name: await nameOf(personId) });
    return { id: found.id, status };
  });

  app.post("/events/:id/leave", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await eventFor(personId, id);
    const r = await ownerDb.updateTable("event_member").set({ status: "left" }).where("event_id", "=", id).where("person_id", "=", personId).where("role", "!=", "organizer").executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw conflict("ORGANIZER", "You organize this event. Delete it instead.");
    return { ok: true };
  });

  /** Invite a member of the organization to help run it. */
  app.post("/events/:id/facilitators", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventInviteSchema, req.body);
    const { e } = await organizerOf(personId, id);
    const member = await ownerDb.selectFrom("membership").select("id").where("church_id", "=", e.church_id).where("person_id", "=", b.personId).where("status", "=", "approved").executeTakeFirst();
    if (!member) throw badRequest("NOT_A_MEMBER", "Choose a member of your organization");
    const was = await ownerDb.selectFrom("event_member").select("role").where("event_id", "=", id).where("person_id", "=", b.personId).executeTakeFirst();
    if (was?.role === "organizer") throw conflict("ORGANIZER", "They already organize this event");
    await ownerDb.insertInto("event_member").values({ event_id: id, person_id: b.personId, role: "facilitator", status: "invited" }).onConflict((oc) => oc.columns(["event_id", "person_id"]).doUpdateSet({ role: "facilitator", status: "invited" })).execute();
    await notify(ownerDb, e.church_id, [b.personId], "event.invited", { eventId: id, eventName: e.name, byName: await nameOf(personId) });
    return event(personId, id);
  });
  app.post("/events/:id/answer", async (req): Promise<{ status: string }> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { accept } = parse(EventAnswerSchema, req.body);
    const r = await ownerDb.updateTable("event_member").set({ status: accept ? "joined" : "declined" }).where("event_id", "=", id).where("person_id", "=", personId).where("status", "=", "invited").executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw notFound("Invitation not found");
    return { status: accept ? "joined" : "declined" };
  });

  /** Approve or decline someone who asked to join, or remove someone. */
  app.put("/events/:id/people/:personId", async (req): Promise<EventDto> => {
    const me = requireAuth(req).personId;
    const { id, personId } = parse(IdParam.extend({ personId: z.string().uuid() }), req.params);
    const { accept } = parse(EventAnswerSchema, req.body);
    const { e } = await organizerOf(me, id);
    const m = await ownerDb.selectFrom("event_member").select(["role", "status"]).where("event_id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    if (!m) throw notFound("They are not in this event");
    if (m.role === "organizer") throw conflict("ORGANIZER", "Organizers cannot be removed");
    const asked = m.status === "requested";
    if (accept && !asked) throw conflict("NOT_WAITING", "They are not waiting for approval");
    await ownerDb.updateTable("event_member").set({ status: accept ? "joined" : "declined" }).where("event_id", "=", id).where("person_id", "=", personId).execute();
    if (!accept && m.role === "facilitator") await ownerDb.updateTable("event_session").set({ facilitator_id: null }).where("event_id", "=", id).where("facilitator_id", "=", personId).execute();
    if (asked) await notify(ownerDb, e.church_id, [personId], "event.decision", { eventId: id, eventName: e.name, approved: accept });
    return event(me, id);
  });

  // ---- Sessions ----

  async function sessionValues(eventId: string, b: z.output<typeof EventSessionSchema>) {
    if (b.facilitatorId) {
      const f = await ownerDb.selectFrom("event_member").select("status").where("event_id", "=", eventId).where("person_id", "=", b.facilitatorId).where("role", "in", ["facilitator", "organizer"]).executeTakeFirst();
      if (!f) throw badRequest("NO_FACILITATOR", "Invite them as a facilitator first");
    }
    return { title: b.title, host: b.host, starts_at: new Date(b.startsAt), minutes: b.minutes, place: b.place, venue: b.place === "online" ? "" : b.venue, waiting_room: b.waitingRoom, video: b.video, attendance: b.attendance, min_percent: b.minPercent, self_checkin: b.selfCheckin, facilitator_id: b.facilitatorId };
  }
  app.post("/events/:id/sessions", async (req, reply): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventSessionSchema, req.body);
    await organizerOf(personId, id);
    await ownerDb.insertInto("event_session").values({ event_id: id, ...(await sessionValues(id, b)) }).execute();
    reply.code(201);
    return event(personId, id);
  });

  const sessionRow = async (id: string) => {
    const s = await ownerDb.selectFrom("event_session").selectAll().where("id", "=", id).executeTakeFirst();
    if (!s) throw notFound("Session not found");
    return s;
  };
  /** A session I run: organizers any, facilitators their own. */
  async function hosted(personId: string, id: string) {
    const s = await sessionRow(id);
    const { e, role } = await joinedTo(personId, s.event_id);
    if (role !== "organizer" && s.facilitator_id !== personId) throw forbidden("Only the organizers and this session's facilitator can do this");
    return { s, e };
  }

  app.put("/events/sessions/:id", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventSessionSchema, req.body);
    const s = await sessionRow(id);
    await organizerOf(personId, s.event_id);
    const values = await sessionValues(s.event_id, b);
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("event_session").set({ ...values, ...(values.starts_at.getTime() !== s.starts_at.getTime() ? { ended_at: null } : {}) }).where("id", "=", id).execute();
      // Materials that open when the session ends follow its new time.
      const end = (d: Date, m: number) => new Date(d.getTime() + m * MIN);
      await tx.updateTable("event_material").set({ opens_at: end(values.starts_at, b.minutes) }).where("session_id", "=", id).where("opens_at", "=", end(s.starts_at, s.minutes)).execute();
    });
    return event(personId, s.event_id);
  });
  app.delete("/events/sessions/:id", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const s = await sessionRow(parse(IdParam, req.params).id);
    await organizerOf(personId, s.event_id);
    await ownerDb.deleteFrom("event_session").where("id", "=", s.id).execute();
    return event(personId, s.event_id);
  });

  // ---- Attendance ----

  async function roster(s: { id: string; event_id: string }): Promise<EventAttendeeDto[]> {
    const rows = await ownerDb
      .selectFrom("event_member as m")
      .innerJoin("person as p", "p.id", "m.person_id")
      .leftJoin("event_attendance as a", (j) => j.onRef("a.person_id", "=", "m.person_id").on("a.session_id", "=", s.id))
      .select(["m.person_id", "p.full_name", "a.present", "a.method", "a.seconds", "a.room", "a.seen_at", "a.mistake"])
      .where("m.event_id", "=", s.event_id)
      .where("m.status", "=", "joined")
      .where("m.role", "=", "attendee")
      .orderBy("p.full_name")
      .execute();
    const here = Date.now() - BEAT_MAX * 1000;
    return rows.map((r) => ({ personId: r.person_id, name: r.full_name ?? "Member", present: r.present, method: r.method, minutes: Math.floor((r.seconds ?? 0) / 60), room: r.room && (r.room === "removed" || (r.seen_at && r.seen_at.getTime() > here)) ? r.room : null, mistake: r.mistake }));
  }
  app.get("/events/sessions/:id/attendance", async (req) => {
    const { s } = await hosted(requireAuth(req).personId, parse(IdParam, req.params).id);
    return roster(s);
  });
  /** Mark people by hand. Changing what a code or the meeting recorded needs a reason. */
  app.put("/events/sessions/:id/attendance", async (req): Promise<EventAttendeeDto[]> => {
    const { personId } = requireAuth(req);
    const { s, e } = await hosted(personId, parse(IdParam, req.params).id);
    const b = parse(EventMarksSchema, req.body);
    if (!s.attendance) throw conflict("NO_ATTENDANCE", "Attendance is off for this session");
    const now = new Map((await roster(s)).map((r) => [r.personId, r]));
    const changed = b.marks.filter((m) => now.has(m.personId) && now.get(m.personId)!.present !== m.present);
    if (changed.some((m) => ["code", "online"].includes(now.get(m.personId)!.method ?? "")) && !b.reason) throw badRequest("REASON", "Add a reason for the correction.");
    await ownerDb.transaction().execute(async (tx) => {
      for (const m of changed) {
        const set = { present: m.present, method: m.present === null ? null : ("organizer" as const), reason: b.reason ?? null, marked_by: personId, mistake: null, updated_at: new Date() };
        await tx.insertInto("event_attendance").values({ session_id: s.id, person_id: m.personId, ...set }).onConflict((oc) => oc.columns(["session_id", "person_id"]).doUpdateSet(set)).execute();
      }
      if (changed.length) await audit(tx, { churchId: e.church_id, actorId: personId, action: "event.attendance", targetType: "event_session", targetId: s.id, data: { changed: changed.length, ...(b.reason ? { reason: b.reason } : {}) } });
    });
    return roster(s);
  });

  app.post("/events/:id/mistake", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventMistakeSchema, req.body);
    const { e } = await joinedTo(personId, id);
    const s = await sessionRow(b.sessionId);
    if (s.event_id !== id) throw notFound("Session not found");
    const set = { mistake: b.note, updated_at: new Date() };
    await ownerDb.insertInto("event_attendance").values({ session_id: s.id, person_id: personId, ...set }).onConflict((oc) => oc.columns(["session_id", "person_id"]).doUpdateSet(set)).execute();
    await notify(ownerDb, e.church_id, [...(await organizers(id)), ...(s.facilitator_id ? [s.facilitator_id] : [])], "event.mistake", { eventId: id, sessionId: s.id, sessionTitle: s.title, name: await nameOf(personId) });
    return { ok: true };
  });

  /** A spreadsheet of every session's attendance. */
  app.get("/events/:id/attendance.csv", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { e } = await organizerOf(personId, id);
    const sessions = await ownerDb.selectFrom("event_session").selectAll().where("event_id", "=", id).where("attendance", "=", true).orderBy("starts_at").execute();
    // A leading = + - or @ would run as a formula in a spreadsheet.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const lines = [["Session", "Starts", "Name", "Attendance", "How", "Minutes online"].map(cell).join(",")];
    for (const s of sessions)
      for (const r of await roster(s))
        lines.push([s.title, s.starts_at.toLocaleString("en-GB", { timeZone: config.timeZone, dateStyle: "medium", timeStyle: "short" }), r.name, r.present === null ? "Not marked" : r.present ? "Present" : "Absent", r.method ? { code: "Checked in with the code", online: "Time in the meeting", organizer: "Marked by the organizer" }[r.method] : "", String(r.minutes)].map(cell).join(","));
    reply.header("cache-control", "no-store");
    reply.header("content-disposition", `attachment; filename="${e.name.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "event"}-attendance.csv"`);
    reply.type("text/csv; charset=utf-8");
    return `﻿${lines.join("\r\n")}`;
  });

  const checkinDto = async (s: { id: string; checkin_until: Date | null }): Promise<EventCheckinDto> => {
    const open = !!s.checkin_until && s.checkin_until > new Date();
    const n = await ownerDb.selectFrom("event_attendance").select(sql<string>`count(*)`.as("n")).where("session_id", "=", s.id).where("method", "=", "code").where("present", "=", true).executeTakeFirstOrThrow();
    const c = currentCode(s.id);
    return { code: open ? c.code : null, secondsLeft: c.secondsLeft, checkedIn: Number(n.n), until: open ? s.checkin_until!.toISOString() : null };
  };
  app.get("/events/sessions/:id/code", async (req) => checkinDto((await hosted(requireAuth(req).personId, parse(IdParam, req.params).id)).s));
  /** Open check-in until 30 minutes after the start (or 30 minutes from now, if that is later), or close it. */
  app.post("/events/sessions/:id/code", async (req): Promise<EventCheckinDto> => {
    const { s } = await hosted(requireAuth(req).personId, parse(IdParam, req.params).id);
    const { open } = parse(z.object({ open: z.boolean() }), req.body);
    if (open && (s.place === "online" || !s.self_checkin || !s.attendance)) throw conflict("NO_CHECKIN", "This session does not use a check-in code");
    const until = open ? new Date(Math.max(Date.now(), s.starts_at.getTime()) + 30 * MIN) : null;
    await ownerDb.updateTable("event_session").set({ checkin_until: until }).where("id", "=", s.id).execute();
    return checkinDto({ ...s, checkin_until: until });
  });
  app.post("/events/sessions/:id/check-in", async (req): Promise<{ at: string; title: string; eventId: string }> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { code } = parse(EventCodeSchema, req.body);
    const s = await sessionRow(id);
    await joinedTo(personId, s.event_id);
    if (!s.attendance || !s.checkin_until || s.checkin_until < new Date()) throw conflict("CHECKIN_CLOSED", "Check-in is closed. Ask the organizer to open it or mark you.");
    checkCode(personId, id, code);
    const was = await ownerDb.selectFrom("event_attendance").select(["present", "updated_at"]).where("session_id", "=", id).where("person_id", "=", personId).executeTakeFirst();
    // Scanning again does not add a second record.
    if (was?.present) return { at: was.updated_at.toISOString(), title: s.title, eventId: s.event_id };
    const set = { present: true, method: "code" as const, marked_by: null, reason: null, updated_at: new Date() };
    await ownerDb.insertInto("event_attendance").values({ session_id: id, person_id: personId, ...set }).onConflict((oc) => oc.columns(["session_id", "person_id"]).doUpdateSet(set)).execute();
    return { at: set.updated_at.toISOString(), title: s.title, eventId: s.event_id };
  });

  // ---- The online room ----

  const roomName = (sessionId: string) => `event-${sessionId}`;
  /**
   * Join, or say "still here" (every 20 seconds). Time between signals counts
   * towards attendance. With a waiting room on, nobody gets a key to the room
   * until the host lets them in.
   */
  app.post("/events/sessions/:id/room", async (req): Promise<EventRoomDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { join } = parse(z.object({ join: z.boolean().default(false) }), req.body ?? {});
    const s = await sessionRow(id);
    const { role } = await joinedTo(personId, s.event_id);
    if (s.place === "in_person") throw conflict("IN_PERSON", "This session is in person");
    if (!livekitEnabled()) throw new AppError(503, "CALLS_UNAVAILABLE", "Online meetings are not set up on this server yet");
    const host = role === "organizer" || s.facilitator_id === personId;
    const needed = Math.ceil((s.minutes * s.min_percent) / 100);
    const base = { url: null, token: null, video: s.video, host, minutes: 0, needed };
    if (s.ended_at) return { ...base, state: "ended" };
    const t = Date.now();
    if (!host && (t < s.starts_at.getTime() - OPENS_BEFORE || t > s.starts_at.getTime() + s.minutes * MIN + CLOSES_AFTER)) return { ...base, state: "closed" };
    if (s.locked && !host) {
      // Whoever was in or already waiting keeps their place; the door is shut for everyone else.
      const known = await ownerDb.selectFrom("event_attendance").select("room").where("session_id", "=", id).where("person_id", "=", personId).executeTakeFirst();
      if (!known?.room) return { ...base, state: "locked" };
    }
    const a = await ownerDb.transaction().execute(async (tx) => {
      await tx.insertInto("event_attendance").values({ session_id: id, person_id: personId }).onConflict((oc) => oc.doNothing()).execute();
      const was = await tx.selectFrom("event_attendance").selectAll().where("session_id", "=", id).where("person_id", "=", personId).forUpdate().executeTakeFirstOrThrow();
      const room: "waiting" | "in" | "removed" = was.room === "removed" ? "removed" : host || !s.waiting_room ? "in" : (was.room ?? "waiting");
      const gap = was.seen_at ? (t - was.seen_at.getTime()) / 1000 : Infinity;
      const add = !join && was.room === "in" && gap <= BEAT_MAX ? Math.round(gap) : 0;
      const seconds = was.seconds + add;
      const enough = s.attendance && seconds >= needed * 60 && was.present === null;
      await tx.updateTable("event_attendance").set({ room, seconds, seen_at: new Date(t), ...(enough ? { present: true, method: "online", updated_at: new Date() } : {}) }).where("session_id", "=", id).where("person_id", "=", personId).execute();
      return { room, seconds };
    });
    const minutes = Math.floor(a.seconds / 60);
    if (a.room !== "in") return { ...base, minutes, state: a.room };
    // A key only when joining, and only for ten minutes: LiveKit renews it for
    // people already connected, and someone removed cannot come back with it.
    return { ...base, minutes, state: "in", url: config.livekit.url, token: join ? joinToken(roomName(id), personId, await nameOf(personId), { leader: host, audioOnly: !s.video, ttlSeconds: 600 }) : null };
  });
  /** Let someone in from the waiting room, or take them out of the meeting. */
  app.post("/events/sessions/:id/room/:personId", async (req): Promise<EventAttendeeDto[]> => {
    const me = requireAuth(req).personId;
    const { id, personId } = parse(IdParam.extend({ personId: z.string().uuid() }), req.params);
    const { action } = parse(z.object({ action: z.enum(["admit", "remove", "mute"]) }), req.body);
    const { s } = await hosted(me, id);
    if (action === "mute") await muteMicrophone(roomName(id), personId);
    else {
      const r = await ownerDb.updateTable("event_attendance").set({ room: action === "admit" ? "in" : "removed" }).where("session_id", "=", id).where("person_id", "=", personId).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) throw notFound("They are not in this meeting");
      if (action === "remove") await removeParticipant(roomName(id), personId).catch(() => {});
    }
    return roster(s);
  });
  app.post("/events/sessions/:id/lock", async (req) => {
    const { s } = await hosted(requireAuth(req).personId, parse(IdParam, req.params).id);
    const { locked } = parse(z.object({ locked: z.boolean() }), req.body);
    await ownerDb.updateTable("event_session").set({ locked }).where("id", "=", s.id).execute();
    return { locked };
  });
  app.post("/events/sessions/:id/end", async (req) => {
    const { s } = await hosted(requireAuth(req).personId, parse(IdParam, req.params).id);
    await ownerDb.updateTable("event_session").set({ ended_at: new Date() }).where("id", "=", s.id).execute();
    if (livekitEnabled()) await closeRoom(roomName(s.id)).catch(() => {});
    return { ok: true };
  });

  // ---- Materials ----

  const newer = async (id: string, version: number, b: { file_id: string | null; library_id: string | null; url: string | null; note: string }) => ownerDb.insertInto("event_material_version").values({ material_id: id, version, ...b }).execute();

  app.post("/events/:id/materials", async (req, reply): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventMaterialSchema, req.body);
    const { e, role } = await joinedTo(personId, id);
    if ([b.fileId, b.libraryId, b.url].filter(Boolean).length !== 1) throw badRequest("NO_SOURCE", "Choose a file or add a web address");
    const s = b.sessionId ? await sessionRow(b.sessionId) : null;
    if (s && s.event_id !== id) throw notFound("Session not found");
    if (role === "attendee" && !e.uploads) throw forbidden("The organizers are not taking uploads");
    if (role === "facilitator" && s?.facilitator_id !== personId) throw forbidden("Choose a session you facilitate");
    if (b.release === "after" && !s) throw badRequest("NO_SESSION", "Choose a session, so it can open when that ends");
    const file_id = await ownFile(personId, b.fileId);
    const library_id = role === "attendee" ? null : await reusable(e.church_id, b.libraryId);
    const url = b.url ?? null;
    if (!file_id && !library_id && !url) throw badRequest("NO_SOURCE", "Choose a file or add a web address");
    // An attendee's upload waits for approval, whatever was asked.
    const status = role === "attendee" ? "offered" : b.release === "draft" ? "draft" : "published";
    const opens_at = role === "attendee" ? null : b.release === "at" ? new Date(b.opensAt!) : b.release === "after" ? new Date(s!.starts_at.getTime() + s!.minutes * MIN) : null;
    const { id: mid } = await ownerDb.insertInto("event_material").values({ event_id: id, session_id: b.sessionId, title: b.title, presenter: b.presenter, file_id, library_id, url, status, opens_at, download: b.download, added_by: personId }).returning("id").executeTakeFirstOrThrow();
    await newer(mid, 1, { file_id, library_id, url, note: "" });
    if (role === "attendee") await notify(ownerDb, e.church_id, await organizers(id), "event.upload", { eventId: id, eventName: e.name, name: await nameOf(personId) });
    reply.code(201);
    return event(personId, id);
  });

  const editable = async (personId: string, id: string) => {
    const m = await materialQuery().where("m.id", "=", id).executeTakeFirst();
    if (!m) throw notFound("Material not found");
    const { e, role } = await joinedTo(personId, m.event_id);
    if (!visible(m, role, personId)) throw notFound("Material not found");
    return { m, e, role, can: mayEdit(m, role, personId) };
  };
  /** Change when it opens, its access or its title. Publishing an attendee's upload approves it. */
  app.patch("/events/materials/:id", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(120), presenter: z.string().trim().max(120), sessionId: z.string().uuid().nullable(), release: z.enum(["draft", "now", "at", "after"]), opensAt: z.string().datetime().nullable().default(null), download: z.boolean() }), req.body);
    const { m, can, role } = await editable(personId, id);
    if (!can || (m.status === "offered" && role !== "organizer")) throw forbidden("You cannot change this material");
    const s = b.sessionId ? await sessionRow(b.sessionId) : null;
    if (s && s.event_id !== m.event_id) throw notFound("Session not found");
    if (role === "facilitator" && s?.facilitator_id !== personId) throw forbidden("Choose a session you facilitate");
    if (b.release === "at" && !b.opensAt) throw badRequest("OPENS", "Choose the date and time it opens");
    if (b.release === "after" && !s) throw badRequest("NO_SESSION", "Choose a session, so it can open when that ends");
    await ownerDb
      .updateTable("event_material")
      .set({ title: b.title, presenter: b.presenter, session_id: b.sessionId, download: b.download, status: b.release === "draft" ? "draft" : "published", opens_at: b.release === "at" ? new Date(b.opensAt!) : b.release === "after" ? new Date(s!.starts_at.getTime() + s!.minutes * MIN) : null, updated_at: new Date() })
      .where("id", "=", id)
      .execute();
    return event(personId, m.event_id);
  });
  app.delete("/events/materials/:id", async (req): Promise<EventDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { m, can } = await editable(personId, id);
    if (!can && !(m.status === "offered" && m.added_by === personId)) throw forbidden("You cannot remove this material");
    await ownerDb.deleteFrom("event_material").where("id", "=", id).execute();
    return event(personId, m.event_id);
  });

  const versionsOf = async (id: string) => (await ownerDb.selectFrom("event_material_version").select(["version", "note", "created_at"]).where("material_id", "=", id).orderBy("version", "desc").execute()).map((v) => ({ version: v.version, note: v.note, createdAt: v.created_at.toISOString() }));
  app.get("/events/materials/:id/versions", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    await eventMaterialFor(personId, id);
    return versionsOf(id);
  });
  /** A new version. Attendees' notes stay on the version they were written on. */
  app.post("/events/materials/:id/versions", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(EventMaterialVersionSchema, req.body);
    const { m, e, can } = await editable(personId, id);
    if (!can) throw forbidden("You cannot change this material");
    const to = { file_id: await ownFile(personId, b.fileId), library_id: await reusable(e.church_id, b.libraryId), url: b.url ?? null };
    await newer(id, m.version + 1, { ...to, note: b.note });
    await ownerDb.updateTable("event_material").set({ ...to, version: m.version + 1, updated_at: new Date() }).where("id", "=", id).execute();
    if (b.tell && isOpen(m)) {
      const people = await ownerDb.selectFrom("event_member").select("person_id").where("event_id", "=", m.event_id).where("status", "=", "joined").where("person_id", "!=", personId).execute();
      await notify(ownerDb, e.church_id, people.map((p) => p.person_id), "event.material", { eventId: m.event_id, eventName: e.name, title: m.title });
    }
    reply.code(201);
    return versionsOf(id);
  });

  /** The file itself. "View only" opens in the browser and is not offered as a download. */
  app.get("/events/materials/:id/file", async (req, reply) => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { v, save } = parse(z.object({ v: z.coerce.number().int().positive().optional(), save: z.enum(["0", "1"]).optional() }), req.query);
    const { row, team } = await eventMaterialFor(personId, id);
    const at = v && v !== row.version ? await ownerDb.selectFrom("event_material_version").select(["file_id", "library_id"]).where("material_id", "=", id).where("version", "=", v).executeTakeFirst() : row;
    const f = at?.file_id
      ? await ownerDb.selectFrom("journal_file").select(["name", "mime", "size_bytes", "storage_key"]).where("id", "=", at.file_id).executeTakeFirst()
      : at?.library_id
        ? await ownerDb.selectFrom("library_file").select(["name", "mime", "size_bytes", "storage_key"]).where("id", "=", at.library_id).executeTakeFirst()
        : undefined;
    if (!f) throw notFound("File not found");
    // Priced after it was added to the event.
    if (!at?.file_id && at?.library_id && (await fileLocked(personId, at.library_id))) throw forbidden("This is now a paid Library item. Buy it in the Library to open it.");
    return serveFile(reply, f, save !== "1", !row.download && !team);
  });
}
