// "Your Line" on Home (V3). Your discipler, the people you disciple, and how
// far the line reaches below them. Deeper in the line only names and counts
// are shown: growth details stay between each disciple and their discipler.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { LINE_MAX_FAVORITES, LINE_STATUSES, LINE_TRYBE_MAX, MAX_ACTIVE_DISCIPLES, type LineBranchDto, type LineDto, type LinePersonDto, type LineScoresDto, type LineStatsDto } from "@daveup/shared";
import { withTenant, type Tx } from "../db/pool";
import { requireMember } from "../lib/context";
import { badRequest, notFound, parse } from "../lib/errors";
import { progressPoints } from "./cycles";

const PersonParam = z.object({ personId: z.string().uuid() });
const FavoritesBody = z.object({
  personIds: z
    .array(z.string().uuid())
    .max(LINE_MAX_FAVORITES)
    .refine((ids) => new Set(ids).size === ids.length, "Each person once"),
});
const STATUSES = [...LINE_STATUSES];
/** A guard against bad data: no real line is this deep. */
const MAX_DEPTH = 40;

/** Everyone below `rootId`, with their depth (direct disciples are 1). Cycles are cut by the path. */
async function descendants(tx: Tx, rootId: string): Promise<{ person_id: string; parent_id: string; depth: number }[]> {
  const statuses = sql.join(STATUSES.map((s) => sql`${s}`));
  const { rows } = await sql<{ person_id: string; parent_id: string; depth: number }>`
    with recursive tree(person_id, parent_id, depth, path) as (
      select r.disciple_id, r.discipler_id, 1, array[r.discipler_id, r.disciple_id]
        from relationship r
       where r.discipler_id = ${rootId} and r.status in (${statuses})
      union all
      select r.disciple_id, r.discipler_id, t.depth + 1, t.path || r.disciple_id
        from relationship r
        join tree t on r.discipler_id = t.person_id
       where r.status in (${statuses})
         and not (r.disciple_id = any(t.path))
         and t.depth < ${MAX_DEPTH}
    )
    select person_id, parent_id, depth from tree
  `.execute(tx);
  return rows;
}

function statsOf(tree: { person_id: string; parent_id: string; depth: number }[], rootId: string): { stats: LineStatsDto; childCount: Map<string, number> } {
  const childCount = new Map<string, number>();
  for (const n of tree) childCount.set(n.parent_id, (childCount.get(n.parent_id) ?? 0) + 1);
  const direct = tree.filter((n) => n.parent_id === rootId && n.depth === 1);
  return {
    childCount,
    stats: {
      line: direct.length,
      cap: MAX_ACTIVE_DISCIPLES,
      reproducing: direct.filter((n) => (childCount.get(n.person_id) ?? 0) > 0).length,
      generations: tree.reduce((m, n) => Math.max(m, n.depth), 0),
      trybe: tree.length,
      trybeMax: LINE_TRYBE_MAX,
    },
  };
}

async function namesOf(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.selectFrom("person").select(["id", "full_name"]).where("id", "in", ids).execute();
  return new Map(rows.map((r) => [r.id, r.full_name ?? "Member"]));
}

