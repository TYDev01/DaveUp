// What members pay an organization (Pro and Network): a fee to join, courses
// and Library items. Who can open what they bought is in lib/paid-items.ts.
//
// How money moves:
// - An administrator adds the organization's bank account. Paystack checks it
//   and keeps it as a "subaccount"; we keep its code, the name and the last 4
//   digits.
// - Members pay on Paystack's page. The payment names the
//   organization's subaccount, so Paystack settles it to that bank account.
//   DaveUp never holds it. DaveUp's own share (MEMBER_FEE_PERCENT) is 0
//   unless set; Paystack's charge comes out of the organization's part.
// - Like plan payments, a payment counts once, after Paystack confirms the
//   exact amount: when the person returns, by webhook, or from the background
//   check, whichever is first.
// - Paying to join does not let anyone in: an administrator still approves.
//   Paying for a course or a Library item opens it at once.
// - Refunds are the organization's to make, from its own account. It records
//   them here, which closes what was bought.
import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import { z } from "zod";
import {
  AccessPaySchema,
  AccessRefundSchema,
  AccessSettingsSchema,
  AccessVerifySchema,
  PayoutCheckSchema,
  PayoutSaveSchema,
  PurchaseSchema,
  hasPaidAccess,
  naira,
  platformFeeKobo,
  type AccessPayDto,
  type AccessPaymentStatus,
  type AccessReceiptDto,
  type AccessSalesDto,
  type AccessStatusDto,
  type AccessVerifyDto,
  type BankDto,
  type PaymentKind,
  type PaidAccessDto,
} from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { AccessPaymentTable, DB } from "../db/types";
import { activeFees, paidPeople } from "../lib/access-fee";
import { audit } from "../lib/audit";
import { currentMembership, requireAdmin, requireAuth } from "../lib/context";
import { AppError, badRequest, conflict, notFound, parse, tooMany } from "../lib/errors";
import { notify } from "../lib/notify";
import { livePayment } from "../lib/paid-items";
import { getPaystack, PaystackError, type PaystackTxn } from "../lib/paystack";
import { closePaidPlace, courseToBuy, enrolPaid } from "./academy";
import { resourceToBuy, viewer } from "./learning";

type Db = Kysely<DB>;
type Payment = Selectable<AccessPaymentTable>;
const IdParam = z.object({ id: z.string().uuid() });
const DAY = 86_400_000;
/** Looking up account names is for checking your own account, not for finding other people's. */
const CHECKS_PER_HOUR = 10;
/** Go back to the same Paystack page when someone presses Pay again within this time. */
const REUSE_MS = 60 * 60_000;

const paymentsOff = () => conflict("PAYMENTS_OFF", "Online payment is not set up yet. Please try again later.");
const unavailable = () => new AppError(502, "PAYSTACK_UNAVAILABLE", "Paystack is not answering. Please try again in a minute.");
/** Letters, digits, "-", "." and "=" are what Paystack allows in a reference. */
const newReference = () => `dva-${randomUUID().replace(/-/g, "").slice(0, 24)}`;

async function adminIds(db: Db, churchId: string): Promise<string[]> {
  const rows = await db.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("is_admin", "=", true).where("status", "=", "approved").execute();
  return rows.map((r) => r.person_id);
}

async function accessDto(churchId: string): Promise<PaidAccessDto> {
  const church = await ownerDb.selectFrom("church").select(["plan", "status"]).where("id", "=", churchId).executeTakeFirstOrThrow();
  const payout = await ownerDb.selectFrom("payout_account").selectAll().where("church_id", "=", churchId).executeTakeFirst();
  const a = await ownerDb.selectFrom("paid_access").selectAll().where("church_id", "=", churchId).executeTakeFirst();
  return {
    allowed: hasPaidAccess(church.plan),
    verified: church.status === "verified",
    paymentsOn: !!getPaystack(),
    platformPercent: config.paystack.memberFeePercent,
    payout: payout ? { bankName: payout.bank_name, accountName: payout.account_name, last4: payout.last4, updatedAt: payout.updated_at.toISOString() } : null,
    enabled: a?.enabled ?? false,
    amountKobo: a?.amount_kobo ?? null,
    refundTerms: a?.refund_terms ?? "",
    active: (await activeFees([churchId])).has(churchId),
  };
}

