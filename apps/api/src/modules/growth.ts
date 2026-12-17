// The daily growth plan: my items, the people I disciple, and group tasks.
// Everything goes through ownerDb with explicit person checks, as personal use
// has no church. Nobody but the person and their current discipler sees a plan.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  GROWTH_MAX_ITEMS,
  GROWTH_WINDOW_DAYS,
  GrowthItemSchema,
  GrowthUpdateSchema,
  LINE_STATUSES,
  addDays,
  growthBonus,
  isoDateSchema,
  isoDay,
  scoreDomains,
  weekStart,
  type GrowthItemDto,
  type GrowthPlanViewDto,
  type PracticeRate,
} from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { currentMembership, requireAuth, requireMember } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { loadAnswers } from "./assessment-data";
import { progressPoints } from "./cycles";

const Id = z.object({ id: z.string().uuid() });
const Day = Id.extend({ day: isoDateSchema });
const Who = z.object({ who: z.union([z.literal("me"), z.literal("group"), z.string().uuid()]) });
const OPEN = [...LINE_STATUSES];

/** Who is asking and the organization they are in now, or null for personal use. */
async function context(req: FastifyRequest): Promise<{ me: string; churchId: string | null }> {
  const a = requireAuth(req);
  if (a.personal) return { me: a.personId, churchId: null };
  const m = await currentMembership(a.personId, a.activeChurchId);
  if (!m) return { me: a.personId, churchId: null };
  return { me: a.personId, churchId: (await requireMember(req)).membership.churchId };
}

const nameOf = async (id: string) => (await ownerDb.selectFrom("person").select("full_name").where("id", "=", id).executeTakeFirst())?.full_name ?? "Member";
const first = (n: string) => n.trim().split(/\s+/)[0] || n;

const relationTo = (churchId: string, discipler: string | null, disciple: string | null) =>
  ownerDb
    .selectFrom("relationship")
    .select(["id", "discipler_id", "disciple_id", "baseline_a_id", "baseline_b_id", "activated_at"])
    .where("church_id", "=", churchId)
    .where("status", "in", OPEN)
    .$if(!!discipler, (q) => q.where("discipler_id", "=", discipler!))
    .$if(!!disciple, (q) => q.where("disciple_id", "=", disciple!))
    .execute();

/** My disciple, or "not found" for anyone else. */
async function myDisciple(churchId: string | null, me: string, personId: string) {
  const r = churchId ? (await relationTo(churchId, me, personId))[0] : undefined;
  if (!r) throw notFound();
  return r;
}

/** The items one person does: their own and their discipler's, then group tasks. */
async function itemsOf(churchId: string | null, personId: string, disciplerId: string | null) {
  const rows = await ownerDb
    .selectFrom("growth_item")
    .selectAll()
    .where("archived_at", "is", null)
    .where((eb) =>
      eb.and([
        churchId ? eb("church_id", "=", churchId) : eb("church_id", "is", null),
        eb.or([eb("person_id", "=", personId), ...(disciplerId ? [eb.and([eb("person_id", "is", null), eb("created_by", "=", disciplerId)])] : [])]),
      ]),
    )
    .orderBy("created_at")
    .execute();
  // With no discipler left to answer, nothing waits.
  return disciplerId ? rows : rows.map((r) => ({ ...r, status: "ok" as const }));
}

/** The agreed plan's practices, which sit in the same list. */
async function practicesOf(relationshipId: string | null) {
  if (!relationshipId) return [];
  return ownerDb
    .selectFrom("plan_practice as x")
    .innerJoin("growth_plan as p", "p.id", "x.plan_id")
    .select(["x.id", "x.title", "x.area", "x.times_per_week"])
    .where("p.relationship_id", "=", relationshipId)
    .where("p.status", "=", "active")
    .where("p.ends_on", ">=", isoDay(new Date()))
    .orderBy("x.position")
    .execute();
}

