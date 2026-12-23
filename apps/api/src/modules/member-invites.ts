// Invite people to an organization from a list. Everyone gets an email and
// joins by accepting: nobody is made a member without agreeing. The emails go
// out in the background (lib/worker.ts), so a long list saves at once.
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import {
  INVITES_A_DAY,
  InviteListSchema,
  InviteTokenSchema,
  JoinOrganizationSchema,
  MEMBER_INVITE_DAYS,
  type InviteListResultDto,
  type InviteLookupDto,
  type InviteSkip,
  type MeDto,
  type MemberInvitesDto,
} from "@daveup/shared";
import { ownerDb, withTenant } from "../db/pool";
import type { DB } from "../db/types";
import { feesToJoin } from "../lib/access-fee";
import { audit } from "../lib/audit";
import { requireAdmin, requireAuth } from "../lib/context";
import { getEmailSender, renderEmail } from "../lib/email";
import { conflict, notFound, parse } from "../lib/errors";
import { closeInvite, inviteEmailHash, inviteIdFrom, inviteToken, invitedTo, verifiedEmail } from "../lib/invites";
import { loadMe, requestToJoin, requireProfileName, useOrganization } from "./church";

const DAY = 86_400_000;
const IdParam = z.object({ id: z.string().uuid() });
const expiry = () => new Date(Date.now() + MEMBER_INVITE_DAYS * DAY);
const freshQueue = () => ({ delivery: "queued" as const, attempts: 0, next_attempt_at: new Date(), queued_at: new Date(), expires_at: expiry() });
const NOT_VALID = "This invitation no longer works. Ask the organization to invite you again.";

/** One list at a time for each organization, so two administrators can't invite the same person twice or pass the daily limit. */
const lockList = (tx: Kysely<DB>, churchId: string) => sql`select pg_advisory_xact_lock(hashtext(${"member-invites:" + churchId}))`.execute(tx);

async function leftToday(tx: Kysely<DB>, churchId: string): Promise<number> {
  const c = await tx.selectFrom("church").select("status").where("id", "=", churchId).executeTakeFirstOrThrow();
  const { n } = await tx
    .selectFrom("member_invite")
    .select(sql<number>`count(*)::int`.as("n"))
    .where("church_id", "=", churchId)
    .where("queued_at", ">", new Date(Date.now() - DAY))
    .executeTakeFirstOrThrow();
  return Math.max(0, INVITES_A_DAY[c.status === "verified" ? "verified" : "unverified"] - n);
}

async function invitesOf(churchId: string): Promise<MemberInvitesDto> {
  return withTenant(churchId, async (tx) => {
    const rows = await tx.selectFrom("member_invite").selectAll().where("status", "=", "pending").orderBy("queued_at", "desc").orderBy("email").execute();
    const now = new Date();
    return {
      waiting: rows.map((r) => ({
        id: r.id,
        email: r.email!,
        fullName: r.full_name,
        department: r.department,
        state: r.expires_at <= now ? "expired" : r.delivery === "queued" ? "sending" : r.delivery,
        invitedAt: r.queued_at.toISOString(),
        expiresAt: r.expires_at.toISOString(),
      })),
      leftToday: await leftToday(tx, churchId),
    };
  });
}

/** ada.obi@example.com as a•••@example.com. */
const hide = (email: string) => email.replace(/^(.)[^@]*/, "$1•••");

/** An open invitation from its link, with its organization. */
async function openInvite(token: string) {
  const id = inviteIdFrom(token);
  const i = id
    ? await ownerDb
        .selectFrom("member_invite as i")
        .innerJoin("church as c", "c.id", "i.church_id")
        .select(["i.id", "i.church_id", "i.email", "c.name", "c.city"])
        .where("i.id", "=", id)
        .where("i.status", "=", "pending")
        .where("i.expires_at", ">", new Date())
        .where("c.status", "!=", "suspended")
        .executeTakeFirst()
    : undefined;
  if (!i) throw notFound(NOT_VALID);
  return { ...i, email: i.email! };
}

