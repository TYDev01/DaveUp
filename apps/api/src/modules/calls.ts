// Audio and video calls in a direct chat or a cell, hosted by LiveKit.
//
// Starting a call posts a call message in the conversation and rings the other
// members. Anyone in the conversation can join while it is live. A call ends
// when everyone has left (checked against LiveKit, so closed tabs count as
// gone), or when a direct call is declined or not answered in time. A leader can
// lock a group call; people who come after that wait to be let in. A leader can
// also split a group call into breakout rooms: each is a LiveKit room of its
// own, while the people in them still count as being in the one call.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { BreakoutEnterSchema, BreakoutMoveSchema, BreakoutStartSchema, CALL_MAX_PARTICIPANTS, CALL_RING_SECONDS, CALL_WAIT_SECONDS, CallAdmitSchema, CallLockSchema, CallMuteSchema, StartCallSchema, type ActiveCallDto, type BreakoutEnterDto, type BreakoutsDto, type CallDoorDto, type CallJoinDto, type CallWaitDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { activeCalls, isCallLeader, personName, postMessage, requireConversationMember, requireNotBlocked, titleOf } from "../lib/chat";
import { requireMember } from "../lib/context";
import { AppError, badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { closeRoom, joinToken, livekitEnabled, muteMicrophone, roomParticipants } from "../lib/livekit";
import { publish } from "../lib/realtime";
import { getStorage } from "../lib/storage";

const IdParam = z.object({ id: z.string().uuid() });

function requireCalls() {
  if (!livekitEnabled()) throw new AppError(503, "CALLS_UNAVAILABLE", "Calls are not set up on this server yet");
}

type CallRow = { id: string; church_id: string; conversation_id: string; room_name: string; started_by: string; answered_at: Date | null; ended_at: Date | null; locked_at: Date | null; media: "audio" | "video"; breakout_rooms: number; breakout_round: number };

/** The LiveKit room for a breakout room; 0 is the call itself. */
const roomOf = (c: Pick<CallRow, "room_name" | "breakout_round">, n: number) => (n ? `${c.room_name}-${c.breakout_round}-${n}` : c.room_name);
const allRooms = (c: Pick<CallRow, "room_name" | "breakout_round" | "breakout_rooms">) => Array.from({ length: c.breakout_rooms + 1 }, (_, n) => roomOf(c, n));
const roomsChanged = (tx: Tx, c: CallRow) => publish(tx, { churchId: c.church_id, conversationId: c.conversation_id, event: { type: "call.rooms", callId: c.id, conversationId: c.conversation_id } });
const closeRooms = (names: string[]) => Promise.all(names.map((n) => closeRoom(n).catch((err) => console.warn("[calls] could not close room:", err instanceof Error ? err.message : err))));

const doorChanged = (tx: Tx, call: CallRow) => publish(tx, { churchId: call.church_id, conversationId: call.conversation_id, event: { type: "call.door", callId: call.id, conversationId: call.conversation_id } });

/**
 * A locked call: leaders, anyone already in it, and people who were let in go
 * straight through. Everyone else waits. Returns null when they may join.
 */
async function waitAtDoor(tx: Tx, call: CallRow, personId: string, leader: boolean): Promise<CallWaitDto | null> {
  if (!call.locked_at || leader) return null;
  const been = await tx.selectFrom("call_participant").select("person_id").where("call_id", "=", call.id).where("person_id", "=", personId).executeTakeFirst();
  if (been) return null;
  const asked = await tx.selectFrom("call_waiting").select("let_in").where("call_id", "=", call.id).where("person_id", "=", personId).executeTakeFirst();
  if (asked?.let_in) return null;
  if (asked?.let_in === false) throw forbidden("A leader of this call did not let you in");
  if (asked) await tx.updateTable("call_waiting").set({ seen_at: new Date() }).where("call_id", "=", call.id).where("person_id", "=", personId).execute();
  else {
    await tx.insertInto("call_waiting").values({ call_id: call.id, church_id: call.church_id, person_id: personId }).onConflict((oc) => oc.doNothing()).execute();
    await doorChanged(tx, call);
  }
  return { waiting: true, callId: call.id };
}

/** Add (or re-add) a person to a live call and sign their LiveKit token. */
async function joinCall(tx: Tx, call: CallRow, personId: string, role: { leader: boolean; group: boolean }): Promise<CallJoinDto | CallWaitDto> {
  const wait = role.group ? await waitAtDoor(tx, call, personId, role.leader) : null;
  if (wait) return wait;
  const live = await tx.selectFrom("call_participant").select((e) => e.fn.countAll<string>().as("n")).where("call_id", "=", call.id).where("left_at", "is", null).where("person_id", "!=", personId).executeTakeFirst();
  if (Number(live?.n ?? 0) >= CALL_MAX_PARTICIPANTS) throw conflict("CALL_FULL", `This call is full (${CALL_MAX_PARTICIPANTS} people)`);
  await tx
    .insertInto("call_participant")
    .values({ call_id: call.id, church_id: call.church_id, person_id: personId })
    .onConflict((oc) => oc.columns(["call_id", "person_id"]).doUpdateSet({ joined_at: new Date(), left_at: null }))
    .execute();
  if (personId !== call.started_by && !call.answered_at) {
    await tx.updateTable("call_session").set({ answered_at: new Date() }).where("id", "=", call.id).execute();
    await publish(tx, { churchId: call.church_id, conversationId: call.conversation_id, event: { type: "call.update", callId: call.id, conversationId: call.conversation_id } });
    await publishMessageChanged(tx, call);
  } else {
    await publish(tx, { churchId: call.church_id, conversationId: call.conversation_id, event: { type: "call.update", callId: call.id, conversationId: call.conversation_id } });
  }
  const name = await personName(tx, personId);
  const dto = (await activeCalls(tx, [call.conversation_id])).get(call.conversation_id)!;
  const moderator = role.group && role.leader;
  return {
    call: { ...dto, conversationId: call.conversation_id },
    canModerate: moderator,
    url: config.livekit.url,
    token: joinToken(call.room_name, personId, name, { leader: moderator }),
  };
}

/** A live group call this person leads. */
async function callToLead(tx: Tx, id: string, ctx: { personId: string; membership: { isAdmin: boolean } }, refusal: string): Promise<CallRow> {
  const c = await tx.selectFrom("call_session").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
  if (!c) throw notFound("Call not found");
  const { conv, member } = await requireConversationMember(tx, c.conversation_id, ctx.personId);
  if (c.ended_at) throw conflict("CALL_ENDED", "This call has ended");
  if (conv.kind === "direct" || !(await isCallLeader(tx, conv, member, ctx.personId, ctx.membership.isAdmin))) throw forbidden(refusal);
  return c;
}

/** A live group call this person is in now. Being in it means the door is behind them. */
async function callIAmIn(tx: Tx, id: string, ctx: { personId: string; membership: { isAdmin: boolean } }): Promise<{ call: CallRow; leader: boolean }> {
  const call = await tx.selectFrom("call_session").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
  if (!call) throw notFound("Call not found");
  const { conv, member } = await requireConversationMember(tx, call.conversation_id, ctx.personId);
  if (call.ended_at) throw conflict("CALL_ENDED", "This call has ended");
  const here = await tx.selectFrom("call_participant").select("person_id").where("call_id", "=", id).where("person_id", "=", ctx.personId).where("left_at", "is", null).executeTakeFirst();
  if (conv.kind === "direct" || !here) throw forbidden("Join the call first");
  return { call, leader: await isCallLeader(tx, conv, member, ctx.personId, ctx.membership.isAdmin) };
}

async function breakoutsOf(tx: Tx, call: CallRow, me: string, leader: boolean): Promise<BreakoutsDto> {
  if (!call.breakout_rooms) return { rooms: 0, round: call.breakout_round, mine: 0, people: [] };
  const rows = await tx
    .selectFrom("call_participant as cp")
    .innerJoin("person as p", "p.id", "cp.person_id")
    .leftJoin("call_breakout as b", (j) => j.onRef("b.call_id", "=", "cp.call_id").onRef("b.person_id", "=", "cp.person_id"))
    .select(["p.id", "p.full_name", "b.room"])
    .where("cp.call_id", "=", call.id)
    .where("cp.left_at", "is", null)
    .orderBy("p.full_name")
    .execute();
  const mine = rows.find((r) => r.id === me)?.room ?? 0;
  return {
    rooms: call.breakout_rooms,
    round: call.breakout_round,
    mine,
    people: rows.filter((r) => leader || (mine > 0 && r.room === mine)).map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", room: r.room ?? 0 })),
  };
}

async function doorOf(tx: Tx, call: CallRow): Promise<CallDoorDto> {
  const rows = await tx
    .selectFrom("call_waiting as w")
    .innerJoin("person as p", "p.id", "w.person_id")
    .select(["p.id", "p.full_name"])
    .where("w.call_id", "=", call.id)
    .where("w.let_in", "is", null)
    // Someone who closed the tab has stopped asking.
    .where("w.seen_at", ">", new Date(Date.now() - 4 * CALL_WAIT_SECONDS * 1000))
    .orderBy("w.asked_at")
    .execute();
  return { locked: !!call.locked_at, waiting: rows.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member" })) };
}

async function publishMessageChanged(db: Tx, call: CallRow) {
  const m = await db.selectFrom("message").select("id").where("call_id", "=", call.id).executeTakeFirst();
  if (m) await publish(db, { churchId: call.church_id, conversationId: call.conversation_id, event: { type: "message.changed", conversationId: call.conversation_id, messageId: m.id } });
}

/** End a call (idempotent). Runs on the owner connection so the background sweeper can use it too. */
export async function endCall(callId: string): Promise<boolean> {
  const call = await ownerDb.transaction().execute(async (tx) => {
    const c = await tx.selectFrom("call_session").selectAll().where("id", "=", callId).forUpdate().executeTakeFirst();
    if (!c || c.ended_at) return null;
    const now = new Date();
    await tx.updateTable("call_session").set({ ended_at: now, breakout_rooms: 0 }).where("id", "=", callId).execute();
    await tx.deleteFrom("call_breakout").where("call_id", "=", callId).execute();
    await tx.updateTable("call_participant").set({ left_at: now }).where("call_id", "=", callId).where("left_at", "is", null).execute();
    await publish(tx, { churchId: c.church_id, conversationId: c.conversation_id, event: { type: "call.ended", callId, conversationId: c.conversation_id } });
    await publishMessageChanged(tx, c);
    return c;
  });
  if (!call) return false;
  await closeRooms(allRooms(call));
  return true;
}

/** End the call if nobody is left in it (asking LiveKit, which knows about closed tabs). */
async function endIfEmpty(call: Pick<CallRow, "id" | "room_name" | "breakout_rooms" | "breakout_round">, ignore?: string): Promise<boolean> {
  let inRoom: string[];
  try {
    inRoom = (await Promise.all(allRooms(call).map(roomParticipants))).flat();
  } catch (err) {
    console.warn("[calls] could not list participants:", err instanceof Error ? err.message : err);
    return false;
  }
  if (inRoom.filter((id) => id !== ignore).length > 0) return false;
  return endCall(call.id);
}

export async function callRoutes(app: FastifyInstance) {
  /** Start a call in a conversation, or join the one already running there. */
  app.post("/conversations/:id/calls", async (req, reply): Promise<CallJoinDto | CallWaitDto> => {
    const ctx = await requireMember(req);
    requireCalls();
    const { id } = parse(IdParam, req.params);
    const { media } = parse(StartCallSchema, req.body);
    const churchId = ctx.membership.churchId;
    const out = await withTenant(churchId, async (tx) => {
      const { conv, member } = await requireConversationMember(tx, id, ctx.personId);
      const role = { leader: await isCallLeader(tx, conv, member, ctx.personId, ctx.membership.isAdmin), group: conv.kind !== "direct" };
      // Lock the conversation so two people pressing "call" together share one call.
      await tx.selectFrom("conversation").select("id").where("id", "=", id).forUpdate().execute();
      const existing = await tx.selectFrom("call_session").selectAll().where("conversation_id", "=", id).where("ended_at", "is", null).executeTakeFirst();
      if (existing) return joinCall(tx, existing, ctx.personId, role);
      if (conv.archived_at) throw forbidden("This space is archived, so calls are off.");
      await requireNotBlocked(tx, conv, ctx.personId);
      if (!role.leader) throw forbidden(conv.kind !== "direct" ? "Only leaders, disciplers and administrators can start a group call. You can join one once it starts." : "Only leaders can start calls. You can answer when a leader calls you.");
      const callId = crypto.randomUUID();
      const call = await tx
        .insertInto("call_session")
        .values({ id: callId, church_id: churchId, conversation_id: id, started_by: ctx.personId, media, room_name: `daveup-${callId}` })
        .returningAll()
        .executeTakeFirstOrThrow();
      await postMessage(tx, { churchId, conversationId: id, senderId: ctx.personId, kind: "call", callId });
      const name = await personName(tx, ctx.personId);
      await publish(tx, {
        churchId,
        conversationId: id,
        exclude: ctx.personId,
        event: { type: "call.ring", callId, conversationId: id, media, fromId: ctx.personId, fromName: name, title: conv.kind !== "direct" ? await titleOf(tx, conv, ctx.personId) : name },
      });
      return joinCall(tx, call, ctx.personId, role);
    });
    reply.code(201);
    return out;
  });

  /** The live call in a conversation, if any. */
  app.get("/conversations/:id/call", async (req): Promise<ActiveCallDto | null> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      await requireConversationMember(tx, id, ctx.personId);
      return (await activeCalls(tx, [id])).get(id) ?? null;
    });
  });

  app.post("/calls/:id/join", async (req): Promise<CallJoinDto | CallWaitDto> => {
    const ctx = await requireMember(req);
    requireCalls();
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const call = await tx.selectFrom("call_session").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
      if (!call) throw notFound("Call not found");
      const { conv, member } = await requireConversationMember(tx, call.conversation_id, ctx.personId);
      if (call.ended_at) throw conflict("CALL_ENDED", "This call has ended");
      const role = { leader: await isCallLeader(tx, conv, member, ctx.personId, ctx.membership.isAdmin), group: conv.kind !== "direct" };
      return joinCall(tx, call, ctx.personId, role);
    });
  });

  /**
   * A leader mutes someone's microphone (personId), or everyone else's in that
   * room (no personId). Group calls only. People can unmute themselves afterwards.
   */
  app.post("/calls/:id/mute", async (req): Promise<{ muted: number }> => {
    const ctx = await requireMember(req);
    requireCalls();
    const { id } = parse(IdParam, req.params);
    const { personId: target, room } = parse(CallMuteSchema, req.body ?? {});
    const call = await withTenant(ctx.membership.churchId, (tx) => callToLead(tx, id, ctx, "Only the call's leaders can mute other people"));
    if (room > call.breakout_rooms) throw conflict("ROOMS_CLOSED", "The breakout rooms are closed");
    const name = roomOf(call, room);
    const everyone = target ? [target] : (await roomParticipants(name)).filter((p) => p !== ctx.personId);
    let muted = 0;
    for (const who of everyone) if (await muteMicrophone(name, who)) muted++;
    return { muted };
  });

  // ---- Breakout rooms ----

  /** Are breakout rooms open, and which one is yours? */
  app.get("/calls/:id/breakouts", async (req): Promise<BreakoutsDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const { call, leader } = await callIAmIn(tx, id, ctx);
      return breakoutsOf(tx, call, ctx.personId, leader);
    });
  });

  /** Open the rooms. People who left in the meantime are passed over; anyone not named stays in the call. */
  app.post("/calls/:id/breakouts", async (req): Promise<BreakoutsDto> => {
    const ctx = await requireMember(req);
    requireCalls();
    const { id } = parse(IdParam, req.params);
    const { rooms, people } = parse(BreakoutStartSchema, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const call = await callToLead(tx, id, ctx, "Only the call's leaders can open breakout rooms");
      if (call.breakout_rooms) throw conflict("ROOMS_OPEN", "Breakout rooms are already open");
      if (people.some((p) => p.room > rooms)) throw badRequest("NO_SUCH_ROOM", "Choose one of the rooms");
      const room = new Map(people.map((p) => [p.personId, p.room]));
      const here = await tx.selectFrom("call_participant").select("person_id").where("call_id", "=", id).where("left_at", "is", null).where("person_id", "in", [...room.keys()]).execute();
      if (!here.length) throw badRequest("NOBODY", "Put someone who is in the call in a room first");
      call.breakout_rooms = rooms;
      call.breakout_round += 1;
      await tx.updateTable("call_session").set({ breakout_rooms: rooms, breakout_round: call.breakout_round }).where("id", "=", id).execute();
      await tx.deleteFrom("call_breakout").where("call_id", "=", id).execute();
      await tx.insertInto("call_breakout").values(here.map((h) => ({ call_id: id, church_id: call.church_id, person_id: h.person_id, room: room.get(h.person_id)! }))).execute();
      await roomsChanged(tx, call);
      return breakoutsOf(tx, call, ctx.personId, true);
    });
  });

  /** Put someone in another room, or back in the call. */
  app.post("/calls/:id/breakouts/move", async (req): Promise<BreakoutsDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { personId, room } = parse(BreakoutMoveSchema, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const call = await callToLead(tx, id, ctx, "Only the call's leaders can move people");
      if (!call.breakout_rooms) throw conflict("ROOMS_CLOSED", "The breakout rooms are closed");
      if (room > call.breakout_rooms) throw badRequest("NO_SUCH_ROOM", "Choose one of the rooms");
      const here = await tx.selectFrom("call_participant").select("person_id").where("call_id", "=", id).where("person_id", "=", personId).where("left_at", "is", null).executeTakeFirst();
      if (!here) throw notFound("They are no longer in the call");
      if (room) await tx.insertInto("call_breakout").values({ call_id: id, church_id: call.church_id, person_id: personId, room }).onConflict((oc) => oc.columns(["call_id", "person_id"]).doUpdateSet({ room })).execute();
      else await tx.deleteFrom("call_breakout").where("call_id", "=", id).where("person_id", "=", personId).execute();
      await roomsChanged(tx, call);
      return breakoutsOf(tx, call, ctx.personId, true);
    });
  });

  /** A token for a room. Members may enter their own room; leaders any. Everyone may go back to the call (0). */
  app.post("/calls/:id/breakouts/enter", async (req): Promise<BreakoutEnterDto> => {
    const ctx = await requireMember(req);
    requireCalls();
    const { id } = parse(IdParam, req.params);
    const { room } = parse(BreakoutEnterSchema, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const { call, leader } = await callIAmIn(tx, id, ctx);
      if (room > call.breakout_rooms) throw conflict("ROOMS_CLOSED", "The breakout rooms are closed");
      if (room && !leader) {
        const mine = await tx.selectFrom("call_breakout").select("room").where("call_id", "=", id).where("person_id", "=", ctx.personId).executeTakeFirst();
        if (mine?.room !== room) throw forbidden("A leader has not put you in this room");
      }
      return { room, url: config.livekit.url, token: joinToken(roomOf(call, room), ctx.personId, await personName(tx, ctx.personId), { leader }) };
    });
  });

  /** Close the rooms. Closing them on LiveKit also brings back anyone who missed the event. */
  app.post("/calls/:id/breakouts/close", async (req): Promise<BreakoutsDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { names, dto } = await withTenant(ctx.membership.churchId, async (tx) => {
      const call = await callToLead(tx, id, ctx, "Only the call's leaders can close the rooms");
      const names = allRooms(call).slice(1);
      if (names.length) {
        call.breakout_rooms = 0;
        await tx.updateTable("call_session").set({ breakout_rooms: 0 }).where("id", "=", id).execute();
        await tx.deleteFrom("call_breakout").where("call_id", "=", id).execute();
        await roomsChanged(tx, call);
      }
      return { names, dto: await breakoutsOf(tx, call, ctx.personId, true) };
    });
    await closeRooms(names);
    return dto;
  });

  /** Is the call locked, and who is waiting? For its leaders. */
  app.get("/calls/:id/door", async (req): Promise<CallDoorDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => doorOf(tx, await callToLead(tx, id, ctx, "Only the call's leaders can see who is waiting")));
  });

  /** Lock or unlock a group call. Unlocking lets everyone in, including people turned away before. */
  app.post("/calls/:id/lock", async (req): Promise<CallDoorDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { locked } = parse(CallLockSchema, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const call = await callToLead(tx, id, ctx, "Only the call's leaders can lock it");
      if (!!call.locked_at !== locked) {
        call.locked_at = locked ? new Date() : null;
        await tx.updateTable("call_session").set({ locked_at: call.locked_at }).where("id", "=", id).execute();
        if (!locked) await tx.deleteFrom("call_waiting").where("call_id", "=", id).execute();
        await doorChanged(tx, call);
      }
      return doorOf(tx, call);
    });
  });

  /** Let someone in, or turn them away. Without a personId: everyone waiting. */
  app.post("/calls/:id/admit", async (req): Promise<CallDoorDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { personId, admit } = parse(CallAdmitSchema, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const call = await callToLead(tx, id, ctx, "Only the call's leaders can let people in");
      let q = tx.updateTable("call_waiting").set({ let_in: admit }).where("call_id", "=", id).where("let_in", "is", null);
      if (personId) q = q.where("person_id", "=", personId);
      const done = await q.executeTakeFirst();
      if (Number(done.numUpdatedRows)) await doorChanged(tx, call);
      return doorOf(tx, call);
    });
  });

  /** Leave a call. The call ends when nobody is left. */
  app.post("/calls/:id/leave", async (req): Promise<{ ended: boolean }> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const call = await withTenant(ctx.membership.churchId, async (tx) => {
      const c = await tx.selectFrom("call_session").selectAll().where("id", "=", id).executeTakeFirst();
      if (!c) throw notFound("Call not found");
      await requireConversationMember(tx, c.conversation_id, ctx.personId);
      if (c.ended_at) return null;
      await tx.updateTable("call_participant").set({ left_at: new Date() }).where("call_id", "=", id).where("person_id", "=", ctx.personId).where("left_at", "is", null).execute();
      await publish(tx, { churchId: c.church_id, conversationId: c.conversation_id, event: { type: "call.update", callId: id, conversationId: c.conversation_id } });
      const left = await tx.selectFrom("call_participant").select((e) => e.fn.countAll<string>().as("n")).where("call_id", "=", id).where("left_at", "is", null).executeTakeFirst();
      return { ...c, remaining: Number(left?.n ?? 0) };
    });
    if (!call) return { ended: true };
    const conv = await ownerDb.selectFrom("conversation").select("kind").where("id", "=", call.conversation_id).executeTakeFirstOrThrow();
    // A one-to-one call ends when either person hangs up.
    if (conv.kind === "direct" || call.remaining === 0) return { ended: await endCall(call.id) };
    return { ended: await endIfEmpty(call, ctx.personId) };
  });

  /** Decline a ringing call. A declined one-to-one call ends; a cell call carries on. */
  app.post("/calls/:id/decline", async (req): Promise<{ ended: boolean }> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const c = await withTenant(ctx.membership.churchId, async (tx) => {
      const call = await tx.selectFrom("call_session").selectAll().where("id", "=", id).executeTakeFirst();
      if (!call) throw notFound("Call not found");
      const { conv } = await requireConversationMember(tx, call.conversation_id, ctx.personId);
      return { call, kind: conv.kind };
    });
    if (c.call.ended_at) return { ended: true };
    if (c.kind === "direct" && !c.call.answered_at) return { ended: await endCall(id) };
    return { ended: false };
  });
}

