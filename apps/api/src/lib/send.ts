// Sending words: quotes, threads, names with @, and messages that go to many
// spaces and people at once, now or at a time chosen earlier.
import { sql } from "kysely";
import { chatPrefs, firstNameOf, mergeFor, mergeForAll, type BroadcastInput, type BroadcastResultDto, type CalledDto, type SendMessageSchema } from "@daveup/shared";
import type { z } from "zod";
import type { Tx } from "../db/pool";
import { blockedEitherWay, loadConversation, openDirect, personName, postMessage, preview, requirePostable, systemMessage, titleOf, type Place } from "./chat";
import { badRequest, forbidden, notFound } from "./errors";
import { notify } from "./notify";


/** The message a thread hangs from: in this conversation, and not itself an answer. */
export async function requireThread(tx: Tx, conversationId: string, threadId: string) {
  const m = await tx.selectFrom("message").select(["id", "sender_id", "thread_id", "deleted_at", "conversation_id"]).where("id", "=", threadId).executeTakeFirst();
  if (!m || m.conversation_id !== conversationId || m.thread_id || m.deleted_at) throw notFound("That message is no longer there");
  return m;
}

/** Let the people in a thread know there is a new answer. */
export async function tellThread(tx: Tx, place: Place, personId: string, threadId: string): Promise<void> {
  const rows = await tx
    .selectFrom("message")
    .select("sender_id")
    .distinct()
    .where((e) => e.or([e("id", "=", threadId), e("thread_id", "=", threadId)]))
    .where("sender_id", "is not", null)
    .execute();
  // Only people who are still here.
  const here = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", place.conv.id).where("person_id", "in", rows.map((r) => r.sender_id!)).where("notify", "!=", "mute").execute();
  const ids = here.map((r) => r.person_id).filter((p) => p !== personId);
  if (ids.length === 0) return;
  await notify(tx, place.conv.church_id, ids, "space.thread", { byName: await personName(tx, personId), where: await titleOf(tx, place.root, personId), conversationId: place.conv.id, messageId: threadId });
}

/** The words of another message, kept with the reply so it still makes sense later. */
async function quoteOf(tx: Tx, place: Place, personId: string, replyTo: string) {
  const m = await tx
    .selectFrom("message as m")
    .leftJoin("person as p", "p.id", "m.sender_id")
    .leftJoin("shared_file as f", "f.id", "m.file_id")
    .select(["m.id", "m.conversation_id", "m.kind", "m.body", "m.data", "m.deleted_at", "m.sender_id", "p.full_name", "f.name as file_name"])
    .where("m.id", "=", replyTo)
    .executeTakeFirst();
  if (!m || m.deleted_at || m.kind === "system") throw notFound("The message you are replying to is no longer there");
  let source: string | null = null;
  if (m.conversation_id !== place.conv.id) {
    // "Reply privately": to the person who wrote it, about something both of you can see.
    const from = await loadConversation(tx, m.conversation_id, personId);
    const other = place.conv.kind === "direct" ? await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", place.conv.id).where("person_id", "=", m.sender_id ?? "").executeTakeFirst() : null;
    if (!other) throw badRequest("WRONG_PERSON", "You can only reply privately to the person who wrote it");
    source = await titleOf(tx, from.conv, personId);
  }
  return { id: m.id, name: firstNameOf(m.full_name ?? "Member"), text: preview({ ...m, call_media: null }).slice(0, 90), source };
}

/** Post one person's words. The caller has checked they may write here. Returns the message's id. */
export async function sendText(tx: Tx, place: Place, personId: string, b: z.infer<typeof SendMessageSchema>): Promise<string> {
  const { conv } = place;
  if (b.clientId) {
    // A retried send (for example after a dropped connection) is not posted twice.
    const dup = await tx.selectFrom("message").select("id").where("conversation_id", "=", conv.id).where("sender_id", "=", personId).where(sql<string>`data->>'clientId'`, "=", b.clientId).executeTakeFirst();
    if (dup) return dup.id;
  }
  if (b.threadId) await requireThread(tx, conv.id, b.threadId);
  const reply = b.replyTo ? await quoteOf(tx, place, personId, b.replyTo) : null;
  // Only people in the conversation, and only when their name is really in the words.
  const named = b.mentions?.length
    ? (await tx.selectFrom("conversation_member as m").innerJoin("person as p", "p.id", "m.person_id").select(["p.id", "p.full_name", "m.notify", "p.chat_prefs"]).where("m.conversation_id", "=", conv.id).where("p.id", "in", b.mentions).execute()).filter((p) => p.full_name && b.body.includes(`@${p.full_name}`))
    : [];
  const m = await postMessage(tx, {
    churchId: conv.church_id,
    conversationId: conv.id,
    senderId: personId,
    kind: "text",
    body: b.body,
    threadId: b.threadId,
    data: {
      ...(b.clientId ? { clientId: b.clientId } : {}),
      ...(reply ? { reply } : {}),
      ...(named.length ? { mentions: named.map((p) => ({ id: p.id, name: p.full_name })) } : {}),
    },
  });
  const tell = named.filter((p) => p.id !== personId && chatPrefs(p.chat_prefs).mentions);
  if (tell.length) {
    await notify(tx, conv.church_id, tell.map((p) => p.id), "space.mention", { byName: await personName(tx, personId), where: conv.kind === "direct" || conv.kind === "group" ? null : await titleOf(tx, conv, personId), conversationId: conv.id, messageId: b.threadId ?? null });
  }
  if (b.threadId) await tellThread(tx, place, personId, b.threadId);
  return m.id;
}