export async function memberInviteRoutes(app: FastifyInstance) {
  app.get("/admin/invites", async (req): Promise<MemberInvitesDto> => {
    const ctx = await requireAdmin(req);
    return invitesOf(ctx.membership.churchId);
  });

  /** Invite a list of people. With `check`, only say what would happen. */
  app.post("/admin/invites", { bodyLimit: 1024 * 1024 }, async (req): Promise<InviteListResultDto> => {
    const ctx = await requireAdmin(req);
    const { people, check } = parse(InviteListSchema, req.body);
    const churchId = ctx.membership.churchId;
    return withTenant(churchId, async (tx) => {
      await lockList(tx, churchId);
      const emails = people.map((p) => p.email);
      const hashes = emails.map(inviteEmailHash);
      const here = new Map(
        (
          await tx.selectFrom("membership as m").innerJoin("person as p", "p.id", "m.person_id").select(["p.email", "m.status"]).where("m.status", "in", ["pending", "approved"]).where("p.email", "in", emails).execute()
        ).map((m) => [m.email!, m.status] as const),
      );
      const earlier = await tx.selectFrom("member_invite").select(["id", "email_hash", "status", "expires_at"]).where("status", "in", ["pending", "declined"]).where("email_hash", "in", hashes).execute();
      const declined = new Set(earlier.filter((e) => e.status === "declined").map((e) => e.email_hash));
      const waiting = new Map(earlier.filter((e) => e.status === "pending").map((e) => [e.email_hash, e] as const));
      const departments = new Map((await tx.selectFrom("department").select("name").execute()).map((d) => [d.name.toLowerCase(), d.name] as const));

      let left = await leftToday(tx, churchId);
      const seen = new Set<string>();
      const skipped: InviteListResultDto["skipped"] = [];
      const skip = (email: string, why: InviteSkip) => void skipped.push({ email, why });
      const add: typeof people = [];
      for (const p of people) {
        const hash = inviteEmailHash(p.email);
        if (seen.has(hash)) continue;
        seen.add(hash);
        const old = waiting.get(hash);
        if (here.has(p.email)) skip(p.email, here.get(p.email) === "approved" ? "member" : "waiting");
        else if (declined.has(hash)) skip(p.email, "declined");
        else if (old && old.expires_at > new Date()) skip(p.email, "invited");
        else if (left <= 0) skip(p.email, "limit");
        else {
          left--;
          add.push(p);
        }
      }
      if (!check && add.length) {
        // An expired invitation makes room for a new one.
        const expired = add.map((p) => waiting.get(inviteEmailHash(p.email))?.id).filter((x): x is string => !!x);
        if (expired.length) await tx.deleteFrom("member_invite").where("id", "in", expired).execute();
        await tx
          .insertInto("member_invite")
          .values(
            add.map((p) => ({
              church_id: churchId,
              email: p.email,
              email_hash: inviteEmailHash(p.email),
              full_name: p.fullName || null,
              department: p.department ? (departments.get(p.department.toLowerCase()) ?? p.department) : null,
              created_by: ctx.personId,
              expires_at: expiry(),
            })),
          )
          .execute();
        await audit(tx, { churchId, actorId: ctx.personId, action: "invite.sent", targetType: "church", targetId: churchId, data: { count: add.length } });
      }
      return { invited: add.length, skipped };
    });
  });

  /** Send one again (at most once a day), for another 30 days. */
  app.post("/admin/invites/:id/resend", async (req): Promise<MemberInvitesDto> => {
    const ctx = await requireAdmin(req);
    const { id } = parse(IdParam, req.params);
    const churchId = ctx.membership.churchId;
    await withTenant(churchId, async (tx) => {
      await lockList(tx, churchId);
      const i = await tx.selectFrom("member_invite").select(["queued_at", "delivery"]).where("id", "=", id).where("status", "=", "pending").forUpdate().executeTakeFirst();
      if (!i) throw notFound("That invitation is not waiting any more");
      if (i.delivery !== "failed" && i.queued_at.getTime() > Date.now() - DAY) throw conflict("TOO_SOON", "You can send an invitation again a day after the last one.");
      if ((await leftToday(tx, churchId)) <= 0) throw conflict("INVITE_LIMIT", "You have sent all the invitations allowed for today. Try again tomorrow.");
      await tx.updateTable("member_invite").set(freshQueue()).where("id", "=", id).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "invite.resent", targetType: "member_invite", targetId: id });
    });
    return invitesOf(churchId);
  });

  app.delete("/admin/invites/:id", async (req): Promise<MemberInvitesDto> => {
    const ctx = await requireAdmin(req);
    const { id } = parse(IdParam, req.params);
    const churchId = ctx.membership.churchId;
    await withTenant(churchId, async (tx) => {
      const i = await tx.selectFrom("member_invite").select("id").where("id", "=", id).where("status", "=", "pending").forUpdate().executeTakeFirst();
      if (!i) throw notFound("That invitation is not waiting any more");
      await closeInvite(tx, id, "cancelled");
      await audit(tx, { churchId, actorId: ctx.personId, action: "invite.cancelled", targetType: "member_invite", targetId: id });
    });
    return invitesOf(churchId);
  });

  // ---------- The person invited ----------

  /** What an invitation link is for. Works signed out, so someone can say no without an account. */
  app.get("/invites/lookup", async (req): Promise<InviteLookupDto> => {
    const i = await openInvite(parse(InviteTokenSchema, req.query).token);
    const personId = req.auth?.personId ?? null;
    const m = personId
      ? await ownerDb.selectFrom("membership").select("status").where("person_id", "=", personId).where("church_id", "=", i.church_id).where("status", "in", ["pending", "approved"]).executeTakeFirst()
      : undefined;
    return {
      churchName: i.name,
      churchCity: i.city,
      sentTo: hide(i.email),
      forYou: personId ? (await verifiedEmail(personId))?.toLowerCase() === i.email : null,
      membership: (m?.status as "approved" | "pending" | undefined) ?? null,
      accessFee: personId ? ((await feesToJoin(personId, [i.church_id])).get(i.church_id) ?? null) : null,
    };
  });

  /**
   * Join from the link. With the invited email they are a member at once.
   * With another account (a forwarded link) it is a request like any other,
   * and the invitation stays open for the person it was sent to.
   */
  app.post("/invites/accept", async (req): Promise<MeDto> => {
    const { personId, sessionId } = requireAuth(req);
    const i = await openInvite(parse(InviteTokenSchema, req.body).token);
    await requireProfileName(personId);
    const fee = (await feesToJoin(personId, [i.church_id])).get(i.church_id);
    const approved = await withTenant(i.church_id, async (tx) => {
      // They had asked to join already: the invitation answers that.
      const asked = await tx.selectFrom("membership").select(["id", "department"]).where("person_id", "=", personId).where("status", "=", "pending").forUpdate().executeTakeFirst();
      const invite = asked && !fee ? await invitedTo(tx, i.church_id, personId) : undefined;
      if (!asked || !invite) return false;
      await tx.updateTable("membership").set({ status: "approved", decided_at: new Date(), decided_by: invite.created_by, department: asked.department ?? invite.department }).where("id", "=", asked.id).execute();
      await closeInvite(tx, invite.id, "accepted");
      await audit(tx, { churchId: i.church_id, actorId: personId, action: "membership.accepted_invite", targetType: "person", targetId: personId });
      return true;
    });
    if (!approved) await requestToJoin(personId, i.church_id, parse(JoinOrganizationSchema, {}));
    await useOrganization(sessionId, i.church_id);
    return loadMe(personId, i.church_id);
  });

  /** "No thanks": this organization can't invite that address again. */
  app.post("/invites/decline", async (req): Promise<{ ok: true }> => {
    const i = await openInvite(parse(InviteTokenSchema, req.body).token);
    await closeInvite(ownerDb, i.id, "declined");
    return { ok: true };
  });
}

