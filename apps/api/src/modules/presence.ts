// How Spaces behaves for one person: sounds, what notifies them, quiet hours,
// and whether others see that they are online or have read a message.
import type { FastifyInstance } from "fastify";
import { chatPrefs, ChatPrefsPatchSchema, type ChatPrefs, type OnlineDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { requireAuth, requireMember } from "../lib/context";
import { parse } from "../lib/errors";

/** Connections report every 30 seconds; after this long without one, someone has gone. */
const STALE = 90_000;

export async function presenceRoutes(app: FastifyInstance) {
  app.get("/me/chat-prefs", async (req): Promise<ChatPrefs> => {
    const { personId } = requireAuth(req);
    return chatPrefs((await ownerDb.selectFrom("person").select("chat_prefs").where("id", "=", personId).executeTakeFirstOrThrow()).chat_prefs);
  });

  app.patch("/me/chat-prefs", async (req): Promise<ChatPrefs> => {
    const { personId } = requireAuth(req);
    const body = parse(ChatPrefsPatchSchema, req.body);
    const now = await ownerDb.selectFrom("person").select("chat_prefs").where("id", "=", personId).executeTakeFirstOrThrow();
    const next = { ...chatPrefs(now.chat_prefs), ...body };
    await ownerDb.updateTable("person").set({ chat_prefs: JSON.stringify(next) }).where("id", "=", personId).execute();
    return next;
  });

  /** Who in your organization is here. Hide yourself, and you do not see others either. */
  app.get("/presence", async (req): Promise<OnlineDto> => {
    const ctx = await requireMember(req);
    const me = await ownerDb.selectFrom("person").select("chat_prefs").where("id", "=", ctx.personId).executeTakeFirstOrThrow();
    if (!chatPrefs(me.chat_prefs).online) return {};
    const rows = await ownerDb
      .selectFrom("person_presence as pr")
      .innerJoin("membership as m", "m.person_id", "pr.person_id")
      .innerJoin("person as p", "p.id", "pr.person_id")
      .select(["p.id", "p.chat_prefs", "pr.state", "pr.seen_at"])
      .where("m.church_id", "=", ctx.membership.churchId)
      .where("m.status", "=", "approved")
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
    const out: OnlineDto = {};
    for (const r of rows) {
      if (!chatPrefs(r.chat_prefs).online) continue;
      out[r.id] = { state: Date.now() - r.seen_at.getTime() > STALE ? "offline" : r.state, seenAt: r.seen_at.toISOString() };
    }
    return out;
  });
}