/** How each person is addressed here: what leaders set, else what they chose themselves. */
export async function calledOf(tx: Tx, ids: string[]): Promise<CalledDto[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .selectFrom("membership as m")
    .innerJoin("person as p", "p.id", "m.person_id")
    .select(["p.id", "p.full_name", "p.title", "p.preferred_name", "m.called_title", "m.called_name"])
    .where("m.status", "=", "approved")
    .where("p.id", "in", ids)
    .orderBy("p.full_name")
    .execute();
  return rows.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", title: r.called_title ?? r.title, name: r.called_name ?? r.preferred_name }));
}

/** "Choir, Ann +3", for the Scheduled list. */
export async function labelOf(tx: Tx, b: BroadcastInput, personId: string): Promise<string> {
  const names: string[] = [];
  for (const id of new Set([...b.spaceIds, ...b.members.map((m) => m.spaceId)])) names.push(await titleOf(tx, (await loadConversation(tx, id, personId)).conv, personId));
  for (const p of await calledOf(tx, b.peopleIds)) names.push(firstNameOf(p.fullName));
  return names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : "");
}

/**
 * Send one message to spaces and people together. Everything is checked again
 * here, so a message written last week obeys today's rules.
 */
export async function broadcast(tx: Tx, churchId: string, me: string, isAdmin: boolean, b: BroadcastInput): Promise<BroadcastResultDto> {
  const out: BroadcastResultDto = { posted: 0, sent: 0, skipped: 0, groupId: null };
  for (const id of new Set(b.spaceIds)) {
    const place = await loadConversation(tx, id, me, { isAdmin });
    if (!place.member || place.conv.kind === "direct") throw notFound("Conversation not found");
    requirePostable(place);
    await postMessage(tx, { churchId, conversationId: id, senderId: me, kind: "text", body: mergeForAll(b.body) });
    out.posted++;
  }

  /** person -> the space they were reached through, or null when chosen by name. */
  const to = new Map<string, string | null>(b.peopleIds.map((p) => [p, null]));
  for (const m of b.members) {
    const place = await loadConversation(tx, m.spaceId, me, { adminMayManage: true, isAdmin });
    if (!place.manages) throw forbidden("Only leaders can message the members of a space one by one");
    const there = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", m.spaceId).where("person_id", "in", m.personIds).execute();
    const name = await titleOf(tx, place.conv, me);
    for (const t of there) if (!to.has(t.person_id)) to.set(t.person_id, name);
  }
  to.delete(me);
  const hidden = await blockedEitherWay(me);
  const people = await calledOf(tx, [...to.keys()].filter((p) => !hidden.has(p)));
  out.skipped = to.size - people.length;

  if (b.group && b.spaceIds.length === 0 && b.members.length === 0 && people.length > 1) {
    const g = await tx.insertInto("conversation").values({ church_id: churchId, kind: "group", created_by: me }).returning("id").executeTakeFirstOrThrow();
    await tx.insertInto("conversation_member").values([me, ...people.map((p) => p.personId)].map((p) => ({ conversation_id: g.id, church_id: churchId, person_id: p, added_by: me }))).execute();
    await systemMessage(tx, churchId, g.id, `${await personName(tx, me)} created this group`, { action: "group.created" });
    await postMessage(tx, { churchId, conversationId: g.id, senderId: me, kind: "text", body: mergeForAll(b.body) });
    out.groupId = g.id;
    return out;
  }
  for (const p of people) {
    const id = await openDirect(tx, churchId, me, p.personId);
    const via = to.get(p.personId);
    await postMessage(tx, { churchId, conversationId: id, senderId: me, kind: "text", body: mergeFor(b.body, p).slice(0, 4000), data: via ? { via } : {} });
    out.sent++;
  }
  if (out.posted + out.sent === 0) throw badRequest("NOBODY", "Nobody here can be messaged. They may have left, or one of you has blocked the other.");
  return out;
}