// ---------- In the background ----------

const RETRY_MINUTES = [2, 15, 60];

/** Send the invitation emails that are due. Safe on several instances. */
export async function sendInvites(limit = 25): Promise<number> {
  return ownerDb.transaction().execute(async (tx) => {
    const due = await tx
      .selectFrom("member_invite as i")
      .innerJoin("church as c", "c.id", "i.church_id")
      .innerJoin("person as p", "p.id", "i.created_by")
      .select(["i.id", "i.email", "i.full_name", "i.attempts", "c.name", "c.city", "p.full_name as inviter"])
      .where("i.status", "=", "pending")
      .where("i.delivery", "=", "queued")
      .where("i.next_attempt_at", "<=", sql<Date>`clock_timestamp()`)
      .where("i.expires_at", ">", sql<Date>`now()`)
      .where("c.status", "!=", "suspended")
      .orderBy("i.next_attempt_at")
      .limit(limit)
      .forUpdate("i")
      .skipLocked()
      .execute();
    let sent = 0;
    let failedInARow = 0;
    let lastError: unknown;
    for (const i of due) {
      // The mail service looks down: leave the rest for the next run.
      if (failedInARow === 3) break;
      const path = `/join/invite?token=${encodeURIComponent(inviteToken(i.id))}`;
      try {
        await getEmailSender().send({
          to: i.email!,
          toName: i.full_name,
          ...renderEmail({
            subject: `${i.name} invites you to join on DaveUp`,
            title: `Join ${i.name} on DaveUp`,
            lines: [
              `Hi ${i.full_name?.trim().split(/\s+/)[0] || "there"},`,
              `${i.inviter ?? "An administrator"} invites you to join ${i.name} (${i.city}) on DaveUp, where the organization keeps its conversations, courses and events.`,
              `Sign in or create an account with this email address, ${i.email}. The invitation works for ${MEMBER_INVITE_DAYS} days.`,
            ],
            cta: { label: "See the invitation", path },
            footer: `You get this email because an administrator of ${i.name} entered this address. You are not a member unless you accept. To stop invitations from ${i.name}, open the invitation and choose "No thanks".`,
          }),
        });
        await tx.updateTable("member_invite").set({ delivery: "sent", attempts: i.attempts + 1 }).where("id", "=", i.id).execute();
        sent++;
        failedInARow = 0;
      } catch (err) {
        failedInARow++;
        lastError = err;
        const wait = RETRY_MINUTES[i.attempts];
        await tx
          .updateTable("member_invite")
          .set({ attempts: i.attempts + 1, ...(wait === undefined ? { delivery: "failed" as const } : { next_attempt_at: new Date(Date.now() + wait * 60_000) }) })
          .where("id", "=", i.id)
          .execute();
      }
    }
    if (lastError) console.error("[invites] some invitations could not be sent:", lastError instanceof Error ? lastError.message : lastError);
    return sent;
  });
}

/** Addresses of people who never answered are not kept: gone 30 days after the invitation ends. */
export async function clearOldInvites(): Promise<void> {
  await ownerDb.deleteFrom("member_invite").where("status", "!=", "declined").where("expires_at", "<", new Date(Date.now() - 30 * DAY)).execute();
}