export async function lineRoutes(app: FastifyInstance) {
  app.get("/line", async (req): Promise<LineDto> => {
    const ctx = await requireMember(req);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const tree = await descendants(tx, ctx.personId);
      const { stats, childCount } = statsOf(tree, ctx.personId);

      const rels = await tx
        .selectFrom("relationship")
        .select(["id", "status", "discipler_id", "disciple_id", "accepted_at", "created_at"])
        .where((eb) => eb.or([eb("discipler_id", "=", ctx.personId), eb("disciple_id", "=", ctx.personId)]))
        .where("status", "in", STATUSES)
        .orderBy("accepted_at", "asc")
        .orderBy("created_at", "asc")
        .execute();
      const up = rels.find((r) => r.disciple_id === ctx.personId) ?? null;
      const down = rels.filter((r) => r.discipler_id === ctx.personId);
      const names = await namesOf(tx, [...down.map((r) => r.disciple_id), ...(up ? [up.discipler_id] : [])]);

      const line: LinePersonDto[] = down.map((r) => ({
        personId: r.disciple_id,
        fullName: names.get(r.disciple_id) ?? "Member",
        relationshipId: r.id,
        status: r.status,
        disciples: childCount.get(r.disciple_id) ?? 0,
      }));
      const discipler: LinePersonDto | null = up
        ? { personId: up.discipler_id, fullName: names.get(up.discipler_id) ?? "Member", relationshipId: up.id, status: up.status, disciples: 0 }
        : null;
      const m = await tx.selectFrom("membership").select("line_favorites").where("id", "=", ctx.membership.id).executeTakeFirst();
      const inLine = new Set(line.map((x) => x.personId));
      const favorites = m?.line_favorites ? m.line_favorites.filter((id) => inLine.has(id)) : null;
      return { discipler, line, stats, favorites };
    });
  });

  /** Faith and Impact for everyone in your line, for the "Your disciples" list: the last two points of each. */
  app.get("/line/scores", async (req): Promise<LineScoresDto> => {
    const ctx = await requireMember(req);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const rels = await tx
        .selectFrom("relationship")
        .select(["id", "baseline_a_id", "baseline_b_id", "activated_at"])
        .where("discipler_id", "=", ctx.personId)
        .where("status", "in", ["active", "paused"])
        .where("baseline_a_id", "is not", null)
        .where("baseline_b_id", "is not", null)
        .execute();
      const out: LineScoresDto = {};
      for (const r of rels) out[r.id] = (await progressPoints(tx, r)).slice(-2);
      return out;
    });
  });

  /** Choose your inner-ring favourites: people you disciple, at most LINE_MAX_FAVORITES. */
  app.put("/line/favorites", async (req): Promise<{ favorites: string[] }> => {
    const ctx = await requireMember(req);
    const { personIds } = parse(FavoritesBody, req.body);
    return withTenant(ctx.membership.churchId, async (tx) => {
      if (personIds.length > 0) {
        const found = await tx
          .selectFrom("relationship")
          .select("disciple_id")
          .where("discipler_id", "=", ctx.personId)
          .where("disciple_id", "in", personIds)
          .where("status", "in", STATUSES)
          .execute();
        const ok = new Set(found.map((r) => r.disciple_id));
        if (personIds.some((id) => !ok.has(id))) throw badRequest("NOT_IN_LINE", "Favourites must be people in your line");
      }
      await tx.updateTable("membership").set({ line_favorites: personIds }).where("id", "=", ctx.membership.id).execute();
      return { favorites: personIds };
    });
  });

  /** Someone's line, if they are below you. Anyone else is "not found". */
  app.get("/line/:personId", async (req): Promise<LineBranchDto> => {
    const ctx = await requireMember(req);
    const { personId } = parse(PersonParam, req.params);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const mine = await descendants(tx, ctx.personId);
      const node = mine.find((n) => n.person_id === personId);
      if (!node) throw notFound();

      const tree = await descendants(tx, personId);
      const { stats, childCount } = statsOf(tree, personId);
      const direct = tree.filter((n) => n.parent_id === personId && n.depth === 1);
      const names = await namesOf(tx, [personId, node.parent_id, ...direct.map((n) => n.person_id)]);
      return {
        person: { personId, fullName: names.get(personId) ?? "Member", generation: node.depth },
        parent: { personId: node.parent_id, fullName: names.get(node.parent_id) ?? "Member", isMe: node.parent_id === ctx.personId },
        line: direct
          .map((n) => ({ personId: n.person_id, fullName: names.get(n.person_id) ?? "Member", relationshipId: null, status: null, disciples: childCount.get(n.person_id) ?? 0 }))
          .sort((a, b) => a.fullName.localeCompare(b.fullName)),
        stats,
      };
    });
  });
}
