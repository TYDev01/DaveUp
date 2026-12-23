// Who has to pay to join, and whether they have (modules/access.ts takes the
// payment). Payments are read on the owner connection, so every query here
// names its organization.
import type { Kysely } from "kysely";
import { PAID_ACCESS_PLANS, type AccessFeeDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";

/**
 * Organizations charging new members right now: the plan includes it, DaveUp
 * has verified them, a payout account is set and paid access is on. When any
 * of that ends, joining is free again rather than blocked.
 */
export async function activeFees(churchIds: string[], db: Kysely<DB> = ownerDb): Promise<Map<string, AccessFeeDto>> {
  if (!churchIds.length) return new Map();
  const rows = await db
    .selectFrom("paid_access as a")
    .innerJoin("church as c", "c.id", "a.church_id")
    .innerJoin("payout_account as p", "p.church_id", "a.church_id")
    .select(["a.church_id", "a.amount_kobo", "a.refund_terms"])
    .where("a.church_id", "in", churchIds)
    .where("a.enabled", "=", true)
    .where("c.plan", "in", [...PAID_ACCESS_PLANS])
    .where("c.status", "=", "verified")
    .execute();
  return new Map(rows.map((r) => [r.church_id, { amountKobo: r.amount_kobo, refundTerms: r.refund_terms }]));
}

/** People with a payment to join this organization that has not been returned, and how much. */
export async function paidPeople(churchId: string, personIds: string[], db: Kysely<DB> = ownerDb): Promise<Map<string, number>> {
  if (!personIds.length) return new Map();
  const rows = await db
    .selectFrom("access_payment")
    .select(["person_id", "amount_kobo"])
    .where("church_id", "=", churchId)
    .where("person_id", "in", personIds)
    .where("kind", "=", "join")
    .where("status", "=", "success")
    .where("refunded_at", "is", null)
    .orderBy("paid_at")
    .execute();
  return new Map(rows.map((r) => [r.person_id, r.amount_kobo]));
}

/** What one person would pay to join each organization. Someone who has paid before is not charged again. */
export async function feesToJoin(personId: string, churchIds: string[]): Promise<Map<string, AccessFeeDto>> {
  const fees = await activeFees(churchIds);
  if (!fees.size) return fees;
  const paid = await ownerDb
    .selectFrom("access_payment")
    .select("church_id")
    .where("person_id", "=", personId)
    .where("church_id", "in", [...fees.keys()])
    .where("kind", "=", "join")
    .where("status", "=", "success")
    .where("refunded_at", "is", null)
    .execute();
  for (const p of paid) fees.delete(p.church_id);
  return fees;
}

/** Waiting members' fees: null when nothing is due, or the amount and whether it is paid. */
export async function waitingFees(churchId: string, members: { personId: string; feeKobo: number | null }[]): Promise<Map<string, { amountKobo: number; paid: boolean }>> {
  const ids = members.map((m) => m.personId);
  const paid = await paidPeople(churchId, ids);
  const active = (await activeFees([churchId])).has(churchId);
  const out = new Map<string, { amountKobo: number; paid: boolean }>();
  for (const m of members) {
    const amount = paid.get(m.personId);
    if (amount) out.set(m.personId, { amountKobo: amount, paid: true });
    else if (active && m.feeKobo) out.set(m.personId, { amountKobo: m.feeKobo, paid: false });
  }
  return out;
}