async function viewOf(churchId: string | null, personId: string, mine: boolean, day: string): Promise<GrowthPlanViewDto> {
  const rel = churchId ? ((await relationTo(churchId, null, personId))[0] ?? null) : null;
  const items = await itemsOf(churchId, personId, rel?.discipler_id ?? null);
  const practices = await practicesOf(rel?.id ?? null);
  const since = addDays(day, 1 - GROWTH_WINDOW_DAYS);
  const ids = items.map((i) => i.id);
  const logs = ids.length ? await ownerDb.selectFrom("growth_log").select(["item_id", "day"]).where("person_id", "=", personId).where("item_id", "in", ids).where("day", ">=", since).where("day", "<=", day).execute() : [];
  const plogs = practices.length ? await ownerDb.selectFrom("practice_log").select(["practice_id", "day"]).where("practice_id", "in", practices.map((p) => p.id)).where("day", ">=", since).where("day", "<=", day).execute() : [];
  const week = weekStart(new Date(`${day}T00:00:00Z`));

  const list: GrowthItemDto[] = [
    ...items.map((i): GrowthItemDto => ({
      id: i.id,
      kind: "item",
      title: i.title,
      area: i.area,
      from: !i.person_id ? "group" : i.created_by === personId ? "self" : "discipler",
      status: i.status,
      note: i.note,
      doneToday: logs.some((l) => l.item_id === i.id && l.day === day),
      week: null,
    })),
    ...practices.map((p): GrowthItemDto => {
      const done = plogs.filter((l) => l.practice_id === p.id);
      return { id: p.id, kind: "practice", title: p.title, area: p.area, from: "plan", status: "ok", note: null, doneToday: done.some((l) => l.day === day), week: { done: done.filter((l) => l.day >= week).length, of: p.times_per_week } };
    }),
  ];
  const rates: PracticeRate[] = [
    ...items.filter((i) => i.status === "ok").map((i) => ({ area: i.area, rate: logs.filter((l) => l.item_id === i.id).length / GROWTH_WINDOW_DAYS })),
    ...practices.filter((p) => p.area !== null).map((p) => ({ area: p.area!, rate: plogs.filter((l) => l.practice_id === p.id).length / (p.times_per_week * (GROWTH_WINDOW_DAYS / 7)) })),
  ];

  // Days in a row with anything done, up to today (today still open does not break it).
  const days = await ownerDb
    .selectFrom("growth_log as l")
    .innerJoin("growth_item as i", "i.id", "l.item_id")
    .select("l.day")
    .where("l.person_id", "=", personId)
    .where((eb) => (churchId ? eb("i.church_id", "=", churchId) : eb("i.church_id", "is", null)))
    .where("l.day", "<=", day)
    .groupBy("l.day")
    .orderBy("l.day", "desc")
    .limit(400)
    .execute();
  const on = new Set([...days.map((d) => d.day), ...plogs.map((l) => l.day)]);
  let streak = 0;
  for (let d = on.has(day) ? day : addDays(day, -1); on.has(d); d = addDays(d, -1)) streak++;

  const recent = await ownerDb
    .selectFrom("growth_log as l")
    .innerJoin("growth_item as i", "i.id", "l.item_id")
    .select(["i.title", "l.done_at"])
    .where("l.person_id", "=", personId)
    .where("i.id", "in", ids.length ? ids : [personId])
    .orderBy("l.done_at", "desc")
    .limit(6)
    .execute();
  const updates = rel
    ? await ownerDb
        .selectFrom("growth_update")
        .selectAll()
        .where("church_id", "=", churchId!)
        .where("from_id", "=", rel.discipler_id)
        .where((eb) => eb.or([eb("to_id", "=", personId), eb("to_id", "is", null)]))
        .where("created_at", ">=", sql<Date>`now() - interval '90 days'`)
        .orderBy("created_at", "desc")
        .limit(10)
        .execute()
    : [];
  return {
    view: mine ? "me" : "disciple",
    person: { id: personId, name: await nameOf(personId) },
    discipler: rel ? { id: rel.discipler_id, name: await nameOf(rel.discipler_id) } : null,
    relationshipId: rel?.id ?? null,
    disciples: 0,
    items: list,
    streak,
    scores: await scoresOf(churchId, personId, rel, mine),
    bonus: growthBonus(rates),
    updates: updates.map((u) => ({ id: u.id, body: u.body, at: u.created_at.toISOString(), group: !u.to_id })),
    done: recent.map((r) => ({ title: r.title, at: r.done_at.toISOString() })),
  };
}