/** The plan and DaveUp's verification: needed before an organization can charge people. */
async function requireCanCharge(churchId: string): Promise<{ name: string }> {
  const c = await ownerDb.selectFrom("church").select(["name", "plan", "status"]).where("id", "=", churchId).executeTakeFirstOrThrow();
  if (!hasPaidAccess(c.plan)) throw conflict("PLAN_NEEDED", "Paid access to join is part of the Pro and Network plans.");
  if (c.status !== "verified") throw conflict("NOT_VERIFIED", "DaveUp needs to verify your organization before it can charge people to join.");
  return c;
}

/** Ask Paystack for the name on an account, a limited number of times. */
async function accountName(churchId: string, personId: string, p: { bankCode: string; accountNumber: string }): Promise<string> {
  const ps = getPaystack();
  if (!ps) throw paymentsOff();
  const recent = await ownerDb
    .selectFrom("audit_log")
    .select(sql<string>`count(*)`.as("n"))
    .where("church_id", "=", churchId)
    .where("action", "=", "access.account_checked")
    .where("created_at", ">", new Date(Date.now() - 60 * 60_000))
    .executeTakeFirstOrThrow();
  if (Number(recent.n) >= CHECKS_PER_HOUR) throw tooMany("You have checked several accounts. Please wait an hour before checking another.");
  await audit(ownerDb, { churchId, actorId: personId, action: "access.account_checked", targetType: "church", targetId: churchId, data: { last4: p.accountNumber.slice(-4) } });
  let found: { accountName: string } | null;
  try {
    found = await ps.resolveAccount(p);
  } catch (err) {
    console.error("[access] could not check an account:", err instanceof Error ? err.message : err);
    throw unavailable();
  }
  if (!found) throw badRequest("ACCOUNT_NOT_FOUND", "That bank does not recognize the account number. Check the bank and the number.");
  return found.accountName;
}

let bankCache: { at: number; list: BankDto[] } | null = null;
async function bankList(): Promise<BankDto[]> {
  const ps = getPaystack();
  if (!ps) throw paymentsOff();
  if (bankCache && Date.now() - bankCache.at < DAY) return bankCache.list;
  try {
    bankCache = { at: Date.now(), list: await ps.banks() };
    return bankCache.list;
  } catch (err) {
    console.error("[access] could not list banks:", err instanceof Error ? err.message : err);
    throw unavailable();
  }
}

const itemOf = (p: Pick<Payment, "kind" | "course_id" | "resource_id">) => (p.kind === "course" ? p.course_id : p.resource_id);
const hrefOf = (p: Pick<Payment, "kind" | "course_id" | "resource_id">) => (!itemOf(p) ? "/purchases" : p.kind === "course" ? `/resources/academy/${p.course_id}` : `/resources/library/${p.resource_id}`);

/** Whether they already have what this payment is for. */
async function paidAlready(tx: Transaction<DB>, p: Payment): Promise<boolean> {
  if (p.kind === "join") return (await paidPeople(p.church_id, [p.person_id], tx)).has(p.person_id);
  const item = itemOf(p);
  if (!item) return false;
  return !!(await tx
    .selectFrom("access_payment")
    .select("id")
    .where(p.kind === "course" ? "course_id" : "resource_id", "=", item)
    .where("person_id", "=", p.person_id)
    .where(livePayment(), "=", true)
    .executeTakeFirst());
}

const namesFor = async (tx: Transaction<DB>, p: Payment) => ({
  church: (await tx.selectFrom("church").select("name").where("id", "=", p.church_id).executeTakeFirstOrThrow()).name,
  person: (await tx.selectFrom("person").select("full_name").where("id", "=", p.person_id).executeTakeFirstOrThrow()).full_name ?? "Someone",
});

