// Shared pieces of chat, spaces, files and calls: access checks, message
// shapes, posting a message, and conversation summaries.
import { sql, type Selectable } from "kysely";
import { chatPrefs, firstNameOf, isSpaceKind, type ActiveCallDto, type ConversationDetailDto, type ConversationSummaryDto, type FileDto, type MessageCardDto, type MessageDto } from "@daveup/shared";
import { ownerDb, type Tx } from "../db/pool";
import type { ConversationMemberTable, ConversationTable } from "../db/types";
import { forbidden, notFound } from "./errors";
import { publish } from "./realtime";
import { pushMessage } from "./push";

export type ConversationRow = Selectable<ConversationTable>;
export type MemberRow = Selectable<ConversationMemberTable>;

/** A conversation as one person meets it. */
export interface Place {
  conv: ConversationRow;
  member: MemberRow | null;
  /** The space at the top: a channel's space, a topic's channel's space, or the conversation itself. */
  root: ConversationRow;
  /** Leads the space, or administers the organization it is in. */
  manages: boolean;
}

/** The space a channel or topic belongs to. */
export async function rootOf(tx: Tx, conv: ConversationRow): Promise<ConversationRow> {
  let at = conv;
  while (at.parent_id) at = await tx.selectFrom("conversation").selectAll().where("id", "=", at.parent_id).executeTakeFirstOrThrow();
  return at;
}

const memberOf = async (tx: Tx, id: string, personId: string) =>
  (await tx.selectFrom("conversation_member").selectAll().where("conversation_id", "=", id).where("person_id", "=", personId).executeTakeFirst()) ?? null;

/**
 * Load a conversation the person belongs to. Anyone else gets "not found", so
 * nobody can probe which conversations exist. With "adminMayManage", people
 * who lead the space and the organization's administrators may also open one
 * they are not in, to manage it (but not read its messages).
 */
export async function loadConversation(tx: Tx, id: string, personId: string, opts: { adminMayManage?: boolean; isAdmin?: boolean; lock?: boolean } = {}): Promise<Place> {
  let q = tx.selectFrom("conversation").selectAll().where("id", "=", id);
  if (opts.lock) q = q.forUpdate();
  const conv = await q.executeTakeFirst();
  if (!conv) throw notFound("Conversation not found");
  const member = await memberOf(tx, id, personId);
  const root = await rootOf(tx, conv);
  const top = root.id === conv.id ? member : await memberOf(tx, root.id, personId);
  const manages = isSpaceKind(root.kind) && (!!opts.isAdmin || top?.role === "leader");
  if (!member && !(opts.adminMayManage && manages)) throw notFound("Conversation not found");
  return { conv, member, root, manages };
}

/** Members only. */
export async function requireConversationMember(tx: Tx, id: string, personId: string, isAdmin = false) {
  const r = await loadConversation(tx, id, personId, { isAdmin });
  return { ...r, member: r.member! };
}

/** What to call it in a sentence. */
export const nounOf = (kind: ConversationRow["kind"]) =>
  kind === "cell" ? "cell" : kind === "dept" ? "department" : kind === "general" ? "space" : kind === "channel" ? "channel" : kind === "topic" ? "topic" : "conversation";

/** Why this person cannot write here; null when they can. */
export function gateOf(p: Place, inThread = false): string | null {
  if (p.conv.archived_at) return `This ${nounOf(p.root.kind)} is archived. You can read it but not send messages.`;
  if (inThread) return p.root.threads_on ? null : "Replies are turned off in this space.";
  if (p.root.admins_only && !p.manages) return "Only admins can send messages in this space.";
  return null;
}
export function requirePostable(p: Place, inThread = false) {
  const why = gateOf(p, inThread);
  if (why) throw forbidden(why);
}

/** Cell leaders and church admins manage a cell. */
export function canManageCell(member: { role: string } | null, isAdmin: boolean): boolean {
  return isAdmin || member?.role === "leader";
}

