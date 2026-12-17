// Spaces: General, departments and cells, with channels and topics inside
// them. Who can find and join them, who leads them, and how each person keeps
// them (pinned, muted, put away).
//
// General and department membership follow the organization: the database adds
// and removes people as their membership or department changes (0027).
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  AVATAR_MAX_BYTES,
  CalledSchema,
  CellRoleSchema,
  CreateChannelSchema,
  CreateSpaceSchema,
  CreateTopicSchema,
  isSpaceKind,
  JoinByCodeSchema,
  MyConversationSchema,
  PeopleSchema,
  UpdateChannelSchema,
  UpdateSpaceSchema,
  type BrowseSpaceDto,
  type CalledDto,
  type ChannelDetailDto,
  type ConversationSummaryDto,
  type PersonProfileDto,
  type SpaceDto,
  type SpaceMemberDto,
} from "@daveup/shared";
import { withTenant, type Tx } from "../db/pool";
import { audit } from "../lib/audit";
import { blockedEitherWay, blockState, fileUrl, isOrgLeader, loadConversation, namesList, nounOf, personName, setArchived, summaries, systemMessage, type ConversationRow, type Place } from "../lib/chat";
import { newJoinCode } from "../lib/crypto";
import { requireMember } from "../lib/context";
import { badRequest, conflict, forbidden, isUniqueViolation, notFound, parse } from "../lib/errors";
import { assertRoom } from "../lib/limits";
import { churchAdminIds, notify } from "../lib/notify";
import { publish } from "../lib/realtime";
import { calledOf } from "../lib/send";
import { getStorage } from "../lib/storage";
import { sniffImage } from "./avatars";
import { insertCell } from "./cells";

const IdParam = z.object({ id: z.string().uuid() });
const MemberParam = z.object({ id: z.string().uuid(), personId: z.string().uuid() });
const ver = (d: Date | null | undefined) => (d ? d.getTime().toString(36) : null);

/** A space (not a channel, topic or chat) the person is in or manages. */
async function loadSpace(tx: Tx, id: string, me: string, isAdmin: boolean, lock = false): Promise<Place> {
  const p = await loadConversation(tx, id, me, { adminMayManage: true, isAdmin, lock });
  if (!isSpaceKind(p.conv.kind)) throw notFound("Space not found");
  return p;
}
function requireLead(p: Place) {
  if (!p.manages) throw forbidden(`Only leaders of this ${nounOf(p.root.kind)} and organization administrators can do this`);
  return p;
}
function requireLive(conv: ConversationRow) {
  if (conv.archived_at) throw forbidden(`This ${nounOf(conv.kind)} is archived`);
}
const changed = (tx: Tx, churchId: string, id: string, to?: string[]) => publish(tx, { churchId, ...(to ? { to } : { conversationId: id }), event: { type: "conversation", conversationId: id } });

/** Put people in a space, channel or chat, caught up with what was said before. */
async function addPeople(tx: Tx, conv: ConversationRow, ids: string[], by: string | null, role: "leader" | "member" = "member"): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await tx
    .insertInto("conversation_member")
    .columns(["conversation_id", "church_id", "person_id", "role", "added_by", "last_read_seq", "delivered_seq"])
    .expression((eb) =>
      eb
        .selectFrom("person as p")
        .select((e) => [e.val(conv.id).as("a"), e.val(conv.church_id).as("b"), "p.id", e.val(role).as("r"), e.val(by).as("by"), sql<string>`(select coalesce(max(seq), 0) from message where conversation_id = ${conv.id})`.as("s"), sql<string>`(select coalesce(max(seq), 0) from message where conversation_id = ${conv.id})`.as("d")])
        .where("p.id", "in", ids),
    )
    .onConflict((c) => c.columns(["conversation_id", "person_id"]).doNothing())
    .returning("person_id")
    .execute();
  return rows.map((r) => r.person_id);
}

async function membersOf(tx: Tx, id: string): Promise<SpaceMemberDto[]> {
  const rows = await tx
    .selectFrom("conversation_member as cm")
    .innerJoin("person as p", "p.id", "cm.person_id")
    .leftJoin("membership as ms", (j) => j.onRef("ms.person_id", "=", "cm.person_id").on("ms.status", "=", "approved"))
    .select(["p.id", "p.full_name", "cm.role", "ms.department", "ms.is_admin"])
    .where("cm.conversation_id", "=", id)
    .orderBy("cm.role")
    .orderBy("p.full_name")
    .execute();
  return rows.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", role: r.role, department: r.department, isAdmin: !!r.is_admin }));
}

