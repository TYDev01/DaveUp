// Church plans and payments through Paystack (PRD 17.3 to 17.9; screens 63,
// 64, 70, 71, 72 and 164).
//
// How money moves:
// - Checkout: the administrator picks a plan, we record a pending payment and
//   send them to Paystack's payment page (card, bank transfer, USSD...).
// - A payment is confirmed in two independent ways, whichever comes first:
//   the administrator returning from Paystack (/billing/verify) and Paystack's
//   webhook. Both ask Paystack for the transaction and check the amount, so a
//   payment is applied exactly once and only for the amount we asked.
// - Renewals: a background job charges the saved card when a period ends.
//   Churches that paid another way are emailed to pay. A failed or unpaid
//   renewal gives 14 days of grace, then the church returns to Basic. Nothing
//   is deleted and nobody loses access; limits only stop new additions.
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Kysely, Selectable } from "kysely";
import {
  BillingContactSchema,
  BillingSelectionSchema,
  BillingVerifySchema,
  CouponSchema,
  GRACE_DAYS,
  LeadNoteSchema,
  LeadStatusSchema,
  SavedCouponSchema,
  couponPlansLabel,
  PLAN_NAME,
  PlanEnquirySchema,
  StaffPlanSchema,
  addInterval,
  changeStartsNow,
  isSelfServe,
  limitsFor,
  naira,
  periodPrice,
  START_MAX_LEADERS,
  couponDiscount,
  couponLabel,
  subscriptionLabel,
  unusedCredit,
  type BillingCheckoutDto,
  type BillingDto,
  type BillingInterval,
  type BillingPaymentDto,
  type BillingQuoteDto,
  type BillingSelection,
  type BillingVerifyDto,
  type CouponDto,
  type CouponPlan,
  type LeadNoteDto,
  type SalesLeadDto,
  HeardAboutSchema,
  type HeardAbout,
  type ChurchPlan,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { ChurchBillingTable, DB } from "../db/types";
import { audit } from "../lib/audit";
import { requireAdmin, requireStaff, staffIdsWith } from "../lib/context";
import { checkPendingAccess, settleAccess } from "./access";
import { ensureNetwork } from "./network";
import { AppError, badRequest, conflict, notFound, parse, tooMany } from "../lib/errors";
import { churchUsage, storageUse } from "../lib/limits";
import { notify } from "../lib/notify";
import { getPaystack, PaystackError, validWebhookSignature, type PaystackTxn } from "../lib/paystack";
import { z } from "zod";

type Billing = Selectable<ChurchBillingTable>;
type Db = Kysely<DB>;

const DAY = 86_400_000;
/** Wait this long between charge attempts on one church. */
const RETRY_GAP_MS = 20 * 3_600_000;
const REMIND_DAYS_BEFORE = 3;

// ---------- Reading and writing the billing row ----------

/** The church's billing row, created on first use. Locks it when `lock` is set (inside a transaction). */
async function billingRow(db: Db, churchId: string, lock = false): Promise<Billing> {
  await db.insertInto("church_billing").values({ church_id: churchId }).onConflict((oc) => oc.column("church_id").doNothing()).execute();
  let q = db.selectFrom("church_billing").selectAll().where("church_id", "=", churchId);
  if (lock) q = q.forUpdate();
  return q.executeTakeFirstOrThrow();
}

/** What the organization is entitled to under this billing row. */
function entitlement(b: Pick<Billing, "status" | "plan" | "seats" | "member_packs" | "storage_packs">): { plan: ChurchPlan; seats: number; memberPacks: number; storagePacks: number } {
  return b.status === "free" ? { plan: "basic", seats: 1, memberPacks: 0, storagePacks: 0 } : { plan: b.plan, seats: b.seats, memberPacks: b.member_packs, storagePacks: b.storage_packs };
}

/** The network an organization is in, while its owner is on the Network plan. */
export async function activeNetwork(db: Db, churchId: string): Promise<{ networkId: string; seats: number; pool: number } | null> {
  const m = await db.selectFrom("network_member").select(["network_id", "seats"]).where("church_id", "=", churchId).executeTakeFirst();
  if (!m) return null;
  const owner = await db.selectFrom("church_billing").select(["status", "plan", "seats"]).where("church_id", "=", m.network_id).executeTakeFirst();
  if (!owner || owner.status === "free" || owner.plan !== "network") return null;
  return { networkId: m.network_id, seats: m.seats, pool: owner.seats };
}

/**
 * Keep church.plan, seats and member_packs (read by the limit checks) in step
 * with billing. An organization in a Network uses the seats the network's
 * owner assigned to it (no limit while the pool has none), and any extra
 * storage of its own. Syncing an owner
 * syncs its whole network.
 */
export async function syncChurch(db: Db, churchId: string): Promise<void> {
  const b = await db.selectFrom("church_billing").select(["status", "plan", "seats", "member_packs", "storage_packs"]).where("church_id", "=", churchId).executeTakeFirst();
  let e = b ? entitlement(b) : { plan: "basic" as ChurchPlan, seats: 1, memberPacks: 0, storagePacks: 0 };
  const net = await activeNetwork(db, churchId);
  if (net) e = { plan: "network", seats: net.pool === 0 ? 0 : net.seats, memberPacks: 0, storagePacks: e.storagePacks };
  await db.updateTable("church").set({ plan: e.plan, seats: e.seats, member_packs: e.memberPacks, storage_packs: e.storagePacks }).where("id", "=", churchId).execute();
  const branches = await db.selectFrom("network_member").select("church_id").where("network_id", "=", churchId).where("church_id", "<>", churchId).execute();
  for (const br of branches) await syncChurch(db, br.church_id);
}

const FREE = {
  status: "free" as const,
  plan: "basic" as const,
  extra_blocks: 0,
  seats: 1,
  member_packs: 0,
  storage_packs: 0,
  interval: null,
  period_start: null,
  period_end: null,
  period_price_kobo: 0,
  grace_until: null,
  granted_until: null,
  granted_note: null,
  granted_billed: false,
  next_plan: null,
  next_blocks: null,
  next_seats: null,
  next_packs: null,
  next_storage: null,
  next_interval: null,
  last_attempt_at: null,
};

async function adminIds(db: Db, churchId: string): Promise<string[]> {
  const rows = await db.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("is_admin", "=", true).where("status", "=", "approved").execute();
  return rows.map((r) => r.person_id);
}

/** Where receipts and renewal emails go to Paystack: the billing contact, else an administrator's email. */
async function payerEmail(db: Db, b: Billing, fallbackPersonId?: string): Promise<string | null> {
  if (b.billing_email) return b.billing_email;
  const ids = fallbackPersonId ? [fallbackPersonId, ...(await adminIds(db, b.church_id))] : await adminIds(db, b.church_id);
  if (ids.length === 0) return null;
  const people = await db.selectFrom("person").select(["id", "email"]).where("id", "in", ids).where("email", "is not", null).execute();
  for (const id of ids) {
    const p = people.find((x) => x.id === id);
    if (p?.email) return p.email;
  }
  return null;
}

/** The plan in a sentence. Basic itself is free, so what was paid for is the storage. */
const planWords = (plan: ChurchPlan) => (plan === "basic" ? "extra storage" : PLAN_NAME[plan]);

const newReference = () => `dvp_${randomUUID().replace(/-/g, "").slice(0, 24)}`;

function paymentDto(p: Selectable<DB["billing_payment"]>): BillingPaymentDto {
  return {
    id: p.id,
    reference: p.reference,
    kind: p.kind,
    plan: p.plan,
    interval: p.interval,
    seats: p.seats,
    memberPacks: p.member_packs,
    storagePacks: p.storage_packs,
    amountKobo: p.amount_kobo,
    status: p.status,
    channel: p.channel,
    paidAt: p.paid_at?.toISOString() ?? null,
    createdAt: p.created_at.toISOString(),
    periodStart: p.period_start?.toISOString() ?? null,
    periodEnd: p.period_end?.toISOString() ?? null,
    failure: p.failure,
  };
}

/** Is the church in a paid period right now (so an upgrade is credited)? */
const inPaidPeriod = (b: Billing, now: Date) => (b.status === "active" || b.status === "canceling") && !!b.period_start && !!b.period_end && b.period_end > now;

// ---------- Quotes ----------

interface Quote extends BillingQuoteDto {
  periodStartsAt: Date;
}

type CouponRow = Selectable<DB["coupon"]>;

/**
 * The coupon behind a code, if this organization may use it now (on `plan`,
 * when given); otherwise why not. Codes are case-insensitive. Each
 * organization can use a code once.
 */
async function couponFor(db: Db, code: string | null | undefined, churchId: string, now: Date, plan?: ChurchPlan): Promise<{ coupon: CouponRow | null; error: string | null }> {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return { coupon: null, error: null };
  if (plan === "basic") return { coupon: null, error: "Codes are for the Pro, Campus and Network plans, not for extra storage on Basic." };
  const row = await db.selectFrom("coupon").selectAll().where("code", "=", c).executeTakeFirst();
  if (!row || !row.active) return { coupon: null, error: "That code is not valid." };
  if (row.expires_at && row.expires_at <= now) return { coupon: null, error: "That code has expired." };
  if (row.max_redemptions !== null && row.redemptions >= row.max_redemptions) return { coupon: null, error: "That code has been used up." };
  const used = await db.selectFrom("coupon_redemption").select("coupon_id").where("coupon_id", "=", row.id).where("church_id", "=", churchId).executeTakeFirst();
  if (used) return { coupon: null, error: "Your organization has already used that code." };
  if (plan && row.plans.length > 0 && !row.plans.includes(plan)) {
    return { coupon: null, error: `That code is for ${couponPlansLabel(row.plans).replace(/ only$/, "")}, not ${PLAN_NAME[plan]}.` };
  }
  return { coupon: row, error: null };
}

/**
 * The coupon for a checkout: the code typed in, else the code saved in Plan
 * and billing. A saved code that no longer applies is skipped (with a note)
 * rather than blocking the payment; a typed code that does not apply is an error.
 */
async function checkoutCoupon(db: Db, b: Billing, sel: BillingSelection, now: Date): Promise<{ coupon: CouponRow | null; error: string | null; typed: boolean }> {
  const typed = (sel.couponCode ?? "").trim();
  if (typed) return { ...(await couponFor(db, typed, b.church_id, now, sel.plan)), typed: true };
  if (!b.saved_coupon_code || sel.plan === "basic") return { coupon: null, error: null, typed: false };
  const r = await couponFor(db, b.saved_coupon_code, b.church_id, now, sel.plan);
  return { coupon: r.coupon, error: r.error ? `Your saved code ${b.saved_coupon_code} was not used: ${r.error}` : null, typed: false };
}

export function quoteFor(b: Billing, sel: BillingSelection, now: Date, coupon: CouponRow | null = null, couponError: string | null = null): Quote {
  const price = periodPrice(sel);
  const base = { discountKobo: 0, coupon: null, couponError };
  const none: Quote = { mode: "none", amountKobo: 0, creditKobo: 0, periodPriceKobo: price, effectiveAt: null, periodEnd: null, periodStartsAt: now, ...base };
  const pay = (amount: number, credit: number): Quote => {
    const discount = coupon ? couponDiscount(coupon, amount) : 0;
    return {
      mode: "pay",
      amountKobo: amount - discount,
      creditKobo: credit,
      periodPriceKobo: price,
      effectiveAt: now.toISOString(),
      periodEnd: addInterval(now, sel.interval).toISOString(),
      periodStartsAt: now,
      discountKobo: discount,
      coupon: coupon ? { code: coupon.code, label: couponLabel(coupon) } : null,
      couponError,
    };
  };

  if (inPaidPeriod(b, now)) {
    const from = { plan: b.plan, seats: b.seats, memberPacks: b.member_packs, storagePacks: b.storage_packs, interval: b.interval };
    const same = from.plan === sel.plan && from.seats === sel.seats && from.memberPacks === sel.memberPacks && from.storagePacks === sel.storagePacks && from.interval === sel.interval;
    if (same) return none;
    if (changeStartsNow(from, sel)) {
      const credit = unusedCredit(b.period_price_kobo, b.period_start!, b.period_end!, now);
      return pay(Math.max(price - credit, 0), Math.min(credit, price));
    }
    return { ...none, mode: "schedule", effectiveAt: b.period_end!.toISOString() };
  }

  // Free, granted, in grace, or the paid period has run out: a new period starts when paid.
  if (price === 0) return none;
  // A new paid plan starts small; leaders can be added once it is active.
  if (sel.seats > START_MAX_LEADERS) {
    throw badRequest("START_MAX", `Start with up to ${START_MAX_LEADERS} leaders. You can add more once your plan is active.`);
  }
  return pay(price, 0);
}

// ---------- Applying a payment ----------

/**
 * Apply a Paystack transaction to its payment. Idempotent: safe to call from
 * the return page, the webhook and the background check for the same payment.
 */
/**
 * A payment has succeeded (confirmed by Paystack, or covered in full by a
 * coupon): start or renew the plan, record a coupon's use, and send the receipt.
 */
async function applyPaid(tx: Db, p: Selectable<DB["billing_payment"]>, paidAt: Date, txn: PaystackTxn | null): Promise<void> {
  const b = await billingRow(tx, p.church_id, true);
  const start = p.period_start ?? paidAt;
  const end = addInterval(start, p.interval);
  const auth = txn?.authorization?.reusable ? { auth_code: txn.authorization.code, auth_label: txn.authorization.label } : {};
  // Coupons: a checkout (or a renewal using a saved code) starts using one;
  // each renewal it discounts uses up one payment.
  let couponState: { coupon_id: string | null; coupon_payments_left: number } = { coupon_id: b.coupon_id, coupon_payments_left: b.coupon_payments_left };
  let savedUsed = false;
  if (p.coupon_id && (p.kind === "checkout" || p.coupon_id !== b.coupon_id)) {
    const c = await tx.selectFrom("coupon").select(["payments", "code"]).where("id", "=", p.coupon_id).executeTakeFirstOrThrow();
    const redeemed = await tx.insertInto("coupon_redemption").values({ coupon_id: p.coupon_id, church_id: p.church_id, payment_id: p.id }).onConflict((oc) => oc.doNothing()).executeTakeFirst();
    if (Number(redeemed.numInsertedOrUpdatedRows ?? 0) > 0) await tx.updateTable("coupon").set((eb) => ({ redemptions: eb("redemptions", "+", 1) })).where("id", "=", p.coupon_id).execute();
    couponState = c.payments > 1 ? { coupon_id: p.coupon_id, coupon_payments_left: c.payments - 1 } : { coupon_id: null, coupon_payments_left: 0 };
    // The saved code has been used.
    savedUsed = b.saved_coupon_code === c.code;
  } else if (p.coupon_id && p.kind === "renewal") {
    const left = Math.max(0, b.coupon_payments_left - 1);
    couponState = left > 0 ? { coupon_id: p.coupon_id, coupon_payments_left: left } : { coupon_id: null, coupon_payments_left: 0 };
  } else if (p.kind === "checkout") {
    couponState = { coupon_id: null, coupon_payments_left: 0 };
  }
  await tx
    .updateTable("church_billing")
    .set({
      ...FREE,
      status: "active",
      plan: p.plan,
      seats: p.seats,
      member_packs: p.member_packs,
      storage_packs: p.storage_packs,
      interval: p.interval,
      period_start: start,
      period_end: end,
      period_price_kobo: p.period_price_kobo,
      reminded_at: null,
      paystack_customer: txn?.customerCode ?? b.paystack_customer,
      ...auth,
      ...couponState,
      ...(savedUsed ? { saved_coupon_code: null } : {}),
      updated_at: new Date(),
    })
    .where("church_id", "=", p.church_id)
    .execute();
  await tx
    .updateTable("billing_payment")
    .set({ status: "success", paid_at: paidAt, channel: txn?.channel ?? "coupon", paystack_id: txn?.id ?? null, period_start: start, period_end: end, failure: null })
    .where("id", "=", p.id)
    .execute();
  await syncChurch(tx, p.church_id);
  // Room may have grown: warn again when that fills up.
  await tx.updateTable("church").set({ storage_warned_at: null }).where("id", "=", p.church_id).execute();
  await audit(tx, {
    churchId: p.church_id,
    actorId: p.created_by,
    action: "billing.paid",
    targetType: "payment",
    targetId: p.id,
    data: { plan: p.plan, interval: p.interval, seats: p.seats, memberPacks: p.member_packs, storagePacks: p.storage_packs, amountKobo: p.amount_kobo, discountKobo: p.discount_kobo, kind: p.kind, channel: txn?.channel ?? "coupon" },
  });
  const church = await tx.selectFrom("church").select("name").where("id", "=", p.church_id).executeTakeFirstOrThrow();
  await notify(tx, p.church_id, await adminIds(tx, p.church_id), "billing.paid", {
    churchName: church.name,
    planName: subscriptionLabel(p.plan, p.seats, p.member_packs, p.storage_packs),
    amount: naira(p.amount_kobo),
    interval: p.interval,
    periodEnd: end.toISOString(),
    reference: p.reference,
    renewal: p.kind === "renewal",
  });
}

export async function settlePayment(reference: string, txn: PaystackTxn): Promise<BillingVerifyDto["status"] | "unknown"> {
  return ownerDb.transaction().execute(async (tx) => {
    const p = await tx.selectFrom("billing_payment").selectAll().where("reference", "=", reference).forUpdate().executeTakeFirst();
    if (!p) return "unknown";
    if (p.status === "success") return "success";

    if (txn.status === "success") {
      if (txn.amountKobo !== p.amount_kobo || txn.currency.toUpperCase() !== "NGN") {
        await tx.updateTable("billing_payment").set({ status: "failed", failure: `Paid ${txn.currency} ${txn.amountKobo / 100}, expected NGN ${p.amount_kobo / 100}` }).where("id", "=", p.id).execute();
        console.error(`[billing] amount mismatch on ${reference}: got ${txn.currency} ${txn.amountKobo}, expected ${p.amount_kobo}`);
        return "failed";
      }
      await applyPaid(tx, p, txn.paidAt ? new Date(txn.paidAt) : new Date(), txn);
      return "success";
    }

    if (["failed", "abandoned", "reversed"].includes(txn.status)) {
      await tx
        .updateTable("billing_payment")
        .set({ status: txn.status === "abandoned" ? "abandoned" : "failed", failure: txn.gatewayResponse ?? txn.status, channel: txn.channel })
        .where("id", "=", p.id)
        .where("status", "=", "pending")
        .execute();
      return txn.status === "abandoned" ? "abandoned" : "failed";
    }
    return "pending";
  });
}

// ---------- The background job: renewals, grace and expiry ----------

/** Run every few minutes. Safe on several servers at once: each church is claimed with SKIP LOCKED. */
export async function runBilling(now = new Date()): Promise<void> {
  await checkPendingPayments(now);
  await checkPendingAccess(now);
  await renewDue(now);
  await expire(now);
  await remind(now);
}

/** Payments whose result never reached us (closed tab, missed webhook): ask Paystack. */
async function checkPendingPayments(now: Date): Promise<void> {
  const ps = getPaystack();
  const stale = await ownerDb
    .selectFrom("billing_payment")
    .select(["reference", "created_at"])
    .where("status", "=", "pending")
    .where("created_at", "<", new Date(now.getTime() - 5 * 60_000))
    .orderBy("created_at")
    .limit(50)
    .execute();
  for (const p of stale) {
    const tooOld = p.created_at < new Date(now.getTime() - 2 * DAY);
    try {
      const txn = ps ? await ps.verify(p.reference) : null;
      if (txn) {
        const r = await settlePayment(p.reference, txn);
        if (r !== "pending" || !tooOld) continue;
      } else if (!tooOld && ps) continue;
      await ownerDb.updateTable("billing_payment").set({ status: "abandoned", failure: "Not completed" }).where("reference", "=", p.reference).where("status", "=", "pending").execute();
    } catch (err) {
      console.error("[billing] could not check payment", p.reference, err instanceof Error ? err.message : err);
    }
  }
}

/**
 * Claim one church for a charge attempt: due renewals (active, period over)
 * and retries during grace. Returns the payment to charge, or null.
 */
async function claimCharge(now: Date): Promise<{ b: Billing; reference: string; amountKobo: number; email: string } | "again" | null> {
  return ownerDb.transaction().execute(async (tx) => {
    const b = await tx
      .selectFrom("church_billing")
      .selectAll()
      .where((eb) =>
        eb.or([
          eb.and([eb("status", "=", "active"), eb("period_end", "<=", now)]),
          eb.and([eb("status", "=", "grace"), eb("grace_until", ">", now), eb("auth_code", "is not", null)]),
        ]),
      )
      .where((eb) => eb.or([eb("last_attempt_at", "is", null), eb("last_attempt_at", "<", new Date(now.getTime() - RETRY_GAP_MS))]))
      .orderBy("period_end")
      .limit(1)
      .forUpdate()
      .skipLocked()
      .executeTakeFirst();
    if (!b) return null;
    await tx.updateTable("church_billing").set({ last_attempt_at: now }).where("church_id", "=", b.church_id).execute();

    const target = {
      plan: (b.next_plan ?? b.plan) as ChurchPlan,
      seats: b.next_plan ? (b.next_seats ?? b.seats) : b.seats,
      memberPacks: b.next_plan ? (b.next_packs ?? 0) : b.member_packs,
      storagePacks: b.next_plan ? (b.next_storage ?? 0) : b.storage_packs,
      interval: (b.next_interval ?? b.interval ?? "month") as BillingInterval,
    };
    const renewingOnTime = b.status === "active";
    if (!isSelfServe(target.plan)) {
      // Campus and Network are agreed with staff and should be granted, not renewed online.
      await toGrace(tx, b, now, "billing.renew_due");
      return "again";
    }
    const price = periodPrice(target);
    if (price === 0) {
      // The church chose Basic (free) for the next period.
      await tx.updateTable("church_billing").set({ ...FREE, updated_at: now }).where("church_id", "=", b.church_id).execute();
      await syncChurch(tx, b.church_id);
      await audit(tx, { churchId: b.church_id, actorId: null, action: "billing.ended", targetType: "church", targetId: b.church_id, data: { reason: "moved to Basic" } });
      return "again";
    }
    // A coupon still running takes its discount off this renewal too. With
    // none running, a code saved in Plan and billing is used now, if it applies.
    let coupon = b.coupon_id && b.coupon_payments_left > 0 && target.plan !== "basic" ? await tx.selectFrom("coupon").selectAll().where("id", "=", b.coupon_id).executeTakeFirst() : undefined;
    if (!coupon && b.saved_coupon_code) coupon = (await couponFor(tx, b.saved_coupon_code, b.church_id, now, target.plan)).coupon ?? undefined;
    const discount = coupon ? couponDiscount(coupon, price) : 0;
    const amount = price - discount;
    const reference = newReference();
    const values = {
      church_id: b.church_id,
      reference,
      kind: "renewal" as const,
      plan: target.plan,
      interval: target.interval,
      seats: target.seats,
      member_packs: target.memberPacks,
      storage_packs: target.storagePacks,
      amount_kobo: amount,
      period_price_kobo: price,
      coupon_id: coupon?.id ?? null,
      discount_kobo: discount,
      period_start: renewingOnTime ? b.period_end : null,
    };
    if (amount === 0) {
      // Covered in full by the coupon: renew without charging anything.
      const pay = await tx.insertInto("billing_payment").values(values).returningAll().executeTakeFirstOrThrow();
      await applyPaid(tx, pay, now, null);
      return "again";
    }
    const email = await payerEmail(tx, b);
    if (!b.auth_code || !email) {
      if (renewingOnTime) await toGrace(tx, b, now, "billing.renew_due");
      return "again";
    }
    await tx.insertInto("billing_payment").values(values).execute();
    return { b, reference, amountKobo: amount, email };
  });
}

/** Start the 14 days of grace and tell the administrators. */
async function toGrace(tx: Db, b: Billing, now: Date, kind: "billing.renew_due" | "billing.failed"): Promise<void> {
  if (b.status !== "active") return;
  const graceUntil = new Date(Math.max(b.period_end?.getTime() ?? now.getTime(), now.getTime() - DAY) + GRACE_DAYS * DAY);
  await tx.updateTable("church_billing").set({ status: "grace", grace_until: graceUntil, updated_at: now }).where("church_id", "=", b.church_id).where("status", "=", "active").execute();
  await audit(tx, { churchId: b.church_id, actorId: null, action: "billing.grace", targetType: "church", targetId: b.church_id, data: { graceUntil: graceUntil.toISOString(), reason: kind } });
  const church = await tx.selectFrom("church").select("name").where("id", "=", b.church_id).executeTakeFirstOrThrow();
  await notify(tx, b.church_id, await adminIds(tx, b.church_id), kind, { churchName: church.name, planName: planWords(b.plan), graceUntil: graceUntil.toISOString() });
}

async function renewDue(now: Date): Promise<void> {
  const ps = getPaystack();
  for (let i = 0; i < 100; i++) {
    const c = await claimCharge(now);
    if (c === null) return;
    if (c === "again") continue;
    if (!ps) {
      // Online payment was turned off after this church subscribed.
      await ownerDb.updateTable("billing_payment").set({ status: "failed", failure: "Online payment is not set up" }).where("reference", "=", c.reference).execute();
      await ownerDb.transaction().execute((tx) => toGrace(tx, c.b, now, "billing.renew_due"));
      continue;
    }
    let result: Awaited<ReturnType<typeof settlePayment>>;
    try {
      const txn = await ps.chargeAuthorization({ authorizationCode: c.b.auth_code!, email: c.email, amountKobo: c.amountKobo, reference: c.reference, metadata: { church_id: c.b.church_id, kind: "renewal" } });
      result = await settlePayment(c.reference, txn);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[billing] renewal charge error", c.b.church_id, msg);
      await ownerDb.updateTable("billing_payment").set({ status: "failed", failure: msg.slice(0, 300) }).where("reference", "=", c.reference).where("status", "=", "pending").execute();
      result = "failed";
    }
    // A waiting charge is settled later by checkPendingPayments; grace keeps everything working meanwhile.
    if (result !== "success") await ownerDb.transaction().execute((tx) => toGrace(tx, c.b, now, "billing.failed"));
  }
}

/** Grace over, a cancelled plan's period over, or a staff grant over: back to Basic. */
async function expire(now: Date): Promise<void> {
  const due = await ownerDb
    .selectFrom("church_billing")
    .select(["church_id", "status", "plan"])
    .where((eb) =>
      eb.or([
        eb.and([eb("status", "=", "grace"), eb("grace_until", "<=", now)]),
        eb.and([eb("status", "=", "canceling"), eb("period_end", "<=", now)]),
        eb.and([eb("status", "=", "granted"), eb("granted_until", "<=", now)]),
      ]),
    )
    .limit(200)
    .execute();
  for (const d of due) {
    await ownerDb.transaction().execute(async (tx) => {
      const b = await tx.selectFrom("church_billing").selectAll().where("church_id", "=", d.church_id).where("status", "=", d.status).forUpdate().skipLocked().executeTakeFirst();
      if (!b) return;
      await tx.updateTable("church_billing").set({ ...FREE, updated_at: now }).where("church_id", "=", b.church_id).execute();
      await syncChurch(tx, b.church_id);
      await audit(tx, { churchId: b.church_id, actorId: null, action: "billing.ended", targetType: "church", targetId: b.church_id, data: { from: b.status, plan: b.plan } });
      const church = await tx.selectFrom("church").select("name").where("id", "=", b.church_id).executeTakeFirstOrThrow();
      await notify(tx, b.church_id, await adminIds(tx, b.church_id), "billing.ended", { churchName: church.name, planName: planWords(b.plan), reason: b.status as "grace" | "canceling" | "granted" });
    });
  }
}

/** A few days before a period ends, remind churches that pay by transfer or USSD (there is no card to charge). */
async function remind(now: Date): Promise<void> {
  const due = await ownerDb
    .selectFrom("church_billing")
    .selectAll()
    .where("status", "=", "active")
    .where("auth_code", "is", null)
    .where("period_end", ">", now)
    .where("period_end", "<=", new Date(now.getTime() + REMIND_DAYS_BEFORE * DAY))
    .where((eb) => eb.or([eb("reminded_at", "is", null), eb("reminded_at", "<", eb.ref("period_start"))]))
    .limit(200)
    .execute();
  for (const b of due) {
    await ownerDb.transaction().execute(async (tx) => {
      const n = await tx
        .updateTable("church_billing")
        .set({ reminded_at: now })
        .where("church_id", "=", b.church_id)
        .where((eb) => eb.or([eb("reminded_at", "is", null), eb("reminded_at", "<", eb.ref("period_start"))]))
        .executeTakeFirst();
      if (Number(n.numUpdatedRows) === 0) return;
      const church = await tx.selectFrom("church").select("name").where("id", "=", b.church_id).executeTakeFirstOrThrow();
      await notify(tx, b.church_id, await adminIds(tx, b.church_id), "billing.renew_soon", { churchName: church.name, planName: planWords(b.plan), periodEnd: b.period_end!.toISOString() });
    });
  }
}

export function startBillingWorker(intervalMs = 5 * 60_000): () => Promise<void> {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    if (running) return;
    running = runBilling()
      .catch((err) => console.error("[billing] job error:", err instanceof Error ? err.message : err))
      .finally(() => (running = null));
  };
  const first = setTimeout(tick, 30_000);
  first.unref();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearTimeout(first);
    clearInterval(timer);
    await running;
  };
}