/**
 * Leads calls here. Only leaders start calls; everyone can answer or join one.
 * In a space: its leaders, the organization's administrators, and approved
 * disciplers who are in it. In a one-to-one or group chat: administrators,
 * approved disciplers and cell leaders of the organization.
 */
export async function isCallLeader(tx: Tx, conv: ConversationRow, member: { role: string } | null, personId: string, isAdmin: boolean): Promise<boolean> {
  if (conv.kind === "direct" || conv.kind === "group") return isAdmin || (await isOrgLeader(tx, conv.church_id, personId));
  if (canManageCell(member, isAdmin)) return true;
  if (!member) return false;
  return isApprovedDiscipler(tx, conv.church_id, personId);
}

async function isApprovedDiscipler(tx: Tx, churchId: string, personId: string): Promise<boolean> {
  const d = await tx.selectFrom("discipler_status").select("id").where("person_id", "=", personId).where("church_id", "=", churchId).where("status", "=", "approved").executeTakeFirst();
  return !!d;
}

/** An approved discipler, or the leader of any cell or department, in the organization. */
export async function isOrgLeader(tx: Tx, churchId: string, personId: string): Promise<boolean> {
  if (await isApprovedDiscipler(tx, churchId, personId)) return true;
  const cell = await tx
    .selectFrom("conversation_member as m")
    .innerJoin("conversation as c", "c.id", "m.conversation_id")
    .select("m.conversation_id")
    .where("m.person_id", "=", personId)
    .where("m.role", "=", "leader")
    .where("c.kind", "in", ["cell", "dept"])
    .where("c.church_id", "=", churchId)
    .executeTakeFirst();
  return !!cell;
}

/** A name for a conversation as this person sees it. */
export async function titleOf(tx: Tx, conv: ConversationRow, personId: string): Promise<string> {
  if (conv.kind === "channel" || conv.kind === "topic") {
    const root = await rootOf(tx, conv);
    return conv.kind === "channel" ? `${root.name} #${conv.name}` : `${root.name}: ${conv.name}`;
  }
  if (conv.name) return conv.name;
  const others = await tx.selectFrom("conversation_member as m").innerJoin("person as p", "p.id", "m.person_id").select("p.full_name").where("m.conversation_id", "=", conv.id).where("m.person_id", "!=", personId).orderBy("p.full_name").limit(12).execute();
  return groupTitle(others.map((o) => o.full_name ?? "Member"), conv.kind === "direct");
}
const groupTitle = (names: string[], direct: boolean) =>
  direct ? (names[0] ?? "Former member") : names.length === 0 ? "Just you" : names.slice(0, 3).map(firstNameOf).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");

/** The one-to-one chat between two members, started if needed. */
export async function openDirect(tx: Tx, churchId: string, me: string, other: string): Promise<string> {
  const key = [me, other].sort().join(":");
  const find = () => tx.selectFrom("conversation").select("id").where("direct_key", "=", key).executeTakeFirst();
  const there = await find();
  if (there) return there.id;
  // If both people open the chat at the same moment, one insert wins and the other reads it.
  const made = await tx
    .insertInto("conversation")
    .values({ church_id: churchId, kind: "direct", direct_key: key, created_by: me })
    .onConflict((oc) => oc.columns(["church_id", "direct_key"]).where("direct_key", "is not", null).doNothing())
    .returning("id")
    .executeTakeFirst();
  if (!made) return (await find())!.id;
  await tx
    .insertInto("conversation_member")
    .values([me, other].map((p) => ({ conversation_id: made.id, church_id: churchId, person_id: p, role: "member" as const, added_by: me })))
    .execute();
  return made.id;
}

/** Who has blocked whom between two people (either direction counts for messaging). */
export async function blockState(me: string, other: string): Promise<{ byMe: boolean; byThem: boolean }> {
  const rows = await ownerDb
    .selectFrom("person_block")
    .select(["blocker_id"])
    .where((e) => e.or([e.and([e("blocker_id", "=", me), e("blocked_id", "=", other)]), e.and([e("blocker_id", "=", other), e("blocked_id", "=", me)])]))
    .execute();
  return { byMe: rows.some((r) => r.blocker_id === me), byThem: rows.some((r) => r.blocker_id === other) };
}

