// Care and community (V3 Tools): Activity and Celebrations.
//
// Activity reads the person's own notification queue (the same events that
// email them), so it shows names and links only: never scores, answers or
// reflections. Celebrations lists birthdays that members of your current
// organization chose to share, day and month only.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { CELEBRATION_DAYS, type ActivityDto, type ActivityItemDto, type CelebrationDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { requireAuth, requireMember } from "../lib/context";
import { contentFor } from "../lib/notify";

const ACTIVITY_DAYS = 90;
const ACTIVITY_MAX = 80;
const DAY = 86_400_000;

function groupOf(kind: string): ActivityItemDto["group"] {
  if (/^(relationship\.(requested|invited|suggested)|admin\.|together\.(task|edit_request)$|event\.(invited|request)$)/.test(kind)) return "requests";
  if (/^(relationship|plan|meeting|check|discipler|course|certificate)\./.test(kind)) return "growth";
  if (/^(member|church|cell|billing|event)\./.test(kind)) return "organization";
  return "other";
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
      .select(["id", "kind", "data", "created_at"])
      .where("person_id", "=", personId)
      .where("created_at", ">", new Date(Date.now() - ACTIVITY_DAYS * DAY))
      .orderBy("created_at", "desc")
      .limit(ACTIVITY_MAX)
      .execute();
    const seen = me.activity_seen_at?.getTime() ?? 0;
    const items: ActivityItemDto[] = [];
    for (const r of rows) {
      const c = contentFor(r.kind, (r.data ?? {}) as Record<string, unknown>, me.full_name);
      if (!c) continue;
      // The first line of an email is the greeting; the second says what happened.
      const text = c.lines.find((l, i) => i > 0 || !/^Hi\b/.test(l)) ?? null;
      items.push({
        id: r.id,
        kind: r.kind,
        group: groupOf(r.kind),
        title: c.title,
        text,
        href: c.cta?.path ?? null,
        createdAt: r.created_at.toISOString(),
        unread: r.created_at.getTime() > seen,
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

  /** Birthdays coming up in your current organization, soonest first. */
  app.get("/celebrations", async (req): Promise<CelebrationDto[]> => {
    const ctx = await requireMember(req);
    const rows = await ownerDb
      .selectFrom("membership as m")
      .innerJoin("person as p", "p.id", "m.person_id")
      .select(["p.id", "p.full_name", "p.preferred_name", "p.title", "p.birth_month", "p.birth_day"])
      .where("m.church_id", "=", ctx.membership.churchId)
      .where("m.status", "=", "approved")
      .where("p.birth_month", "is not", null)
      .where("p.birth_day", "is not", null)
      .where("p.birthday_visible", "=", true)
      // Blocks hide people both ways.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("person_block as b")
              .select("b.blocker_id")
              .where((w) => w.or([w.and([w("b.blocker_id", "=", ctx.personId), w("b.blocked_id", "=", w.ref("p.id"))]), w.and([w("b.blocked_id", "=", ctx.personId), w("b.blocker_id", "=", w.ref("p.id"))])])),
          ),
        ),
      )
      .execute();
    const today = new Date();
    return rows
      .map((r) => {
        const n = nextOccurrence(r.birth_month!, r.birth_day!, today);
        return {
          personId: r.id,
          fullName: r.full_name ?? "Member",
          preferredName: r.preferred_name,
          title: r.title,
          kind: "birthday" as const,
          month: r.birth_month!,
          day: r.birth_day!,
          daysUntil: n.days,
          on: n.on.toISOString().slice(0, 10),
          isMe: r.id === ctx.personId,
        };
      })
      .filter((c) => c.daysUntil <= CELEBRATION_DAYS)
      .sort((a, b) => a.daysUntil - b.daysUntil || a.fullName.localeCompare(b.fullName));
  });
}