// ---------- Routes ----------

const paymentsOff = () => conflict("PAYMENTS_OFF", "Online payment is not set up yet. Contact DaveUp to change your plan.");

async function billingDto(churchId: string): Promise<BillingDto> {
  const now = new Date();
  const b = await billingRow(ownerDb, churchId);
  const church = await ownerDb.selectFrom("church").select(["plan", "seats", "member_packs", "storage_packs", "heard_about"]).where("id", "=", churchId).executeTakeFirstOrThrow();
  const payments = await ownerDb.selectFrom("billing_payment").selectAll().where("church_id", "=", churchId).orderBy("created_at", "desc").limit(24).execute();
  const paying = b.status === "active" || b.status === "canceling" || b.status === "grace";
  const saved = b.saved_coupon_code ? await ownerDb.selectFrom("coupon").selectAll().where("code", "=", b.saved_coupon_code).executeTakeFirst() : undefined;
  return {
    onlinePayments: !!getPaystack(),
    plan: church.plan,
    seats: church.seats,
    memberPacks: church.member_packs,
    storagePacks: church.storage_packs,
    interval: b.interval,
    status: b.status,
    periodStart: b.period_start?.toISOString() ?? null,
    periodEnd: b.period_end?.toISOString() ?? null,
    graceUntil: b.grace_until?.toISOString() ?? null,
    grantedUntil: b.granted_until?.toISOString() ?? null,
    grantedNote: b.granted_note,
    grantedBilled: b.status === "granted" && b.granted_billed,
    savedCoupon: b.saved_coupon_code
      ? { code: b.saved_coupon_code, label: saved && saved.active ? `${couponLabel(saved)} · ${couponPlansLabel(saved.plans)}` : "This code can no longer be used" }
      : null,
    periodPriceKobo: paying ? b.period_price_kobo : 0,
    nextChange: b.next_plan && b.next_interval ? { plan: b.next_plan, seats: b.next_seats ?? 1, memberPacks: b.next_packs ?? 0, storagePacks: b.next_storage ?? 0, interval: b.next_interval } : null,
    billingEmail: b.billing_email,
    card: b.auth_code ? b.auth_label || "Saved card" : null,
    heardAbout: (church.heard_about as HeardAbout | null) ?? null,
    usage: await churchUsage(ownerDb, churchId),
    limits: limitsFor(church.plan, church.seats, church.member_packs),
    storage: await storageUse(ownerDb, churchId),
    payments: payments.map(paymentDto),
  };
}

