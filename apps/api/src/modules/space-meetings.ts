// Meetings of a space: scheduled by its leaders, answered by its members,
// with an agenda, a reminder 20 minutes before, and check-in at the door.
// The meeting itself happens in the conversation's own call.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { AgendaSchema, chatPrefs, isSpaceKind, MeetingAnswerSchema, MeetingCodeSchema, MeetingSchema, type MeetingInvitationsDto, type SpaceMeetingDto } from "@daveup/shared";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { isCallLeader, loadConversation, personName, postMessage, requireConversationMember, requirePostable, systemMessage, titleOf } from "../lib/chat";
import { checkCode, currentCode } from "../lib/checkin";
import { requireMember } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";

const IdParam = z.object({ id: z.string().uuid() });
const NUDGE_HOURS = 6;
/** Check-in opens this long before the start. */
const EARLY = 30 * 60_000;
type Ctx = { tx: Tx; me: string; admin: boolean; churchId: string };

async function run<T>(req: FastifyRequest, fn: (c: Ctx) => Promise<T>): Promise<T> {
  const ctx = await requireMember(req);
  const churchId = ctx.membership.churchId;
  return withTenant(churchId, (tx) => fn({ tx, me: ctx.personId, admin: ctx.membership.isAdmin, churchId }));
}

const endOf = (m: { starts_at: Date; minutes: number }) => m.starts_at.getTime() + m.minutes * 60_000;

/** A meeting of a conversation the person is in. */
async function meetingFor({ tx, me, admin }: Ctx, id: string, lock = false) {
  let q = tx.selectFrom("space_meeting").selectAll().where("id", "=", id);
  if (lock) q = q.forUpdate();
  const m = await q.executeTakeFirst();
  if (!m) throw notFound("Meeting not found");
  const place = await loadConversation(tx, m.conversation_id, me, { adminMayManage: true, isAdmin: admin });
  return { m, place, runs: m.host_id === me || place.manages };
}

async function dtos(tx: Tx, me: string, ids: string[]): Promise<SpaceMeetingDto[]> {
  if (!ids.length) return [];
  const rows = await tx
    .selectFrom("space_meeting as m")
    .innerJoin("conversation as c", "c.id", "m.conversation_id")
    .leftJoin("person as h", "h.id", "m.host_id")
    .leftJoin("space_meeting_person as mine", (j) => j.onRef("mine.meeting_id", "=", "m.id").on("mine.person_id", "=", me))
    .selectAll("m")
    .select(["h.full_name as host_name", "mine.answer", "mine.present_at", (e) => e.selectFrom("space_meeting_person as p").select((x) => x.fn.countAll<string>().as("n")).whereRef("p.meeting_id", "=", "m.id").where("p.present_at", "is not", null).as("here")])
    .where("m.id", "in", ids)
    .orderBy("m.starts_at")
    .execute();
  const people = [...new Set(rows.flatMap((r) => r.agenda.map((a) => a.personId).filter((p): p is string => !!p)))];
  const names = new Map((people.length ? await tx.selectFrom("person").select(["id", "full_name"]).where("id", "in", people).execute() : []).map((p) => [p.id, p.full_name]));
  const places = new Map<string, { root: string; title: string; kind: SpaceMeetingDto["spaceKind"]; photo: string | null }>();
  for (const id of new Set(rows.map((r) => r.conversation_id))) {
    let conv = await tx.selectFrom("conversation").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
    const title = await titleOf(tx, conv, me);
    const kind = conv.kind;
    while (conv.parent_id) conv = await tx.selectFrom("conversation").selectAll().where("id", "=", conv.parent_id).executeTakeFirstOrThrow();
    const ph = await tx.selectFrom("conversation_photo").select("updated_at").where("conversation_id", "=", conv.id).executeTakeFirst();
    places.set(id, { root: conv.id, title, kind, photo: ph ? ph.updated_at.getTime().toString(36) : null });
  }
  return rows.map((r) => {
    const p = places.get(r.conversation_id)!;
    return {
      id: r.id,
      conversationId: r.conversation_id,
      spaceId: p.root,
      spaceName: p.title,
      spaceKind: p.kind,
      photoVersion: p.photo,
      title: r.title,
      startsAt: r.starts_at.toISOString(),
      minutes: r.minutes,
      hostId: r.host_id,
      hostName: r.host_name ?? "Former member",
      checkin: r.checkin,
      cancelled: !!r.cancelled_at,
      past: endOf(r) < Date.now(),
      isHost: r.host_id === me,
      answer: r.answer,
      present: !!r.present_at,
      presentCount: Number(r.here ?? 0),
      agenda: r.agenda.map((a) => ({ ...a, personName: a.personId ? (names.get(a.personId) ?? "Former member") : null })),
    };
  });
}
const one = async (tx: Tx, me: string, id: string) => (await dtos(tx, me, [id]))[0]!;

