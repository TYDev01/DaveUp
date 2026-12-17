// What people do with a message: react, answer in a thread, pin, save,
// forward, see who has it, share a card, and search everything they can read.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { chatPrefs, ForwardSchema, JOURNAL_KIND_LABEL, ReactSchema, ShareCardSchema, type MessageDetailsDto, type MessageDto, type SavedMessageDto, type SpaceSearchDto } from "@daveup/shared";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { fileUrl, loadMessage, loadPinned, loadThread, postMessage, preview, requireConversationMember, requireNotBlocked, requirePostable, titleOf } from "../lib/chat";
import { requireMember } from "../lib/context";
import { badRequest, forbidden, notFound, parse } from "../lib/errors";
import { publish } from "../lib/realtime";
import { requireThread, tellThread } from "../lib/send";

const IdParam = z.object({ id: z.string().uuid() });
const SearchQuery = z.object({ q: z.string().trim().min(1).max(80) });
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;

/** A live message in a conversation the person is in. */
async function messageFor(tx: Tx, id: string, personId: string, isAdmin: boolean) {
  const m = await tx.selectFrom("message").selectAll().where("id", "=", id).executeTakeFirst();
  if (!m || m.deleted_at || m.kind === "system") throw notFound("Message not found");
  return { m, place: await requireConversationMember(tx, m.conversation_id, personId, isAdmin) };
}

