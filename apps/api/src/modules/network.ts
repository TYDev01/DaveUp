// Network: several organizations under one owner, sharing one pool of leader
// seats (V3 prototype, Release 36; developer notes section 4).
//
// - DaveUp staff put the owner on the Network plan (Talk to us). Its leader
//   seats are the pool; 0 means no limit.
// - The owner's administrators invite organizations by name and
//   administrator email. That administrator accepts from the link, for the
//   organization they are looking at.
// - The owner moves seats between organizations. Seats given to one come from
//   free seats first, then from the owner's spare seats. Nobody gets fewer
//   seats than the leaders it has.
// - A branch asks to leave and the owner approves or keeps it; the owner can
//   also remove one. A branch that leaves keeps its members and spaces and is
//   on Basic (or its own plan). It is blocked when it would take the network
//   below the minimum of 5 organizations.
// - The owner sees names, seat counts and member totals only: never journals,
//   prayer requests, assessment answers or messages.
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import { z } from "zod";
import {
  NETWORK_INVITE_DAYS,
  NETWORK_MIN_ORGS,
  NetworkInviteSchema,
  NetworkLeaveSchema,
  NetworkSeatsSchema,
  NetworkTokenSchema,
  type NetworkBranchDto,
  type NetworkDto,
  type NetworkInviteCreatedDto,
  type NetworkInviteDto,
  type NetworkInviteLookupDto,
  type NetworkOwnerDto,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { audit } from "../lib/audit";
import { requireAdmin, requireAuth } from "../lib/context";
import { newSessionToken } from "../lib/crypto";
import { getEmailSender, renderEmail } from "../lib/email";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { activeNetwork, syncChurch } from "./billing";

type Db = Kysely<DB>;
const DAY = 86_400_000;
const MAX_PENDING_INVITES = 50;

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Approved leaders (disciplers) and members of each organization. */
async function counts(db: Db, ids: string[]): Promise<Map<string, { leaders: number; members: number }>> {
  const out = new Map(ids.map((id) => [id, { leaders: 0, members: 0 }]));
  if (ids.length === 0) return out;
  const leaders = await db.selectFrom("discipler_status").select(["church_id", sql<string>`count(*)`.as("n")]).where("church_id", "in", ids).where("status", "=", "approved").groupBy("church_id").execute();
  const members = await db.selectFrom("membership").select(["church_id", sql<string>`count(*)`.as("n")]).where("church_id", "in", ids).where("status", "=", "approved").groupBy("church_id").execute();
  for (const r of leaders) out.get(r.church_id)!.leaders = Number(r.n);
  for (const r of members) out.get(r.church_id)!.members = Number(r.n);
  return out;
}

async function adminIds(db: Db, churchId: string): Promise<string[]> {
  const rows = await db.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("is_admin", "=", true).where("status", "=", "approved").execute();
  return rows.map((r) => r.person_id);
}

const churchName = async (db: Db, id: string) => (await db.selectFrom("church").select("name").where("id", "=", id).executeTakeFirstOrThrow()).name;

async function log(db: Db, networkId: string, actorId: string | null, text: string): Promise<void> {
  await db.insertInto("network_log").values({ network_id: networkId, actor_id: actorId, text: text.slice(0, 300) }).execute();
}

/** At least one seat, and never fewer than the leaders it has. */
const floorFor = (leaders: number) => Math.max(1, leaders);

/**
 * Called when staff put an organization on the Network plan: make it the
 * owner of a network, or fit the network to a new seat pool. Inside the
 * staff transaction, before syncing.
 */
export async function ensureNetwork(tx: Db, ownerId: string, actorId: string): Promise<void> {
  const b = await tx.selectFrom("church_billing").select("seats").where("church_id", "=", ownerId).executeTakeFirstOrThrow();
  const pool = b.seats;
  const own = await tx.selectFrom("network_member").select("network_id").where("church_id", "=", ownerId).executeTakeFirst();
  if (!own) {
    await tx.insertInto("network_member").values({ network_id: ownerId, church_id: ownerId, seats: pool }).execute();
    await log(tx, ownerId, actorId, pool === 0 ? "DaveUp set up the network with no seat limit." : `DaveUp set up the network with ${pool} leader seats.`);
    return;
  }
  await log(tx, ownerId, actorId, pool === 0 ? "DaveUp set the network to no seat limit." : `DaveUp set the network's seat pool to ${pool}.`);
  if (pool === 0) return;
  // A limited pool: everyone needs real seats, and they must fit.
  const rows = await tx.selectFrom("network_member").select(["church_id", "seats"]).where("network_id", "=", ownerId).forUpdate().execute();
  const c = await counts(tx, rows.map((r) => r.church_id));
  for (const r of rows) {
    const floor = floorFor(c.get(r.church_id)!.leaders);
    if (r.seats < floor) {
      r.seats = floor;
      await tx.updateTable("network_member").set({ seats: floor }).where("church_id", "=", r.church_id).execute();
    }
  }
  const sum = rows.reduce((t, r) => t + r.seats, 0);
  if (sum <= pool) return;
  const owner = rows.find((r) => r.church_id === ownerId)!;
  const spare = owner.seats - floorFor(c.get(ownerId)!.leaders);
  const over = sum - pool;
  if (over > spare) {
    throw badRequest("POOL_ASSIGNED", `The organizations in this network need at least ${sum - spare} seats for the leaders they have and the seats given to them. Set at least that many.`);
  }
  await tx.updateTable("network_member").set({ seats: owner.seats - over }).where("church_id", "=", ownerId).execute();
}

/**
 * Give `churchId` exactly `seats` from the pool: free seats first, then the
 * owner's spare seats. Throws NO_FREE_SEATS when there are not enough.
 * Returns how many were taken from the owner. Locks the network's rows.
 */
async function assign(tx: Db, networkId: string, pool: number, churchId: string, seats: number): Promise<number> {
  const rows = await tx.selectFrom("network_member").select(["church_id", "seats"]).where("network_id", "=", networkId).forUpdate().execute();
  const others = rows.filter((r) => r.church_id !== churchId).reduce((t, r) => t + r.seats, 0);
  const short = others + seats - pool;
  let fromOwner = 0;
  if (short > 0) {
    const owner = rows.find((r) => r.church_id === networkId);
    const spare = owner && churchId !== networkId ? owner.seats - floorFor((await counts(tx, [networkId])).get(networkId)!.leaders) : 0;
    if (short > spare) {
      const available = Math.max(0, pool - others + Math.max(0, spare));
      throw conflict("NO_FREE_SEATS", `The network has ${available} seats it can give. Free some up first, or talk to DaveUp about more seats.`);
    }
    fromOwner = short;
    await tx.updateTable("network_member").set({ seats: owner!.seats - short }).where("church_id", "=", networkId).execute();
  }
  const exists = rows.some((r) => r.church_id === churchId);
  if (exists) await tx.updateTable("network_member").set({ seats }).where("church_id", "=", churchId).execute();
  return fromOwner;
}

/** The organization the administrator is looking at must own an active network. */
export async function ownerCtx(req: Parameters<typeof requireAdmin>[0]) {
  const ctx = await requireAdmin(req);
  const net = await activeNetwork(ownerDb, ctx.membership.churchId);
  if (!net || net.networkId !== ctx.membership.churchId) throw forbidden("Only administrators of the organization that owns the network can do this");
  return { ...ctx, networkId: net.networkId, pool: net.pool };
}

function inviteDto(i: { id: string; org_name: string; email: string; seats: number | null; created_at: Date; expires_at: Date }): NetworkInviteDto {
  return { id: i.id, orgName: i.org_name, email: i.email, seats: i.seats, createdAt: i.created_at.toISOString(), expiresAt: i.expires_at.toISOString() };
}

async function ownerDto(networkId: string, pool: number): Promise<NetworkOwnerDto> {
  const rows = await ownerDb
    .selectFrom("network_member as m")
    .innerJoin("church as c", "c.id", "m.church_id")
    .leftJoin("person as p", "p.id", "m.leave_requested_by")
    .select(["m.church_id", "m.seats", "m.joined_at", "m.leave_requested_at", "m.leave_note", "c.name", "c.city", "p.full_name"])
    .where("m.network_id", "=", networkId)
    .execute();
  const c = await counts(ownerDb, rows.map((r) => r.church_id));
  const orgs = rows
    .map((r) => ({
      churchId: r.church_id,
      name: r.name,
      city: r.city,
      isOwner: r.church_id === networkId,
      seats: pool === 0 ? null : r.seats,
      leadersInUse: c.get(r.church_id)!.leaders,
      members: c.get(r.church_id)!.members,
      joinedAt: r.joined_at.toISOString(),
      leaveRequest: r.leave_requested_at ? { at: r.leave_requested_at.toISOString(), note: r.leave_note, by: r.full_name } : null,
    }))
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || Number(!!b.leaveRequest) - Number(!!a.leaveRequest) || a.name.localeCompare(b.name));
  const invites = await ownerDb.selectFrom("network_invite").selectAll().where("network_id", "=", networkId).where("status", "=", "pending").where("expires_at", ">", new Date()).orderBy("created_at", "desc").execute();
  const entries = await ownerDb
    .selectFrom("network_log as l")
    .leftJoin("person as p", "p.id", "l.actor_id")
    .select(["l.id", "l.text", "l.created_at", "p.full_name"])
    .where("l.network_id", "=", networkId)
    .orderBy("l.created_at", "desc")
    .limit(30)
    .execute();
  const assigned = rows.reduce((t, r) => t + r.seats, 0);
  return {
    role: "owner",
    name: rows.find((r) => r.church_id === networkId)?.name ?? (await churchName(ownerDb, networkId)),
    pool: pool === 0 ? null : pool,
    assigned: pool === 0 ? 0 : assigned,
    unassigned: pool === 0 ? null : Math.max(0, pool - assigned),
    leadersInUse: orgs.reduce((t, o) => t + o.leadersInUse, 0),
    members: orgs.reduce((t, o) => t + o.members, 0),
    belowMinimum: orgs.length < NETWORK_MIN_ORGS,
    organizations: orgs,
    invites: invites.map(inviteDto),
    log: entries.map((e) => ({ id: e.id, text: e.text, by: e.full_name, at: e.created_at.toISOString() })),
  };
}