/** Everyone the person blocked or was blocked by. */
export async function blockedEitherWay(personId: string): Promise<Set<string>> {
  const rows = await ownerDb
    .selectFrom("person_block")
    .select(["blocker_id", "blocked_id"])
    .where((e) => e.or([e("blocker_id", "=", personId), e("blocked_id", "=", personId)]))
    .execute();
  return new Set(rows.map((r) => (r.blocker_id === personId ? r.blocked_id : r.blocker_id)));
}

/** The other person in a direct chat. */
async function directOther(tx: Tx, conversationId: string, personId: string): Promise<string | null> {
  const o = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", conversationId).where("person_id", "!=", personId).executeTakeFirst();
  return o?.person_id ?? null;
}

/** Direct chats only: refuse when either person has blocked the other. */
export async function requireNotBlocked(tx: Tx, conv: { id: string; kind: string }, personId: string): Promise<void> {
  if (conv.kind !== "direct") return;
  const other = await directOther(tx, conv.id, personId);
  if (!other) return;
  const b = await blockState(personId, other);
  if (b.byMe) throw forbidden("You blocked this person. Unblock them to send messages or call.");
  if (b.byThem) throw forbidden("You cannot message or call this person.");
}

export function fileUrl(fileId: string): string {
  return `/api/files/${fileId}/download`;
}

function messageQuery(tx: Tx) {
  return tx
    .selectFrom("message as m")
    .leftJoin("person as s", "s.id", "m.sender_id")
    .leftJoin("shared_file as f", "f.id", "m.file_id")
    .leftJoin("person as fu", "fu.id", "f.uploader_id")
    .leftJoin("call_session as c", "c.id", "m.call_id")
    .select([
      "m.id",
      "m.seq",
      "m.conversation_id",
      "m.kind",
      "m.sender_id",
      "s.full_name as sender_name",
      "m.body",
      "m.created_at",
      "m.edited_at",
      "m.deleted_at",
      "m.data",
      "m.thread_id",
      "m.pinned_at",
      "f.id as file_id",
      "f.name as file_name",
      "f.mime as file_mime",
      "f.size_bytes as file_size",
      "f.status as file_status",
      "f.created_at as file_created_at",
      "fu.full_name as file_uploader",
      "c.id as call_id",
      "c.media as call_media",
      "c.answered_at as call_answered_at",
      "c.ended_at as call_ended_at",
    ]);
}

type MessageRow = Awaited<ReturnType<ReturnType<typeof messageQuery>["execute"]>>[number];

const PLAIN: Pick<MessageDto, "thread" | "reactions" | "saved" | "status"> = { thread: null, reactions: [], saved: false, status: null };

function toMessageDto(r: MessageRow, extra: typeof PLAIN): MessageDto {
  const deleted = !!r.deleted_at;
  const d = (deleted ? {} : r.data) as Record<string, any>;
  return {
    id: r.id,
    seq: Number(r.seq),
    conversationId: r.conversation_id,
    kind: r.kind,
    senderId: r.sender_id,
    senderName: r.sender_name ?? (r.sender_id ? "Former member" : null),
    body: deleted ? null : r.body,
    file:
      !deleted && r.file_id && r.file_status === "ready"
        ? {
            id: r.file_id,
            name: r.file_name!,
            mime: r.file_mime!,
            size: Number(r.file_size),
            uploaderName: r.file_uploader ?? "Member",
            createdAt: r.file_created_at!.toISOString(),
            url: fileUrl(r.file_id),
          }
        : null,
    call: r.call_id
      ? {
          id: r.call_id,
          media: r.call_media!,
          answered: !!r.call_answered_at,
          ended: !!r.call_ended_at,
          durationSeconds: r.call_answered_at && r.call_ended_at ? Math.max(0, Math.round((r.call_ended_at.getTime() - r.call_answered_at.getTime()) / 1000)) : null,
        }
      : null,
    createdAt: r.created_at.toISOString(),
    editedAt: r.edited_at?.toISOString() ?? null,
    deleted,
    threadId: r.thread_id,
    reply: d.reply ?? null,
    mentions: ((d.mentions ?? []) as { id: string; name: string }[]).map((m) => ({ personId: m.id, name: m.name })),
    pinned: !!r.pinned_at && !deleted,
    forwarded: !!d.forwarded,
    via: d.via ?? null,
    voiceSeconds: d.voice ?? null,
    card: (d.card as MessageCardDto | undefined) ?? null,
    ...extra,
  };
}

