// Push notifications to phones and browsers (Web Push with VAPID keys).
//
// Changes queue a push with queuePush() inside their own transaction; the
// sender loop (startPushWorker) delivers the queue every two seconds. Pushes
// are best effort: one attempt per device, and a device the push service says
// is gone (404 or 410) is forgotten. The queue keeps rows only for people with
// a live subscription (see queue_push in migration 0030).
import { sql, type Kysely } from "kysely";
import webpush from "web-push";
import { chatPrefs, firstNameOf, type PushPayload } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";

export const pushEnabled = () => !!(config.push.publicKey && config.push.privateKey);

/** Queue one push for each of these people who has a live subscription. Call inside the transaction that made the change. */
export async function queuePush(db: Kysely<DB>, personIds: string[], payload: PushPayload, urgent = false): Promise<void> {
  const ids = [...new Set(personIds)];
  if (!pushEnabled() || ids.length === 0) return;
  await sql`select queue_push(${ids}::uuid[], ${JSON.stringify(payload)}::jsonb, ${urgent})`.execute(db);
}

// ---- Sending ----

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushSendOptions {
  /** Seconds the push service keeps it while the device is offline. */
  ttl: number;
  urgency: "normal" | "high";
  /** Replaces an undelivered push with the same topic (at most 32 URL-safe characters). */
  topic?: string;
}
/** Throws an error with `statusCode` when the push service refuses. */
export interface PushSender {
  send(target: PushTarget, payload: string, opts: PushSendOptions): Promise<void>;
}

class WebPushSender implements PushSender {
  async send(t: PushTarget, payload: string, opts: PushSendOptions) {
    await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, payload, {
      TTL: opts.ttl,
      urgency: opts.urgency,
      topic: opts.topic,
      timeout: 10_000,
      vapidDetails: { subject: config.push.subject, publicKey: config.push.publicKey, privateKey: config.push.privateKey },
    });
  }
}

let sender: PushSender = new WebPushSender();
export const getPushSender = () => sender;
/** Tests swap in a fake. */
export function setPushSender(s: PushSender): void {
  sender = s;
}

/** A device that has failed this many times in a row is forgotten. */
const MAX_FAILURES = 5;
const DAY = 86_400;

/** Send what is queued. Safe on several API servers: each row is claimed once. */
export async function deliverPushes(limit = 200): Promise<{ sent: number; failed: number; removed: number }> {
  const out = { sent: 0, failed: 0, removed: 0 };
  // Claim first, send after: no transaction is held open while push services answer.
  const due = await sql<{ id: string; person_id: string; payload: PushPayload; urgent: boolean }>`
    update push_outbox set sent_at = now()
    where id in (select id from push_outbox where sent_at is null order by id limit ${limit} for update skip locked)
    returning id, person_id, payload, urgent`.execute(ownerDb);
  if (due.rows.length === 0) return out;

  const subs = await ownerDb
    .selectFrom("push_subscription as s")
    .innerJoin("session as se", "se.id", "s.session_id")
    .select(["s.id", "s.person_id", "s.endpoint", "s.p256dh", "s.auth"])
    .where("s.person_id", "in", [...new Set(due.rows.map((r) => r.person_id))])
    .where("se.revoked_at", "is", null)
    .where("se.expires_at", ">", new Date())
    .execute();

  for (const row of due.rows) {
    const p = row.payload;
    const opts: PushSendOptions = row.urgent
      ? { ttl: p.kind === "call" ? 60 : DAY, urgency: "high", topic: topicOf(p.tag) }
      : { ttl: 7 * DAY, urgency: "normal" };
    const body = JSON.stringify(p);
    for (const s of subs.filter((x) => x.person_id === row.person_id)) {
      try {
        await sender.send(s, body, opts);
        await ownerDb.updateTable("push_subscription").set({ last_ok_at: new Date(), failures: 0 }).where("id", "=", s.id).execute();
        out.sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // The person turned notifications off, or the browser dropped the subscription.
          await ownerDb.deleteFrom("push_subscription").where("id", "=", s.id).execute();
          out.removed += 1;
          continue;
        }
        out.failed += 1;
        const r = await ownerDb.updateTable("push_subscription").set({ failures: sql`failures + 1` }).where("id", "=", s.id).returning("failures").executeTakeFirst();
        if (r && r.failures >= MAX_FAILURES) {
          await ownerDb.deleteFrom("push_subscription").where("id", "=", s.id).execute();
          out.removed += 1;
        }
        console.error(`[push] send failed (${status ?? "no status"}):`, err instanceof Error ? err.message : err);
      }
    }
  }
  return out;
}

