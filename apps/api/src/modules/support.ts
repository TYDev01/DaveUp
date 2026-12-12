// DaveUp Support (V3 quick action): each person has one private thread with
// the DaveUp team. Anyone signed in can write, with or without an
// organization. Staff (super administrators) read and reply from the staff
// console. Threads belong to people, not organizations, so this runs on the
// owner connection and every query is scoped to the person by hand.
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import {
  SUPPORT_HOURLY_LIMIT,
  SupportMessageSchema,
  SupportStatusSchema,
  type StaffSupportDetailDto,
  type StaffSupportThreadDto,
  type SupportMessageDto,
  type SupportThreadDto,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { requireAuth, requireSuperAdmin } from "../lib/context";
import { notFound, parse, tooMany } from "../lib/errors";
import { notify } from "../lib/notify";
import { publish } from "../lib/realtime";

const PersonParam = z.object({ personId: z.string().uuid() });
const ListQuery = z.object({ status: z.enum(["open", "closed", "all"]).default("open") });
/** The newest messages a thread returns. */
const PAGE = 200;

const first = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] || "DaveUp";

async function messagesOf(db: Kysely<DB>, personId: string): Promise<SupportMessageDto[]> {
  const rows = await db
    .selectFrom("support_message as m")
    .leftJoin("person as a", "a.id", "m.author_id")
    .select(["m.id", "m.from_staff", "m.body", "m.created_at", "a.full_name as author"])
    .where("m.person_id", "=", personId)
    .orderBy("m.created_at", "desc")
    .limit(PAGE)
    .execute();
  return rows.reverse().map((r) => ({ id: r.id, fromStaff: r.from_staff, staffName: r.from_staff ? first(r.author) : null, body: r.body, createdAt: r.created_at.toISOString() }));
}

function toDto(m: { id: string; from_staff: boolean; body: string; created_at: Date }, staffName: string | null): SupportMessageDto {
  return { id: m.id, fromStaff: m.from_staff, staffName, body: m.body, createdAt: m.created_at.toISOString() };
}

/** Everyone with staff access (flagged, or named in server settings with a verified email), except one person. */
async function staffIds(db: Kysely<DB>, except: string): Promise<string[]> {
  const emails = config.superAdminEmails;
  const rows = await db
    .selectFrom("person")
    .select("id")
    .where("id", "!=", except)
    .where((eb) => (emails.length ? eb.or([eb("is_super_admin", "=", true), eb.and([eb(sql<string>`lower(email)`, "in", emails), eb("email_verified_at", "is not", null)])]) : eb("is_super_admin", "=", true)))
    .execute();
  return rows.map((r) => r.id);
}

/** Summaries for the staff inbox, newest first. */
async function staffThreads(where: { personId?: string; status?: "open" | "closed" }): Promise<StaffSupportThreadDto[]> {
  let q = ownerDb
    .selectFrom("support_thread as t")
    .innerJoin("person as p", "p.id", "t.person_id")
    .select([
      "t.person_id",
      "t.status",
      "t.last_message_at",
      "p.full_name",
      "p.email",
      sql<string>`(select body from support_message m where m.person_id = t.person_id order by created_at desc limit 1)`.as("last_body"),
      sql<boolean>`(select from_staff from support_message m where m.person_id = t.person_id order by created_at desc limit 1)`.as("last_from_staff"),
      sql<string>`(select count(*) from support_message m where m.person_id = t.person_id and not m.from_staff and m.created_at > coalesce(t.staff_read_at, '-infinity'))`.as("unread"),
      sql<string[]>`coalesce((select array_agg(c.name order by c.name) from membership ms join church c on c.id = ms.church_id where ms.person_id = t.person_id and ms.status = 'approved'), '{}')`.as("orgs"),
    ])
    .orderBy("t.last_message_at", "desc")
    .limit(200);
  if (where.personId) q = q.where("t.person_id", "=", where.personId);
  if (where.status) q = q.where("t.status", "=", where.status);
  const rows = await q.execute();
  return rows.map((r) => ({
    personId: r.person_id,
    fullName: r.full_name,
    email: r.email,
    organizations: r.orgs,
    status: r.status,
    lastMessageAt: r.last_message_at.toISOString(),
    lastPreview: (r.last_body ?? "").slice(0, 140),
    lastFromStaff: !!r.last_from_staff,
    unread: Number(r.unread),
  }));
}