async function networkDto(churchId: string): Promise<NetworkDto> {
  const net = await activeNetwork(ownerDb, churchId);
  if (!net) return { role: "none" };
  if (net.networkId === churchId) return ownerDto(churchId, net.pool);
  const m = await ownerDb.selectFrom("network_member").selectAll().where("church_id", "=", churchId).executeTakeFirstOrThrow();
  const branch: NetworkBranchDto = {
    role: "branch",
    networkName: await churchName(ownerDb, net.networkId),
    seats: net.pool === 0 ? null : m.seats,
    leadersInUse: (await counts(ownerDb, [churchId])).get(churchId)!.leaders,
    joinedAt: m.joined_at.toISOString(),
    leaveRequest: m.leave_requested_at ? { at: m.leave_requested_at.toISOString(), note: m.leave_note } : null,
  };
  return branch;
}

/** Take a branch out of its network: it keeps everything and returns to its own plan (Basic unless it has one). */
async function removeBranch(tx: Db, networkId: string, churchId: string, actorId: string, how: "approved" | "removed"): Promise<void> {
  const rows = await tx.selectFrom("network_member").select(["church_id"]).where("network_id", "=", networkId).forUpdate().execute();
  if (!rows.some((r) => r.church_id === churchId)) throw notFound("That organization is not in your network");
  if (churchId === networkId) throw conflict("OWNER", "The organization that owns the network cannot leave it");
  if (rows.length >= NETWORK_MIN_ORGS && rows.length - 1 < NETWORK_MIN_ORGS) {
    throw conflict("NETWORK_MINIMUM", `A Network needs at least ${NETWORK_MIN_ORGS} organizations. Invite another organization before this one leaves, or talk to DaveUp.`);
  }
  await tx.deleteFrom("network_member").where("church_id", "=", churchId).execute();
  await syncChurch(tx, churchId);
  const [org, net] = await Promise.all([churchName(tx, churchId), churchName(tx, networkId)]);
  await log(tx, networkId, actorId, how === "approved" ? `${org} left the network (request approved). Its seats returned to the pool.` : `${org} was removed from the network. Its seats returned to the pool.`);
  await audit(tx, { churchId, actorId, action: how === "approved" ? "network.leave_approved" : "network.removed", targetType: "church", targetId: churchId, data: { networkId } });
  await notify(tx, churchId, await adminIds(tx, churchId), "network.left", { orgName: org, networkName: net, how });
}