/** Add what belongs to the person looking: reactions, threads, saved marks, and ticks on their own messages. */
async function dress(tx: Tx, rows: MessageRow[], viewer: string): Promise<MessageDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const convs = [...new Set(rows.filter((r) => r.sender_id === viewer).map((r) => r.conversation_id))];
  const [reactions, threads, saved, reach, me] = await Promise.all([
    tx
      .selectFrom("message_reaction")
      .select(["message_id", "emoji", sql<string>`count(*)`.as("n"), sql<boolean>`bool_or(person_id = ${viewer})`.as("mine")])
      .where("message_id", "in", ids)
      .groupBy(["message_id", "emoji"])
      .orderBy(sql`min(created_at)`)
      .execute(),
    tx
      .selectFrom("message")
      .select(["thread_id", sql<string>`count(*)`.as("n"), sql<Date>`max(created_at)`.as("last")])
      .where("thread_id", "in", ids)
      .where("deleted_at", "is", null)
      .groupBy("thread_id")
      .execute(),
    tx.selectFrom("message_saved").select("message_id").where("person_id", "=", viewer).where("message_id", "in", ids).execute(),
    convs.length
      ? tx
          .selectFrom("conversation_member as m")
          .innerJoin("person as p", "p.id", "m.person_id")
          .select(["m.conversation_id", sql<string | null>`max(m.last_read_seq) filter (where coalesce((p.chat_prefs->>'receipts')::boolean, true))`.as("read"), sql<string | null>`max(greatest(m.delivered_seq, m.last_read_seq))`.as("got")])
          .where("m.conversation_id", "in", convs)
          .where("m.person_id", "!=", viewer)
          .groupBy("m.conversation_id")
          .execute()
      : [],
    tx.selectFrom("person").select("chat_prefs").where("id", "=", viewer).executeTakeFirst(),
  ]);
  const receipts = chatPrefs(me?.chat_prefs).receipts;
  return rows.map((r) => {
    const t = threads.find((x) => x.thread_id === r.id);
    const at = r.sender_id === viewer && !r.deleted_at && !r.thread_id && r.kind !== "system" ? reach.find((x) => x.conversation_id === r.conversation_id) : undefined;
    const seq = Number(r.seq);
    return toMessageDto(r, {
      thread: t ? { count: Number(t.n), lastAt: new Date(t.last).toISOString() } : null,
      reactions: r.deleted_at ? [] : reactions.filter((x) => x.message_id === r.id).map((x) => ({ emoji: x.emoji, count: Number(x.n), mine: x.mine })),
      saved: saved.some((x) => x.message_id === r.id),
      status: r.sender_id !== viewer || r.kind === "system" || r.kind === "call" || r.thread_id ? null : receipts && Number(at?.read ?? 0) >= seq ? "read" : Number(at?.got ?? 0) >= seq ? "delivered" : "sent",
    });
  });
}

