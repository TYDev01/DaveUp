// Paid courses and Library items: who may open them, and whether an
// organization can sell. Payments are taken in modules/access.ts.
//
// A purchase is "live" while it is paid, not refunded and not past its end
// date. When an organization loses its plan, nothing new can be bought, but
// what people paid for stays open and paid items stay locked to others.
import { sql } from "kysely";
import { hasPaidAccess, type SaleDto, type SaleInput, type SellingDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, type Tx } from "../db/pool";
import { badRequest, conflict } from "./errors";
import { getPaystack } from "./paystack";

export type ItemKind = "course" | "resource";
type Priced = { church_id: string | null; price_kobo: number | null; access_months: number | null; refund_terms: string | null };
export type Access = { state: "active" | "ended"; until: Date | null };

const column = (kind: ItemKind) => (kind === "course" ? ("course_id" as const) : ("resource_id" as const));
/** A purchase that still gives access (for access_payment, or an alias of it). */
export const livePayment = (alias = "access_payment") =>
  sql<boolean>`(${sql.ref(`${alias}.status`)} = 'success' and ${sql.ref(`${alias}.refunded_at`)} is null and (${sql.ref(`${alias}.access_until`)} is null or ${sql.ref(`${alias}.access_until`)} > now()))`;

/** Where one person stands with each item they have ever paid for. */
export async function accessTo(personId: string, kind: ItemKind, ids: string[]): Promise<Map<string, Access>> {
  const out = new Map<string, Access>();
  if (!ids.length) return out;
  const col = column(kind);
  const rows = await ownerDb
    .selectFrom("access_payment")
    .select([`${col} as item`, "access_until", livePayment().as("live")])
    .where("person_id", "=", personId)
    .where(col, "in", ids)
    .where("status", "=", "success")
    .execute();
  for (const r of rows) {
    const had = out.get(r.item!);
    if (!r.live) had ?? out.set(r.item!, { state: "ended", until: null });
    // Several live purchases: the one that lasts longest.
    else if (had?.state !== "active" || (had.until && (!r.access_until || r.access_until > had.until))) out.set(r.item!, { state: "active", until: r.access_until });
  }
  return out;
}

/** The purchase that gives someone a course now; the longest-lasting one. */
export async function liveCoursePayment(db: Tx | typeof ownerDb, personId: string, courseId: string): Promise<string | null> {
  const r = await db
    .selectFrom("access_payment")
    .select("id")
    .where("person_id", "=", personId)
    .where("course_id", "=", courseId)
    .where(livePayment(), "=", true)
    .orderBy(sql`access_until desc nulls first`)
    .limit(1)
    .executeTakeFirst();
  return r?.id ?? null;
}

/** People who can open an item because they paid. */
export async function liveBuyers(kind: ItemKind, id: string): Promise<number> {
  const r = await ownerDb.selectFrom("access_payment").select(sql<string>`count(distinct person_id)`.as("n")).where(column(kind), "=", id).where(livePayment(), "=", true).executeTakeFirstOrThrow();
  return Number(r.n);
}

/** Removing something people paid for would take it from them. */
export async function assertNoBuyers(kind: ItemKind, id: string, instead: string): Promise<void> {
  const n = await liveBuyers(kind, id);
  if (n) throw conflict("HAS_BUYERS", `${n === 1 ? "1 person has" : `${n} people have`} paid for this and can still open it. ${instead}`);
}

export async function selling(churchId: string | null): Promise<Omit<SellingDto, "admin">> {
  const no = (reason: SellingDto["reason"]) => ({ ok: false, reason, platformPercent: config.paystack.memberFeePercent });
  if (!churchId) return no("plan");
  const c = await ownerDb
    .selectFrom("church as c")
    .leftJoin("payout_account as p", "p.church_id", "c.id")
    .select(["c.plan", "c.status", "p.church_id as payout"])
    .where("c.id", "=", churchId)
    .executeTakeFirst();
  if (!c || !hasPaidAccess(c.plan)) return no("plan");
  if (c.status !== "verified") return no("verify");
  if (!c.payout) return no("payout");
  if (!getPaystack()) return no("payments");
  return { ...no(null), ok: true };
}