async function put(c: Ctx, meetingId: string, set: { answer?: "going" | "maybe" | "no"; seen_at?: Date; present_at?: Date }, personId = c.me) {
  await c.tx
    .insertInto("space_meeting_person")
    .values({ meeting_id: meetingId, church_id: c.churchId, person_id: personId, answer: null, ...set })
    .onConflict((oc) => oc.columns(["meeting_id", "person_id"]).doUpdateSet(set))
    .execute();
}

export async function spaceMeetingRoutes(app: FastifyInstance) {
  /** Meetings of every conversation you are in: coming up, and the last 60 days. */
  app.get("/space-meetings", async (req): Promise<{ upcoming: SpaceMeetingDto[]; past: SpaceMeetingDto[] }> =>
    run(req, async ({ tx, me }) => {
      const { conversationId } = parse(z.object({ conversationId: z.string().uuid().optional() }), req.query);
      let q = tx
        .selectFrom("space_meeting as m")
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "m.conversation_id").on("cm.person_id", "=", me))
        .innerJoin("conversation as c", "c.id", "m.conversation_id")
        .select("m.id")
        .where("m.cancelled_at", "is", null)
        .where("c.archived_at", "is", null)
        .where("m.starts_at", ">", new Date(Date.now() - 60 * 86_400_000));
      if (conversationId) q = q.where("m.conversation_id", "=", conversationId);
      const all = await dtos(tx, me, (await q.orderBy("m.starts_at", "desc").limit(300).execute()).map((r) => r.id));
      return { upcoming: all.filter((m) => !m.past), past: all.filter((m) => m.past).reverse() };
    }),
  );

  app.post("/space-meetings", async (req, reply): Promise<SpaceMeetingDto> => {
    const b = parse(MeetingSchema, req.body);
    const starts = new Date(b.startsAt);
    if (starts.getTime() < Date.now() - 5 * 60_000) throw badRequest("IN_THE_PAST", "Choose a time in the future");
    const out = await run(req, async (c) => {
      const { tx, me, admin, churchId } = c;
      const place = await requireConversationMember(tx, b.spaceId, me, admin);
      if (place.conv.archived_at) throw forbidden("This space is archived");
      if (!place.manages && !(await isCallLeader(tx, place.conv, place.member, me, admin))) throw forbidden("Only leaders can schedule meetings");
      const m = await tx.insertInto("space_meeting").values({ church_id: churchId, conversation_id: b.spaceId, title: b.title, starts_at: starts, minutes: b.minutes, host_id: me, checkin: b.checkin }).returning("id").executeTakeFirstOrThrow();
      await put(c, m.id, { answer: "going", seen_at: new Date() });
      const byName = await personName(tx, me);
      await systemMessage(tx, churchId, b.spaceId, `${byName} scheduled ${b.title}`, { action: "meeting.scheduled", meetingId: m.id });
      const others = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", b.spaceId).where("person_id", "!=", me).execute();
      await notify(tx, churchId, others.map((o) => o.person_id), "space.meeting", { byName, title: b.title, spaceName: await titleOf(tx, place.conv, place.conv.kind === "direct" ? (others[0]?.person_id ?? me) : me), meetingId: m.id, at: starts.toISOString() });
      return one(tx, me, m.id);
    });
    reply.code(201);
    return out;
  });

  /** Opening it counts as seen. */
  app.get("/space-meetings/:id", async (req): Promise<SpaceMeetingDto & { canManage: boolean }> =>
    run(req, async (c) => {
      const { id } = parse(IdParam, req.params);
      const { place, runs } = await meetingFor(c, id);
      if (place.member) await c.tx.insertInto("space_meeting_person").values({ meeting_id: id, church_id: c.churchId, person_id: c.me, answer: null, seen_at: new Date() }).onConflict((oc) => oc.columns(["meeting_id", "person_id"]).doUpdateSet({ seen_at: sql`coalesce(space_meeting_person.seen_at, now())` })).execute();
      return { ...(await one(c.tx, c.me, id)), canManage: runs };
    }),
  );

  app.put("/space-meetings/:id/answer", async (req): Promise<SpaceMeetingDto> => {
    const { answer } = parse(MeetingAnswerSchema, req.body);
    return run(req, async (c) => {
      const { m, place } = await meetingFor(c, parse(IdParam, req.params).id);
      if (!place.member) throw forbidden("Join this space to answer");
      if (m.cancelled_at) throw conflict("CANCELLED", "This meeting was cancelled");
      if (endOf(m) < Date.now()) throw conflict("OVER", "This meeting is over");
      await put(c, m.id, { answer, seen_at: new Date() });
      return one(c.tx, c.me, m.id);
    });
  });

  app.put("/space-meetings/:id/agenda", async (req): Promise<SpaceMeetingDto> => {
    const { items } = parse(AgendaSchema, req.body);
    return run(req, async (c) => {
      const { m, runs } = await meetingFor(c, parse(IdParam, req.params).id, true);
      if (!runs) throw forbidden("Only the host and the space's leaders can change the agenda");
      const ids = [...new Set(items.map((i) => i.personId).filter((p): p is string => !!p))];
      const here = ids.length ? await c.tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", m.conversation_id).where("person_id", "in", ids).execute() : [];
      if (here.length !== ids.length) throw badRequest("NOT_HERE", "Choose people who are in this space");
      await c.tx.updateTable("space_meeting").set({ agenda: JSON.stringify(items) }).where("id", "=", m.id).execute();
      return one(c.tx, c.me, m.id);
    });
  });

  /** Put the agenda in the chat. The card always shows the latest version. */
  app.post("/space-meetings/:id/agenda/share", async (req): Promise<{ ok: true }> =>
    run(req, async (c) => {
      const { m, place, runs } = await meetingFor(c, parse(IdParam, req.params).id);
      if (!runs) throw forbidden("Only the host and the space's leaders can share the agenda");
      if (!m.agenda.length) throw badRequest("EMPTY", "Add something to the agenda first");
      requirePostable(place);
      await postMessage(c.tx, { churchId: c.churchId, conversationId: m.conversation_id, senderId: c.me, kind: "text", body: `Agenda: ${m.title}`, data: { card: { type: "agenda", id: m.id } } });
      return { ok: true };
    }),
  );

  app.get("/space-meetings/:id/invitations", async (req): Promise<MeetingInvitationsDto> =>
    run(req, async (c) => {
      const { m, runs } = await meetingFor(c, parse(IdParam, req.params).id);
      if (!runs) throw forbidden("Only the host and the space's leaders can see who answered");
      const rows = await c.tx
        .selectFrom("conversation_member as cm")
        .innerJoin("person as p", "p.id", "cm.person_id")
        .leftJoin("space_meeting_person as a", (j) => j.onRef("a.person_id", "=", "cm.person_id").on("a.meeting_id", "=", m.id))
        .leftJoin("person_presence as pr", "pr.person_id", "cm.person_id")
        .select(["p.id", "p.full_name", "a.answer", "a.seen_at", "a.present_at", "pr.seen_at as online_at"])
        .where("cm.conversation_id", "=", m.conversation_id)
        .orderBy("p.full_name")
        .execute();
      return {
        people: rows.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", state: r.answer ?? (r.seen_at ? "seen" : r.online_at && r.online_at > m.created_at ? "delivered" : "waiting"), present: !!r.present_at })),
        nudgedAt: m.nudged_at?.toISOString() ?? null,
      };
    }),
  );

  /** A gentle reminder to everyone who has not answered, at most every few hours. */
  app.post("/space-meetings/:id/nudge", async (req): Promise<{ told: number }> =>
    run(req, async (c) => {
      const { m, runs } = await meetingFor(c, parse(IdParam, req.params).id, true);
      if (!runs) throw forbidden("Only the host and the space's leaders can do this");
      if (m.cancelled_at || m.starts_at.getTime() < Date.now()) throw conflict("OVER", "This meeting has already started");
      if (m.nudged_at && Date.now() - m.nudged_at.getTime() < NUDGE_HOURS * 3_600_000) throw conflict("JUST_SENT", "A reminder was sent a short while ago. Give people time to answer.");
      const rows = await c.tx
        .selectFrom("conversation_member as cm")
        .leftJoin("space_meeting_person as a", (j) => j.onRef("a.person_id", "=", "cm.person_id").on("a.meeting_id", "=", m.id))
        .select("cm.person_id")
        .where("cm.conversation_id", "=", m.conversation_id)
        .where("cm.person_id", "!=", c.me)
        .where("a.answer", "is", null)
        .execute();
      await notify(c.tx, c.churchId, rows.map((r) => r.person_id), "space.meeting_nudge", { byName: await personName(c.tx, c.me), title: m.title, meetingId: m.id });
      await c.tx.updateTable("space_meeting").set({ nudged_at: new Date() }).where("id", "=", m.id).execute();
      return { told: rows.length };
    }),
  );

  app.post("/space-meetings/:id/cancel", async (req): Promise<{ ok: true }> =>
    run(req, async (c) => {
      const { m, runs } = await meetingFor(c, parse(IdParam, req.params).id, true);
      if (!runs) throw forbidden("Only the host and the space's leaders can cancel it");
      if (m.cancelled_at) return { ok: true };
      await c.tx.updateTable("space_meeting").set({ cancelled_at: new Date() }).where("id", "=", m.id).execute();
      await systemMessage(c.tx, c.churchId, m.conversation_id, `${await personName(c.tx, c.me)} cancelled ${m.title}`, { action: "meeting.cancelled" });
      return { ok: true };
    }),
  );

  /** The changing code on the host's screen. */
  app.get("/space-meetings/:id/code", async (req): Promise<{ code: string; secondsLeft: number; present: number }> =>
    run(req, async (c) => {
      const { m, runs } = await meetingFor(c, parse(IdParam, req.params).id);
      if (!runs) throw forbidden("Only the host and the space's leaders can show the code");
      requireOpen(m);
      const { present } = await c.tx.selectFrom("space_meeting_person").select((e) => e.fn.countAll<string>().as("present")).where("meeting_id", "=", m.id).where("present_at", "is not", null).executeTakeFirstOrThrow();
      return { ...currentCode(m.id), present: Number(present) };
    }),
  );

  app.post("/space-meetings/:id/check-in", async (req): Promise<SpaceMeetingDto> => {
    const { code } = parse(MeetingCodeSchema, req.body);
    return run(req, async (c) => {
      const { m, place } = await meetingFor(c, parse(IdParam, req.params).id);
      if (!place.member) throw forbidden("Join this space to check in");
      requireOpen(m);
      checkCode(c.me, m.id, code);
      await put(c, m.id, { present_at: new Date() });
      return one(c.tx, c.me, m.id);
    });
  });
}