/** The conversation itself; answers inside threads are read in the thread. */
export async function loadMessages(tx: Tx, conversationId: string, viewer: string, opts: { before?: number; after?: number; limit: number }): Promise<{ rows: MessageDto[]; hasMore: boolean }> {
  let q = messageQuery(tx).where("m.conversation_id", "=", conversationId).where("m.thread_id", "is", null);
  if (opts.after !== undefined) {
    const rows = await q.where("m.seq", ">", String(opts.after)).orderBy("m.seq", "asc").limit(opts.limit + 1).execute();
    return { rows: await dress(tx, rows.slice(0, opts.limit), viewer), hasMore: rows.length > opts.limit };
  }
  if (opts.before !== undefined) q = q.where("m.seq", "<", String(opts.before));
  const rows = await q.orderBy("m.seq", "desc").limit(opts.limit + 1).execute();
  return { rows: await dress(tx, rows.slice(0, opts.limit).reverse(), viewer), hasMore: rows.length > opts.limit };
}

export async function loadMessage(tx: Tx, id: string, viewer: string): Promise<MessageDto | null> {
  return (await dress(tx, await messageQuery(tx).where("m.id", "=", id).execute(), viewer))[0] ?? null;
}
export async function loadThread(tx: Tx, rootId: string, viewer: string): Promise<MessageDto[]> {
  return dress(tx, await messageQuery(tx).where("m.thread_id", "=", rootId).orderBy("m.seq").limit(500).execute(), viewer);
}
export async function loadPinned(tx: Tx, conversationId: string, viewer: string): Promise<MessageDto[]> {
  return dress(tx, await messageQuery(tx).where("m.conversation_id", "=", conversationId).where("m.pinned_at", "is not", null).where("m.deleted_at", "is", null).orderBy("m.pinned_at").limit(50).execute(), viewer);
}

/**
 * Post a message: store it, move the conversation to the top, mark it read
 * for the sender, and tell everyone in the conversation once committed.
 */
export async function postMessage(
  tx: Tx,
  m: {
    churchId: string;
    conversationId: string;
    senderId: string | null;
    kind: "text" | "file" | "call" | "system";
    body?: string | null;
    fileId?: string | null;
    callId?: string | null;
    data?: Record<string, unknown>;
    /** An answer in a thread: it neither moves the conversation up nor counts as unread. */
    threadId?: string | null;
  },
): Promise<{ id: string; seq: number }> {
  const row = await tx
    .insertInto("message")
    .values({
      church_id: m.churchId,
      conversation_id: m.conversationId,
      sender_id: m.senderId,
      kind: m.kind,
      body: m.body ?? null,
      file_id: m.fileId ?? null,
      call_id: m.callId ?? null,
      data: JSON.stringify(m.data ?? {}),
      thread_id: m.threadId ?? null,
    })
    .returning(["id", "seq"])
    .executeTakeFirstOrThrow();
  if (m.threadId) {
    await publish(tx, { churchId: m.churchId, conversationId: m.conversationId, event: { type: "message", conversationId: m.conversationId, seq: Number(row.seq), senderId: m.senderId, threadId: m.threadId } });
    await publish(tx, { churchId: m.churchId, conversationId: m.conversationId, event: { type: "message.changed", conversationId: m.conversationId, messageId: m.threadId } });
    return { id: row.id, seq: Number(row.seq) };
  }
  await tx.updateTable("conversation").set({ last_message_at: new Date() }).where("id", "=", m.conversationId).execute();
  if (m.senderId) {
    await tx
      .updateTable("conversation_member")
      .set({ last_read_seq: sql`greatest(last_read_seq, ${row.seq}::bigint)` as unknown as string, marked_unread: false })
      .where("conversation_id", "=", m.conversationId)
      .where("person_id", "=", m.senderId)
      .execute();
  }
  await publish(tx, { churchId: m.churchId, conversationId: m.conversationId, event: { type: "message", conversationId: m.conversationId, seq: Number(row.seq), senderId: m.senderId } });
  if (m.senderId && m.kind !== "system") {
    const text = m.kind === "file" ? (m.data?.voice ? "Voice note" : m.body || "Sent a file") : (m.body ?? "");
    await pushMessage(tx, { conversationId: m.conversationId, senderId: m.senderId, kind: m.kind, text });
  }
  return { id: row.id, seq: Number(row.seq) };
}