async function spaceDto(tx: Tx, id: string, me: string, isAdmin: boolean): Promise<SpaceDto> {
  const p = await loadSpace(tx, id, me, isAdmin);
  const { conv, member, manages } = p;
  let code = conv.code;
  if (manages && !code && conv.kind !== "general") code = (await tx.updateTable("conversation").set({ code: newJoinCode() }).where("id", "=", id).returning("code").executeTakeFirstOrThrow()).code;
  const inside = await tx.selectFrom("conversation").selectAll().where("parent_id", "=", id).orderBy("created_at").execute();
  const topics = inside.length ? await tx.selectFrom("conversation").select(["id", "parent_id"]).where("parent_id", "in", inside.map((c) => c.id)).execute() : [];
  const all = [conv, ...inside];
  const [mine, counts, photo, requests] = await Promise.all([
    summaries(tx, me, [...all.map((c) => c.id), ...topics.map((t) => t.id)]),
    tx.selectFrom("conversation_member").select(["conversation_id", sql<string>`count(*)`.as("n")]).where("conversation_id", "in", all.map((c) => c.id)).groupBy("conversation_id").execute(),
    tx.selectFrom("conversation_photo").select("updated_at").where("conversation_id", "=", id).executeTakeFirst(),
    manages
      ? tx.selectFrom("space_request as r").innerJoin("person as p", "p.id", "r.person_id").select(["p.id", "p.full_name", "r.created_at"]).where("r.conversation_id", "=", id).where("r.status", "=", "waiting").orderBy("r.created_at").execute()
      : [],
  ]);
  const summary = (cid: string): ConversationSummaryDto | undefined => mine.find((m) => m.id === cid);
  return {
    id: conv.id,
    kind: conv.kind as SpaceDto["kind"],
    name: conv.name!,
    description: conv.description,
    purpose: conv.purpose,
    visibility: conv.visibility,
    endsOn: conv.ends_on,
    adminsOnly: conv.admins_only,
    threads: conv.threads_on,
    reactions: conv.reactions_on,
    membersAdd: conv.members_add,
    archived: !!conv.archived_at,
    photoVersion: ver(photo?.updated_at),
    code: manages ? code : null,
    mine: !!member,
    canManage: manages,
    canAdd: conv.kind !== "general" && !conv.archived_at && (manages || (conv.kind === "cell" && conv.members_add && !!member)),
    notify: member?.notify ?? "all",
    members: await membersOf(tx, id),
    channels: all
      .filter((c) => c.id === id || summary(c.id) || manages || c.open)
      .map((c) => {
        const s = summary(c.id);
        const inTopics = topics.filter((t) => t.parent_id === c.id);
        return {
          id: c.id,
          name: c.id === id ? "general" : c.name!,
          description: c.id === id ? null : c.description,
          main: c.id === id,
          everyone: c.id === id || c.everyone,
          open: c.open,
          topicsOn: c.topics_on,
          memberCount: Number(counts.find((n) => n.conversation_id === c.id)?.n ?? 0),
          topicCount: inTopics.length,
          mine: !!s,
          unread: c.topics_on ? inTopics.reduce((n, t) => n + (summary(t.id)?.unread ?? 0), 0) : (s?.unread ?? 0),
          preview: s?.lastMessage ? `${s.lastMessage.senderName ? `${s.lastMessage.senderName.split(" ")[0]}: ` : ""}${s.lastMessage.preview}` : null,
        };
      }),
    requests: requests.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", at: r.created_at.toISOString() })),
  };
}

async function channelDto(tx: Tx, id: string, me: string, isAdmin: boolean): Promise<ChannelDetailDto> {
  const conv = await tx.selectFrom("conversation").selectAll().where("id", "=", id).executeTakeFirst();
  if (!conv || conv.kind === "direct" || conv.kind === "group" || conv.kind === "topic") throw notFound("Channel not found");
  // An open channel can be looked at by anyone in its space.
  const p: Place = conv.open && conv.parent_id ? { ...(await loadConversation(tx, conv.parent_id, me, { adminMayManage: true, isAdmin })), conv } : await loadConversation(tx, id, me, { adminMayManage: true, isAdmin });
  const members = await membersOf(tx, id);
  const mine = members.some((m) => m.personId === me);
  const topics = await tx.selectFrom("conversation").select("id").where("parent_id", "=", id).where("kind", "=", "topic").execute();
  return {
    id,
    spaceId: p.root.id,
    spaceName: p.root.name!,
    name: conv.parent_id ? conv.name! : "general",
    description: conv.description,
    main: !conv.parent_id,
    everyone: !conv.parent_id || conv.everyone,
    open: conv.open,
    topicsOn: conv.topics_on,
    mine,
    canManage: p.manages,
    members,
    topics: (await summaries(tx, me, topics.map((t) => t.id))).map((t) => ({
      id: t.id,
      name: t.title,
      emoji: t.emoji ?? "💬",
      unread: t.unread,
      preview: t.lastMessage ? `${t.lastMessage.senderName ? `${t.lastMessage.senderName.split(" ")[0]}: ` : ""}${t.lastMessage.preview}` : null,
      at: t.lastMessage?.at ?? t.lastMessageAt,
    })),
  };
}

/** A channel inside a space (never the space's own chat). */
async function loadChannel(tx: Tx, id: string, me: string, isAdmin: boolean) {
  const conv = await tx.selectFrom("conversation").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
  if (!conv || conv.kind !== "channel") throw notFound("Channel not found");
  const space = await loadSpace(tx, conv.parent_id!, me, isAdmin);
  const mine = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", id).where("person_id", "=", me).executeTakeFirst();
  if (!mine && !space.manages && !conv.open) throw notFound("Channel not found");
  return { conv, space, mine: !!mine };
}