function requireOpen(m: { checkin: boolean; cancelled_at: Date | null; starts_at: Date; minutes: number }) {
  if (!m.checkin) throw forbidden("Check-in is off for this meeting");
  if (m.cancelled_at) throw conflict("CANCELLED", "This meeting was cancelled");
  if (Date.now() < m.starts_at.getTime() - EARLY) throw conflict("TOO_EARLY", "Check-in opens 30 minutes before the meeting");
  if (Date.now() > endOf(m) + EARLY) throw conflict("OVER", "Check-in has closed");
}

/** Tell people 20 minutes before, unless they said no or turned meeting reminders off. */
export async function remindMeetings(now = new Date()): Promise<number> {
  const soon = await ownerDb
    .updateTable("space_meeting")
    .set({ reminded_at: now })
    .where("reminded_at", "is", null)
    .where("cancelled_at", "is", null)
    .where("starts_at", ">", now)
    .where("starts_at", "<=", new Date(now.getTime() + 20 * 60_000))
    .returning(["id", "church_id", "conversation_id", "title", "created_at", "starts_at"])
    .execute();
  let told = 0;
  for (const m of soon) {
    // Scheduled at the last minute: the invitation has only just gone out.
    if (m.starts_at.getTime() - m.created_at.getTime() < 25 * 60_000) continue;
    await withTenant(m.church_id, async (tx) => {
      const rows = await tx
        .selectFrom("conversation_member as cm")
        .innerJoin("person as p", "p.id", "cm.person_id")
        .leftJoin("space_meeting_person as a", (j) => j.onRef("a.person_id", "=", "cm.person_id").on("a.meeting_id", "=", m.id))
        .select(["p.id", "p.chat_prefs", "a.answer"])
        .where("cm.conversation_id", "=", m.conversation_id)
        .execute();
      const ids = rows.filter((r) => r.answer !== "no" && chatPrefs(r.chat_prefs).meetings).map((r) => r.id);
      const conv = await tx.selectFrom("conversation").selectAll().where("id", "=", m.conversation_id).executeTakeFirstOrThrow();
      const spaceName = isSpaceKind(conv.kind) || conv.parent_id ? await titleOf(tx, conv, "00000000-0000-0000-0000-000000000000") : "your group";
      await notify(tx, m.church_id, ids, "space.meeting_soon", { title: m.title, spaceName, meetingId: m.id });
      told += ids.length;
    });
  }
  return told;
}