/** My own latest answers are mine to see; a discipler sees only what both have finished. */
async function scoresOf(churchId: string | null, personId: string, rel: Awaited<ReturnType<typeof relationTo>>[number] | null, mine: boolean): Promise<GrowthPlanViewDto["scores"]> {
  if (!churchId) return null;
  if (mine) {
    const a = await ownerDb.selectFrom("assessment").select("id").where("church_id", "=", churchId).where("respondent_id", "=", personId).where("version", "=", "B").where("kind", "=", "full").where("status", "=", "submitted").orderBy("submitted_at", "desc").executeTakeFirst();
    if (!a) return null;
    const d = await ownerDb.transaction().execute(async (tx) => scoreDomains("B", await loadAnswers(tx, a.id)));
    return { priest: d.priest.percent, king: d.king.percent };
  }
  const p = rel && (await ownerDb.transaction().execute((tx) => progressPoints(tx, rel))).at(-1);
  return p ? { priest: p.domains.disciple.priest.percent, king: p.domains.disciple.king.percent } : null;
}

async function groupView(churchId: string, me: string): Promise<GrowthPlanViewDto> {
  const line = await relationTo(churchId, me, null);
  const items = await ownerDb.selectFrom("growth_item").selectAll().where("created_by", "=", me).where("person_id", "is", null).where("church_id", "=", churchId).where("archived_at", "is", null).orderBy("created_at").execute();
  const updates = await ownerDb.selectFrom("growth_update").selectAll().where("church_id", "=", churchId).where("from_id", "=", me).where("to_id", "is", null).orderBy("created_at", "desc").limit(10).execute();
  return {
    view: "group",
    person: null,
    discipler: null,
    relationshipId: null,
    disciples: line.length,
    items: items.map((i) => ({ id: i.id, kind: "item", title: i.title, area: i.area, from: "group", status: "ok", note: null, doneToday: false, week: null })),
    streak: 0,
    scores: null,
    bonus: growthBonus([]),
    updates: updates.map((u) => ({ id: u.id, body: u.body, at: u.created_at.toISOString(), group: true })),
    done: [],
  };
}

/** "Today" is the person's own day, so it may be one off from the server's. */
function nearToday(day: string) {
  const now = isoDay(new Date());
  if (day < addDays(now, -1) || day > addDays(now, 1)) throw badRequest("NOT_TODAY", "You can only check off today");
  return day;
}