async function joinPaid(tx: Transaction<DB>, p: Payment, again: boolean) {
  const names = await namesFor(tx, p);
  const waiting = await tx.selectFrom("membership").select("id").where("church_id", "=", p.church_id).where("person_id", "=", p.person_id).where("status", "=", "pending").executeTakeFirst();
  await notify(tx, p.church_id, [p.person_id], "billing.access_receipt", { churchName: names.church, amount: naira(p.amount_kobo), reference: p.reference });
  await notify(tx, p.church_id, await adminIds(tx, p.church_id), "member.access_paid", { name: names.person, amount: naira(p.amount_kobo), again, waiting: !!waiting });
}

/** Open the course or Library item that was just paid for. */
async function itemPaid(tx: Transaction<DB>, p: Payment, again: boolean) {
  const names = await namesFor(tx, p);
  // The course can have been deleted while they were paying.
  const waiting = p.course_id ? (await enrolPaid(tx, p.course_id, p.person_id, p.intake_id, p.id)) === "waiting" : false;
  const { access_until: until } = await tx.selectFrom("access_payment").select("access_until").where("id", "=", p.id).executeTakeFirstOrThrow();
  const item = p.item_title ?? "an item";
  await notify(tx, p.church_id, [p.person_id], "billing.item_receipt", { churchName: names.church, amount: naira(p.amount_kobo), reference: p.reference, item, href: hrefOf(p), until: until?.toISOString() ?? null, waiting });
  await notify(tx, p.church_id, await adminIds(tx, p.church_id), "member.item_sold", { name: names.person, amount: naira(p.amount_kobo), item, waiting, again });
}

/** Apply Paystack's answer to a payment, once. "unknown": not one of ours. */
export async function settleAccess(reference: string, txn: PaystackTxn): Promise<AccessPaymentStatus | "unknown"> {
  return ownerDb.transaction().execute(async (tx) => {
    const p = await tx.selectFrom("access_payment").selectAll().where("reference", "=", reference).forUpdate().executeTakeFirst();
    if (!p) return "unknown";
    if (p.status === "success") return "success";

    if (txn.status === "success") {
      if (txn.amountKobo !== p.amount_kobo || txn.currency.toUpperCase() !== "NGN") {
        await tx.updateTable("access_payment").set({ status: "failed", failure: `Paid ${txn.currency} ${txn.amountKobo / 100}, expected NGN ${p.amount_kobo / 100}` }).where("id", "=", p.id).execute();
        console.error(`[access] amount mismatch on ${reference}: got ${txn.currency} ${txn.amountKobo}, expected ${p.amount_kobo}`);
        return "failed";
      }
      const paidAt = txn.paidAt ? new Date(txn.paidAt) : new Date();
      const again = await paidAlready(tx, p);
      await tx
        .updateTable("access_payment")
        .set({
          status: "success",
          paid_at: paidAt,
          channel: txn.channel,
          paystack_id: txn.id,
          failure: null,
          checkout_url: null,
          access_until: p.access_months ? sql<Date>`${paidAt}::timestamptz + make_interval(months => ${p.access_months}::int)` : null,
        })
        .where("id", "=", p.id)
        .execute();
      await audit(tx, { churchId: p.church_id, actorId: p.person_id, action: "access.paid", targetType: "access_payment", targetId: p.id, data: { kind: p.kind, item: p.item_title, amountKobo: p.amount_kobo, platformFeeKobo: p.platform_fee_kobo, channel: txn.channel } });
      await (p.kind === "join" ? joinPaid(tx, p, again) : itemPaid(tx, p, again));
      return "success";
    }

    if (["failed", "abandoned", "reversed"].includes(txn.status)) {
      const status = txn.status === "abandoned" ? ("abandoned" as const) : ("failed" as const);
      await tx.updateTable("access_payment").set({ status, failure: txn.gatewayResponse ?? txn.status, channel: txn.channel }).where("id", "=", p.id).where("status", "=", "pending").execute();
      return status;
    }
    return "pending";
  });
}

/** Payments whose result never reached us (closed tab, missed webhook): ask Paystack. */
export async function checkPendingAccess(now = new Date()): Promise<void> {
  const ps = getPaystack();
  const stale = await ownerDb
    .selectFrom("access_payment")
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
      if (txn && (await settleAccess(p.reference, txn)) !== "pending") continue;
      if (!tooOld) continue;
      await ownerDb.updateTable("access_payment").set({ status: "abandoned", failure: "Not completed" }).where("reference", "=", p.reference).where("status", "=", "pending").execute();
    } catch (err) {
      console.error("[access] could not check payment", p.reference, err instanceof Error ? err.message : err);
    }
  }
}

