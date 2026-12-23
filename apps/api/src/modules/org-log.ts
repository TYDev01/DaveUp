// The organization's activity log for its administrators. Only the actions
// listed in @daveup/shared (org-log.ts) are ever read, and the recorded data is
// turned into words here: it is never sent as it is, because some of it is
// private (the note on a concern, DaveUp's notes on a plan change).
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { OrgLogQuerySchema, PLAN_NAME, logActions, naira, type ChurchPlan, type OrgLogDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { requireAdmin } from "../lib/context";
import { parse } from "../lib/errors";

const PAGE = 50;

type Data = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const num = (v: unknown) => (typeof v === "number" ? v : null);
const count = (v: unknown, one: string, many = `${one}s`) => (num(v) === null ? null : `${v} ${v === 1 ? one : many}`);
const money = (v: unknown) => (num(v) === null ? null : naira(v as number));
const price = (v: unknown) => money(v) ?? "Free";
const plan = (v: unknown) => (typeof v === "string" && v in PLAN_NAME ? PLAN_NAME[v as ChurchPlan] : null);
const list = (...parts: (string | null)[]) => parts.filter(Boolean).join(", ") || null;

function detail(action: string, d: Data): string | null {
  switch (action) {
    case "church.renamed":
    case "staff.church_renamed":
      return text(d.from) && text(d.to) ? `From ${d.from} to ${d.to}` : null;
    case "member.department_changed":
      return `From ${text(d.from) ?? "none"} to ${text(d.to) ?? "none"}`;
    case "invite.sent":
    case "cell.members_added":
    case "course.completions":
    case "course.completions_undone":
      return count(d.count, "person", "people");
    case "church.structure_added":
      return list(count(d.departments, "department"), count(d.cells, "cell"));
    case "event.attendance":
      return list(count(d.changed, "change"), text(d.reason));
    case "course.price_changed":
    case "resource.price_changed":
      return `From ${price(d.from)} to ${price(d.to)}`;
    case "billing.paid":
      return list(plan(d.plan), money(d.amountKobo));
    case "billing.change_scheduled":
      return plan(d.plan);
    case "staff.church_plan":
      return plan(d.from) && plan(d.to) ? `From ${plan(d.from)} to ${plan(d.to)}` : null;
    case "access.paid":
      return list(d.kind === "join" ? "Fee to join" : text(d.item), money(d.amountKobo));
    case "access.refunded":
      return money(d.amountKobo);
    case "access.payout_changed":
      return text(d.bank) && text(d.last4) ? `${d.bank}, ending ${d.last4}` : null;
    case "access.settings_changed":
      return d.enabled ? list("On", money(d.amountKobo)) : "Off";
    case "network.seats":
      return num(d.from) !== null && num(d.to) !== null ? `From ${d.from} to ${d.to}` : null;
    default:
      return null;
  }
}

export async function orgLogRoutes(app: FastifyInstance) {
  app.get("/admin/log", async (req): Promise<OrgLogDto> => {
    const ctx = await requireAdmin(req);
    const q = parse(OrgLogQuerySchema, req.query);
    const churchId = ctx.membership.churchId;
    let find = ownerDb
      .selectFrom("audit_log as a")
      .leftJoin("person as p", "p.id", "a.actor_id")
      .select(["a.id", "a.action", "a.target_type", "a.target_id", "a.data", "a.created_at", "a.actor_id", "p.full_name"])
      // People who were never in the organization act for DaveUp, and are not named.
      .select(sql<boolean>`exists (select 1 from membership m where m.church_id = a.church_id and m.person_id = a.actor_id)`.as("ours"))
      .where("a.church_id", "=", churchId)
      .where("a.action", "in", logActions(q.group))
      .orderBy("a.id", "desc")
      .limit(PAGE + 1);
    if (q.before) find = find.where("a.id", "<", q.before);
    const rows = await find.execute();
    const page = rows.slice(0, PAGE);

    // Names of what each entry is about, all within this organization.
    const ids = (type: string) => [...new Set(page.filter((r) => r.target_type === type && r.target_id).map((r) => r.target_id!))];
    const names = new Map<string, string>();
    const put = (found: { id: string; name: string | null }[]) => found.forEach((f) => f.name && names.set(f.id, f.name));
    const [people, cells, courses, resources, rels, certs] = [ids("person"), ids("cell"), ids("course"), ids("resource"), ids("relationship"), ids("certificate")];
    const sessions = ids("event_session");
    if (people.length)
      put(await ownerDb.selectFrom("person as p").innerJoin("membership as m", "m.person_id", "p.id").distinct().select(["p.id", "p.full_name as name"]).where("m.church_id", "=", churchId).where("p.id", "in", people).execute());
    if (cells.length) put(await ownerDb.selectFrom("conversation").select(["id", "name"]).where("church_id", "=", churchId).where("id", "in", cells).execute());
    if (courses.length) put(await ownerDb.selectFrom("course").select(["id", "title as name"]).where("church_id", "=", churchId).where("id", "in", courses).execute());
    if (resources.length) put(await ownerDb.selectFrom("resource").select(["id", "title as name"]).where("church_id", "=", churchId).where("id", "in", resources).execute());
    if (sessions.length)
      put(await ownerDb.selectFrom("event_session as s").innerJoin("event as e", "e.id", "s.event_id").select(["s.id", "e.name"]).where("e.church_id", "=", churchId).where("s.id", "in", sessions).execute());
    if (certs.length)
      put(await ownerDb.selectFrom("certificate as c").innerJoin("person as p", "p.id", "c.person_id").select(["c.id", "p.full_name as name"]).where("c.church_id", "=", churchId).where("c.id", "in", certs).execute());
    if (rels.length)
      put(
        await ownerDb
          .selectFrom("relationship as r")
          .innerJoin("person as a", "a.id", "r.discipler_id")
          .innerJoin("person as b", "b.id", "r.disciple_id")
          .select(["r.id", sql<string>`coalesce(a.full_name, 'Member') || ' and ' || coalesce(b.full_name, 'Member')`.as("name")])
          .where("r.church_id", "=", churchId)
          .where("r.id", "in", rels)
          .execute(),
      );

    return {
      entries: page.map((r) => ({
        id: r.id,
        at: r.created_at.toISOString(),
        action: r.action,
        who: !r.actor_id ? "DaveUp" : r.ours && !r.action.startsWith("staff.") ? (r.full_name ?? "Member") : r.action.startsWith("network.") ? "The network" : "DaveUp staff",
        about: r.target_type === "person" && r.target_id === r.actor_id ? null : (text(r.data.title) ?? (r.target_type === "church" ? null : text(r.data.name)) ?? text(r.data.orgName) ?? names.get(r.target_id ?? "") ?? null),
        detail: detail(r.action, r.data),
      })),
      more: rows.length > PAGE,
    };
  });
}