export async function growthRoutes(app: FastifyInstance) {
  const open = async (churchId: string | null, me: string, who: string, day: string) => {
    if (who === "me" || who === me) return viewOf(churchId, me, true, day);
    if (!churchId) throw notFound();
    if (who === "group") return groupView(churchId, me);
    await myDisciple(churchId, me, who);
    return viewOf(churchId, who, false, day);
  };
  const Today = z.object({ day: isoDateSchema.optional() });
  const dayOf = (req: FastifyRequest) => nearToday(parse(Today, req.query ?? {}).day ?? isoDay(new Date()));

  app.get("/growth/:who", async (req): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    return open(churchId, me, parse(Who, req.params).who, dayOf(req));
  });

  /** My idea (which waits for my discipler, if I have one), a task for a disciple, or one for all of them. */
  app.post("/growth/:who/items", async (req, reply): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const { who } = parse(Who, req.params);
    const b = parse(GrowthItemSchema, req.body);
    const day = dayOf(req);
    const mine = who === "me" || who === me;
    const line = churchId && !mine ? await relationTo(churchId, me, who === "group" ? null : who) : [];
    if (!mine && !line.length) throw who === "group" ? conflict("NO_DISCIPLES", "Group tasks need at least one disciple") : notFound();
    const mentor = mine && churchId ? (await relationTo(churchId, null, me))[0]?.discipler_id : undefined;
    const has = await ownerDb
      .selectFrom("growth_item")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("archived_at", "is", null)
      .where((eb) => (churchId ? eb("church_id", "=", churchId) : eb("church_id", "is", null)))
      .where((eb) => (who === "group" ? eb.and([eb("person_id", "is", null), eb("created_by", "=", me)]) : eb("person_id", "=", mine ? me : who)))
      .executeTakeFirstOrThrow();
    if (Number(has.n) >= GROWTH_MAX_ITEMS) throw conflict("TOO_MANY", `A plan holds ${GROWTH_MAX_ITEMS} items. Remove one first.`);
    await ownerDb.insertInto("growth_item").values({ church_id: churchId, person_id: who === "group" ? null : mine ? me : who, created_by: me, title: b.title, area: b.area, status: mentor ? "pending" : "ok" }).execute();
    const name = first(await nameOf(me));
    if (mentor) await notify(ownerDb, churchId, [mentor], "growth.idea", { name, title: b.title, personId: me });
    else if (!mine) await notify(ownerDb, churchId, line.map((r) => r.disciple_id), "growth.task", { name, title: b.title });
    reply.code(201);
    return open(churchId, me, who, day);
  });

  /** The item if I may change it: mine, or my disciple's, or my group task. */
  const editable = async (churchId: string | null, me: string, id: string) => {
    const i = await ownerDb.selectFrom("growth_item").selectAll().where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
    if (!i || i.church_id !== churchId) throw notFound();
    if (i.person_id === null) {
      if (i.created_by !== me) throw notFound();
      return { i, who: "group" };
    }
    if (i.person_id === me) {
      if (i.created_by !== me && (churchId ? (await relationTo(churchId, i.created_by, me)).length : 0)) throw forbidden("Your discipler added this. Ask them to change it.");
      return { i, who: "me" };
    }
    await myDisciple(churchId, me, i.person_id);
    return { i, who: i.person_id };
  };

  app.patch("/growth/items/:id", async (req): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const { i, who } = await editable(churchId, me, parse(Id, req.params).id);
    const b = parse(GrowthItemSchema, req.body);
    const mentor = who === "me" && churchId ? (await relationTo(churchId, null, me))[0]?.discipler_id : undefined;
    await ownerDb.updateTable("growth_item").set({ title: b.title, area: b.area, note: null, ...(mentor ? { status: "pending" as const } : {}) }).where("id", "=", i.id).execute();
    if (mentor) await notify(ownerDb, churchId, [mentor], "growth.idea", { name: first(await nameOf(me)), title: b.title, personId: me });
    return open(churchId, me, who, dayOf(req));
  });

  app.delete("/growth/items/:id", async (req): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const { i, who } = await editable(churchId, me, parse(Id, req.params).id);
    await ownerDb.updateTable("growth_item").set({ archived_at: new Date() }).where("id", "=", i.id).execute();
    return open(churchId, me, who, dayOf(req));
  });

  /** The discipler's answer to an idea. */
  app.post("/growth/items/:id/answer", async (req): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const b = parse(z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() }), req.body);
    const { i, who } = await editable(churchId, me, parse(Id, req.params).id);
    if (who === "me" || who === "group") throw forbidden("Your discipler answers this");
    const r = await ownerDb.updateTable("growth_item").set({ status: b.approve ? "ok" : "changes", note: b.approve ? null : b.note || null }).where("id", "=", i.id).where("status", "=", "pending").executeTakeFirst();
    if (Number(r.numUpdatedRows)) await notify(ownerDb, churchId, [who], "growth.answer", { name: first(await nameOf(me)), title: i.title, approved: b.approve });
    return open(churchId, me, who, dayOf(req));
  });

  app.put("/growth/items/:id/days/:day", async (req): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const { id, day } = parse(Day, req.params);
    nearToday(day);
    const { done } = parse(z.object({ done: z.boolean() }), req.body);
    const rel = churchId ? ((await relationTo(churchId, null, me))[0] ?? null) : null;
    const item = (await itemsOf(churchId, me, rel?.discipler_id ?? null)).find((i) => i.id === id);
    if (!item) throw notFound();
    if (item.status !== "ok") throw conflict("NOT_APPROVED", "Your discipler has not approved this yet");
    if (!done) await ownerDb.deleteFrom("growth_log").where("item_id", "=", id).where("person_id", "=", me).where("day", "=", day).execute();
    else {
      const r = await ownerDb.insertInto("growth_log").values({ item_id: id, person_id: me, day }).onConflict((oc) => oc.doNothing()).executeTakeFirst();
      if (rel && Number(r.numInsertedOrUpdatedRows)) {
        // One unread notice per person is enough: the plan itself shows every item.
        const told = await ownerDb.selectFrom("notification").select("id").where("person_id", "=", rel.discipler_id).where("kind", "=", "growth.done").where("read_at", "is", null).where(sql<boolean>`data->>'personId' = ${me}`).executeTakeFirst();
        if (!told) await notify(ownerDb, churchId, [rel.discipler_id], "growth.done", { name: first(await nameOf(me)), title: item.title, personId: me });
      }
    }
    return viewOf(churchId, me, true, day);
  });

  /** Encouragement for one disciple, or for all of them. */
  app.post("/growth/:who/updates", async (req, reply): Promise<GrowthPlanViewDto> => {
    const { me, churchId } = await context(req);
    const { who } = parse(Who, req.params);
    const { body } = parse(GrowthUpdateSchema, req.body);
    if (!churchId || who === "me" || who === me) throw notFound();
    const line = await relationTo(churchId, me, who === "group" ? null : who);
    if (!line.length) throw who === "group" ? conflict("NO_DISCIPLES", "You do not disciple anyone yet") : notFound();
    await ownerDb.insertInto("growth_update").values({ church_id: churchId, from_id: me, to_id: who === "group" ? null : who, body }).execute();
    await notify(ownerDb, churchId, line.map((r) => r.disciple_id), "growth.update", { name: first(await nameOf(me)), body });
    reply.code(201);
    return open(churchId, me, who, dayOf(req));
  });

  /** A private nudge to finish the baseline, at most once a day. It never mentions scores. */
  app.post("/growth/:who/remind", async (req): Promise<{ ok: true }> => {
    const { me, churchId } = await context(req);
    const { who } = parse(Who, req.params);
    if (who === "me" || who === "group") throw notFound();
    const r = await myDisciple(churchId, me, who);
    if (r.baseline_b_id) {
      const a = await ownerDb.selectFrom("assessment").select("status").where("id", "=", r.baseline_b_id).executeTakeFirst();
      if (a?.status === "submitted") throw conflict("ALREADY_DONE", "They have finished their assessment");
    }
    const told = await ownerDb.selectFrom("notification").select("id").where("person_id", "=", who).where("kind", "=", "growth.remind").where("church_id", "=", churchId!).where("created_at", ">", sql<Date>`now() - interval '1 day'`).executeTakeFirst();
    if (told) throw conflict("ALREADY_REMINDED", "You reminded them in the last day");
    await notify(ownerDb, churchId, [who], "growth.remind", { name: first(await nameOf(me)) });
    return { ok: true };
  });
}