/** What the person still owes for the request they are waiting on. */
async function statusFor(personId: string, churchId: string): Promise<AccessStatusDto> {
  const [m, church, person] = await Promise.all([
    ownerDb.selectFrom("membership").select("access_fee_kobo").where("church_id", "=", churchId).where("person_id", "=", personId).where("status", "=", "pending").executeTakeFirst(),
    ownerDb.selectFrom("church").select("name").where("id", "=", churchId).executeTakeFirstOrThrow(),
    ownerDb.selectFrom("person").select("email").where("id", "=", personId).executeTakeFirstOrThrow(),
  ]);
  const paid = (await paidPeople(churchId, [personId])).has(personId);
  const fee = (await activeFees([churchId])).get(churchId);
  const due = !!m?.access_fee_kobo && !paid && !!fee;
  return {
    state: paid ? "paid" : due ? "due" : "none",
    churchName: church.name,
    amountKobo: due ? m!.access_fee_kobo : null,
    refundTerms: fee?.refundTerms ?? "",
    email: person.email,
  };
}

/** Payments the organization still holds. */
const notReturned = <T extends { refundedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.refundedAt);

const itemName = (p: { kind: PaymentKind; item_title: string | null }) => (p.kind === "join" ? "Fee to join" : (p.item_title ?? "Item"));

async function salesOf(churchId: string): Promise<AccessSalesDto> {
  const rows = await ownerDb
    .selectFrom("access_payment as a")
    .innerJoin("person as p", "p.id", "a.person_id")
    .selectAll("a")
    .select([
      "p.full_name",
      // The person's latest request decides whether money may be owed back.
      sql<string | null>`(select m.status from membership m where m.church_id = a.church_id and m.person_id = a.person_id order by m.created_at desc limit 1)`.as("membership"),
      livePayment("a").as("live"),
    ])
    .where("a.church_id", "=", churchId)
    .where("a.status", "=", "success")
    .orderBy("a.paid_at", "desc")
    .execute();
  const kept = new Map<string, number>();
  // A purchase that has ended and was bought again is not a mistake.
  const key = (r: (typeof rows)[number]) => `${r.person_id} ${r.kind} ${itemOf(r) ?? ""}`;
  for (const r of rows) if (r.live) kept.set(key(r), (kept.get(key(r)) ?? 0) + 1);
  const sales = rows.map((r) => ({
    id: r.id,
    personId: r.person_id,
    fullName: r.full_name ?? "Member",
    kind: r.kind,
    item: itemName(r),
    accessUntil: r.access_until?.toISOString() ?? null,
    amountKobo: r.amount_kobo,
    platformFeeKobo: r.platform_fee_kobo,
    reference: r.reference,
    channel: r.channel,
    paidAt: r.paid_at!.toISOString(),
    payoutLast4: r.payout_last4,
    refundedAt: r.refunded_at?.toISOString() ?? null,
    refundNote: r.refund_note,
    declined: r.kind === "join" && !r.refunded_at && r.membership === "rejected",
    paidTwice: r.live && (kept.get(key(r)) ?? 0) > 1,
    removed: r.live && r.kind !== "join" && !itemOf(r),
  }));
  const counted = notReturned(sales);
  return { sales, count: counted.length, totalKobo: counted.reduce((n, s) => n + s.amountKobo, 0) };
}

interface ToPay {
  personId: string;
  churchId: string;
  kind: PaymentKind;
  /** The course or Library item. */
  itemId: string | null;
  intakeId: string | null;
  title: string | null;
  accessMonths: number | null;
  amountKobo: number;
  /** For the receipt, when their account has no email. */
  email: string | undefined;
  /** The page Paystack sends them back to. */
  returnTo: string;
}

