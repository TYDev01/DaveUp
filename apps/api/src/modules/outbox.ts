// New message: one message to spaces and people together, now or at a chosen
// time. A message waiting to go out is checked again when it is sent, so
// someone who has left, or lost their role, cannot send from the past.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { BroadcastSchema, ScheduleSchema, type BroadcastInput, type BroadcastResultDto, type ScheduledDto } from "@daveup/shared";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { requireMember } from "../lib/context";
import { AppError, badRequest, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { broadcast, labelOf } from "../lib/send";

const IdParam = z.object({ id: z.string().uuid() });
const MAX_WAITING = 100;
const YEAR = 366 * 86_400_000;

const dto = (r: { id: string; label: string; plan: Record<string, any>; send_at: Date; error: string | null }): ScheduledDto => ({ id: r.id, label: r.label, body: String(r.plan.body ?? ""), sendAt: r.send_at.toISOString(), error: r.error });

/** Send a message that was written earlier, as the person is today. */
async function sendPlan(tx: Tx, r: { id: string; church_id: string; person_id: string; plan: Record<string, any> }): Promise<BroadcastResultDto> {
  const m = await tx.selectFrom("membership as m").innerJoin("church as c", "c.id", "m.church_id").select(["m.is_admin", "c.status"]).where("m.person_id", "=", r.person_id).where("m.church_id", "=", r.church_id).where("m.status", "=", "approved").executeTakeFirst();
  if (!m || m.status === "suspended") throw badRequest("NOT_A_MEMBER", "You are no longer an active member of this organization");
  const out = await broadcast(tx, r.church_id, r.person_id, m.is_admin, BroadcastSchema.parse(r.plan));
  await tx.updateTable("scheduled_message").set({ status: "sent", error: null }).where("id", "=", r.id).execute();
  await tx.updateTable("celebration_greeting").set({ state: "sent", updated_at: new Date() }).where("scheduled_id", "=", r.id).execute();
  return out;
}

export async function outboxRoutes(app: FastifyInstance) {
  app.post("/broadcast", async (req, reply): Promise<BroadcastResultDto> => {
    const ctx = await requireMember(req);
    const body = parse(BroadcastSchema, req.body);
    const churchId = ctx.membership.churchId;
    const out = await withTenant(churchId, (tx) => broadcast(tx, churchId, ctx.personId, ctx.membership.isAdmin, body));
    reply.code(201);
    return out;
  });

  app.get("/scheduled", async (req): Promise<ScheduledDto[]> => {
    const ctx = await requireMember(req);
    const rows = await withTenant(ctx.membership.churchId, (tx) => tx.selectFrom("scheduled_message").selectAll().where("person_id", "=", ctx.personId).where("status", "!=", "sent").orderBy("send_at").execute());
    return rows.map(dto);
  });

  app.post("/scheduled", async (req, reply): Promise<ScheduledDto> => {
    const ctx = await requireMember(req);
    const { sendAt, message } = parse(ScheduleSchema, req.body);
    const at = new Date(sendAt);
    if (at.getTime() < Date.now() + 30_000) throw badRequest("IN_THE_PAST", "Choose a time in the future");
    if (at.getTime() > Date.now() + YEAR) throw badRequest("TOO_FAR", "Choose a time within a year");
    const row = await withTenant(ctx.membership.churchId, (tx) => schedule(tx, ctx.membership.churchId, ctx.personId, at, message));
    reply.code(201);
    return dto(row);
  });

  /** Do not wait: send it now. */
  app.post("/scheduled/:id/send", async (req): Promise<BroadcastResultDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const r = await tx.selectFrom("scheduled_message").selectAll().where("id", "=", id).where("person_id", "=", ctx.personId).where("status", "!=", "sent").forUpdate().executeTakeFirst();
      if (!r) throw notFound("That message was already sent or cancelled");
      return sendPlan(tx, r);
    });
  });

  /** Cancel it. The answer carries the words, so the app can put them back in Drafts. */
  app.delete("/scheduled/:id", async (req): Promise<ScheduledDto> => {
    const ctx = await requireMember(req);
    const { id } = parse(IdParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const r = await tx.deleteFrom("scheduled_message").where("id", "=", id).where("person_id", "=", ctx.personId).where("status", "!=", "sent").returningAll().executeTakeFirst();
      if (!r) throw notFound("That message was already sent or cancelled");
      return dto(r);
    });
  });
}

export async function schedule(tx: Tx, churchId: string, personId: string, at: Date, message: BroadcastInput) {
  const { n } = await tx.selectFrom("scheduled_message").select((e) => e.fn.countAll<string>().as("n")).where("person_id", "=", personId).where("status", "=", "waiting").executeTakeFirstOrThrow();
  if (Number(n) >= MAX_WAITING) throw badRequest("TOO_MANY", `You can have ${MAX_WAITING} messages waiting. Send or cancel some first.`);
  const label = await labelOf(tx, message, personId);
  if (!label) throw badRequest("NOBODY", "Those people are no longer members of your organization");
  return tx.insertInto("scheduled_message").values({ church_id: churchId, person_id: personId, send_at: at, label, plan: JSON.stringify(message) }).returningAll().executeTakeFirstOrThrow();
}

/** Send everything whose time has come. Safe with several instances: each row is taken once. */
export async function sendDue(now = new Date()): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  const due = await ownerDb.selectFrom("scheduled_message").select(["id", "church_id"]).where("status", "=", "waiting").where("send_at", "<=", now).orderBy("send_at").limit(50).execute();
  for (const d of due) {
    try {
      await withTenant(d.church_id, async (tx) => {
        const r = await tx.selectFrom("scheduled_message").selectAll().where("id", "=", d.id).where("status", "=", "waiting").forUpdate().skipLocked().executeTakeFirst();
        if (!r) return;
        await sendPlan(tx, r);
        out.sent++;
      });
    } catch (err) {
      // A rule said no: keep the words and tell the writer. Anything else (the database was busy) is tried again.
      if (!(err instanceof AppError)) {
        console.error("[outbox] could not send:", err instanceof Error ? err.message : err);
        continue;
      }
      await withTenant(d.church_id, async (tx) => {
        const r = await tx.updateTable("scheduled_message").set({ status: "failed", error: err.message }).where("id", "=", d.id).where("status", "=", "waiting").returning(["person_id", "label"]).executeTakeFirst();
        if (r) await notify(tx, d.church_id, [r.person_id], "space.unsent", { label: r.label });
      });
      out.failed++;
    }
  }
  return out;
}
