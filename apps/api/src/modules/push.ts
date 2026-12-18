// Push notifications: the key a browser needs, and turning them on or off for
// this device. A subscription belongs to the current session (see 0030).
import type { FastifyInstance } from "fastify";
import { PushSubscribeSchema, PushUnsubscribeSchema, type PushConfigDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { requireAuth } from "../lib/context";
import { badRequest, conflict, parse } from "../lib/errors";
import { pushEnabled, queuePush } from "../lib/push";

/** At most this many devices per person; the oldest is dropped to make room. */
const MAX_DEVICES = 10;

export async function pushRoutes(app: FastifyInstance) {
  app.get("/push/config", async (): Promise<PushConfigDto> => ({ enabled: pushEnabled(), publicKey: pushEnabled() ? config.push.publicKey : null }));

  /** Turn notifications on for this device (or move it to whoever is signed in now). */
  app.post("/push/subscriptions", async (req): Promise<{ ok: true }> => {
    const { personId, sessionId } = requireAuth(req);
    if (!pushEnabled()) throw conflict("PUSH_OFF", "Notifications are not set up on this server yet");
    const b = parse(PushSubscribeSchema, req.body);
    const ua = (req.headers["user-agent"] ?? "").slice(0, 300) || null;
    await ownerDb.transaction().execute(async (tx) => {
      await tx
        .insertInto("push_subscription")
        .values({ person_id: personId, session_id: sessionId, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, user_agent: ua })
        .onConflict((oc) => oc.column("endpoint").doUpdateSet({ person_id: personId, session_id: sessionId, p256dh: b.keys.p256dh, auth: b.keys.auth, user_agent: ua, failures: 0 }))
        .execute();
      const mine = await tx.selectFrom("push_subscription").select("id").where("person_id", "=", personId).orderBy("created_at", "desc").execute();
      if (mine.length > MAX_DEVICES) await tx.deleteFrom("push_subscription").where("id", "in", mine.slice(MAX_DEVICES).map((m) => m.id)).execute();
    });
    return { ok: true };
  });

  /** Turn them off for this device. */
  app.delete("/push/subscriptions", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    const b = parse(PushUnsubscribeSchema, req.body);
    await ownerDb.deleteFrom("push_subscription").where("endpoint", "=", b.endpoint).where("person_id", "=", personId).execute();
    return { ok: true };
  });

  /** A test notification to every device this person has turned on. */
  app.post("/push/test", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    if (!pushEnabled()) throw conflict("PUSH_OFF", "Notifications are not set up on this server yet");
    const has = await ownerDb.selectFrom("push_subscription").select("id").where("person_id", "=", personId).executeTakeFirst();
    if (!has) throw badRequest("NO_DEVICE", "Turn on notifications on this device first");
    await queuePush(ownerDb, [personId], { title: "Notifications are on", body: "This is how DaveUp lets you know about messages and your growth.", url: "/account", tag: "push.test", kind: "push.test" }, true);
    return { ok: true };
  });
}
