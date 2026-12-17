// Celebrations: birthdays and wedding anniversaries members chose to share,
// and greetings an administrator lets DaveUp send on the morning of the day.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { CELEBRATION_DAYS, CELEBRATION_DEFAULT, CelebrationSettingSchema, GreetSchema, mergeFor, type CelebrationDto, type CelebrationSetting } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, withTenant, type Tx } from "../db/pool";
import { blockedEitherWay, openDirect, postMessage } from "../lib/chat";
import { requireAdmin, requireMember } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { churchAdminIds, notify } from "../lib/notify";
import { calledOf } from "../lib/send";
import { nextOccurrence } from "./care";
import { schedule } from "./outbox";

type Found = Omit<CelebrationDto, "isMe" | "state">;

/** Today's date where the organization is, as midnight UTC. */
const localDay = (now = new Date()) => new Date(`${now.toLocaleDateString("en-CA", { timeZone: config.timeZone })}T00:00:00Z`);
const localHour = (now = new Date()) => Number(now.toLocaleString("en-GB", { timeZone: config.timeZone, hour: "2-digit", hour12: false }).slice(0, 2)) % 24;
/** The moment a local hour falls on a day. */
function atHour(day: string, hour: number): Date {
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  const shown = new Date(`${guess.toLocaleString("sv-SE", { timeZone: config.timeZone }).replace(" ", "T")}Z`);
  return new Date(guess.getTime() - (shown.getTime() - guess.getTime()));
}

/** Everything members of this organization share, within `within` days. */
async function coming(tx: Tx, within: number, today = localDay()): Promise<Found[]> {
  const rows = await tx
    .selectFrom("membership as m")
    .innerJoin("person as p", "p.id", "m.person_id")
    .select(["p.id", "p.full_name", "p.preferred_name", "p.title", "p.birth_month", "p.birth_day", "p.wedding_on"])
    .where("m.status", "=", "approved")
    .where("p.birthday_visible", "=", true)
    .where((e) => e.or([e("p.birth_day", "is not", null), e("p.wedding_on", "is not", null)]))
    .execute();
  const out: Found[] = [];
  for (const r of rows) {
    const who = { personId: r.id, fullName: r.full_name ?? "Member", preferredName: r.preferred_name, title: r.title };
    if (r.birth_month && r.birth_day) {
      const n = nextOccurrence(r.birth_month, r.birth_day, today);
      out.push({ ...who, kind: "birthday", years: null, month: r.birth_month, day: r.birth_day, daysUntil: n.days, on: n.on.toISOString().slice(0, 10) });
    }
    if (r.wedding_on) {
      const [y, month, day] = r.wedding_on.split("-").map(Number) as [number, number, number];
      const n = nextOccurrence(month, day, today);
      const years = n.on.getUTCFullYear() - y;
      if (years > 0) out.push({ ...who, kind: "anniversary", years, month, day, daysUntil: n.days, on: n.on.toISOString().slice(0, 10) });
    }
  }
  return out.filter((c) => c.daysUntil <= within).sort((a, b) => a.daysUntil - b.daysUntil || a.fullName.localeCompare(b.fullName));
}

async function settingOf(tx: Tx): Promise<(CelebrationSetting & { setBy: string }) | null> {
  const s = await tx.selectFrom("celebration_setting").selectAll().executeTakeFirst();
  return s ? { birthdays: s.birthdays, anniversaries: s.anniversaries, hour: s.hour, general: s.general, birthdayText: s.birthday_text, anniversaryText: s.anniversary_text, setBy: s.set_by } : null;
}

const fill = (text: string, years: number | null) => text.replace(/\{years\}/g, String(years ?? ""));

async function mark(tx: Tx, churchId: string, c: Found, state: "sent" | "skipped" | "scheduled", scheduledId: string | null = null) {
  await tx
    .insertInto("celebration_greeting")
    .values({ church_id: churchId, person_id: c.personId, kind: c.kind, year: Number(c.on.slice(0, 4)), state, scheduled_id: scheduledId })
    .onConflict((oc) => oc.columns(["church_id", "person_id", "kind", "year"]).doUpdateSet({ state, scheduled_id: scheduledId, updated_at: new Date() }))
    .execute();
}