/** Archive or reopen a space and everything inside it. */
export async function setArchived(tx: Tx, id: string, on: boolean): Promise<void> {
  const at = on ? new Date() : null;
  await sql`
    with recursive inside as (select id from conversation where id = ${id} union all select c.id from conversation c join inside i on c.parent_id = i.id)
    update conversation set archived_at = ${at} where id in (select id from inside)`.execute(tx);
  if (!on) await tx.updateTable("conversation_member").set({ shelf: null }).where("conversation_id", "=", id).where("shelf", "=", "cleared").execute();
}

/** Short system note in a conversation, e.g. "Grace added Paul". */
export function systemMessage(tx: Tx, churchId: string, conversationId: string, body: string, data: Record<string, unknown> = {}) {
  return postMessage(tx, { churchId, conversationId, senderId: null, kind: "system", body, data });
}

export function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
}

export async function personName(tx: Tx, personId: string): Promise<string> {
  const p = await tx.selectFrom("person").select("full_name").where("id", "=", personId).executeTakeFirst();
  return p?.full_name ?? "Someone";
}

export async function activeCalls(tx: Tx, conversationIds: string[]): Promise<Map<string, ActiveCallDto>> {
  const out = new Map<string, ActiveCallDto>();
  if (conversationIds.length === 0) return out;
  const rows = await tx
    .selectFrom("call_session as c")
    .innerJoin("person as p", "p.id", "c.started_by")
    .select([
      "c.id",
      "c.conversation_id",
      "c.media",
      "c.started_by",
      "p.full_name",
      "c.started_at",
      (eb) =>
        eb
          .selectFrom("call_participant as cp")
          .select((e) => e.fn.countAll<string>().as("n"))
          .whereRef("cp.call_id", "=", "c.id")
          .where("cp.left_at", "is", null)
          .as("participants"),
    ])
    .where("c.conversation_id", "in", conversationIds)
    .where("c.ended_at", "is", null)
    .execute();
  for (const r of rows) {
    out.set(r.conversation_id, {
      id: r.id,
      media: r.media,
      startedBy: r.started_by,
      startedByName: r.full_name ?? "Someone",
      startedAt: r.started_at.toISOString(),
      participantCount: Number(r.participants ?? 0),
    });
  }
  return out;
}

export function preview(m: { kind: string; body: string | null; deleted_at: Date | null; file_name: string | null; call_media: string | null; data?: Record<string, any> | null }): string {
  if (m.deleted_at) return "Message deleted";
  if (m.kind === "file") return m.data?.voice ? "Voice note" : m.body || (m.file_name ?? "File");
  if (m.kind === "call") return m.call_media === "video" ? "Video call" : "Voice call";
  return (m.body ?? "").slice(0, 140);
}