export async function supportRoutes(app: FastifyInstance) {
  /** Your thread with DaveUp Support. */
  app.get("/support", async (req): Promise<SupportThreadDto> => {
    const { personId } = requireAuth(req);
    const t = await ownerDb.selectFrom("support_thread").select(["status", "person_read_at"]).where("person_id", "=", personId).executeTakeFirst();
    if (!t) return { started: false, status: "open", unread: 0, messages: [] };
    const messages = await messagesOf(ownerDb, personId);
    const unread = messages.filter((m) => m.fromStaff && new Date(m.createdAt) > t.person_read_at).length;
    return { started: true, status: t.status, unread, messages };
  });

  /** Write to DaveUp Support. Opens the thread on first use, and reopens a closed one. */
  app.post("/support/messages", async (req, reply): Promise<SupportMessageDto> => {
    const { personId, activeChurchId, personal } = requireAuth(req);
    const { body } = parse(SupportMessageSchema, req.body);
    const out = await ownerDb.transaction().execute(async (tx) => {
      const recent = await tx
        .selectFrom("support_message")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("person_id", "=", personId)
        .where("from_staff", "=", false)
        .where("created_at", ">", new Date(Date.now() - 3_600_000))
        .executeTakeFirst();
      if (Number(recent?.n ?? 0) >= SUPPORT_HOURLY_LIMIT) throw tooMany("You have sent a lot of messages. Please wait a little before sending more.");

      const before = await tx.selectFrom("support_thread").select(["staff_read_at"]).where("person_id", "=", personId).forUpdate().executeTakeFirst();
      // Tell staff once per batch: only when nothing from this person was already waiting.
      const waiting = before
        ? await tx
            .selectFrom("support_message")
            .select("id")
            .where("person_id", "=", personId)
            .where("from_staff", "=", false)
            .where("created_at", ">", before.staff_read_at ?? new Date(0))
            .limit(1)
            .executeTakeFirst()
        : undefined;

      const now = new Date();
      await tx
        .insertInto("support_thread")
        .values({ person_id: personId, status: "open", last_message_at: now, person_read_at: now })
        .onConflict((oc) => oc.column("person_id").doUpdateSet({ status: "open", last_message_at: now, person_read_at: now }))
        .execute();
      const m = await tx
        .insertInto("support_message")
        .values({ person_id: personId, from_staff: false, author_id: personId, church_id: personal ? null : activeChurchId, body, created_at: now })
        .returning(["id", "from_staff", "body", "created_at"])
        .executeTakeFirstOrThrow();

      if (!waiting) {
        const me = await tx.selectFrom("person").select("full_name").where("id", "=", personId).executeTakeFirst();
        await notify(tx, null, await staffIds(tx, personId), "staff.support_message", { fromName: me?.full_name || "Someone", personId });
      }
      return toDto(m, null);
    });
    reply.code(201);
    return out;
  });

  /** You have read DaveUp Support's replies. */
  app.post("/support/read", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    await ownerDb.updateTable("support_thread").set({ person_read_at: new Date() }).where("person_id", "=", personId).execute();
    return { ok: true };
  });

  // ---- Staff console ----

  app.get("/staff/support", async (req): Promise<StaffSupportThreadDto[]> => {
    await requireSuperAdmin(req);
    const { status } = parse(ListQuery, req.query);
    return staffThreads(status === "all" ? {} : { status });
  });

  /** One thread. Opening it marks the person's messages as read by staff. */
  app.get("/staff/support/:personId", async (req): Promise<StaffSupportDetailDto> => {
    await requireSuperAdmin(req);
    const { personId } = parse(PersonParam, req.params);
    const [thread] = await staffThreads({ personId });
    if (!thread) throw notFound("This person has not written to support");
    const messages = await messagesOf(ownerDb, personId);
    await ownerDb.updateTable("support_thread").set({ staff_read_at: new Date() }).where("person_id", "=", personId).execute();
    return { thread: { ...thread, unread: 0 }, messages };
  });

  /** Reply as DaveUp Support. The person gets a live update and an email. */
  app.post("/staff/support/:personId/messages", async (req, reply): Promise<SupportMessageDto> => {
    const staff = await requireSuperAdmin(req);
    const { personId } = parse(PersonParam, req.params);
    const { body } = parse(SupportMessageSchema, req.body);
    const out = await ownerDb.transaction().execute(async (tx) => {
      const t = await tx.selectFrom("support_thread").select("person_id").where("person_id", "=", personId).forUpdate().executeTakeFirst();
      if (!t) throw notFound("This person has not written to support");
      const now = new Date();
      await tx.updateTable("support_thread").set({ status: "open", last_message_at: now, staff_read_at: now }).where("person_id", "=", personId).execute();
      const m = await tx
        .insertInto("support_message")
        .values({ person_id: personId, from_staff: true, author_id: staff.personId, church_id: null, body, created_at: now })
        .returning(["id", "from_staff", "body", "created_at"])
        .executeTakeFirstOrThrow();
      await notify(tx, null, [personId], "support.replied", {});
      // Live update in every organization the person may have open.
      const orgs = await tx.selectFrom("membership").select("church_id").where("person_id", "=", personId).where("status", "=", "approved").execute();
      for (const o of orgs) await publish(tx, { churchId: o.church_id, to: [personId], event: { type: "support" } });
      const me = await tx.selectFrom("person").select("full_name").where("id", "=", staff.personId).executeTakeFirst();
      return toDto(m, first(me?.full_name ?? null));
    });
    reply.code(201);
    return out;
  });

  /** Close a thread when it is resolved (a new message from the person reopens it). */
  app.post("/staff/support/:personId/status", async (req): Promise<StaffSupportThreadDto> => {
    await requireSuperAdmin(req);
    const { personId } = parse(PersonParam, req.params);
    const { status } = parse(SupportStatusSchema, req.body);
    const r = await ownerDb.updateTable("support_thread").set({ status }).where("person_id", "=", personId).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw notFound("This person has not written to support");
    const [thread] = await staffThreads({ personId });
    return thread!;
  });
}
