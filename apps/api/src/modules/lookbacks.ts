// Monthly look-backs: what happened in a month, up to five highlights the
// person picks themselves, and three questions. Private; sharing makes a
// normal journal entry with only the parts they choose.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { LookbackSaveSchema, type HighlightDto, type JournalKind, type JournalMilestone, type LookbackDto, type LookbackMonthDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { requireAuth } from "../lib/context";
import { badRequest, notFound, parse } from "../lib/errors";

const MonthParam = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const ShareParts = z.object({ parts: z.array(z.enum(["highlights", "well", "learned", "next"])).min(1, "Choose what to share") });
const monthOf = (col: string) => sql<string>`to_char((${sql.ref(col)} at time zone ${config.timeZone})::date, 'YYYY-MM')`;
const name = (e: { title: string | null; body: string }) => (e.title || e.body.split("\n")[0] || "Untitled").slice(0, 120);

export async function lookbackRoutes(app: FastifyInstance) {
  async function lookback(personId: string, month: string): Promise<LookbackDto> {
    const mine = () => ownerDb.selectFrom("journal_entry as j").where("j.person_id", "=", personId).where("j.deleted_at", "is", null);
    const [written, done, team, goals, cards, saved, prayed] = await Promise.all([
      mine().select(["j.id", "j.kind", "j.title", "j.body"]).where(monthOf("j.created_at"), "=", month).orderBy("j.created_at").limit(500).execute(),
      mine().select(["j.id", "j.kind", "j.title", "j.body"]).where("j.done_at", "is not", null).where(monthOf("j.done_at"), "=", month).where("j.kind", "in", ["task", "goal"]).orderBy("j.done_at").execute(),
      ownerDb.selectFrom("collab_task as t").select(["t.id", "t.title"]).where("t.assignee_id", "=", personId).where("t.done_at", "is not", null).where(monthOf("t.done_at"), "=", month).execute(),
      mine().select(["j.id", "j.title", "j.body", "j.details", "j.done_at"]).where("j.kind", "=", "goal").execute(),
      ownerDb.selectFrom("board_card as b").innerJoin("collab_item as i", "i.id", "b.board_id").select(["b.id", "b.title"]).where("i.owner_id", "=", personId).where("b.status", "=", "achieved").where(sql<string>`to_char(b.achieved_on, 'YYYY-MM')`, "=", month).execute(),
      ownerDb.selectFrom("journal_lookback").selectAll().where("person_id", "=", personId).where("month", "=", month).executeTakeFirst(),
      mine().select(["j.id", "j.title", "j.body"]).where("j.kind", "=", "prayer").where(sql<string>`left(j.details->>'answeredOn', 7)`, "=", month).execute(),
    ]);
    const ms = goals.map((g) => ({ id: g.id, title: name(g), open: !g.done_at, all: (g.details?.milestones ?? []) as JournalMilestone[] }));
    const reached = ms.flatMap((g) => g.all.filter((m) => m.doneOn?.startsWith(month)));
    const wins = written.filter((e) => e.kind === "win" || e.kind === "work_win");
    const tasks = done.filter((d) => d.kind === "task");
    const h = (type: HighlightDto["type"], xs: { id: string; title: string }[]): HighlightDto[] => xs.map((x) => ({ type, id: x.id, title: x.title }));
    const named = (xs: { id: string; title: string | null; body: string }[]) => xs.map((x) => ({ id: x.id, title: name(x) }));
    return {
      month,
      entries: written.length,
      tasks: tasks.length + team.length,
      milestones: { done: reached.length, total: reached.length + ms.filter((g) => g.open).flatMap((g) => g.all.filter((m) => !m.doneOn)).length },
      wins: wins.length,
      prayers: prayed.length,
      goals: ms.filter((g) => g.open && g.all.length).map((g) => ({ id: g.id, title: g.title, done: g.all.filter((m) => m.doneOn).length, total: g.all.length })),
      memories: written.filter((e) => e.kind === "gratitude" || e.kind === "win").slice(0, 6).map((e) => ({ id: e.id, kind: e.kind as JournalKind, title: name(e) })),
      choices: [...h("win", named(wins)), ...h("prayer", named(prayed)), ...h("milestone", reached.map((m) => ({ id: m.id, title: m.title }))), ...h("card", cards), ...h("gratitude", named(written.filter((e) => e.kind === "gratitude"))), ...h("task", [...named(tasks), ...team])],
      saved: saved ? { highlights: saved.highlights as unknown as HighlightDto[], well: saved.well, learned: saved.learned, next: saved.next, updatedAt: saved.updated_at.toISOString() } : null,
    };
  }

  /** Months with something written or saved, newest first. */
  app.get("/lookbacks", async (req): Promise<LookbackMonthDto[]> => {
    const { personId } = requireAuth(req);
    const [entries, saved] = await Promise.all([
      ownerDb.selectFrom("journal_entry as j").select([monthOf("j.created_at").as("month"), sql<string>`count(*)`.as("n")]).where("j.person_id", "=", personId).where("j.deleted_at", "is", null).groupBy(sql`1`).execute(),
      ownerDb.selectFrom("journal_lookback").select(["month", sql<number>`jsonb_array_length(highlights)`.as("n")]).where("person_id", "=", personId).execute(),
    ]);
    const out = new Map<string, LookbackMonthDto>(entries.map((e) => [e.month, { month: e.month, entries: Number(e.n), saved: false, highlights: 0 }]));
    for (const s of saved) out.set(s.month, { month: s.month, entries: out.get(s.month)?.entries ?? 0, saved: true, highlights: s.n });
    return [...out.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 60);
  });

  app.get("/lookbacks/:month", async (req) => lookback(requireAuth(req).personId, parse(MonthParam, req.params).month));

  app.put("/lookbacks/:month", async (req): Promise<LookbackDto> => {
    const { personId } = requireAuth(req);
    const { month } = parse(MonthParam, req.params);
    const b = parse(LookbackSaveSchema, req.body);
    if (month > new Date(Date.now() + 86_400_000).toISOString().slice(0, 7)) throw badRequest("FUTURE", "That month has not started yet");
    const set = { highlights: JSON.stringify(b.highlights), well: b.well, learned: b.learned, next: b.next, updated_at: new Date() };
    await ownerDb.insertInto("journal_lookback").values({ person_id: personId, month, ...set }).onConflict((oc) => oc.columns(["person_id", "month"]).doUpdateSet(set)).execute();
    return lookback(personId, month);
  });

  /** A copy with only the parts chosen, as an entry I can then share. Totals are never in it. */
  app.post("/lookbacks/:month/copy", async (req, reply): Promise<{ entryId: string }> => {
    const { personId } = requireAuth(req);
    const { month } = parse(MonthParam, req.params);
    const { parts } = parse(ShareParts, req.body);
    const s = await ownerDb.selectFrom("journal_lookback").selectAll().where("person_id", "=", personId).where("month", "=", month).executeTakeFirst();
    if (!s) throw notFound("Save your look-back first");
    const high = s.highlights as unknown as HighlightDto[];
    const said = [
      parts.includes("highlights") && high.length ? `My highlights\n${high.map((h) => `• ${h.title}`).join("\n")}` : "",
      parts.includes("well") && s.well ? `What went well?\n${s.well}` : "",
      parts.includes("learned") && s.learned ? `What did I learn?\n${s.learned}` : "",
      parts.includes("next") && s.next ? `What’s next?\n${s.next}` : "",
    ].filter(Boolean);
    if (!said.length) throw badRequest("EMPTY", "The parts you chose are empty");
    const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    const { id } = await ownerDb.insertInto("journal_entry").values({ person_id: personId, kind: "reflection", title: `${label} look-back`, body: said.join("\n\n"), tags: ["Look-back"] }).returning("id").executeTakeFirstOrThrow();
    reply.code(201);
    return { entryId: id };
  });
}