/** Greet one person privately, and in General when the organization chose that. */
async function greet(tx: Tx, churchId: string, from: string, c: Found, text: string, inGeneral: boolean) {
  const [called] = await calledOf(tx, [c.personId]);
  if (!called) throw notFound("That person is no longer a member");
  const hidden = (await blockedEitherWay(from)).has(c.personId);
  if (hidden && !inGeneral) throw forbidden("You cannot message this person.");
  if (!hidden && from !== c.personId) await postMessage(tx, { churchId, conversationId: await openDirect(tx, churchId, from, c.personId), senderId: from, kind: "text", body: mergeFor(fill(text, c.years), called) });
  if (inGeneral) {
    const g = await tx.selectFrom("conversation").select("id").where("kind", "=", "general").executeTakeFirst();
    const name = mergeFor("{title_name}", called);
    if (g) await postMessage(tx, { churchId, conversationId: g.id, senderId: from, kind: "text", body: c.kind === "birthday" ? `🎂 Happy birthday to ${name}!` : `💐 Happy anniversary to ${name}!` });
  }
}

export async function celebrationRoutes(app: FastifyInstance) {
  /** Coming up in your current organization, soonest first. */
  app.get("/celebrations", async (req): Promise<CelebrationDto[]> => {
    const ctx = await requireMember(req);
    // Blocks hide people both ways.
    const hidden = await blockedEitherWay(ctx.personId);
    return withTenant(ctx.membership.churchId, async (tx) => {
      const list = (await coming(tx, CELEBRATION_DAYS)).filter((c) => !hidden.has(c.personId));
      const admin = ctx.membership.isAdmin;
      const [done, s] = admin ? await Promise.all([tx.selectFrom("celebration_greeting").selectAll().execute(), settingOf(tx)]) : [[], null];
      return list.map((c) => {
        const g = done.find((d) => d.person_id === c.personId && d.kind === c.kind && d.year === Number(c.on.slice(0, 4)));
        const auto = c.kind === "birthday" ? s?.birthdays : s?.anniversaries;
        return { ...c, isMe: c.personId === ctx.personId, state: admin ? (g?.state ?? (auto ? "automatic" : null)) : null };
      });
    });
  });

  app.get("/celebrations/settings", async (req): Promise<CelebrationSetting> => {
    const ctx = await requireAdmin(req);
    const s = await withTenant(ctx.membership.churchId, settingOf);
    if (!s) return CELEBRATION_DEFAULT;
    const { setBy: _, ...rest } = s;
    return rest;
  });

  app.put("/celebrations/settings", async (req): Promise<CelebrationSetting> => {
    const ctx = await requireAdmin(req);
    const b = parse(CelebrationSettingSchema, req.body);
    const churchId = ctx.membership.churchId;
    const set = { birthdays: b.birthdays, anniversaries: b.anniversaries, hour: b.hour, general: b.general, birthday_text: b.birthdayText, anniversary_text: b.anniversaryText, set_by: ctx.personId, updated_at: new Date() };
    await withTenant(churchId, (tx) => tx.insertInto("celebration_setting").values({ church_id: churchId, ...set }).onConflict((oc) => oc.column("church_id").doUpdateSet(set)).execute());
    return b;
  });

  /** Greet someone now; administrators may also schedule a greeting for the day, or leave someone out of the automatic ones. */
  app.post("/celebrations/greet", async (req): Promise<{ ok: true }> => {
    const ctx = await requireMember(req);
    const b = parse(GreetSchema, req.body);
    const churchId = ctx.membership.churchId;
    if (b.action !== "send" && !ctx.membership.isAdmin) throw forbidden("Only organization administrators can do this");
    if (b.personId === ctx.personId) throw badRequest("YOURSELF", "That is you. Others can greet you.");
    await withTenant(churchId, async (tx) => {
      const c = (await coming(tx, CELEBRATION_DAYS)).find((x) => x.personId === b.personId && x.kind === b.kind);
      if (!c) throw notFound("That celebration is no longer shared");
      const s = await settingOf(tx);
      const text = b.text || (b.kind === "birthday" ? (s?.birthdayText ?? CELEBRATION_DEFAULT.birthdayText) : (s?.anniversaryText ?? CELEBRATION_DEFAULT.anniversaryText));
      const before = await tx.selectFrom("celebration_greeting").selectAll().where("person_id", "=", c.personId).where("kind", "=", c.kind).where("year", "=", Number(c.on.slice(0, 4))).forUpdate().executeTakeFirst();
      const unschedule = async () => {
        if (before?.scheduled_id) await tx.deleteFrom("scheduled_message").where("id", "=", before.scheduled_id).where("status", "!=", "sent").execute();
      };
      if (b.action === "send") {
        await unschedule();
        await greet(tx, churchId, ctx.personId, c, text, ctx.membership.isAdmin && !!s?.general && c.daysUntil === 0);
        if (ctx.membership.isAdmin) await mark(tx, churchId, c, "sent");
      } else if (b.action === "schedule") {
        if (before?.state === "sent") throw conflict("ALREADY_SENT", "A greeting has already been sent");
        const at = atHour(c.on, s?.hour ?? CELEBRATION_DEFAULT.hour);
        if (at.getTime() < Date.now()) throw badRequest("IN_THE_PAST", "It is already today. Send it now instead.");
        await unschedule();
        const row = await schedule(tx, churchId, ctx.personId, at, { body: fill(text, c.years), spaceIds: [], peopleIds: [c.personId], members: [], group: false });
        await mark(tx, churchId, c, "scheduled", row.id);
      } else if (b.action === "skip") {
        if (before?.state === "sent") throw conflict("ALREADY_SENT", "A greeting has already been sent");
        await unschedule();
        await mark(tx, churchId, c, "skipped");
      } else {
        await tx.deleteFrom("celebration_greeting").where("person_id", "=", c.personId).where("kind", "=", c.kind).where("year", "=", Number(c.on.slice(0, 4))).where("state", "=", "skipped").execute();
      }
    });
    return { ok: true };
  });
}