export async function spaceRoutes(app: FastifyInstance) {
  const run = async <T>(req: Parameters<typeof requireMember>[0], fn: (c: { tx: Tx; me: string; admin: boolean; churchId: string }) => Promise<T>): Promise<T> => {
    const ctx = await requireMember(req);
    return withTenant(ctx.membership.churchId, (tx) => fn({ tx, me: ctx.personId, admin: ctx.membership.isAdmin, churchId: ctx.membership.churchId }));
  };

  /** What this person may start. Leaders create cells and meetings; administrators also create departments. */
  app.get("/spaces/can", async (req) => run(req, async ({ tx, me, admin, churchId }) => ({ lead: admin || (await isOrgLeader(tx, churchId, me)), admin })));

  /** Departments and cells you are not in. */
  app.get("/spaces/browse", async (req): Promise<BrowseSpaceDto[]> =>
    run(req, async ({ tx, me, admin }) => {
      const rows = await tx
        .selectFrom("conversation as c")
        .leftJoin("conversation_photo as ph", "ph.conversation_id", "c.id")
        .leftJoin("space_request as r", (j) => j.onRef("r.conversation_id", "=", "c.id").on("r.person_id", "=", me).on("r.status", "=", "waiting"))
        .select(["c.id", "c.kind", "c.name", "c.description", "c.purpose", "ph.updated_at", "r.person_id as asked", sql<string>`(select count(*) from conversation_member where conversation_id = c.id)`.as("n")])
        .where((e) => e.or([e("c.kind", "=", "dept"), e.and([e("c.kind", "=", "cell"), e("c.visibility", "=", "org")])]))
        .where("c.archived_at", "is", null)
        .where((e) => e.not(e.exists(e.selectFrom("conversation_member as m").select("m.person_id").whereRef("m.conversation_id", "=", "c.id").where("m.person_id", "=", me))))
        .orderBy("c.name")
        .execute();
      return rows.map((r) => ({ id: r.id, kind: r.kind as "cell" | "dept", name: r.name!, description: r.description, purpose: r.purpose, memberCount: Number(r.n), photoVersion: ver(r.updated_at), join: r.asked ? "waiting" : r.kind === "dept" && !admin ? "ask" : "open" }));
    }));

  app.post("/spaces", async (req, reply): Promise<SpaceDto> => {
    const b = parse(CreateSpaceSchema, req.body);
    const out = await run(req, async ({ tx, me, admin, churchId }) => {
      if (b.kind === "cell") {
        if (!admin && !(await isOrgLeader(tx, churchId, me))) throw forbidden("Leaders and administrators create cells. Ask yours to set one up.");
        const cell = await insertCell(tx, churchId, me, { name: b.name, description: b.description, leaderIds: [me], memberIds: [], purpose: b.purpose, visibility: b.visibility, endsOn: b.purpose === "project" ? b.endsOn : null });
        return spaceDto(tx, cell.id, me, admin);
      }
      if (!admin) throw forbidden("Only organization administrators create departments");
      const head = b.headId ?? me;
      if (!(await tx.selectFrom("membership").select("id").where("person_id", "=", head).where("status", "=", "approved").executeTakeFirst())) throw badRequest("NOT_MEMBERS", "The head must be a member of your organization");
      await tx.insertInto("department").values({ church_id: churchId, name: b.name, created_by: me }).execute().catch((err) => {
        if (isUniqueViolation(err, "department_church_name_idx")) throw conflict("DEPARTMENT_EXISTS", `${b.name} is already a department`);
        throw err;
      });
      // The database made its space.
      const conv = await tx.updateTable("conversation").set({ description: b.description || null }).where("kind", "=", "dept").where(sql<boolean>`lower(name) = lower(${b.name})`).returningAll().executeTakeFirstOrThrow();
      // The administrator who sets it up is in it; only the head leads it.
      await addPeople(tx, conv, [me], me);
      await addPeople(tx, conv, [head], me, "leader");
      await tx.updateTable("conversation_member").set({ role: sql`case when person_id = ${head} then 'leader' else 'member' end` }).where("conversation_id", "=", conv.id).where("person_id", "in", [me, head]).execute();
      await systemMessage(tx, churchId, conv.id, `${await personName(tx, me)} created the ${b.name} department`, { action: "dept.created" });
      await audit(tx, { churchId, actorId: me, action: "department.created", targetType: "cell", targetId: conv.id, data: { name: b.name } });
      if (head !== me) {
        await notify(tx, churchId, [head], "cell.added", { cellName: b.name, conversationId: conv.id, addedBy: await personName(tx, me), what: "department" });
        await changed(tx, churchId, conv.id, [head]);
      }
      return spaceDto(tx, conv.id, me, admin);
    });
    reply.code(201);
    return out;
  });

  app.get("/spaces/:id", async (req): Promise<SpaceDto> => run(req, ({ tx, me, admin }) => spaceDto(tx, parse(IdParam, req.params).id, me, admin)));

  app.patch("/spaces/:id", async (req): Promise<SpaceDto> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(UpdateSpaceSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv } = requireLead(await loadSpace(tx, id, me, admin, true));
      if (b.name !== undefined && b.name !== conv.name) {
        if (conv.kind === "general") throw badRequest("FIXED_NAME", "General keeps its name");
        await tx.updateTable("conversation").set({ name: b.name }).where("id", "=", id).execute().catch((err) => {
          if (isUniqueViolation(err, "conversation_dept_unique")) throw conflict("DEPARTMENT_EXISTS", `${b.name} is already a department`);
          throw err;
        });
        if (conv.kind === "dept") {
          // The same name on the organization's list and on people's profiles.
          await tx.updateTable("department").set({ name: b.name }).where(sql<boolean>`lower(name) = lower(${conv.name})`).execute();
          await tx.updateTable("membership").set({ department: b.name }).where(sql<boolean>`lower(department) = lower(${conv.name})`).execute();
        }
        await systemMessage(tx, churchId, id, `${await personName(tx, me)} renamed the ${nounOf(conv.kind)} to ${b.name}`, { action: "cell.renamed" });
      }
      const set = {
        ...(b.description !== undefined ? { description: b.description || null } : {}),
        ...(b.visibility !== undefined && conv.kind === "cell" ? { visibility: b.visibility } : {}),
        ...(b.endsOn !== undefined && conv.kind === "cell" ? { ends_on: b.endsOn } : {}),
        ...(b.adminsOnly !== undefined ? { admins_only: b.adminsOnly } : {}),
        ...(b.threads !== undefined ? { threads_on: b.threads } : {}),
        ...(b.reactions !== undefined ? { reactions_on: b.reactions } : {}),
        ...(b.membersAdd !== undefined && conv.kind === "cell" ? { members_add: b.membersAdd } : {}),
      };
      if (Object.keys(set).length) await tx.updateTable("conversation").set(set).where("id", "=", id).execute();
      await changed(tx, churchId, id);
      return spaceDto(tx, id, me, admin);
    });
  });

  /** A cell's leaders can archive it (read only) and bring it back, with everything inside it. */
  for (const on of [true, false]) {
    app.post(`/spaces/:id/${on ? "archive" : "restore"}`, async (req): Promise<SpaceDto> => {
      const { id } = parse(IdParam, req.params);
      return run(req, async ({ tx, me, admin, churchId }) => {
        const { conv } = requireLead(await loadSpace(tx, id, me, admin, true));
        if (conv.kind !== "cell") throw badRequest("NOT_A_CELL", "Only cells can be archived here");
        if (!!conv.archived_at === on) throw conflict("NO_CHANGE", on ? "This cell is already archived" : "This cell is not archived");
        if (!on) await assertRoom(tx, churchId, "cells");
        await setArchived(tx, id, on);
        await systemMessage(tx, churchId, id, on ? "This cell was archived. Its messages and files stay readable." : "This cell was reopened.", { action: `cell.${on ? "archived" : "unarchived"}` });
        await audit(tx, { churchId, actorId: me, action: on ? "cell.archived" : "cell.unarchived", targetType: "cell", targetId: id });
        await changed(tx, churchId, id);
        return spaceDto(tx, id, me, admin);
      });
    });
  }

  // ---- People ----

  app.post("/spaces/:id/people", async (req): Promise<SpaceDto> => {
    const { id } = parse(IdParam, req.params);
    const { personIds } = parse(PeopleSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const p = await loadSpace(tx, id, me, admin, true);
      requireLive(p.conv);
      if (p.conv.kind === "general") throw badRequest("AUTOMATIC", "Everyone in the organization is here already");
      if (!p.manages && !(p.conv.kind === "cell" && p.conv.members_add && p.member)) throw forbidden("Only leaders can add people here");
      const approved = await tx.selectFrom("membership").select("person_id").where("status", "=", "approved").where("person_id", "in", personIds).execute();
      if (approved.length !== new Set(personIds).size) throw badRequest("NOT_MEMBERS", "Everyone must be an approved member of your organization");
      const fresh = await addPeople(tx, p.conv, personIds, me);
      if (fresh.length) {
        await tx.updateTable("space_request").set({ status: "approved", decided_by: me, decided_at: new Date() }).where("conversation_id", "=", id).where("person_id", "in", fresh).execute();
        const by = await personName(tx, me);
        const names = await Promise.all(fresh.map((f) => personName(tx, f)));
        await systemMessage(tx, churchId, id, `${by} added ${namesList(names)}`, { action: "cell.members_added" });
        await notify(tx, churchId, fresh.filter((f) => f !== me), "cell.added", { cellName: p.conv.name!, conversationId: id, addedBy: by, what: nounOf(p.conv.kind) });
        await audit(tx, { churchId, actorId: me, action: "cell.members_added", targetType: "cell", targetId: id, data: { count: fresh.length } });
        await changed(tx, churchId, id);
      }
      return spaceDto(tx, id, me, admin);
    });
  });

  app.patch("/spaces/:id/people/:personId", async (req): Promise<SpaceDto> => {
    const { id, personId } = parse(MemberParam, req.params);
    const { role } = parse(CellRoleSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv } = requireLead(await loadSpace(tx, id, me, admin, true));
      if (conv.kind === "general") throw badRequest("AUTOMATIC", "Administrators lead General");
      if (role === "member") await keepOneLeader(tx, conv, personId);
      const r = await tx.updateTable("conversation_member").set({ role }).where("conversation_id", "=", id).where("person_id", "=", personId).where("role", "!=", role).returning("person_id").executeTakeFirst();
      if (r) {
        const who = await personName(tx, personId);
        await systemMessage(tx, churchId, id, role === "leader" ? `${who} is now a leader` : `${who} is no longer a leader`, { action: "cell.role" });
        await changed(tx, churchId, id);
      }
      return spaceDto(tx, id, me, admin);
    });
  });

  /** Leaders remove someone, or a person leaves a cell. */
  app.delete("/spaces/:id/people/:personId", async (req): Promise<{ ok: true }> => {
    const { id, personId } = parse(MemberParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const p = await loadSpace(tx, id, me, admin, true);
      const self = personId === me;
      if (p.conv.kind === "general") throw badRequest("AUTOMATIC", "Everyone in the organization is in General");
      if (p.conv.kind === "dept" && !p.manages) throw forbidden("Department membership is managed by your organization. Ask an administrator to change yours.");
      if (!self) requireLead(p);
      if (p.conv.kind === "cell") await keepOneLeader(tx, p.conv, personId);
      const who = await personName(tx, personId);
      const gone = await tx.deleteFrom("conversation_member").where("conversation_id", "=", id).where("person_id", "=", personId).returning("person_id").executeTakeFirst();
      if (!gone) throw notFound("That person is not here");
      if (p.conv.kind === "dept") await tx.updateTable("membership").set({ department: null }).where("person_id", "=", personId).where(sql<boolean>`lower(department) = lower(${p.conv.name})`).execute();
      await systemMessage(tx, churchId, id, self ? `${who} left` : `${await personName(tx, me)} removed ${who}`, { action: self ? "cell.left" : "cell.member_removed" });
      await changed(tx, churchId, id, [personId]);
      await changed(tx, churchId, id);
      await audit(tx, { churchId, actorId: me, action: self ? "cell.left" : "cell.member_removed", targetType: "cell", targetId: id, data: { personId } });
      return { ok: true };
    });
  });

  /** Join a cell that is open to the organization, or ask to join a department. */
  app.post("/spaces/:id/join", async (req): Promise<{ status: "joined" | "waiting" }> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const conv = await tx.selectFrom("conversation").selectAll().where("id", "=", id).executeTakeFirst();
      if (!conv || conv.archived_at || !(conv.kind === "dept" || (conv.kind === "cell" && conv.visibility === "org"))) throw notFound("Space not found");
      if (conv.kind === "cell" || admin) {
        await joined(tx, conv, me, churchId);
        return { status: "joined" };
      }
      if (await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", id).where("person_id", "=", me).executeTakeFirst()) return { status: "joined" };
      const fresh = await tx
        .insertInto("space_request")
        .values({ conversation_id: id, church_id: churchId, person_id: me })
        .onConflict((c) => c.columns(["conversation_id", "person_id"]).doUpdateSet({ status: "waiting", created_at: new Date(), decided_by: null, decided_at: null }).where("space_request.status", "!=", "waiting"))
        .returning("person_id")
        .executeTakeFirst();
      if (fresh) {
        const leads = (await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", id).where("role", "=", "leader").execute()).map((r) => r.person_id);
        const to = leads.length ? leads : await churchAdminIds(tx);
        await notify(tx, churchId, to, "space.request", { byName: await personName(tx, me), spaceName: conv.name!, conversationId: id, personId: me });
      }
      return { status: "waiting" };
    });
  });

  app.post("/spaces/join-code", async (req): Promise<{ id: string }> => {
    const { code } = parse(JoinByCodeSchema, req.body);
    return run(req, async ({ tx, me, churchId }) => {
      const conv = await tx.selectFrom("conversation").selectAll().where("code", "=", code).where("archived_at", "is", null).executeTakeFirst();
      if (!conv) throw notFound("No space in your organization uses that code. Check it with the person who gave it to you.");
      await joined(tx, conv, me, churchId);
      return { id: conv.id };
    });
  });

  app.post("/spaces/:id/requests/:personId", async (req): Promise<SpaceDto> => {
    const { id, personId } = parse(MemberParam, req.params);
    const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv } = requireLead(await loadSpace(tx, id, me, admin, true));
      const r = await tx.updateTable("space_request").set({ status: approve ? "approved" : "declined", decided_by: me, decided_at: new Date() }).where("conversation_id", "=", id).where("person_id", "=", personId).where("status", "=", "waiting").returning("person_id").executeTakeFirst();
      if (!r) throw conflict("ANSWERED", "Someone has already answered this request");
      const still = await tx.selectFrom("membership").select(["id", "department"]).where("person_id", "=", personId).where("status", "=", "approved").executeTakeFirst();
      if (approve && !still) throw badRequest("NOT_MEMBERS", "This person has left the organization");
      if (approve) {
        await addPeople(tx, conv, [personId], me);
        // Their first department becomes the one on their profile.
        if (conv.kind === "dept" && !still!.department) await tx.updateTable("membership").set({ department: conv.name }).where("id", "=", still!.id).execute();
        await systemMessage(tx, churchId, id, `${await personName(tx, personId)} joined`, { action: "cell.joined" });
        await changed(tx, churchId, id);
      }
      await notify(tx, churchId, [personId], "space.decision", { spaceName: conv.name!, approved: approve, conversationId: id });
      return spaceDto(tx, id, me, admin);
    });
  });

  // ---- Channels and topics ----

  app.post("/spaces/:id/channels", async (req, reply): Promise<ChannelDetailDto> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(CreateChannelSchema, req.body);
    const out = await run(req, async ({ tx, me, admin, churchId }) => {
      const { conv } = requireLead(await loadSpace(tx, id, me, admin, true));
      requireLive(conv);
      const ch = await tx
        .insertInto("conversation")
        .values({ church_id: churchId, kind: "channel", parent_id: id, name: b.name, description: b.description || null, everyone: b.everyone, open: !b.everyone && b.open, topics_on: b.topics, created_by: me })
        .returningAll()
        .executeTakeFirstOrThrow();
      if (b.everyone) {
        await tx
          .insertInto("conversation_member")
          .columns(["conversation_id", "church_id", "person_id", "role", "added_by"])
          .expression((e) => e.selectFrom("conversation_member").select((x) => [x.val(ch.id).as("a"), "church_id", "person_id", "role", x.val(me).as("b")]).where("conversation_id", "=", id))
          .execute();
      }
      await addPeople(tx, ch, [me], me, "leader");
      await systemMessage(tx, churchId, ch.id, `${await personName(tx, me)} created #${b.name}`, { action: "channel.created" });
      await changed(tx, churchId, id);
      return channelDto(tx, ch.id, me, admin);
    });
    reply.code(201);
    return out;
  });

  app.get("/channels/:id", async (req): Promise<ChannelDetailDto> => run(req, ({ tx, me, admin }) => channelDto(tx, parse(IdParam, req.params).id, me, admin)));

  app.patch("/channels/:id", async (req): Promise<ChannelDetailDto> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(UpdateChannelSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, space } = await loadChannel(tx, id, me, admin);
      requireLead(space);
      await tx
        .updateTable("conversation")
        .set({ ...(b.name !== undefined ? { name: b.name } : {}), ...(b.open !== undefined && !conv.everyone ? { open: b.open } : {}), topics_on: b.topics ?? conv.topics_on })
        .where("id", "=", id)
        .execute();
      await changed(tx, churchId, space.conv.id);
      return channelDto(tx, id, me, admin);
    });
  });

  /** Delete a channel with its topics, messages and files. */
  app.delete("/channels/:id", async (req): Promise<{ ok: true }> => {
    const { id } = parse(IdParam, req.params);
    const keys = await run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, space } = await loadChannel(tx, id, me, admin);
      requireLead(space);
      const files = await tx
        .selectFrom("shared_file")
        .select(["id", "storage_key"])
        .where((e) => e.or([e("conversation_id", "=", id), e("conversation_id", "in", e.selectFrom("conversation").select("id").where("parent_id", "=", id))]))
        .execute();
      // Files forwarded elsewhere move with their copy, so they keep working there.
      const kept = files.length
        ? await tx.selectFrom("message as m").innerJoin("conversation as c", "c.id", "m.conversation_id").select(["m.file_id", "m.conversation_id"]).where("m.file_id", "in", files.map((f) => f.id)).where("m.deleted_at", "is", null).where("c.id", "!=", id).where(sql<boolean>`c.parent_id is distinct from ${id}`).execute()
        : [];
      for (const k of kept) await tx.updateTable("shared_file").set({ conversation_id: k.conversation_id }).where("id", "=", k.file_id!).execute();
      await tx.deleteFrom("conversation").where("id", "=", id).execute();
      await audit(tx, { churchId, actorId: me, action: "channel.deleted", targetType: "cell", targetId: space.conv.id, data: { name: conv.name } });
      await changed(tx, churchId, space.conv.id);
      return files.filter((f) => !kept.some((k) => k.file_id === f.id)).map((f) => f.storage_key);
    });
    for (const k of keys) await getStorage()?.remove(k).catch((err) => req.log.warn({ err }, "could not remove a deleted channel's file"));
    return { ok: true };
  });

  app.post("/channels/:id/join", async (req): Promise<{ ok: true }> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, space } = await loadChannel(tx, id, me, admin);
      requireLive(conv);
      if (!space.member) throw forbidden("Join the space first");
      if (!conv.open && !space.manages) throw forbidden("A leader adds people to this channel");
      const fresh = await addPeople(tx, conv, [me], null, space.member.role);
      if (fresh.length) await systemMessage(tx, churchId, id, `${await personName(tx, me)} joined #${conv.name}`, { action: "channel.joined" });
      await changed(tx, churchId, id);
      return { ok: true };
    });
  });

  app.post("/channels/:id/people", async (req): Promise<ChannelDetailDto> => {
    const { id } = parse(IdParam, req.params);
    const { personIds } = parse(PeopleSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, space } = await loadChannel(tx, id, me, admin);
      requireLead(space);
      requireLive(conv);
      const inSpace = await tx.selectFrom("conversation_member").select(["person_id", "role"]).where("conversation_id", "=", space.conv.id).where("person_id", "in", personIds).execute();
      if (inSpace.length !== new Set(personIds).size) throw badRequest("NOT_IN_SPACE", "People must be in the space first");
      const fresh = [...(await addPeople(tx, conv, inSpace.filter((p) => p.role === "leader").map((p) => p.person_id), me, "leader")), ...(await addPeople(tx, conv, inSpace.filter((p) => p.role !== "leader").map((p) => p.person_id), me))];
      if (fresh.length) {
        await systemMessage(tx, churchId, id, `${await personName(tx, me)} added ${namesList(await Promise.all(fresh.map((f) => personName(tx, f))))}`, { action: "channel.added" });
        await changed(tx, churchId, id);
      }
      return channelDto(tx, id, me, admin);
    });
  });

  app.delete("/channels/:id/people/:personId", async (req): Promise<{ ok: true }> => {
    const { id, personId } = parse(MemberParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, space } = await loadChannel(tx, id, me, admin);
      if (conv.everyone) throw badRequest("AUTOMATIC", "Everyone in the space is in this channel");
      if (personId !== me) requireLead(space);
      const gone = await tx.deleteFrom("conversation_member").where("conversation_id", "=", id).where("person_id", "=", personId).returning("person_id").executeTakeFirst();
      if (!gone) throw notFound("That person is not here");
      await systemMessage(tx, churchId, id, personId === me ? `${await personName(tx, me)} left` : `${await personName(tx, me)} removed ${await personName(tx, personId)}`, { action: "channel.left" });
      await changed(tx, churchId, id, [personId]);
      return { ok: true };
    });
  });

  app.post("/channels/:id/topics", async (req, reply): Promise<{ id: string }> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(CreateTopicSchema, req.body);
    const out = await run(req, async ({ tx, me, admin, churchId }) => {
      const { conv, mine } = await loadChannel(tx, id, me, admin);
      requireLive(conv);
      if (!mine) throw forbidden("Join the channel first");
      if (!conv.topics_on) throw badRequest("NO_TOPICS", "Topics are off in this channel");
      const t = await tx.insertInto("conversation").values({ church_id: churchId, kind: "topic", parent_id: id, name: b.name, emoji: b.emoji, created_by: me }).returning("id").executeTakeFirstOrThrow();
      await tx
        .insertInto("conversation_member")
        .columns(["conversation_id", "church_id", "person_id", "role", "added_by"])
        .expression((e) => e.selectFrom("conversation_member").select((x) => [x.val(t.id).as("a"), "church_id", "person_id", "role", x.val(me).as("b")]).where("conversation_id", "=", id))
        .execute();
      await systemMessage(tx, churchId, t.id, `${await personName(tx, me)} started the topic ${b.name}`, { action: "topic.created" });
      await changed(tx, churchId, t.id);
      return t;
    });
    reply.code(201);
    return out;
  });

  // ---- How one person keeps a conversation ----

  app.put("/conversations/:id/mine", async (req): Promise<ConversationSummaryDto> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(MyConversationSchema, req.body);
    return run(req, async ({ tx, me, churchId }) => {
      const { conv } = await loadConversation(tx, id, me);
      if (b.shelf && conv.kind === "general") throw badRequest("FIXED", "General always stays in your list");
      if (b.shelf === "cleared" && !conv.archived_at) throw badRequest("NOT_ARCHIVED", "Only archived spaces can be removed from your list");
      const set = {
        ...(b.pinned !== undefined ? { pinned_at: b.pinned ? new Date() : null } : {}),
        ...(b.favourite !== undefined ? { favourite: b.favourite } : {}),
        ...(b.notify !== undefined ? { notify: b.notify, muted_until: null } : {}),
        ...(b.muteHours !== undefined ? (b.muteHours === null ? { notify: "mute" as const, muted_until: null } : b.muteHours === 0 ? { notify: "all" as const, muted_until: null } : { muted_until: new Date(Date.now() + b.muteHours * 3_600_000) }) : {}),
        ...(b.markedUnread !== undefined ? { marked_unread: b.markedUnread } : {}),
        ...(b.shelf !== undefined ? { shelf: b.shelf, ...(b.shelf ? { pinned_at: null } : {}) } : {}),
      };
      if (Object.keys(set).length) await tx.updateTable("conversation_member").set(set).where("conversation_id", "=", id).where("person_id", "=", me).execute();
      await changed(tx, churchId, id, [me]);
      return (await summaries(tx, me, [id]))[0]!;
    });
  });

  /** Leave a group chat. */
  app.post("/conversations/:id/leave", async (req): Promise<{ ok: true }> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, churchId }) => {
      const { conv } = await loadConversation(tx, id, me);
      if (conv.kind !== "group") throw badRequest("NOT_A_GROUP", "Leave this from its details instead");
      await tx.deleteFrom("conversation_member").where("conversation_id", "=", id).where("person_id", "=", me).execute();
      await systemMessage(tx, churchId, id, `${await personName(tx, me)} left`, { action: "group.left" });
      await changed(tx, churchId, id, [me]);
      return { ok: true };
    });
  });

  // ---- One person, as Spaces shows them ----

  app.get("/people/:id/profile", async (req): Promise<PersonProfileDto> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      const p = await tx.selectFrom("membership as m").innerJoin("person as p", "p.id", "m.person_id").select(["p.full_name", "m.is_admin"]).where("m.person_id", "=", id).where("m.status", "=", "approved").executeTakeFirst();
      // Someone who blocked you is not here, the same as in the directory.
      const blocks = id === me ? { byMe: false, byThem: false } : await blockState(me, id);
      if (!p || blocks.byThem) throw notFound("Person not found");
      const theirs = await tx
        .selectFrom("conversation as c")
        .innerJoin("conversation_member as t", (j) => j.onRef("t.conversation_id", "=", "c.id").on("t.person_id", "=", id))
        .leftJoin("conversation_member as y", (j) => j.onRef("y.conversation_id", "=", "c.id").on("y.person_id", "=", me))
        .leftJoin("conversation_photo as ph", "ph.conversation_id", "c.id")
        .select(["c.id", "c.kind", "c.name", "c.purpose", "ph.updated_at", "y.person_id as mine", sql<string>`(select count(*) from conversation_member where conversation_id = c.id)`.as("n")])
        .where("c.kind", "in", ["general", "dept", "cell"])
        .where("c.archived_at", "is", null)
        .orderBy(sql`array_position(array['general','dept','cell'], c.kind::text)`)
        .orderBy("c.name")
        .execute();
      const waiting = id === me ? await tx.selectFrom("space_request as r").innerJoin("conversation as c", "c.id", "r.conversation_id").select("c.name").where("r.person_id", "=", me).where("r.status", "=", "waiting").where("c.kind", "=", "dept").execute() : [];
      const chat =
        id === me
          ? undefined
          : await tx
              .selectFrom("conversation as c")
              .innerJoin("conversation_member as a", (j) => j.onRef("a.conversation_id", "=", "c.id").on("a.person_id", "=", me))
              .innerJoin("conversation_member as b", (j) => j.onRef("b.conversation_id", "=", "c.id").on("b.person_id", "=", id))
              .select("c.id")
              .where("c.kind", "=", "direct")
              .executeTakeFirst();
      const files = await tx
        .selectFrom("shared_file as f")
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "f.conversation_id").on("cm.person_id", "=", me))
        .select(["f.id", "f.conversation_id", "f.name", "f.mime", "f.size_bytes"])
        .where("f.uploader_id", "=", id)
        .where("f.status", "=", "ready")
        .orderBy("f.created_at", "desc")
        .limit(10)
        .execute();
      const lead = id !== me && (admin || (await isOrgLeader(tx, churchId, me)));
      const called = lead ? (await calledOf(tx, [id]))[0] : undefined;
      return {
        personId: id,
        fullName: p.full_name ?? "Member",
        isAdmin: p.is_admin,
        departments: theirs.filter((c) => c.kind === "dept").map((c) => c.name!),
        waitingFor: waiting.map((w) => w.name!),
        shared: theirs.filter((c) => c.mine).map((c) => ({ id: c.id, kind: c.kind as "cell", name: c.name!, purpose: c.purpose, memberCount: Number(c.n), photoVersion: ver(c.updated_at) })),
        files: files.map((f) => ({ id: f.id, conversationId: f.conversation_id, name: f.name, mime: f.mime, size: Number(f.size_bytes), url: fileUrl(f.id) })),
        chatId: chat?.id ?? null,
        blockedByMe: blocks.byMe,
        called: called ? { title: called.title, name: called.name } : null,
      };
    });
  });

  // ---- Names and titles ----

  app.get("/spaces/:id/names", async (req): Promise<CalledDto[]> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, admin }) => {
      requireLead(await loadSpace(tx, id, me, admin));
      return calledOf(tx, (await membersOf(tx, id)).map((m) => m.personId).filter((p) => p !== me));
    });
  });
  /** Names for people a leader is writing to. */
  app.post("/people/names", async (req): Promise<CalledDto[]> => {
    const { personIds } = parse(z.object({ personIds: z.array(z.string().uuid()).max(1000) }), req.body);
    return run(req, async ({ tx, me }) => {
      const hidden = await blockedEitherWay(me);
      return calledOf(tx, personIds.filter((p) => !hidden.has(p)));
    });
  });
  app.put("/people/:id/names", async (req): Promise<CalledDto> => {
    const { id } = parse(IdParam, req.params);
    const b = parse(CalledSchema, req.body);
    return run(req, async ({ tx, me, admin, churchId }) => {
      if (!admin && !(await isOrgLeader(tx, churchId, me))) throw forbidden("Leaders set how people are addressed");
      const r = await tx.updateTable("membership").set({ called_title: b.title || null, called_name: b.name || null }).where("person_id", "=", id).where("status", "=", "approved").returning("id").executeTakeFirst();
      if (!r) throw notFound("Person not found");
      return (await calledOf(tx, [id]))[0]!;
    });
  });

  // ---- A space's picture ----

  await app.register(async (raw) => {
    raw.removeAllContentTypeParsers();
    raw.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: AVATAR_MAX_BYTES }, (_req, body, done) => done(null, body));
    raw.put("/spaces/:id/photo", { bodyLimit: AVATAR_MAX_BYTES }, async (req): Promise<{ photoVersion: string }> => {
      const { id } = parse(IdParam, req.params);
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const mime = sniffImage(bytes);
      if (!mime) throw badRequest("NOT_AN_IMAGE", "Use a JPEG, PNG or WebP picture");
      return run(req, async ({ tx, me, admin, churchId }) => {
        requireLead(await loadSpace(tx, id, me, admin));
        const r = await tx
          .insertInto("conversation_photo")
          .values({ conversation_id: id, church_id: churchId, mime, bytes })
          .onConflict((c) => c.column("conversation_id").doUpdateSet({ mime, bytes, updated_at: new Date() }))
          .returning("updated_at")
          .executeTakeFirstOrThrow();
        await changed(tx, churchId, id);
        return { photoVersion: ver(r.updated_at)! };
      });
    });
  });
  app.delete("/spaces/:id/photo", async (req): Promise<{ photoVersion: null }> => {
    const { id } = parse(IdParam, req.params);
    return run(req, async ({ tx, me, admin, churchId }) => {
      requireLead(await loadSpace(tx, id, me, admin));
      await tx.deleteFrom("conversation_photo").where("conversation_id", "=", id).execute();
      await changed(tx, churchId, id);
      return { photoVersion: null };
    });
  });
  /** Anyone in the organization may see it: it is shown while browsing. */
  app.get("/spaces/:id/photo", async (req, reply) => {
    const { id } = parse(IdParam, req.params);
    const p = await run(req, ({ tx }) => tx.selectFrom("conversation_photo").selectAll().where("conversation_id", "=", id).executeTakeFirst());
    if (!p) throw notFound();
    reply.header("cache-control", "private, max-age=604800");
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-security-policy", "default-src 'none'; sandbox");
    reply.header("content-type", p.mime);
    return reply.send(p.bytes);
  });
}

async function joined(tx: Tx, conv: ConversationRow, me: string, churchId: string) {
  const fresh = await addPeople(tx, conv, [me], null);
  if (!fresh.length) return;
  await tx.updateTable("space_request").set({ status: "approved", decided_at: new Date() }).where("conversation_id", "=", conv.id).where("person_id", "=", me).execute();
  await systemMessage(tx, churchId, conv.id, `${await personName(tx, me)} joined`, { action: "cell.joined" });
  await publish(tx, { churchId, conversationId: conv.id, event: { type: "conversation", conversationId: conv.id } });
}

async function keepOneLeader(tx: Tx, conv: ConversationRow, personId: string) {
  const leads = await tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", conv.id).where("role", "=", "leader").execute();
  if (leads.length === 1 && leads[0]!.person_id === personId) throw conflict("LAST_LEADER", `A ${nounOf(conv.kind)} needs at least one leader. Make someone else a leader first.`);
}