export async function messageRoutes(app: FastifyInstance) {
  app.put("/messages/:id/reactions", async (req): Promise<MessageDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { emoji } = parse(ReactSchema, req.body);
    const churchId = ctx.membership.churchId;
    return withTenant(churchId, async (tx) => {
      const { m, place } = await messageFor(tx, id, ctx.personId, ctx.membership.isAdmin);
      if (!place.root.reactions_on) throw forbidden("Reactions are turned off in this space");
      if (place.conv.archived_at) throw forbidden("This space is archived");
      await requireNotBlocked(tx, place.conv, ctx.personId);
      const off = await tx.deleteFrom("message_reaction").where("message_id", "=", id).where("person_id", "=", ctx.personId).where("emoji", "=", emoji).returning("emoji").executeTakeFirst();
      if (!off) await tx.insertInto("message_reaction").values({ message_id: id, church_id: churchId, person_id: ctx.personId, emoji }).onConflict((c) => c.doNothing()).execute();
      await publish(tx, { churchId, conversationId: m.conversation_id, event: { type: "message.changed", conversationId: m.conversation_id, messageId: id } });
      return (await loadMessage(tx, id, ctx.personId))!;
    });
  });

  /** Pin for everyone, or take the pin off. */
  app.post("/messages/:id/pin", async (req): Promise<MessageDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const churchId = ctx.membership.churchId;
    return withTenant(churchId, async (tx) => {
      const { m, place } = await messageFor(tx, id, ctx.personId, ctx.membership.isAdmin);
      if (!place.manages && place.conv.kind !== "direct" && place.conv.kind !== "group") throw forbidden("Only leaders can pin messages here");
      if (m.thread_id) throw badRequest("IN_THREAD", "Answers inside a thread cannot be pinned");
      await tx.updateTable("message").set(m.pinned_at ? { pinned_at: null, pinned_by: null } : { pinned_at: new Date(), pinned_by: ctx.personId }).where("id", "=", id).execute();
      await publish(tx, { churchId, conversationId: m.conversation_id, event: { type: "message.changed", conversationId: m.conversation_id, messageId: id } });
      return (await loadMessage(tx, id, ctx.personId))!;
    });
  });

  app.get("/conversations/:id/pins", async (req): Promise<MessageDto[]> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      await requireConversationMember(tx, id, ctx.personId);
      return loadPinned(tx, id, ctx.personId);
    });
  });

  /** Keep a message in Favourites, or take it out. Only you can see them. */
  app.post("/messages/:id/save", async (req): Promise<{ saved: boolean }> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      await messageFor(tx, id, ctx.personId, ctx.membership.isAdmin);
      const off = await tx.deleteFrom("message_saved").where("message_id", "=", id).where("person_id", "=", ctx.personId).returning("message_id").executeTakeFirst();
      if (!off) await tx.insertInto("message_saved").values({ message_id: id, church_id: ctx.membership.churchId, person_id: ctx.personId }).onConflict((c) => c.doNothing()).execute();
      return { saved: !off };
    });
  });

  app.get("/messages/saved", async (req): Promise<SavedMessageDto[]> => {
    const ctx = await requireMember(req);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const rows = await tx
        .selectFrom("message_saved as s")
        .innerJoin("message as m", "m.id", "s.message_id")
        // Only while you are still in the conversation.
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "m.conversation_id").on("cm.person_id", "=", ctx.personId))
        .leftJoin("person as p", "p.id", "m.sender_id")
        .leftJoin("shared_file as f", "f.id", "m.file_id")
        .select(["m.id", "m.conversation_id", "m.thread_id", "m.sender_id", "m.kind", "m.body", "m.data", "m.deleted_at", "m.created_at", "p.full_name", "f.name as file_name"])
        .where("s.person_id", "=", ctx.personId)
        .where("m.deleted_at", "is", null)
        .orderBy("s.created_at", "desc")
        .limit(200)
        .execute();
      const titles = await titlesOf(tx, rows.map((r) => r.conversation_id), ctx.personId);
      return rows.map((r) => ({ id: r.thread_id ?? r.id, conversationId: r.conversation_id, title: titles.get(r.conversation_id)!, senderId: r.sender_id, senderName: r.full_name ?? "Former member", text: preview({ ...r, call_media: null }), at: r.created_at.toISOString() }));
    });
  });

  /** One message, its answers, and where it is. */
  app.get("/messages/:id/thread", async (req): Promise<{ message: MessageDto; replies: MessageDto[] }> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const m = await tx.selectFrom("message").select(["conversation_id", "thread_id"]).where("id", "=", id).executeTakeFirst();
      if (!m || m.thread_id) throw notFound("This message may have been deleted");
      await requireConversationMember(tx, m.conversation_id, ctx.personId);
      return { message: (await loadMessage(tx, id, ctx.personId))!, replies: await loadThread(tx, id, ctx.personId) };
    });
  });

  /** Who has read a message you sent, who has it, and who does not yet; and who reacted. */
  app.get("/messages/:id/details", async (req): Promise<MessageDetailsDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const { m } = await messageFor(tx, id, ctx.personId, ctx.membership.isAdmin);
      const reactions = (
        await tx.selectFrom("message_reaction as r").innerJoin("person as p", "p.id", "r.person_id").select(["r.emoji", "p.id", "p.full_name"]).where("r.message_id", "=", id).orderBy("r.created_at").execute()
      ).map((r) => ({ emoji: r.emoji, personId: r.id, fullName: r.full_name ?? "Member" }));
      const out: MessageDetailsDto = { read: [], delivered: [], waiting: [], reactions };
      if (m.sender_id !== ctx.personId) return out;
      const seq = Number(m.seq);
      const people = await tx
        .selectFrom("conversation_member as cm")
        .innerJoin("person as p", "p.id", "cm.person_id")
        .select(["p.id", "p.full_name", "p.chat_prefs", "cm.last_read_seq", "cm.delivered_seq"])
        .where("cm.conversation_id", "=", m.conversation_id)
        .orderBy("p.full_name")
        .execute();
      const mine = chatPrefs(people.find((p) => p.id === ctx.personId)?.chat_prefs).receipts;
      if (!mine) out.read = null;
      for (const p of people) {
        if (p.id === ctx.personId) continue;
        const ref = { personId: p.id, fullName: p.full_name ?? "Member" };
        const read = Number(p.last_read_seq) >= seq;
        if (read && mine && chatPrefs(p.chat_prefs).receipts) out.read!.push(ref);
        else if (read || Number(p.delivered_seq) >= seq) out.delivered.push(ref);
        else out.waiting.push(ref);
      }
      return out;
    });
  });

  /** Send a copy to another conversation you are in. */
  app.post("/messages/:id/forward", async (req): Promise<{ ok: true }> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const { conversationId } = parse(ForwardSchema, req.body);
    await withTenant(ctx.membership.churchId, async (tx) => {
      const { m } = await messageFor(tx, id, ctx.personId, ctx.membership.isAdmin);
      if (m.kind === "call" || m.data?.card?.type === "question" || m.data?.card?.type === "agenda") throw badRequest("CANNOT_FORWARD", "This cannot be forwarded");
      const to = await requireConversationMember(tx, conversationId, ctx.personId, ctx.membership.isAdmin);
      requirePostable(to);
      await requireNotBlocked(tx, to.conv, ctx.personId);
      const { card, voice } = (m.data ?? {}) as { card?: unknown; voice?: number };
      await postMessage(tx, { churchId: ctx.membership.churchId, conversationId, senderId: ctx.personId, kind: m.kind as "text" | "file", body: m.body, fileId: m.file_id, data: { forwarded: true, ...(card ? { card } : {}), ...(voice ? { voice } : {}) } });
    });
    return { ok: true };
  });

  /** Share a copy of one of your Journal entries, or a link to something in Resources. */
  app.post("/conversations/:id/cards", async (req, reply): Promise<MessageDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(ShareCardSchema, req.body);
    let card: Record<string, string>;
    if (b.type === "entry") {
      const e = await ownerDb.selectFrom("journal_entry").select(["kind", "title", "body"]).where("id", "=", b.entryId).where("person_id", "=", ctx.personId).where("deleted_at", "is", null).executeTakeFirst();
      if (!e) throw notFound("Entry not found");
      const label = JOURNAL_KIND_LABEL[e.kind as keyof typeof JOURNAL_KIND_LABEL] ?? "Entry";
      card = { type: "entry", title: e.title || e.body.split("\n")[0]!.slice(0, 80) || label, sub: label, body: e.body };
    } else card = { type: "resource", title: b.title, sub: b.sub, href: b.href };
    const out = await withTenant(ctx.membership.churchId, async (tx) => {
      const place = await requireConversationMember(tx, id, ctx.personId, ctx.membership.isAdmin);
      requirePostable(place, !!b.threadId);
      await requireNotBlocked(tx, place.conv, ctx.personId);
      if (b.threadId) await requireThread(tx, id, b.threadId);
      const m = await postMessage(tx, { churchId: ctx.membership.churchId, conversationId: id, senderId: ctx.personId, kind: "text", body: card.title!, threadId: b.threadId, data: { card } });
      if (b.threadId) await tellThread(tx, place, ctx.personId, b.threadId);
      return (await loadMessage(tx, m.id, ctx.personId))!;
    });
    reply.code(201);
    return out;
  });

  /** Messages and files in your own conversations. People and spaces are searched in the app. */
  app.get("/spaces/search", async (req): Promise<SpaceSearchDto> => {
    const ctx = await requireMember(req);
    const { q } = parse(SearchQuery, req.query);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const messages = await tx
        .selectFrom("message as m")
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "m.conversation_id").on("cm.person_id", "=", ctx.personId))
        .innerJoin("conversation as c", "c.id", "m.conversation_id")
        .leftJoin("person as p", "p.id", "m.sender_id")
        .select(["m.id", "m.thread_id", "m.conversation_id", "c.kind", "m.body", "m.created_at", "p.full_name"])
        .where("m.kind", "=", "text")
        .where("m.deleted_at", "is", null)
        .where("m.body", "ilike", like(q))
        .orderBy("m.seq", "desc")
        .limit(30)
        .execute();
      const files = await tx
        .selectFrom("shared_file as f")
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "f.conversation_id").on("cm.person_id", "=", ctx.personId))
        .innerJoin("person as p", "p.id", "f.uploader_id")
        .select(["f.id", "f.conversation_id", "f.name", "f.mime", "f.size_bytes", "p.full_name"])
        .where("f.status", "=", "ready")
        .where("f.name", "ilike", like(q))
        .where(sql<boolean>`f.mime not like 'audio/webm%'`)
        .orderBy("f.created_at", "desc")
        .limit(30)
        .execute();
      const titles = await titlesOf(tx, messages.map((m) => m.conversation_id), ctx.personId);
      return {
        messages: messages.map((m) => ({ id: m.thread_id ?? m.id, conversationId: m.conversation_id, title: titles.get(m.conversation_id)!, kind: m.kind, senderName: m.full_name ?? "Former member", body: m.body ?? "", at: m.created_at.toISOString() })),
        files: files.map((f) => ({ id: f.id, conversationId: f.conversation_id, name: f.name, mime: f.mime, size: Number(f.size_bytes), uploaderName: f.full_name ?? "Member", url: fileUrl(f.id) })),
      };
    });
  });
}

async function titlesOf(tx: Tx, ids: string[], personId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  for (const c of await tx.selectFrom("conversation").selectAll().where("id", "in", unique).execute()) out.set(c.id, await titleOf(tx, c, personId));
  return out;
}