/** Send someone to Paystack, unless an earlier try has gone through after all. */
async function startPayment(log: FastifyBaseLogger, t: ToPay): Promise<AccessPayDto> {
  const ps = getPaystack();
  if (!ps) throw paymentsOff();
  const person = await ownerDb.selectFrom("person").select("email").where("id", "=", t.personId).executeTakeFirstOrThrow();
  const email = person.email ?? t.email;
  if (!email) throw badRequest("EMAIL_NEEDED", "Enter an email address for your receipt.");
  const payout = await ownerDb.selectFrom("payout_account").select(["subaccount_code", "last4"]).where("church_id", "=", t.churchId).executeTakeFirstOrThrow();
  const item = { course_id: t.kind === "course" ? t.itemId : null, resource_id: t.kind === "resource" ? t.itemId : null };

  // An earlier try may have gone through without us hearing, or its page may still be open.
  let recent = ownerDb
    .selectFrom("access_payment")
    .selectAll()
    .where("church_id", "=", t.churchId)
    .where("person_id", "=", t.personId)
    .where("kind", "=", t.kind)
    .where("status", "!=", "success")
    .where("created_at", ">", new Date(Date.now() - 2 * DAY))
    .orderBy("created_at", "desc")
    .limit(3);
  if (item.course_id) recent = recent.where("course_id", "=", item.course_id);
  if (item.resource_id) recent = recent.where("resource_id", "=", item.resource_id);
  for (const e of await recent.execute()) {
    let result: string = e.status;
    try {
      const txn = await ps.verify(e.reference);
      if (txn) result = await settleAccess(e.reference, txn);
    } catch (err) {
      // Not knowing could mean charging them twice.
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "paystack verify failed");
      throw unavailable();
    }
    if (result === "success") return { mode: "paid", authorizationUrl: null, reference: e.reference };
    const same = e.amount_kobo === t.amountKobo && e.subaccount_code === payout.subaccount_code && e.intake_id === t.intakeId && e.access_months === t.accessMonths;
    if (result === "pending" && e.checkout_url && same && e.created_at > new Date(Date.now() - REUSE_MS)) return { mode: "pay", authorizationUrl: e.checkout_url, reference: e.reference };
  }

  const reference = newReference();
  const fee = platformFeeKobo(t.amountKobo, config.paystack.memberFeePercent);
  const { id } = await ownerDb
    .insertInto("access_payment")
    .values({ church_id: t.churchId, person_id: t.personId, kind: t.kind, ...item, intake_id: t.intakeId, item_title: t.title, access_months: t.accessMonths, reference, amount_kobo: t.amountKobo, platform_fee_kobo: fee, subaccount_code: payout.subaccount_code, payout_last4: payout.last4 })
    .returning("id")
    .executeTakeFirstOrThrow();
  try {
    const { authorizationUrl } = await ps.initialize({
      email,
      amountKobo: t.amountKobo,
      reference,
      callbackUrl: `${config.appUrl}${t.returnTo}`,
      metadata: { church_id: t.churchId, access_payment_id: id, cancel_action: `${config.appUrl}${t.returnTo}?reference=${reference}` },
      payTo: { subaccount: payout.subaccount_code, platformFeeKobo: fee },
    });
    await ownerDb.updateTable("access_payment").set({ checkout_url: authorizationUrl }).where("id", "=", id).execute();
    return { mode: "pay", authorizationUrl, reference };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await ownerDb.updateTable("access_payment").set({ status: "failed", failure: msg.slice(0, 300) }).where("id", "=", id).execute();
    log.error({ err: msg }, "paystack initialize failed");
    throw new AppError(502, "PAYSTACK_UNAVAILABLE", "Paystack could not start the payment. Please try again in a minute.");
  }
}