/** Once the chosen hour has come: send today's greetings, and tell administrators about the ones nobody has arranged. */
export async function greetToday(now = new Date()): Promise<{ greeted: number; told: number }> {
  const out = { greeted: 0, told: 0 };
  const today = localDay(now);
  const [, month, day] = today.toISOString().slice(0, 10).split("-").map(Number) as [number, number, number];
  const leap = month === 2 && day === 28;
  // Only organizations where somebody celebrates today.
  const { rows } = await sql<{ id: string }>`
    select distinct m.church_id as id from membership m join person p on p.id = m.person_id join church c on c.id = m.church_id
    where m.status = 'approved' and c.status <> 'suspended' and p.birthday_visible
      and ((p.birth_month = ${month} and (p.birth_day = ${day} or (${leap} and p.birth_day = 29)))
        or (extract(month from p.wedding_on) = ${month} and (extract(day from p.wedding_on) = ${day} or (${leap} and extract(day from p.wedding_on) = 29))))`.execute(ownerDb);
  for (const { id: churchId } of rows) {
    const due = await withTenant(churchId, async (tx) => (localHour(now) < ((await settingOf(tx))?.hour ?? CELEBRATION_DEFAULT.hour) ? [] : coming(tx, 0, today)));
    for (const c of due) {
      try {
        // One person at a time, so a problem with one greeting never holds back another.
        const did = await withTenant(churchId, (tx) => celebrate(tx, churchId, c));
        if (did) out[did]++;
      } catch (err) {
        console.error("[celebrations] could not greet:", err instanceof Error ? err.message : err);
      }
    }
  }
  return out;
}

async function celebrate(tx: Tx, churchId: string, c: Found): Promise<"greeted" | "told" | null> {
  // Several instances may reach this person at the same moment; the first one greets.
  await sql`select pg_advisory_xact_lock(hashtext(${`celebrate:${churchId}:${c.personId}:${c.kind}`}))`.execute(tx);
  const s = await settingOf(tx);
  const admins = await churchAdminIds(tx);
  const done = await tx.selectFrom("celebration_greeting").select("state").where("person_id", "=", c.personId).where("kind", "=", c.kind).where("year", "=", Number(c.on.slice(0, 4))).executeTakeFirst();
  if (done) return null;
  if (s && (c.kind === "birthday" ? s.birthdays : s.anniversaries) && admins.includes(s.setBy) && (s.general || !(await blockedEitherWay(s.setBy)).has(c.personId))) {
    await greet(tx, churchId, s.setBy, c, c.kind === "birthday" ? s.birthdayText : s.anniversaryText, s.general);
    await mark(tx, churchId, c, "sent");
    return "greeted";
  }
  // Notifications are out of this role's reach, so ask as the owner.
  const told = await ownerDb.selectFrom("notification").select("id").where("church_id", "=", churchId).where("kind", "=", "space.birthday").where(sql<boolean>`data->>'personId' = ${c.personId} and data->>'on' = ${c.on} and (data->>'birthday')::boolean = ${c.kind === "birthday"}`).executeTakeFirst();
  const to = admins.filter((a) => a !== c.personId);
  if (told || !to.length) return null;
  await notify(tx, churchId, to, "space.birthday", { name: c.fullName, birthday: c.kind === "birthday", personId: c.personId, on: c.on });
  return "told";
}