/** Summaries of conversations for one person, newest activity first. */
export async function summaries(tx: Tx, personId: string, onlyIds?: string[]): Promise<ConversationSummaryDto[]> {
  let q = tx
    .selectFrom("conversation as c")
    .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "c.id").on("cm.person_id", "=", personId))
    // A channel's space, or a topic's channel and then its space.
    .leftJoin("conversation as p", "p.id", "c.parent_id")
    .leftJoin("conversation as g", "g.id", "p.parent_id")
    .leftJoin("conversation_photo as ph", (j) => j.on("ph.conversation_id", "=", sql`coalesce(g.id, p.id, c.id)`))
    .selectAll("c")
    .select([
      "cm.role",
      "cm.pinned_at",
      "cm.favourite",
      "cm.marked_unread",
      "cm.shelf",
      "cm.notify",
      sql<boolean>`(cm.notify = 'mute' or coalesce(cm.muted_until > now(), false))`.as("muted"),
      sql<string>`coalesce(g.id, p.id, c.id)`.as("root_id"),
      sql<string | null>`coalesce(g.name, p.name, c.name)`.as("root_name"),
      sql<ConversationRow["kind"]>`coalesce(g.kind, p.kind, c.kind)`.as("root_kind"),
      "ph.updated_at as photo_at",
    ])
    .orderBy("c.last_message_at", "desc");
  if (onlyIds) {
    if (onlyIds.length === 0) return [];
    q = q.where("c.id", "in", onlyIds);
  }
  const convs = await q.execute();
  if (convs.length === 0) return [];
  const ids = convs.map((c) => c.id);
  const named = convs.filter((c) => c.kind === "direct" || c.kind === "group").map((c) => c.id);

  const [unread, last, members, counts, calls] = await Promise.all([
    tx
      .selectFrom("message as m")
      .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "m.conversation_id").on("cm.person_id", "=", personId))
      .select(["m.conversation_id", (e) => e.fn.countAll<string>().as("n"), sql<boolean>`bool_or(m.data->'mentions' @> ${JSON.stringify([{ id: personId }])}::jsonb)`.as("named")])
      .where("m.conversation_id", "in", ids)
      .whereRef("m.seq", ">", "cm.last_read_seq")
      .where("m.deleted_at", "is", null)
      .where("m.thread_id", "is", null)
      .where((e) => e.or([e("m.sender_id", "is", null), e("m.sender_id", "!=", personId)]))
      .where("m.kind", "!=", "system")
      .groupBy("m.conversation_id")
      .execute(),
    tx
      .selectFrom("message as m")
      .leftJoin("person as s", "s.id", "m.sender_id")
      .leftJoin("shared_file as f", "f.id", "m.file_id")
      .leftJoin("call_session as cs", "cs.id", "m.call_id")
      .distinctOn("m.conversation_id")
      .select(["m.conversation_id", "m.kind", "m.body", "m.data", "m.deleted_at", "m.created_at", "m.sender_id", "s.full_name as sender_name", "f.name as file_name", "cs.media as call_media"])
      .where("m.conversation_id", "in", ids)
      .where("m.thread_id", "is", null)
      .orderBy("m.conversation_id")
      .orderBy("m.seq", "desc")
      .execute(),
    named.length
      ? tx
          .selectFrom("conversation_member as cm")
          .innerJoin("person as p", "p.id", "cm.person_id")
          .select(["cm.conversation_id", "cm.person_id", "p.full_name"])
          .where("cm.conversation_id", "in", named)
          .where("cm.person_id", "!=", personId)
          .orderBy("p.full_name")
          .execute()
      : [],
    tx
      .selectFrom("conversation_member")
      .select(["conversation_id", (e) => e.fn.countAll<string>().as("n")])
      .where("conversation_id", "in", ids)
      .groupBy("conversation_id")
      .execute(),
    activeCalls(tx, ids),
  ]);

  return convs.map((c) => {
    const others = members.filter((m) => m.conversation_id === c.id);
    const other = c.kind === "direct" ? others[0] : undefined;
    const lm = last.find((l) => l.conversation_id === c.id);
    const un = unread.find((u) => u.conversation_id === c.id);
    const space = isSpaceKind(c.root_kind) ? c.root_kind : null;
    return {
      id: c.id,
      kind: c.kind,
      title: c.name ?? groupTitle(others.map((o) => o.full_name ?? "Member"), c.kind === "direct"),
      otherPersonId: other?.person_id ?? null,
      description: c.description,
      memberCount: Number(counts.find((n) => n.conversation_id === c.id)?.n ?? 0),
      myRole: c.role,
      unread: Number(un?.n ?? 0) || (c.marked_unread ? 1 : 0),
      mentioned: un?.named ?? false,
      lastMessage: lm ? { preview: preview(lm), senderName: lm.kind === "system" ? null : lm.sender_id === personId ? "You" : lm.sender_name, at: lm.created_at.toISOString() } : null,
      lastMessageAt: c.last_message_at.toISOString(),
      archived: !!c.archived_at,
      activeCall: calls.get(c.id) ?? null,
      parentId: c.parent_id,
      spaceId: space ? c.root_id : null,
      spaceName: space ? c.root_name : null,
      spaceKind: space,
      photoVersion: c.photo_at ? c.photo_at.getTime().toString(36) : null,
      purpose: c.purpose,
      emoji: c.emoji,
      topicsOn: c.topics_on,
      everyone: c.everyone,
      open: c.open,
      pinned: !!c.pinned_at,
      favourite: c.favourite,
      muted: c.muted,
      notify: c.notify,
      shelf: c.shelf,
    };
  });
}