export async function accessRoutes(app: FastifyInstance) {
  // ---------- Administrators ----------

  app.get("/admin/access", async (req): Promise<PaidAccessDto> => accessDto((await requireAdmin(req)).membership.churchId));

  app.get("/admin/access/banks", async (req): Promise<BankDto[]> => {
    await requireAdmin(req);
    return bankList();
  });

  /** The name on a bank account, for the administrator to confirm before saving it. */
  app.post("/admin/access/payout/check", async (req): Promise<{ accountName: string }> => {
    const ctx = await requireAdmin(req);
    const body = parse(PayoutCheckSchema, req.body);
    await requireCanCharge(ctx.membership.churchId);
    return { accountName: await accountName(ctx.membership.churchId, ctx.personId, body) };
  });

  /** Save the account that receives the money. Every administrator is told. */
  app.put("/admin/access/payout", async (req): Promise<PaidAccessDto> => {
    const ctx = await requireAdmin(req);
    const body = parse(PayoutSaveSchema, req.body);
    const churchId = ctx.membership.churchId;
    const church = await requireCanCharge(churchId);
    const bank = (await bankList()).find((b) => b.code === body.bankCode);
    if (!bank) throw badRequest("BANK_UNKNOWN", "Choose a bank from the list");
    // Check again: what is saved must be the account they confirmed.
    if ((await accountName(churchId, ctx.personId, body)) !== body.accountName) throw conflict("ACCOUNT_CHANGED", "The name on that account is different now. Check it again.");
    let code: string;
    try {
      // A new subaccount each time, so earlier payments keep pointing at the account they went to.
      ({ code } = await getPaystack()!.createSubaccount({ businessName: church.name, bankCode: body.bankCode, accountNumber: body.accountNumber, platformPercent: config.paystack.memberFeePercent }));
    } catch (err) {
      req.log.error({ err: err instanceof Error ? err.message : String(err) }, "paystack subaccount failed");
      throw err instanceof PaystackError ? new AppError(502, "PAYSTACK_REFUSED", "Paystack could not save this account. Please try again, or use another account.") : unavailable();
    }
    const last4 = body.accountNumber.slice(-4);
    await ownerDb.transaction().execute(async (tx) => {
      const before = await tx.selectFrom("payout_account").select(["bank_name", "last4"]).where("church_id", "=", churchId).forUpdate().executeTakeFirst();
      const values = { bank_code: bank.code, bank_name: bank.name, account_name: body.accountName, last4, subaccount_code: code, updated_by: ctx.personId, updated_at: new Date() };
      await tx.insertInto("payout_account").values({ church_id: churchId, ...values }).onConflict((oc) => oc.column("church_id").doUpdateSet(values)).execute();
      await audit(tx, { churchId, actorId: ctx.personId, action: "access.payout_changed", targetType: "church", targetId: churchId, data: { bank: bank.name, last4, before: before ? `${before.bank_name} ${before.last4}` : null } });
      const me = await tx.selectFrom("person").select("full_name").where("id", "=", ctx.personId).executeTakeFirstOrThrow();
      await notify(tx, churchId, await adminIds(tx, churchId), "billing.payout_changed", { churchName: church.name, byName: me.full_name ?? "An administrator", bankName: bank.name, accountName: body.accountName, last4, first: !before });
    });
    return accessDto(churchId);
  });

  /** The fee, the refund terms, and whether paid access is on. Turning it off always works. */
  app.put("/admin/access", async (req): Promise<PaidAccessDto> => {
    const ctx = await requireAdmin(req);
    const body = parse(AccessSettingsSchema, req.body);
    const churchId = ctx.membership.churchId;
    if (body.enabled) {
      await requireCanCharge(churchId);
      if (!getPaystack()) throw paymentsOff();
      if (!(await ownerDb.selectFrom("payout_account").select("church_id").where("church_id", "=", churchId).executeTakeFirst())) throw conflict("PAYOUT_NEEDED", "Add the bank account that receives the money first.");
    }
    const values = { enabled: body.enabled, amount_kobo: body.amountNaira * 100, refund_terms: body.refundTerms, updated_by: ctx.personId, updated_at: new Date() };
    await ownerDb.insertInto("paid_access").values({ church_id: churchId, ...values }).onConflict((oc) => oc.column("church_id").doUpdateSet(values)).execute();
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: "access.settings_changed", targetType: "church", targetId: churchId, data: { enabled: body.enabled, amountKobo: values.amount_kobo } });
    return accessDto(churchId);
  });

  app.get("/admin/access/sales", async (req): Promise<AccessSalesDto> => salesOf((await requireAdmin(req)).membership.churchId));

  app.get("/admin/access/sales.csv", async (req, reply) => {
    const ctx = await requireAdmin(req);
    const { sales } = await salesOf(ctx.membership.churchId);
    // A leading = + - or @ would run as a formula in a spreadsheet.
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: config.timeZone, dateStyle: "medium", timeStyle: "short" });
    const lines = [["Paid", "Name", "For", "Amount (NGN)", "DaveUp fee (NGN)", "Method", "Reference", "Paid to account ending", "Access until", "Refunded", "Refund note"].map(cell).join(",")];
    for (const s of sales)
      lines.push([when(s.paidAt), s.fullName, s.item, String(s.amountKobo / 100), String(s.platformFeeKobo / 100), s.channel ?? "", s.reference, s.payoutLast4, s.accessUntil ? when(s.accessUntil) : "", s.refundedAt ? when(s.refundedAt) : "", s.refundNote ?? ""].map(cell).join(","));
    reply.header("cache-control", "no-store");
    reply.header("content-disposition", `attachment; filename="payments-from-members.csv"`);
    reply.type("text/csv; charset=utf-8");
    return `\uFEFF${lines.join("\r\n")}`;
  });

  /** Record that the organization has sent the money back. DaveUp does not move it. A course or Library item closes at once. */
  app.post("/admin/access/sales/:id/refunded", async (req): Promise<AccessSalesDto> => {
    const ctx = await requireAdmin(req);
    const { id } = parse(IdParam, req.params);
    const { note } = parse(AccessRefundSchema, req.body);
    const churchId = ctx.membership.churchId;
    await ownerDb.transaction().execute(async (tx) => {
      const p = await tx
        .updateTable("access_payment")
        .set({ refunded_at: new Date(), refunded_by: ctx.personId, refund_note: note })
        .where("id", "=", id)
        .where("church_id", "=", churchId)
        .where("status", "=", "success")
        .where("refunded_at", "is", null)
        .returningAll()
        .executeTakeFirst();
      if (!p) throw notFound("That payment was not found, or is already marked as refunded");
      if (p.course_id) await closePaidPlace(tx, p.course_id, p.person_id, p.id);
      await audit(tx, { churchId, actorId: ctx.personId, action: "access.refunded", targetType: "access_payment", targetId: id, data: { amountKobo: p.amount_kobo } });
      const church = await tx.selectFrom("church").select("name").where("id", "=", churchId).executeTakeFirstOrThrow();
      await notify(tx, churchId, [p.person_id], "billing.access_refunded", { churchName: church.name, amount: naira(p.amount_kobo), note, ...(p.kind === "join" ? {} : { item: itemName(p) }) });
    });
    return salesOf(churchId);
  });

  /** Let someone join without paying. They still need approving. */
  app.post("/admin/members/:id/waive-fee", async (req) => {
    const ctx = await requireAdmin(req);
    const { id } = parse(IdParam, req.params);
    const churchId = ctx.membership.churchId;
    const m = await ownerDb.updateTable("membership").set({ access_fee_kobo: null }).where("id", "=", id).where("church_id", "=", churchId).where("status", "=", "pending").returning("person_id").executeTakeFirst();
    if (!m) throw notFound("That request is no longer waiting");
    await audit(ownerDb, { churchId, actorId: ctx.personId, action: "access.waived", targetType: "person", targetId: m.person_id });
    return { ok: true };
  });

  // ---------- The person joining ----------

  /** The organization this session is waiting to join, and what is due. */
  app.get("/access/status", async (req): Promise<AccessStatusDto> => {
    const { personId, activeChurchId, personal } = requireAuth(req);
    const m = await currentMembership(personId, activeChurchId, personal);
    if (!m || m.status !== "pending") throw notFound("You are not waiting to join an organization");
    return statusFor(personId, m.churchId);
  });

  app.post("/access/pay", async (req): Promise<AccessPayDto> => {
    const { personId, activeChurchId, personal } = requireAuth(req);
    const { email: given } = parse(AccessPaySchema, req.body ?? {});
    const m = await currentMembership(personId, activeChurchId, personal);
    if (!m || m.status !== "pending" || m.churchStatus === "suspended") throw notFound("You are not waiting to join an organization");
    const churchId = m.churchId;
    const s = await statusFor(personId, churchId);
    if (s.state !== "due") return { mode: s.state === "paid" ? "paid" : "none", authorizationUrl: null, reference: null };
    return startPayment(req.log, { personId, churchId, kind: "join", itemId: null, intakeId: null, title: null, accessMonths: null, amountKobo: s.amountKobo!, email: given, returnTo: "/pending/paid" });
  });

  /** Buy a course or a Library item. */
  app.post("/purchases", async (req): Promise<AccessPayDto> => {
    const v = await viewer(req);
    const b = parse(PurchaseSchema, req.body);
    const intakeId = b.kind === "course" ? (b.intakeId ?? null) : null;
    const { churchId, dto } = b.kind === "course" ? await courseToBuy(v, b.id, intakeId) : await resourceToBuy(v, b.id);
    const sale = dto.sale!;
    if (sale.access === "active") return { mode: "paid", authorizationUrl: null, reference: null };
    if (!sale.onSale) throw conflict("NOT_ON_SALE", "This is not on sale right now. Please ask your organization.");
    if (sale.amountKobo !== b.amountKobo) throw conflict("PRICE_CHANGED", `The price is now ${naira(sale.amountKobo)}. Reload the page to see it.`);
    return startPayment(req.log, { personId: v.personId, churchId, kind: b.kind, itemId: b.id, intakeId, title: dto.title, accessMonths: sale.accessMonths, amountKobo: sale.amountKobo, email: b.email, returnTo: "/purchases/paid" });
  });

  /** Back from Paystack: confirm the payment with Paystack. */
  app.post("/access/verify", async (req): Promise<AccessVerifyDto> => {
    const { personId } = requireAuth(req);
    const { reference } = parse(AccessVerifySchema, req.body);
    const p = await ownerDb
      .selectFrom("access_payment as a")
      .innerJoin("church as c", "c.id", "a.church_id")
      .select(["a.status", "a.amount_kobo", "a.person_id", "a.kind", "a.course_id", "a.resource_id", "a.item_title", "c.name"])
      .where("a.reference", "=", reference)
      .executeTakeFirst();
    if (!p || p.person_id !== personId) throw notFound("We could not find that payment");
    let status = p.status;
    if (status !== "success") {
      const ps = getPaystack();
      if (!ps) throw paymentsOff();
      try {
        const txn = await ps.verify(reference);
        if (txn) {
          const r = await settleAccess(reference, txn);
          if (r !== "unknown") status = r;
        }
      } catch (err) {
        if (!(err instanceof PaystackError)) throw err;
        req.log.warn({ err: err.message }, "paystack verify failed");
      }
    }
    const message = {
      success: p.kind === "join" ? `Your payment to ${p.name} is confirmed. An administrator now reviews your request.` : `Your payment to ${p.name} for ${itemName(p)} is confirmed.`,
      pending: "Paystack has not confirmed the payment yet. Bank transfers can take a few minutes.",
      abandoned: "The payment was not completed.",
      failed: "The payment did not go through. You can try again or pay another way.",
    }[status];
    return { status, kind: p.kind, itemId: itemOf(p), item: itemName(p), churchName: p.name, amountKobo: p.amount_kobo, message };
  });

  /** My purchases and receipts, from every organization. */
  app.get("/me/receipts", async (req): Promise<AccessReceiptDto[]> => {
    const { personId } = requireAuth(req);
    const rows = await ownerDb
      .selectFrom("access_payment as a")
      .innerJoin("church as c", "c.id", "a.church_id")
      .select(["a.id", "c.name", "a.amount_kobo", "a.reference", "a.channel", "a.paid_at", "a.refunded_at", "a.kind", "a.course_id", "a.resource_id", "a.item_title", "a.access_until"])
      .where("a.person_id", "=", personId)
      .where("a.status", "=", "success")
      .orderBy("a.paid_at", "desc")
      .execute();
    return rows.map((r) => ({ id: r.id, churchName: r.name, kind: r.kind, itemId: itemOf(r), item: itemName(r), accessUntil: r.access_until?.toISOString() ?? null, amountKobo: r.amount_kobo, reference: r.reference, channel: r.channel, paidAt: r.paid_at!.toISOString(), refundedAt: r.refunded_at?.toISOString() ?? null }));
  });
}
