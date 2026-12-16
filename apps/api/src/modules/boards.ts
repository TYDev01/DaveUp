// Vision boards: dreams as cards, private by default. A shared board belongs
// to an organization and is separate: cards can be copied into one, but the
// personal board never changes and its goals and memories are not copied.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { BoardSchema, BoardUpdateSchema, CardAchievedSchema, CardSchema, CardUpdateSchema, type Access, type BoardCardDto, type BoardConfig, type BoardDto, type CardDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { requireAuth, requireMember } from "../lib/context";
import { badRequest, conflict, notFound, parse } from "../lib/errors";
import { fileHref, itemFor, membersOf, nameOf, ownFile, touch, type ItemRow } from "../lib/together";
import { myItems, tasksOf } from "./projects";

const IdParam = z.object({ id: z.string().uuid() });
const CardParam = IdParam.extend({ cardId: z.string().uuid() });
const CARDS_MAX = 200;

export async function boardRoutes(app: FastifyInstance) {
  const card = async (item: ItemRow, mine: Access): Promise<BoardCardDto> => {
    const n = await ownerDb.selectFrom("board_card").select(sql<string>`count(*)`.as("n")).where("board_id", "=", item.id).executeTakeFirstOrThrow();
    return { id: item.id, title: item.title, year: (item.config as BoardConfig).year, shared: !!item.church_id, members: item.church_id ? (await membersOf({ item_id: item.id, entry_id: null }, item.owner_id)).length : 1, mine, ownerName: await nameOf(item.owner_id), cards: Number(n.n), updatedAt: item.updated_at.toISOString() };
  };

  async function board(personId: string, id: string): Promise<BoardDto> {
    const { item, access } = await itemFor(personId, id, "view", "board");
    const c = item.config as BoardConfig;
    const rows = await ownerDb
      .selectFrom("board_card as b")
      .innerJoin("person as p", "p.id", "b.added_by")
      .leftJoin("journal_entry as g", (j) => j.onRef("g.id", "=", "b.goal_id").on("g.person_id", "=", personId).on("g.deleted_at", "is", null))
      .selectAll("b")
      .select(["p.full_name", "g.title as goal_title", "g.body as goal_body", "g.id as gid"])
      .where("b.board_id", "=", id)
      .orderBy("b.position")
      .execute();
    const [base, people, tasks, church] = await Promise.all([card(item, access), membersOf({ item_id: id, entry_id: null }, item.owner_id), tasksOf(id, personId, access), item.church_id ? ownerDb.selectFrom("church").select("name").where("id", "=", item.church_id).executeTakeFirst() : null]);
    return {
      ...base,
      areas: c.areas,
      group: c.group,
      // Reviews are the owner's own rhythm.
      review: access === "owner" ? c.review : "off",
      reviewOn: access === "owner" ? c.reviewOn : null,
      reviewAt: access === "owner" ? c.reviewAt : null,
      churchName: church?.name ?? null,
      people,
      tasks,
      items: rows.map((r): CardDto => ({ id: r.id, kind: r.kind, title: r.title, description: r.description, area: r.area, photoUrl: r.photo_id ? fileHref(r.photo_id) : null, photoId: r.photo_id, targetOn: r.target_on, targetYear: r.target_year, status: r.status, achievedOn: r.achieved_on, sensitive: r.sensitive, goal: r.gid ? { id: r.gid, title: r.goal_title || (r.goal_body ?? "").split("\n")[0] || "Goal" } : null, addedBy: r.full_name ?? "Member" })),
    };
  }

  app.get("/boards", async (req): Promise<BoardCardDto[]> => {
    const { personId } = requireAuth(req);
    return Promise.all((await myItems(personId, "board")).map((b) => card(b.item, b.access)));
  });

  app.post("/boards", async (req, reply): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const b = parse(BoardSchema, req.body);
    const churchId = b.group ? (await requireMember(req)).membership.churchId : null;
    let areas = b.areas;
    let cards: Awaited<ReturnType<typeof copyable>> = [];
    if (b.copy) {
      const { item } = await itemFor(personId, b.copy.boardId, "owner", "board");
      cards = await copyable(item.id, b.copy.cardIds);
      areas = areas.length ? areas : [...new Set(cards.map((c) => c.area).filter((a): a is string => !!a))];
    }
    const cfg: BoardConfig = { year: b.year, areas, group: b.group, review: "off", reviewOn: null, reviewAt: null };
    const id = await ownerDb.transaction().execute(async (tx) => {
      const { id } = await tx.insertInto("collab_item").values({ type: "board", owner_id: personId, church_id: churchId, title: b.title, config: JSON.stringify(cfg) }).returning("id").executeTakeFirstOrThrow();
      // Goal links, tasks and memories stay behind.
      if (cards.length) await tx.insertInto("board_card").values(cards.map((c, i) => ({ board_id: id, kind: c.kind, title: c.title, description: c.description, area: c.area, photo_id: c.photo_id, target_on: c.target_on, target_year: c.target_year, status: c.status, achieved_on: c.achieved_on, position: i + 1, added_by: personId }))).execute();
      return id;
    });
    reply.code(201);
    return board(personId, id);
  });
  async function copyable(boardId: string, ids: string[]) {
    const rows = await ownerDb.selectFrom("board_card").selectAll().where("board_id", "=", boardId).where("id", "in", ids).orderBy("position").execute();
    if (rows.length !== new Set(ids).size) throw badRequest("NO_CARD", "A card you chose is no longer on your board");
    return rows;
  }

  app.get("/boards/:id", async (req) => board(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.patch("/boards/:id", async (req): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(BoardUpdateSchema, req.body);
    const { item } = await itemFor(personId, id, "edit", "board");
    const c = item.config as BoardConfig;
    const areas = b.areas ? b.areas.filter((a, i) => b.areas!.findIndex((x) => x.toLowerCase() === a.toLowerCase()) === i) : c.areas;
    const next: BoardConfig = { year: b.year !== undefined ? b.year : c.year, areas, group: item.church_id ? (b.group ?? c.group) : null, review: b.review ?? c.review, reviewOn: b.reviewOn !== undefined ? b.reviewOn : c.reviewOn, reviewAt: b.reviewAt !== undefined ? b.reviewAt : c.reviewAt };
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("collab_item").set({ title: b.title ?? item.title, config: JSON.stringify(next), updated_at: new Date() }).where("id", "=", id).execute();
      if (b.areas) {
        // All at once, so two areas can swap names. Cards in a removed area have none.
        const map = { ...Object.fromEntries(areas.map((a) => [a, a])), ...(b.renamed ?? {}) };
        const cards = await tx.selectFrom("board_card").select(["id", "area"]).where("board_id", "=", id).where("area", "is not", null).execute();
        for (const k of cards) {
          const to = map[k.area!];
          const keep = to && areas.includes(to) ? to : null;
          if (keep !== k.area) await tx.updateTable("board_card").set({ area: keep }).where("id", "=", k.id).execute();
        }
      }
    });
    return board(personId, id);
  });

  async function check(personId: string, b: { photoId?: string | null; goalId?: string | null }, was?: { photo_id: string | null; goal_id: string | null }) {
    if (b.photoId && b.photoId !== was?.photo_id) await ownFile(personId, b.photoId, true);
    if (b.goalId && b.goalId !== was?.goal_id) {
      const g = await ownerDb.selectFrom("journal_entry").select("id").where("id", "=", b.goalId).where("person_id", "=", personId).where("kind", "=", "goal").where("deleted_at", "is", null).executeTakeFirst();
      if (!g) throw badRequest("NO_GOAL", "Choose one of your goals");
    }
  }

  app.post("/boards/:id/cards", async (req, reply): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(CardSchema, req.body);
    const { item } = await itemFor(personId, id, "edit", "board");
    if (b.area && !(item.config as BoardConfig).areas.includes(b.area)) throw badRequest("NO_AREA", "Choose a life area on this board");
    await check(personId, b);
    const at = await ownerDb.selectFrom("board_card").select([sql<number>`coalesce(max(position), 0)`.as("max"), sql<string>`count(*)`.as("n")]).where("board_id", "=", id).executeTakeFirstOrThrow();
    if (Number(at.n) >= CARDS_MAX) throw conflict("FULL", `A board can have up to ${CARDS_MAX} cards`);
    await ownerDb
      .insertInto("board_card")
      .values({ board_id: id, kind: b.kind, title: b.title, description: b.description, area: b.area, photo_id: b.photoId, target_on: b.targetOn, target_year: b.targetYear, status: b.status, achieved_on: b.status === "achieved" ? new Date().toISOString().slice(0, 10) : null, sensitive: b.sensitive, goal_id: b.goalId, position: Number(at.max) + 1, added_by: personId })
      .execute();
    await touch(ownerDb, id);
    reply.code(201);
    return board(personId, id);
  });

  const cardRow = async (boardId: string, cardId: string) => {
    const r = await ownerDb.selectFrom("board_card").selectAll().where("id", "=", cardId).where("board_id", "=", boardId).executeTakeFirst();
    if (!r) throw notFound("Card not found");
    return r;
  };

  app.patch("/boards/:id/cards/:cardId", async (req): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const { id, cardId } = parse(CardParam, req.params);
    const b = parse(CardUpdateSchema, req.body);
    const { item } = await itemFor(personId, id, "edit", "board");
    const was = await cardRow(id, cardId);
    if (b.area && b.area !== was.area && !(item.config as BoardConfig).areas.includes(b.area)) throw badRequest("NO_AREA", "Choose a life area on this board");
    await check(personId, b, was);
    let position: number | undefined;
    if (b.move) {
      const all = await ownerDb.selectFrom("board_card").select(["id", "position"]).where("board_id", "=", id).orderBy("position").execute();
      const i = all.findIndex((x) => x.id === cardId);
      const [a, z] = b.move === "earlier" ? [all[i - 2], all[i - 1]] : [all[i + 1], all[i + 2]];
      // Halfway between its new neighbours; already at the end stays put.
      if (b.move === "earlier" ? z : a) position = b.move === "earlier" ? ((a?.position ?? z!.position - 2) + z!.position) / 2 : (a!.position + (z?.position ?? a!.position + 2)) / 2;
    }
    await ownerDb
      .updateTable("board_card")
      .set({
        ...(b.kind !== undefined ? { kind: b.kind } : {}),
        ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.description !== undefined ? { description: b.description } : {}),
        ...(b.area !== undefined ? { area: b.area } : {}),
        ...(b.photoId !== undefined ? { photo_id: b.photoId } : {}),
        ...(b.targetOn !== undefined ? { target_on: b.targetOn } : {}),
        ...(b.targetYear !== undefined ? { target_year: b.targetYear } : {}),
        ...(b.sensitive !== undefined ? { sensitive: b.sensitive } : {}),
        ...(b.goalId !== undefined ? { goal_id: b.goalId } : {}),
        ...(b.status !== undefined ? { status: b.status, achieved_on: b.status === "achieved" ? (was.achieved_on ?? new Date().toISOString().slice(0, 10)) : null } : {}),
        ...(position !== undefined ? { position } : {}),
        updated_at: new Date(),
      })
      .where("id", "=", cardId)
      .execute();
    await touch(ownerDb, id);
    return board(personId, id);
  });

  app.delete("/boards/:id/cards/:cardId", async (req): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const { id, cardId } = parse(CardParam, req.params);
    await itemFor(personId, id, "edit", "board");
    await cardRow(id, cardId);
    await ownerDb.deleteFrom("board_card").where("id", "=", cardId).execute();
    return board(personId, id);
  });

  /** "You did it!": the date, and a win or testimony kept in my own Journal as Only me. */
  app.post("/boards/:id/cards/:cardId/achieved", async (req): Promise<BoardDto> => {
    const { personId } = requireAuth(req);
    const { id, cardId } = parse(CardParam, req.params);
    const b = parse(CardAchievedSchema, req.body);
    await itemFor(personId, id, "edit", "board");
    const c = await cardRow(id, cardId);
    const photoId = await ownFile(personId, b.memory?.photoId, true);
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("board_card").set({ status: "achieved", achieved_on: b.on, updated_at: new Date() }).where("id", "=", cardId).execute();
      if (b.memory)
        await tx
          .insertInto("journal_entry")
          .values({ person_id: personId, kind: "win", title: b.memory.title || c.title.slice(0, 120), body: b.memory.story, tags: [b.memory.kind === "testimony" ? "Testimony" : "Vision board"], details: JSON.stringify(photoId ? { photoId } : {}) })
          .execute();
    });
    await touch(ownerDb, id);
    return board(personId, id);
  });
}