const CANNOT_SELL = {
  plan: ["PLAN_NEEDED", "Paid courses and Library items are part of the Pro and Network plans."],
  verify: ["NOT_VERIFIED", "DaveUp needs to verify your organization before it can charge."],
  payout: ["PAYOUT_NEEDED", "An administrator needs to add the organization's payout account first."],
  payments: ["PAYMENTS_OFF", "Online payment is not set up yet. Please try again later."],
} as const;

export function saleDto(i: Priced, onSale: boolean, access: Access | undefined): SaleDto | null {
  if (!i.price_kobo) return null;
  return { amountKobo: i.price_kobo, accessMonths: i.access_months, refundTerms: i.refund_terms ?? "", onSale, access: access?.state ?? "none", until: access?.until?.toISOString() ?? null };
}

/**
 * The columns for a new price. Setting or changing one needs an organization
 * that can sell; saving an item with the price it already had does not.
 */
export async function saleValues(churchId: string | null, sale: SaleInput | null | undefined, before?: Priced) {
  if (sale === undefined) return {};
  if (sale === null) return { price_kobo: null, access_months: null, refund_terms: null };
  if (!churchId) throw badRequest("FREE_ONLY", "DaveUp's own content is free");
  const values = { price_kobo: sale.amountNaira * 100, access_months: sale.accessMonths, refund_terms: sale.refundTerms };
  const same = before && before.price_kobo === values.price_kobo && before.access_months === values.access_months && before.refund_terms === values.refund_terms;
  if (!same) {
    const s = await selling(churchId);
    if (s.reason) throw conflict(CANNOT_SELL[s.reason][0], CANNOT_SELL[s.reason][1]);
  }
  return values;
}

/**
 * Whether a Library file belongs to something paid that this person has not
 * bought. A file also used by something free (or a free preview) is open.
 */
export async function fileLocked(personId: string, fileId: string): Promise<boolean> {
  const { rows } = await sql<{ locked: boolean }>`
    with uses as (
      select r.price_kobo is null as free, r.church_id, r.created_by,
             exists (select 1 from access_payment p where p.resource_id = r.id and p.person_id = ${personId} and ${livePayment("p")}) as bought
        from resource r where r.file_id = ${fileId}
      union all
      select (c.price_kobo is null or l.free_preview) and c.published, c.church_id, c.created_by,
             exists (
               select 1 from course_enrolment e left join access_payment p on p.id = e.payment_id
                where e.course_id = c.id and e.person_id = ${personId} and e.status in ('enrolled', 'completed')
                  and (c.price_kobo is null or e.payment_id is null or ${livePayment("p")}))
        from lesson l join course c on c.id = l.course_id where l.file_id = ${fileId}
    ), paid as (
      select 1 from resource where file_id = ${fileId} and price_kobo is not null
      union all
      select 1 from lesson l join course c on c.id = l.course_id where l.file_id = ${fileId} and c.price_kobo is not null and not l.free_preview
    )
    select exists (select 1 from paid)
       and not exists (
         select 1 from uses u
          where u.free or u.bought or u.created_by = ${personId}
             or exists (select 1 from membership m where m.church_id = u.church_id and m.person_id = ${personId} and m.is_admin and m.status = 'approved'))
       and not exists (select 1 from library_file f where f.id = ${fileId} and f.uploader_id = ${personId})
      as locked`.execute(ownerDb);
  return rows[0]!.locked;
}

/** Whether a file is part of anything paid, for everyone. */
export async function filePaid(fileId: string): Promise<boolean> {
  const r = await ownerDb.selectFrom("resource").select("id").where("file_id", "=", fileId).where("price_kobo", "is not", null).executeTakeFirst();
  if (r) return true;
  const l = await ownerDb.selectFrom("lesson as l").innerJoin("course as c", "c.id", "l.course_id").select("l.id").where("l.file_id", "=", fileId).where("c.price_kobo", "is not", null).where("l.free_preview", "=", false).executeTakeFirst();
  return !!l;
}