export async function networkRoutes(app: FastifyInstance) {
  /** The Network as this organization sees it: owner dashboard, branch view, or none. */
  app.get("/network", async (req): Promise<NetworkDto> => {
    const ctx = await requireAdmin(req);
    return networkDto(ctx.membership.churchId);
  });

  // ---------- Owner ----------

  /** Set an organization's seats (owner included). */
  app.put("/network/organizations/:churchId/seats", async (req): Promise<NetworkDto> => {
    const o = await ownerCtx(req);
    const { churchId } = parse(z.object({ churchId: z.string().uuid() }), req.params);
    const { seats } = parse(NetworkSeatsSchema, req.body);
    if (o.pool === 0) throw conflict("NO_LIMIT", "Your network has no seat limit, so there are no seats to move.");
    await ownerDb.transaction().execute(async (tx) => {
      const m = await tx.selectFrom("network_member").select(["seats"]).where("church_id", "=", churchId).where("network_id", "=", o.networkId).executeTakeFirst();
      if (!m) throw notFound("That organization is not in your network");
      const org = await churchName(tx, churchId);
      const leaders = (await counts(tx, [churchId])).get(churchId)!.leaders;
      if (seats < floorFor(leaders)) throw badRequest("BELOW_LEADERS", `${org} has ${leaders} leaders, so it needs at least ${floorFor(leaders)} seats.`);
      if (seats === m.seats) return;
      const fromOwner = await assign(tx, o.networkId, o.pool, churchId, seats);
      await syncChurch(tx, o.networkId);
      const owner = fromOwner > 0 ? ` (${fromOwner} taken from ${await churchName(tx, o.networkId)})` : "";
      await log(tx, o.networkId, o.personId, `Seats for ${org}: ${m.seats} → ${seats}${owner}.`);
      await audit(tx, { churchId, actorId: o.personId, action: "network.seats", targetType: "church", targetId: churchId, data: { networkId: o.networkId, from: m.seats, to: seats, fromOwner } });
    });
    return networkDto(o.networkId);
  });

  /** Invite an organization by name and its administrator's email. */
  app.post("/network/invites", async (req, reply): Promise<NetworkInviteCreatedDto> => {
    const o = await ownerCtx(req);
    const body = parse(NetworkInviteSchema, req.body);
    const token = newSessionToken();
    const invite = await ownerDb.transaction().execute(async (tx) => {
      const pending = await tx
        .selectFrom("network_invite")
        .select(sql<string>`count(*)`.as("n"))
        .where("network_id", "=", o.networkId)
        .where("status", "=", "pending")
        .where("expires_at", ">", new Date())
        .executeTakeFirstOrThrow();
      if (Number(pending.n) >= MAX_PENDING_INVITES) throw conflict("TOO_MANY_INVITES", `You have ${MAX_PENDING_INVITES} invitations waiting. Cancel some before sending more.`);
      const row = await tx
        .insertInto("network_invite")
        .values({ network_id: o.networkId, org_name: body.orgName, email: body.email, seats: o.pool === 0 ? null : (body.seats ?? null), token_hash: tokenHash(token), created_by: o.personId, expires_at: new Date(Date.now() + NETWORK_INVITE_DAYS * DAY) })
        .returningAll()
        .executeTakeFirstOrThrow();
      await log(tx, o.networkId, o.personId, `Invited ${body.orgName} (${body.email}).`);
      await audit(tx, { churchId: o.networkId, actorId: o.personId, action: "network.invited", targetType: "network_invite", targetId: row.id, data: { orgName: body.orgName } });
      return row;
    });
    const link = `${config.appUrl}/network/join?token=${encodeURIComponent(token)}`;
    const networkName = await churchName(ownerDb, o.networkId);
    let emailed = true;
    try {
      await getEmailSender().send({
        to: body.email,
        ...renderEmail({
          subject: `${networkName} invites ${body.orgName} to its network on DaveUp`,
          title: `Join the ${networkName} network`,
          lines: [
            "Hello,",
            `${networkName} invites ${body.orgName} to join its network on DaveUp.`,
            `${body.orgName} stays its own organization: its members, spaces, join code and administrators stay the same, and nobody in ${networkName} can read your members' journals, prayer requests, assessment answers or messages. Your leader seats come from the network.`,
            `Open the link while signed in as an administrator of ${body.orgName}. It works for ${NETWORK_INVITE_DAYS} days.`,
          ],
          cta: { label: "See the invitation", path: `/network/join?token=${encodeURIComponent(token)}` },
          footer: `You get this email because an administrator of ${networkName} entered this address. If it is not for you, you can ignore it.`,
        }),
      });
    } catch (err) {
      emailed = false;
      req.log.warn({ err: err instanceof Error ? err.message : err }, "network invite email failed");
    }
    reply.code(201);
    return { invite: inviteDto(invite), link, emailed };
  });

  app.delete("/network/invites/:id", async (req): Promise<NetworkDto> => {
    const o = await ownerCtx(req);
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const i = await tx
        .updateTable("network_invite")
        .set({ status: "cancelled", answered_at: new Date() })
        .where("id", "=", id)
        .where("network_id", "=", o.networkId)
        .where("status", "=", "pending")
        .returning(["org_name"])
        .executeTakeFirst();
      if (!i) throw notFound("That invitation is not waiting any more");
      await log(tx, o.networkId, o.personId, `Cancelled the invitation to ${i.org_name}.`);
    });
    return networkDto(o.networkId);
  });

  app.post("/network/organizations/:churchId/remove", async (req): Promise<NetworkDto> => {
    const o = await ownerCtx(req);
    const { churchId } = parse(z.object({ churchId: z.string().uuid() }), req.params);
    await ownerDb.transaction().execute((tx) => removeBranch(tx, o.networkId, churchId, o.personId, "removed"));
    return networkDto(o.networkId);
  });

  app.post("/network/organizations/:churchId/leave/approve", async (req): Promise<NetworkDto> => {
    const o = await ownerCtx(req);
    const { churchId } = parse(z.object({ churchId: z.string().uuid() }), req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const m = await tx.selectFrom("network_member").select("leave_requested_at").where("church_id", "=", churchId).where("network_id", "=", o.networkId).executeTakeFirst();
      if (!m) throw notFound("That organization is not in your network");
      if (!m.leave_requested_at) throw conflict("NO_REQUEST", "That organization has not asked to leave");
      await removeBranch(tx, o.networkId, churchId, o.personId, "approved");
    });
    return networkDto(o.networkId);
  });

  app.post("/network/organizations/:churchId/leave/keep", async (req): Promise<NetworkDto> => {
    const o = await ownerCtx(req);
    const { churchId } = parse(z.object({ churchId: z.string().uuid() }), req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const m = await tx
        .updateTable("network_member")
        .set({ leave_requested_at: null, leave_requested_by: null, leave_note: null })
        .where("church_id", "=", churchId)
        .where("network_id", "=", o.networkId)
        .where("leave_requested_at", "is not", null)
        .returning("church_id")
        .executeTakeFirst();
      if (!m) throw conflict("NO_REQUEST", "That organization has not asked to leave");
      const [org, net] = await Promise.all([churchName(tx, churchId), churchName(tx, o.networkId)]);
      await log(tx, o.networkId, o.personId, `Kept ${org} in the network (did not approve its request to leave).`);
      await notify(tx, churchId, await adminIds(tx, churchId), "network.leave_kept", { orgName: org, networkName: net });
    });
    return networkDto(o.networkId);
  });

  // ---------- Joining ----------

  /** What an invitation link is for (signed in, before accepting). */
  app.get("/network/invites/lookup", async (req): Promise<NetworkInviteLookupDto> => {
    requireAuth(req);
    const { token } = parse(NetworkTokenSchema, req.query);
    const i = await ownerDb.selectFrom("network_invite").selectAll().where("token_hash", "=", tokenHash(token)).executeTakeFirst();
    if (!i) throw notFound("This invitation link is not valid. Ask the network for a new one.");
    const expired = i.status === "pending" && i.expires_at <= new Date();
    return { networkName: await churchName(ownerDb, i.network_id), orgName: i.org_name, seats: i.seats, status: expired ? "expired" : i.status };
  });

  /** Accept for the organization the administrator is looking at. */
  app.post("/network/invites/accept", async (req): Promise<NetworkDto> => {
    const ctx = await requireAdmin(req);
    const { token } = parse(NetworkTokenSchema, req.body);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const i = await tx.selectFrom("network_invite").selectAll().where("token_hash", "=", tokenHash(token)).forUpdate().executeTakeFirst();
      if (!i) throw notFound("This invitation link is not valid. Ask the network for a new one.");
      if (i.status !== "pending") throw conflict("INVITE_USED", i.status === "accepted" ? "This invitation has already been accepted." : "This invitation was cancelled. Ask the network for a new one.");
      if (i.expires_at <= new Date()) throw conflict("INVITE_EXPIRED", "This invitation has expired. Ask the network for a new one.");
      const net = await activeNetwork(tx, i.network_id);
      if (!net || net.networkId !== i.network_id) throw conflict("NETWORK_ENDED", "This network is no longer on the Network plan.");
      if (i.network_id === churchId) throw conflict("OWN_NETWORK", "Your organization owns this network. Switch to the organization that was invited, then open the link again.");
      const already = await tx.selectFrom("network_member").select("network_id").where("church_id", "=", churchId).executeTakeFirst();
      if (already) throw conflict("ALREADY_IN_NETWORK", "Your organization is already part of a network. It has to leave that one first.");
      const own = await tx.selectFrom("church_billing").select("status").where("church_id", "=", churchId).executeTakeFirst();
      if (own && (own.status === "active" || own.status === "grace")) {
        throw conflict("PAYING_ONLINE", "Your organization pays for its own plan. Cancel it under Plan and billing first (it keeps working until the paid period ends), then accept the invitation.");
      }
      const leaders = (await counts(tx, [churchId])).get(churchId)!.leaders;
      const seats = net.pool === 0 ? 0 : Math.max(i.seats ?? 0, floorFor(leaders));
      let fromOwner = 0;
      if (net.pool > 0) {
        try {
          fromOwner = await assign(tx, i.network_id, net.pool, churchId, seats);
        } catch (err) {
          if (err instanceof Error && "code" in err && (err as { code: string }).code === "NO_FREE_SEATS") {
            throw conflict("NO_FREE_SEATS", `Your organization needs ${seats} leader seats, and the network does not have that many free. Ask its owner to free some, then open the link again.`);
          }
          throw err;
        }
      }
      await tx.insertInto("network_member").values({ network_id: i.network_id, church_id: churchId, seats }).execute();
      await tx.updateTable("network_invite").set({ status: "accepted", accepted_church: churchId, answered_at: new Date() }).where("id", "=", i.id).execute();
      await syncChurch(tx, i.network_id);
      const [org, netName] = await Promise.all([churchName(tx, churchId), churchName(tx, i.network_id)]);
      await log(tx, i.network_id, ctx.personId, `${org} joined the network${net.pool === 0 ? "" : ` with ${seats} seats${fromOwner > 0 ? ` (${fromOwner} taken from ${netName})` : ""}`}.`);
      await audit(tx, { churchId, actorId: ctx.personId, action: "network.joined", targetType: "church", targetId: i.network_id, data: { seats } });
      await notify(tx, i.network_id, await adminIds(tx, i.network_id), "network.joined", { orgName: org, networkName: netName });
    });
    return networkDto(churchId);
  });

  // ---------- Branch ----------

  app.post("/network/leave", async (req): Promise<NetworkDto> => {
    const ctx = await requireAdmin(req);
    const { note } = parse(NetworkLeaveSchema, req.body);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const m = await tx.selectFrom("network_member").select(["network_id", "leave_requested_at"]).where("church_id", "=", churchId).forUpdate().executeTakeFirst();
      if (!m || m.network_id === churchId) throw conflict("NOT_A_BRANCH", "Your organization is not a member of another organization's network");
      if (m.leave_requested_at) throw conflict("ALREADY_ASKED", "You have already asked to leave. The network's owner will answer.");
      await tx.updateTable("network_member").set({ leave_requested_at: new Date(), leave_requested_by: ctx.personId, leave_note: note || null }).where("church_id", "=", churchId).execute();
      const [org, net] = await Promise.all([churchName(tx, churchId), churchName(tx, m.network_id)]);
      await log(tx, m.network_id, ctx.personId, `${org} asked to leave the network.`);
      await notify(tx, m.network_id, await adminIds(tx, m.network_id), "network.leave_request", { orgName: org, networkName: net, note: note || null });
    });
    return networkDto(churchId);
  });

  app.delete("/network/leave", async (req): Promise<NetworkDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const m = await tx
        .updateTable("network_member")
        .set({ leave_requested_at: null, leave_requested_by: null, leave_note: null })
        .where("church_id", "=", churchId)
        .where("leave_requested_at", "is not", null)
        .returning("network_id")
        .executeTakeFirst();
      if (!m) throw conflict("NO_REQUEST", "There is no request to leave to take back");
      await log(tx, m.network_id, ctx.personId, `${await churchName(tx, churchId)} took back its request to leave.`);
    });
    return networkDto(churchId);
  });
}