/**
 * Background clean-up, every 30 seconds: stop ringing unanswered one-to-one
 * calls, and end calls everyone has left without pressing "leave".
 */
export function startCallSweeper(intervalMs = 30_000): () => Promise<void> {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    if (running) return;
    running = sweepCalls()
      .catch((err) => console.error("[calls] sweep error:", err instanceof Error ? err.message : err))
      .finally(() => (running = null));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

export async function sweepCalls(): Promise<number> {
  let ended = 0;
  if (livekitEnabled()) ended = await sweepLiveCalls();
  await sweepUnfinishedUploads();
  return ended;
}

async function sweepLiveCalls(): Promise<number> {
  let ended = 0;
  const unanswered = await ownerDb
    .selectFrom("call_session as c")
    .innerJoin("conversation as v", "v.id", "c.conversation_id")
    .select(["c.id"])
    .where("c.ended_at", "is", null)
    .where("c.answered_at", "is", null)
    .where("v.kind", "=", "direct")
    .where("c.started_at", "<", sql<Date>`now() - make_interval(secs => ${CALL_RING_SECONDS + 5})`)
    .execute();
  for (const c of unanswered) if (await endCall(c.id)) ended++;

  const live = await ownerDb
    .selectFrom("call_session")
    .select(["id", "room_name", "breakout_rooms", "breakout_round"])
    .where("ended_at", "is", null)
    .where("started_at", "<", sql<Date>`now() - interval '60 seconds'`)
    .execute();
  for (const c of live) if (await endIfEmpty(c)) ended++;
  return ended;
}

async function sweepUnfinishedUploads() {
  // Uploads that were started but never confirmed: remove any bytes, then the row.
  const stale = await ownerDb.selectFrom("shared_file").select(["id", "storage_key"]).where("status", "=", "pending").where("created_at", "<", sql<Date>`now() - interval '1 day'`).limit(100).execute();
  const storage = getStorage();
  for (const f of stale) {
    try {
      await storage?.remove(f.storage_key);
      await ownerDb.deleteFrom("shared_file").where("id", "=", f.id).where("status", "=", "pending").execute();
    } catch (err) {
      console.warn("[files] could not clean up an unfinished upload:", err instanceof Error ? err.message : err);
    }
  }
}