/** Push topics are at most 32 URL-safe characters: a conversation id without dashes fits. */
function topicOf(tag: string): string | undefined {
  const t = tag.replace(/[^A-Za-z0-9_-]/g, "");
  return t ? t.slice(-32) : undefined;
}

export function startPushWorker(intervalMs = 2_000): () => Promise<void> {
  if (!pushEnabled()) return async () => {};
  let running: Promise<unknown> | null = null;
  let lastCleanup = 0;
  const tick = () => {
    if (running) return; // never overlap
    running = (async () => {
      await deliverPushes();
      // Sent rows are only a record; keep two days of them.
      if (Date.now() - lastCleanup > 3_600_000) {
        lastCleanup = Date.now();
        await ownerDb.deleteFrom("push_outbox").where("sent_at", "<", new Date(Date.now() - 2 * DAY * 1000)).execute();
      }
    })()
      .catch((err) => console.error("[push] delivery error:", err instanceof Error ? err.message : err))
      .finally(() => (running = null));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

// ---- New messages ----

/**
 * Push a new message to the other people in the conversation, following the
 * same rules as the sound in the app: nothing for a muted conversation or one
 * set to mentions only (mentions arrive as their own notification), nothing
 * for direct messages when "Direct messages" is off, and quiet hours shown
 * silently by the device.
 */
export async function pushMessage(
  db: Kysely<DB>,
  m: { conversationId: string; senderId: string; kind: "text" | "file" | "call"; text: string },
): Promise<void> {
  if (!pushEnabled()) return;
  const conv = await db.selectFrom("conversation").select(["id", "kind", "name", "parent_id"]).where("id", "=", m.conversationId).executeTakeFirst();
  if (!conv) return;
  const people = await db
    .selectFrom("conversation_member as cm")
    .innerJoin("person as p", "p.id", "cm.person_id")
    .select(["cm.person_id", "cm.notify", "p.chat_prefs", sql<boolean>`coalesce(cm.muted_until > now(), false)`.as("muted")])
    .where("cm.conversation_id", "=", m.conversationId)
    .where("cm.person_id", "!=", m.senderId)
    .execute();
  const direct = conv.kind === "direct";
  const loud: string[] = [];
  const quiet: string[] = [];
  for (const p of people) {
    if (p.muted || p.notify !== "all") continue;
    const prefs = chatPrefs(p.chat_prefs);
    if (direct && !prefs.direct) continue;
    (prefs.quiet ? quiet : loud).push(p.person_id);
  }
  if (loud.length + quiet.length === 0) return;

  const from = (await db.selectFrom("person").select("full_name").where("id", "=", m.senderId).executeTakeFirst())?.full_name ?? "Someone";
  const who = firstNameOf(from);
  let where = conv.name;
  if (!direct && conv.parent_id) {
    // A channel or topic: name it with its space, as the app does.
    const parent = await db.selectFrom("conversation").select(["name", "parent_id"]).where("id", "=", conv.parent_id).executeTakeFirst();
    const root = parent?.parent_id ? await db.selectFrom("conversation").select("name").where("id", "=", parent.parent_id).executeTakeFirst() : parent;
    where = conv.kind === "channel" ? `${root?.name ?? ""} #${conv.name}` : `${root?.name ?? ""}: ${conv.name}`;
  }
  const text = m.kind === "call" ? (direct ? "Calling you" : `${who} started a call`) : direct ? m.text : `${who}: ${m.text}`;
  const payload: PushPayload = {
    title: direct ? from : (where ?? `${who} in a group`),
    body: text.length > 160 ? `${text.slice(0, 157)}…` : text,
    url: `/messages/${conv.id}`,
    tag: conv.id.replace(/-/g, ""),
    kind: m.kind === "call" ? "call" : "message",
  };
  await queuePush(db, loud, payload, true);
  await queuePush(db, quiet, { ...payload, quiet: true }, true);
}
