// Site visits and marketing channels, for DaveUp staff.
//
// Visits: the web app reports each page view (path only, no query string) with
// a random visitor id the browser keeps. No cookies, no account link, no IP
// stored. Staff see totals, unique visitors, busiest pages and where visitors
// came from.
//
// Marketing: totals of "How did you know about DaveUp?" from the payment page,
// and the referral answers, so referrers can be rewarded.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { HEARD_ABOUT, type HeardAbout, type StaffMarketingDto, type StaffVisitsDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { requireStaff } from "../lib/context";
import { parse } from "../lib/errors";

const VisitSchema = z.object({
  path: z.string().max(2000),
  visitorId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  referrer: z.string().max(2000).optional(),
  utmSource: z.string().max(100).optional(),
});

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|node-fetch|axios/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** "/messages/3f…?x=1#y" -> "/messages/:id": no query, no ids, so pages group together and nothing personal is kept. */
export function cleanPath(raw: string): string | null {
  const p = raw.split(/[?#]/)[0]!.replace(UUID, ":id").replace(/\/+$/, "") || "/";
  if (!p.startsWith("/") || p.length > 300) return null;
  return p;
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "").slice(0, 200) || null;
  } catch {
    return null;
  }
}

// A light per-address limit so one client cannot flood the table.
const recent = new Map<string, { n: number; until: number }>();
function allowed(ip: string): boolean {
  const now = Date.now();
  if (recent.size > 50_000) recent.clear();
  const r = recent.get(ip);
  if (!r || r.until < now) {
    recent.set(ip, { n: 1, until: now + 60_000 });
    return true;
  }
  return ++r.n <= 120;
}

const n = (v: unknown) => Number(v ?? 0);

export async function analyticsRoutes(app: FastifyInstance) {
  /** Record one page view. Always answers 204, so it never disturbs the page. */
  app.post("/visits", async (req, reply) => {
    reply.code(204);
    const ua = String(req.headers["user-agent"] ?? "");
    if (!ua || BOT.test(ua) || !allowed(req.ip)) return null;
    const body = VisitSchema.safeParse(req.body);
    if (!body.success) return null;
    const path = cleanPath(body.data.path);
    if (!path || path.startsWith("/api") || path.startsWith("/staff")) return null;
    const own = hostOf(config.appUrl);
    const ref = hostOf(body.data.referrer);
    await ownerDb
      .insertInto("page_view")
      .values({
        path,
        visitor_id: body.data.visitorId,
        referrer_host: ref && ref !== own && ref !== req.hostname ? ref : null,
        utm_source: body.data.utmSource?.trim().toLowerCase().slice(0, 100) || null,
        signed_in: !!req.auth,
      })
      .execute();
    return null;
  });

  /** Visits over the last `days` days (default 30), counted in DaveUp's time zone. */
  app.get("/staff/visits", async (req): Promise<StaffVisitsDto> => {
    await requireStaff(req, "stats");
    const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
    const tz = config.timeZone;
    const today = sql<string>`(now() at time zone ${tz})::date`;
    const day = sql<string>`(created_at at time zone ${tz})::date`;

    const totals = await sql<Record<string, string>>`
      select
        count(*) filter (where ${day} = ${today}) as today_views,
        count(distinct visitor_id) filter (where ${day} = ${today}) as today_visitors,
        count(*) filter (where ${day} > ${today} - 7) as week_views,
        count(distinct visitor_id) filter (where ${day} > ${today} - 7) as week_visitors,
        count(*) filter (where ${day} > ${today} - ${days}::int) as range_views,
        count(distinct visitor_id) filter (where ${day} > ${today} - ${days}::int) as range_visitors,
        count(*) filter (where ${day} > ${today} - ${days}::int and not signed_in) as range_public_views,
        count(distinct visitor_id) filter (where ${day} > ${today} - ${days}::int and not signed_in) as range_public_visitors,
        count(*) as all_views,
        count(distinct visitor_id) as all_visitors
      from page_view
    `.execute(ownerDb);
    const t = totals.rows[0]!;

    const daily = await sql<{ date: string; views: string; visitors: string }>`
      select d::date::text as date, coalesce(v.views, 0) as views, coalesce(v.visitors, 0) as visitors
      from generate_series(${today} - (${days}::int - 1), ${today}, interval '1 day') d
      left join (
        select ${day} as dd, count(*) as views, count(distinct visitor_id) as visitors
        from page_view where created_at > now() - make_interval(days => ${days}::int + 1)
        group by 1
      ) v on v.dd = d::date
      order by d
    `.execute(ownerDb);

    const since = sql`${day} > ${today} - ${days}::int`;
    const pages = await sql<{ path: string; views: string; visitors: string }>`
      select path, count(*) as views, count(distinct visitor_id) as visitors from page_view where ${since}
      group by path order by count(*) desc limit 15
    `.execute(ownerDb);
    const sources = await sql<{ source: string; visitors: string }>`
      select coalesce(utm_source, referrer_host) as source, count(distinct visitor_id) as visitors from page_view
      where ${since} and coalesce(utm_source, referrer_host) is not null
      group by 1 order by 2 desc limit 15
    `.execute(ownerDb);

    return {
      days,
      today: { views: n(t.today_views), visitors: n(t.today_visitors) },
      last7Days: { views: n(t.week_views), visitors: n(t.week_visitors) },
      range: { views: n(t.range_views), visitors: n(t.range_visitors) },
      rangeSignedOut: { views: n(t.range_public_views), visitors: n(t.range_public_visitors) },
      allTime: { views: n(t.all_views), visitors: n(t.all_visitors) },
      daily: daily.rows.map((r) => ({ date: r.date, views: n(r.views), visitors: n(r.visitors) })),
      topPages: pages.rows.map((r) => ({ path: r.path, views: n(r.views), visitors: n(r.visitors) })),
      topSources: sources.rows.map((r) => ({ source: r.source, visitors: n(r.visitors) })),
    };
  });

  /** How organizations found DaveUp (payment page answers). */
  app.get("/staff/marketing", async (req): Promise<StaffMarketingDto> => {
    await requireStaff(req, "stats");
    const counts = await ownerDb
      .selectFrom("church")
      .select(["heard_about", (eb) => eb.fn.countAll<string>().as("n")])
      .groupBy("heard_about")
      .execute();
    const by = new Map(counts.map((c) => [c.heard_about, n(c.n)]));
    const details = await ownerDb
      .selectFrom("church")
      .select(["id", "name", "heard_about", "heard_about_detail", "heard_about_at"])
      .where("heard_about_detail", "is not", null)
      .orderBy("heard_about_at", "desc")
      .limit(200)
      .execute();
    return {
      channels: HEARD_ABOUT.map((source) => ({ source, organizations: by.get(source) ?? 0 }))
        .filter((c) => c.organizations > 0)
        .sort((a, b) => b.organizations - a.organizations),
      unanswered: by.get(null) ?? 0,
      details: details.map((d) => ({
        churchId: d.id,
        churchName: d.name,
        source: d.heard_about as HeardAbout,
        detail: d.heard_about_detail!,
        at: (d.heard_about_at ?? new Date()).toISOString(),
      })),
    };
  });
}
