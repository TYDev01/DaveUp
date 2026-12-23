// Care and community: Activity (the one list of notifications).
//
// Activity reads the person's own notification queue (the same events that
// email them), so it shows names and links only: never scores, answers or
// reflections. Celebrations are in celebrations.ts.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import type { ActivityDto, ActivityItemDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { requireAuth } from "../lib/context";
import { parse } from "../lib/errors";
import { contentFor } from "../lib/notify";

const ACTIVITY_DAYS = 90;
const ACTIVITY_MAX = 80;
const DAY = 86_400_000;

function groupOf(kind: string): ActivityItemDto["group"] {
  if (/^(relationship\.(requested|invited|suggested)|admin\.|together\.(task|edit_request)$|space\.request|event\.(invited|request)$)/.test(kind)) return "requests";
  if (/^(relationship|growth|plan|meeting|check|discipler|course|certificate)\./.test(kind)) return "growth";
  if (/^(member|church|cell|billing|event|leader)\./.test(kind)) return "organization";
  return "other";
}

function sourceOf(kind: string): ActivityItemDto["source"] {
  if (/^(space|cell)\./.test(kind)) return "spaces";
  if (/^(together|event)\./.test(kind)) return "journal";
  if (/^(course|certificate|admin\.course)/.test(kind)) return "resources";
  if (/^(relationship|growth|plan|meeting|check|discipler)\./.test(kind)) return "growth";
  return "organization";
}

/** The next date a day-and-month falls on, from today (29 February moves to 28 in other years). */
export function nextOccurrence(month: number, day: number, today: Date): { on: Date; days: number } {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const at = (y: number) => {
    const last = new Date(Date.UTC(y, month, 0)).getUTCDate();
    return Date.UTC(y, month - 1, Math.min(day, last));
  };
  let t = at(today.getUTCFullYear());
  if (t < start) t = at(today.getUTCFullYear() + 1);
  return { on: new Date(t), days: Math.round((t - start) / DAY) };
}

export async function careRoutes(app: FastifyInstance) {
  /** What happened that concerns you, newest first. */
  app.get("/activity", async (req): Promise<ActivityDto> => {
    const { personId } = requireAuth(req);
    const me = await ownerDb.selectFrom("person").select(["full_name", "activity_seen_at"]).where("id", "=", personId).executeTakeFirstOrThrow();
    const rows = await ownerDb
      .selectFrom("notification")
      .select(["id", "kind", "data", "created_at", "read_at"])
      .where("person_id", "=", personId)
      .where("created_at", ">", new Date(Date.now() - ACTIVITY_DAYS * DAY))
      .orderBy("created_at", "desc")
      .limit(ACTIVITY_MAX)
      .execute();
    const seen = me.activity_seen_at?.getTime() ?? 0;
    const items: ActivityItemDto[] = [];
    const asked = rows.filter((r) => r.kind === "space.request").map((r) => r.data as { conversationId: string; personId: string });
    const waiting = asked.length
      ? await ownerDb.selectFrom("space_request").select(["conversation_id", "person_id"]).where("status", "=", "waiting").where("conversation_id", "in", asked.map((a) => a.conversationId)).execute()
      : [];
    const openRequest = (d: { conversationId: string; personId: string }) =>
      waiting.some((w) => w.conversation_id === d.conversationId && w.person_id === d.personId) ? { spaceId: d.conversationId, personId: d.personId } : null;
    for (const r of rows) {
      const c = contentFor(r.kind, (r.data ?? {}) as Record<string, unknown>, me.full_name);
      if (!c) continue;
      // The first line of an email is the greeting; the second says what happened.
      const text = c.lines.find((l, i) => i > 0 || !/^Hi\b/.test(l)) ?? null;
      items.push({
        id: r.id,
        kind: r.kind,
        group: groupOf(r.kind),
        source: sourceOf(r.kind),
        byName: (r.data?.byName as string | undefined) ?? null,
        request: r.kind === "space.request" ? openRequest(r.data as { conversationId: string; personId: string }) : null,
        title: c.title,
        text,
        href: c.cta?.path ?? null,
        createdAt: r.created_at.toISOString(),
        unread: !r.read_at && r.created_at.getTime() > seen,
      });
    }
    return { items, unread: items.filter((i) => i.unread).length };
  });

  /** Just the count, for the dot on the bell. */
  app.get("/activity/unread", async (req): Promise<{ unread: number }> => {
    const { personId } = requireAuth(req);
    const row = await ownerDb
      .selectFrom("notification as n")
      .innerJoin("person as p", "p.id", "n.person_id")
      .select(sql<number>`count(*)::int`.as("n"))
      .where("n.person_id", "=", personId)
      .where("n.read_at", "is", null)
      .where("n.created_at", ">", new Date(Date.now() - ACTIVITY_DAYS * DAY))
      .where(sql<boolean>`n.created_at > coalesce(p.activity_seen_at, 'epoch'::timestamptz)`)
      .executeTakeFirstOrThrow();
    return { unread: Math.min(row.n, ACTIVITY_MAX) };
  });

  app.post("/activity/seen", async (req) => {
    const { personId } = requireAuth(req);
    await ownerDb.updateTable("person").set({ activity_seen_at: new Date() }).where("id", "=", personId).execute();
    return { unread: 0 };
  });

  /** Opened one of them. */
  app.post("/activity/:id/read", async (req) => {
    const { personId } = requireAuth(req);
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await ownerDb.updateTable("notification").set({ read_at: new Date() }).where("id", "=", id).where("person_id", "=", personId).where("read_at", "is", null).execute();
    return { ok: true };
  });
}