/** Everything the conversation screen needs about one conversation. */
export async function detail(tx: Tx, place: Place, personId: string, isAdmin: boolean): Promise<ConversationDetailDto> {
  const { conv, member, root } = place;
  const people = await tx
    .selectFrom("conversation_member as cm")
    .innerJoin("person as p", "p.id", "cm.person_id")
    .leftJoin("membership as ms", (j) => j.onRef("ms.person_id", "=", "cm.person_id").on("ms.status", "=", "approved"))
    .select(["cm.person_id", "cm.role", "p.full_name", "ms.department", "ms.id as membership_id"])
    .where("cm.conversation_id", "=", conv.id)
    .orderBy("cm.role")
    .orderBy("p.full_name")
    .execute();

  let base: ConversationSummaryDto;
  if (member) {
    base = (await summaries(tx, personId, [conv.id]))[0]!;
  } else {
    // Someone managing a space they are not in.
    const [calls, photo] = await Promise.all([activeCalls(tx, [conv.id]), tx.selectFrom("conversation_photo").select("updated_at").where("conversation_id", "=", root.id).executeTakeFirst()]);
    base = {
      id: conv.id,
      kind: conv.kind,
      title: conv.name ?? "Cell",
      otherPersonId: null,
      description: conv.description,
      memberCount: people.length,
      myRole: "member",
      unread: 0,
      mentioned: false,
      lastMessage: null,
      lastMessageAt: conv.last_message_at.toISOString(),
      archived: !!conv.archived_at,
      activeCall: calls.get(conv.id) ?? null,
      parentId: conv.parent_id,
      spaceId: root.id,
      spaceName: root.name,
      spaceKind: isSpaceKind(root.kind) ? root.kind : null,
      photoVersion: photo ? photo.updated_at.getTime().toString(36) : null,
      purpose: conv.purpose,
      emoji: conv.emoji,
      topicsOn: conv.topics_on,
      everyone: conv.everyone,
      open: conv.open,
      pinned: false,
      favourite: false,
      muted: false,
      notify: "all",
      shelf: null,
    };
  }
  const other = conv.kind === "direct" ? people.find((p) => p.person_id !== personId) : undefined;
  const blocks = other ? await blockState(personId, other.person_id) : { byMe: false, byThem: false };
  const gone = conv.kind === "direct" && !other?.membership_id;
  const gate = blocks.byMe
    ? "You blocked this person. Unblock them from their profile to send messages."
    : blocks.byThem
      ? "You cannot message this person."
      : gone
        ? "This person is no longer a member of your organization."
        : !member
          ? `You are not in this ${nounOf(conv.kind)}. Join it to write here.`
          : gateOf(place);
  const threadGate = blocks.byMe || blocks.byThem || gone || !member ? gate : gateOf(place, true);
  return {
    ...base,
    members: people.map((p) => ({ personId: p.person_id, fullName: p.full_name ?? "Member", role: p.role, department: p.department ?? null })),
    canManage: place.manages,
    canPin: place.manages || conv.kind === "direct" || conv.kind === "group",
    canStartCall: !!member && !conv.archived_at && !blocks.byMe && !blocks.byThem && (await isCallLeader(tx, conv, member, personId, isAdmin)),
    readOnly: gate !== null,
    gate,
    threadGate,
    threads: root.threads_on,
    reactions: root.reactions_on,
    blockedByMe: blocks.byMe,
    blocked: blocks.byMe || blocks.byThem,
  };
}

export type { FileDto };