export async function billingRoutes(app: FastifyInstance) {
  /** Plan and billing (screen 70). Only church administrators. */
  app.get("/billing", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    return billingDto(ctx.membership.churchId);
  });

  /** Paid plans never go below the leaders an organization has in use. Networks change seats through their owner. */
  async function checkSeatsInUse(db: Db, churchId: string, sel: BillingSelection): Promise<void> {
    const net = await activeNetwork(db, churchId);
    if (net) {
      if (net.networkId === churchId) throw conflict("IN_NETWORK", "Your Network plan is arranged with DaveUp. Talk to us to change it or buy more seats.");
      const owner = await db.selectFrom("church").select("name").where("id", "=", net.networkId).executeTakeFirstOrThrow();
      throw conflict("IN_NETWORK", `Your leader seats come from the ${owner.name} network. Ask its owner for more seats.`);
    }
    if (sel.plan === "basic") return;
    const { disciplers } = await churchUsage(db, churchId);
    if (sel.seats < disciplers) {
      throw badRequest("SEATS_IN_USE", `You have ${disciplers} leaders. Choose at least ${disciplers} leader seats, or remove leaders first.`);
    }
  }

  /** What a change would cost now, or when it would start. */
  app.post("/billing/quote", async (req): Promise<BillingQuoteDto> => {
    const ctx = await requireAdmin(req);
    const sel = parse(BillingSelectionSchema, req.body);
    const now = new Date();
    await checkSeatsInUse(ownerDb, ctx.membership.churchId, sel);
    const b = await billingRow(ownerDb, ctx.membership.churchId);
    const { coupon, error } = await checkoutCoupon(ownerDb, b, sel, now);
    const { periodStartsAt: _, ...q } = quoteFor(b, sel, now, coupon, error);
    return q;
  });

  /** Pay for a plan (screen 64), or schedule a smaller one for the end of the paid period. */
  app.post("/billing/checkout", async (req): Promise<BillingCheckoutDto> => {
    const ctx = await requireAdmin(req);
    const sel = parse(BillingSelectionSchema, req.body);
    const churchId = ctx.membership.churchId;
    const now = new Date();

    await checkSeatsInUse(ownerDb, churchId, sel);
    const prepared = await ownerDb.transaction().execute(async (tx) => {
      const b = await billingRow(tx, churchId, true);
      const { coupon, error: couponError, typed } = await checkoutCoupon(tx, b, sel, now);
      if (couponError && typed) throw badRequest("COUPON", couponError);
      const q = quoteFor(b, sel, now, coupon, null);
      if (q.mode === "none") return { mode: "none" as const };
      if (q.mode === "schedule") {
        const toFree = q.periodPriceKobo === 0;
        await tx
          .updateTable("church_billing")
          .set(
            toFree
              ? { status: "canceling", next_plan: null, next_seats: null, next_packs: null, next_storage: null, next_interval: null, updated_at: now }
              : { status: "active", next_plan: sel.plan, next_seats: sel.seats, next_packs: sel.memberPacks, next_storage: sel.storagePacks, next_interval: sel.interval, updated_at: now },
          )
          .where("church_id", "=", churchId)
          .execute();
        await audit(tx, { churchId, actorId: ctx.personId, action: toFree ? "billing.cancelled" : "billing.change_scheduled", targetType: "church", targetId: churchId, data: { ...sel, from: b.period_end?.toISOString() } });
        return { mode: "schedule" as const };
      }
      const reference = newReference();
      const values = {
        church_id: churchId,
        reference,
        kind: "checkout" as const,
        plan: sel.plan,
        interval: sel.interval,
        seats: sel.seats,
        member_packs: sel.memberPacks,
        storage_packs: sel.storagePacks,
        amount_kobo: q.amountKobo,
        period_price_kobo: q.periodPriceKobo,
        coupon_id: coupon?.id ?? null,
        discount_kobo: q.discountKobo,
        created_by: ctx.personId,
      };
      if (q.amountKobo === 0) {
        // Covered in full by the coupon (or credit): start the plan without a payment page.
        const pay = await tx.insertInto("billing_payment").values(values).returningAll().executeTakeFirstOrThrow();
        await applyPaid(tx, pay, now, null);
        return { mode: "free" as const, reference };
      }
      if (!getPaystack()) throw paymentsOff();
      const email = await payerEmail(tx, b, ctx.personId);
      if (!email) throw badRequest("NO_BILLING_EMAIL", "Add a billing email first. The receipt goes there.");
      const payment = await tx.insertInto("billing_payment").values(values).returning("id").executeTakeFirstOrThrow();
      await audit(tx, { churchId, actorId: ctx.personId, action: "billing.checkout_started", targetType: "payment", targetId: payment.id, data: { ...sel, amountKobo: q.amountKobo } });
      return { mode: "pay" as const, reference, email, amountKobo: q.amountKobo, paymentId: payment.id };
    });

    if (prepared.mode === "free") return { mode: "none", authorizationUrl: null, reference: prepared.reference };
    if (prepared.mode !== "pay") return { mode: prepared.mode, authorizationUrl: null, reference: null };
    try {
      const { authorizationUrl } = await getPaystack()!.initialize({
        email: prepared.email,
        amountKobo: prepared.amountKobo,
        reference: prepared.reference,
        callbackUrl: `${config.appUrl}/admin/billing/return`,
        metadata: { church_id: churchId, payment_id: prepared.paymentId, cancel_action: `${config.appUrl}/admin/billing/return?reference=${prepared.reference}` },
      });
      return { mode: "pay", authorizationUrl, reference: prepared.reference };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ownerDb.updateTable("billing_payment").set({ status: "failed", failure: msg.slice(0, 300) }).where("reference", "=", prepared.reference).execute();
      req.log.error({ err: msg }, "paystack initialize failed");
      throw new AppError(502, "PAYSTACK_UNAVAILABLE", "Paystack could not start the payment. Please try again in a minute.");
    }
  });

  /** The administrator is back from Paystack: confirm the payment with Paystack. */
  app.post("/billing/verify", async (req): Promise<BillingVerifyDto> => {
    const ctx = await requireAdmin(req);
    const { reference } = parse(BillingVerifySchema, req.body);
    const churchId = ctx.membership.churchId;
    const p = await ownerDb.selectFrom("billing_payment").select(["status", "church_id", "plan"]).where("reference", "=", reference).executeTakeFirst();
    if (!p || p.church_id !== churchId) throw notFound("We could not find that payment");
    let status: BillingVerifyDto["status"] = p.status;
    if (status === "pending") {
      const ps = getPaystack();
      if (!ps) throw paymentsOff();
      try {
        const txn = await ps.verify(reference);
        if (txn) {
          const r = await settlePayment(reference, txn);
          status = r === "unknown" ? "pending" : r;
        }
      } catch (err) {
        if (!(err instanceof PaystackError)) throw err;
        req.log.warn({ err: err.message }, "paystack verify failed");
      }
    }
    const church = await ownerDb.selectFrom("church").select("plan").where("id", "=", churchId).executeTakeFirstOrThrow();
    const message =
      status === "success"
        ? p.plan === "basic"
            ? "Payment received. Your extra storage is ready and a receipt is on its way."
            : "Payment received. Your plan is active and a receipt is on its way."
        : status === "pending"
          ? "Paystack has not confirmed the payment yet. Bank transfers can take a few minutes. We will update your plan as soon as it is confirmed."
          : status === "abandoned"
            ? "The payment was not completed. Nothing was charged."
            : "The payment did not go through. Nothing was charged. You can try again or use another payment method.";
    return { status, message, plan: church.plan };
  });

  /** Stop renewing: the plan stays until the end of the paid period, then Basic. */
  app.post("/billing/cancel", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const b = await billingRow(tx, churchId, true);
      if (b.status !== "active") throw conflict("NOT_RENEWING", "There is no renewing plan to cancel");
      await tx.updateTable("church_billing").set({ status: "canceling", next_plan: null, next_seats: null, next_packs: null, next_storage: null, next_interval: null, updated_at: new Date() }).where("church_id", "=", churchId).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "billing.cancelled", targetType: "church", targetId: churchId, data: { until: b.period_end?.toISOString() } });
    });
    return billingDto(churchId);
  });

  /** Undo a cancellation or a scheduled change before the period ends. */
  app.post("/billing/resume", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const b = await billingRow(tx, churchId, true);
      if (b.status !== "canceling" && !(b.status === "active" && b.next_plan)) throw conflict("NOTHING_TO_UNDO", "Nothing is scheduled to change");
      if (b.period_end && b.period_end <= new Date()) throw conflict("PERIOD_OVER", "This period has ended. Choose a plan instead.");
      await tx.updateTable("church_billing").set({ status: "active", next_plan: null, next_seats: null, next_packs: null, next_storage: null, next_interval: null, updated_at: new Date() }).where("church_id", "=", churchId).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "billing.resumed", targetType: "church", targetId: churchId });
    });
    return billingDto(churchId);
  });

  app.put("/billing/contact", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const { email } = parse(BillingContactSchema, req.body);
    const churchId = ctx.membership.churchId;
    await billingRow(ownerDb, churchId);
    await ownerDb.updateTable("church_billing").set({ billing_email: email, updated_at: new Date() }).where("church_id", "=", churchId).execute();
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: "billing.contact_changed", targetType: "church", targetId: churchId });
    return billingDto(churchId);
  });

  /** "How did you know about DaveUp?" (optional, answered once on the payment page). */
  app.put("/billing/heard-about", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const { source, detail } = parse(HeardAboutSchema, req.body);
    const churchId = ctx.membership.churchId;
    // Only referrals and "something else" carry a detail.
    const keep = (source === "referral" || source === "other") && detail ? detail : null;
    await ownerDb.updateTable("church").set({ heard_about: source, heard_about_detail: keep, heard_about_at: new Date() }).where("id", "=", churchId).execute();
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: "billing.heard_about", targetType: "church", targetId: churchId, data: { source } });
    return billingDto(churchId);
  });

  /**
   * Save a coupon code for the next payment (checkout or renewal), or clear it.
   * Checked now for everything but the plan, which is checked when it is used.
   */
  app.put("/billing/coupon", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const { code } = parse(SavedCouponSchema, req.body);
    const churchId = ctx.membership.churchId;
    if (code) {
      const { error } = await couponFor(ownerDb, code, churchId, new Date());
      if (error) throw badRequest("COUPON", error);
    }
    await billingRow(ownerDb, churchId);
    await ownerDb.updateTable("church_billing").set({ saved_coupon_code: code, updated_at: new Date() }).where("church_id", "=", churchId).execute();
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: code ? "billing.coupon_saved" : "billing.coupon_cleared", targetType: "church", targetId: churchId, data: code ? { code } : undefined });
    return billingDto(churchId);
  });

  /** Forget the saved card. Renewals then need paying by hand. */
  app.post("/billing/remove-card", async (req): Promise<BillingDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    await billingRow(ownerDb, churchId);
    await ownerDb.updateTable("church_billing").set({ auth_code: null, auth_label: null, updated_at: new Date() }).where("church_id", "=", churchId).execute();
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: "billing.card_removed", targetType: "church", targetId: churchId });
    return billingDto(churchId);
  });

  /** "Talk to us" about Campus or Network (or a large Pro plan). Emails DaveUp staff. */
  app.post("/billing/enquiry", async (req): Promise<{ ok: true }> => {
    const ctx = await requireAdmin(req);
    const body = parse(PlanEnquirySchema, req.body);
    const churchId = ctx.membership.churchId;
    const recent = await ownerDb
      .selectFrom("audit_log")
      .select("id")
      .where("church_id", "=", churchId)
      .where("action", "=", "billing.enquiry")
      .where("created_at", ">", new Date(Date.now() - 10 * 60_000))
      .executeTakeFirst();
    if (recent) throw tooMany("We have your message. Please wait a few minutes before sending another.");
    const [church, me, usage] = await Promise.all([
      ownerDb.selectFrom("church").select(["name", "city", "plan"]).where("id", "=", churchId).executeTakeFirstOrThrow(),
      ownerDb.selectFrom("person").select(["full_name", "email", "phone"]).where("id", "=", ctx.personId).executeTakeFirstOrThrow(),
      churchUsage(ownerDb, churchId),
    ]);
    const staff = (await staffIdsWith(ownerDb, "plans", "billing")).map((id) => ({ id }));
    await ownerDb.transaction().execute(async (tx) => {
      // A sales lead for staff: a second request adds to the open lead instead of making another.
      const open = await tx.selectFrom("sales_lead").select("id").where("church_id", "=", churchId).where("status", "in", ["new", "contacted"]).forUpdate().executeTakeFirst();
      const leadId = open
        ? (await tx.updateTable("sales_lead").set({ plan: body.plan, updated_at: new Date() }).where("id", "=", open.id).returning("id").executeTakeFirstOrThrow()).id
        : (await tx.insertInto("sales_lead").values({ church_id: churchId, plan: body.plan, source: "in_app", created_by: ctx.personId }).returning("id").executeTakeFirstOrThrow()).id;
      await tx.insertInto("sales_lead_note").values({ lead_id: leadId, kind: "request", plan: body.plan, body: body.message, phone: body.phone || null, author_id: ctx.personId }).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "billing.enquiry", targetType: "church", targetId: churchId, data: { plan: body.plan, leadId, repeat: !!open } });
      await notify(
        tx,
        churchId,
        staff.map((s) => s.id),
        "staff.plan_enquiry",
        {
          planName: PLAN_NAME[body.plan],
          churchName: church.name,
          city: church.city,
          currentPlan: PLAN_NAME[church.plan],
          fromName: me.full_name ?? "An administrator",
          email: me.email,
          phone: body.phone || me.phone,
          message: body.message,
          usage: `${usage.disciplers} leaders, ${usage.disciples} members in discipleship, ${usage.cells} cells`,
          churchId,
        },
      );
    });
    if (staff.length === 0) req.log.warn("plan enquiry received but no DaveUp staff are set up to receive it");
    return { ok: true };
  });

  /** Paystack's webhook. The body must be the exact bytes Paystack signed, so JSON is not parsed here. */
  await app.register(async (raw) => {
    raw.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    raw.post("/billing/paystack/webhook", async (req, reply) => {
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || !validWebhookSignature(body, req.headers["x-paystack-signature"] as string | undefined)) {
        return reply.code(401).send({ ok: false });
      }
      let event: { event?: string; data?: { reference?: string } };
      try {
        event = JSON.parse(body.toString("utf8"));
      } catch {
        return reply.code(400).send({ ok: false });
      }
      const reference = event.data?.reference;
      if ((event.event === "charge.success" || event.event === "charge.failed") && reference) {
        const ps = getPaystack();
        // Ask Paystack for the transaction rather than trusting the event body alone.
        const txn = ps ? await ps.verify(reference) : null;
        if (txn && (await settlePayment(reference, txn)) === "unknown") await settleAccess(reference, txn);
      }
      return { ok: true };
    });
  });

  // ---------- DaveUp staff ----------

  /**
   * Set a church's plan by hand: pilots, Pro and Network agreements, or back
   * to Basic. Replaces any online subscription (it stops renewing).
   */
  app.post("/staff/churches/:id/plan", async (req): Promise<BillingDto> => {
    const auth = await requireStaff(req, "plans");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const body = parse(StaffPlanSchema, req.body);
    const until = body.until ? new Date(`${body.until}T23:59:59+01:00`) : null;
    if (until && until <= new Date()) throw badRequest("UNTIL_PAST", "Choose an end date in the future");
    await ownerDb.transaction().execute(async (tx) => {
      const c = await tx.selectFrom("church").select(["plan", "status"]).where("id", "=", id).executeTakeFirst();
      if (!c) throw notFound("Organization not found");
      // Campus is priced for real fellowships. One already on it can still be changed.
      if (body.plan === "campus" && c.plan !== "campus" && c.status !== "verified") {
        throw conflict("NEEDS_VERIFICATION", "Verify this fellowship before starting the Campus plan.");
      }
      const b = await billingRow(tx, id, true);
      const inNetwork = await tx.selectFrom("network_member").select("network_id").where("church_id", "=", id).executeTakeFirst();
      if (inNetwork && inNetwork.network_id !== id) {
        throw conflict("IN_NETWORK", "This organization is part of another organization's network. It must leave that network before it gets its own plan.");
      }
      const free = body.plan === "basic";
      await tx
        .updateTable("church_billing")
        .set(
          free
            ? { ...FREE, updated_at: new Date() }
            : { ...FREE, status: "granted", plan: body.plan, seats: body.seats, member_packs: body.memberPacks, storage_packs: body.storagePacks, granted_until: until, granted_note: body.note || null, granted_billed: body.billing === "billed", updated_at: new Date() },
        )
        .where("church_id", "=", id)
        .execute();
      if (body.plan === "network") await ensureNetwork(tx, id, auth.personId);
      await syncChurch(tx, id);
      await audit(tx, {
        churchId: id,
        actorId: auth.personId,
        action: "staff.church_plan",
        targetType: "church",
        targetId: id,
        data: { from: c.plan, to: body.plan, seats: body.seats, memberPacks: body.memberPacks, storagePacks: body.storagePacks, billing: body.plan === "basic" ? null : body.billing, until: until?.toISOString() ?? null, note: body.note || null, replacedOnline: b.status === "active" || b.status === "canceling" || b.status === "grace" },
      });
    });
    return billingDto(id);
  });

  // ---------- Coupons (DaveUp staff) ----------

  const couponDto = (c: CouponRow): CouponDto => ({
    id: c.id,
    code: c.code,
    kind: c.kind,
    value: c.value,
    payments: c.payments,
    expiresAt: c.expires_at?.toISOString() ?? null,
    maxRedemptions: c.max_redemptions,
    redemptions: c.redemptions,
    active: c.active,
    note: c.note,
    plans: c.plans as CouponPlan[],
    createdAt: c.created_at.toISOString(),
  });

  app.get("/staff/coupons", async (req): Promise<CouponDto[]> => {
    await requireStaff(req, "plans", "billing");
    const rows = await ownerDb.selectFrom("coupon").selectAll().orderBy("created_at", "desc").limit(200).execute();
    return rows.map(couponDto);
  });

  app.post("/staff/coupons", async (req, reply): Promise<CouponDto> => {
    const auth = await requireStaff(req, "plans", "billing");
    const b = parse(CouponSchema, req.body);
    if (b.kind === "percent" && (b.value > 100 || !Number.isInteger(b.value))) throw badRequest("BAD_PERCENT", "A percentage must be a whole number from 1 to 100");
    const value = b.kind === "percent" ? b.value : Math.round(b.value * 100);
    const exists = await ownerDb.selectFrom("coupon").select("id").where("code", "=", b.code).executeTakeFirst();
    if (exists) throw conflict("CODE_TAKEN", "That code already exists");
    const row = await ownerDb
      .insertInto("coupon")
      .values({
        code: b.code,
        kind: b.kind,
        value,
        payments: b.payments,
        expires_at: b.expiresOn ? new Date(`${b.expiresOn}T23:59:59+01:00`) : null,
        max_redemptions: b.maxRedemptions ?? null,
        note: b.note || null,
        plans: [...new Set(b.plans)],
        created_by: auth.personId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await audit(ownerDb, { churchId: null, actorId: auth.personId, action: "staff.coupon_created", targetType: "coupon", targetId: row.id, data: { code: row.code, plans: row.plans } });
    reply.code(201);
    return couponDto(row);
  });

  app.put("/staff/coupons/:id", async (req): Promise<CouponDto> => {
    const auth = await requireStaff(req, "plans", "billing");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    const row = await ownerDb.updateTable("coupon").set({ active }).where("id", "=", id).returningAll().executeTakeFirst();
    if (!row) throw notFound("Coupon not found");
    await audit(ownerDb, { churchId: null, actorId: auth.personId, action: active ? "staff.coupon_on" : "staff.coupon_off", targetType: "coupon", targetId: id, data: { code: row.code } });
    return couponDto(row);
  });

  // ---------- Sales leads (DaveUp staff) ----------

  /** Leads with their organization, contact and notes, newest activity first. */
  async function leadDtos(where: { id?: string; status?: SalesLeadDto["status"] | "open" }): Promise<SalesLeadDto[]> {
    let q = ownerDb
      .selectFrom("sales_lead as l")
      .innerJoin("church as c", "c.id", "l.church_id")
      .leftJoin("person as p", "p.id", "l.created_by")
      .select(["l.id", "l.church_id", "l.plan", "l.status", "l.source", "l.created_at", "l.updated_at", "c.name as church_name", "c.city", "c.plan as current_plan", "p.full_name", "p.email", "p.phone"]);
    if (where.id) q = q.where("l.id", "=", where.id);
    if (where.status === "open") q = q.where("l.status", "in", ["new", "contacted"]);
    else if (where.status) q = q.where("l.status", "=", where.status);
    const leads = await q.orderBy("l.updated_at", "desc").limit(200).execute();
    if (leads.length === 0) return [];
    const notes = await ownerDb
      .selectFrom("sales_lead_note as n")
      .leftJoin("person as a", "a.id", "n.author_id")
      .select(["n.id", "n.lead_id", "n.kind", "n.plan", "n.body", "n.phone", "n.created_at", "a.full_name"])
      .where("n.lead_id", "in", leads.map((l) => l.id))
      .orderBy("n.created_at", "asc")
      .execute();
    return leads.map((l) => {
      const mine: LeadNoteDto[] = notes
        .filter((n) => n.lead_id === l.id)
        .map((n) => ({ id: n.id, kind: n.kind, plan: n.plan, body: n.body, phone: n.phone, author: n.full_name, createdAt: n.created_at.toISOString() }));
      const lastPhone = [...mine].reverse().find((n) => n.kind === "request" && n.phone)?.phone ?? null;
      return {
        id: l.id,
        churchId: l.church_id,
        churchName: l.church_name,
        city: l.city,
        plan: l.plan,
        currentPlan: l.current_plan,
        status: l.status,
        source: l.source,
        contactName: l.full_name,
        contactEmail: l.email,
        contactPhone: lastPhone ?? l.phone,
        requests: mine.filter((n) => n.kind === "request").length,
        createdAt: l.created_at.toISOString(),
        updatedAt: l.updated_at.toISOString(),
        notes: mine,
      };
    });
  }

  async function oneLead(id: string): Promise<SalesLeadDto> {
    const [lead] = await leadDtos({ id });
    if (!lead) throw notFound("Lead not found");
    return lead;
  }

  app.get("/staff/leads", async (req): Promise<SalesLeadDto[]> => {
    await requireStaff(req, "plans", "billing");
    const { status } = parse(z.object({ status: z.enum(["open", "new", "contacted", "won", "lost"]).optional() }), req.query);
    return leadDtos({ status });
  });

  app.put("/staff/leads/:id/status", async (req): Promise<SalesLeadDto> => {
    const auth = await requireStaff(req, "plans", "billing");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { status } = parse(LeadStatusSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const lead = await tx.selectFrom("sales_lead").select(["church_id", "status"]).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!lead) throw notFound("Lead not found");
      if (lead.status === status) return;
      const reopening = (status === "new" || status === "contacted") && (lead.status === "won" || lead.status === "lost");
      if (reopening) {
        const other = await tx.selectFrom("sales_lead").select("id").where("church_id", "=", lead.church_id).where("status", "in", ["new", "contacted"]).executeTakeFirst();
        if (other) throw conflict("LEAD_OPEN", "This organization already has an open lead. Add to that one instead.");
      }
      await tx.updateTable("sales_lead").set({ status, updated_at: new Date() }).where("id", "=", id).execute();
      await audit(tx, { churchId: lead.church_id, actorId: auth.personId, action: "staff.lead_status", targetType: "sales_lead", targetId: id, data: { from: lead.status, to: status } });
    });
    return oneLead(id);
  });

  app.post("/staff/leads/:id/notes", async (req): Promise<SalesLeadDto> => {
    const auth = await requireStaff(req, "plans", "billing");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { body } = parse(LeadNoteSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const lead = await tx.selectFrom("sales_lead").select("church_id").where("id", "=", id).forUpdate().executeTakeFirst();
      if (!lead) throw notFound("Lead not found");
      await tx.insertInto("sales_lead_note").values({ lead_id: id, kind: "note", body, author_id: auth.personId }).execute();
      await tx.updateTable("sales_lead").set({ updated_at: new Date() }).where("id", "=", id).execute();
      await audit(tx, { churchId: lead.church_id, actorId: auth.personId, action: "staff.lead_note", targetType: "sales_lead", targetId: id });
    });
    return oneLead(id);
  });

  app.get("/staff/churches/:id/billing", async (req): Promise<BillingDto> => {
    await requireStaff(req, "acct", "plans", "billing");
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const c = await ownerDb.selectFrom("church").select("id").where("id", "=", id).executeTakeFirst();
    if (!c) throw notFound("Organization not found");
    return billingDto(id);
  });
}

