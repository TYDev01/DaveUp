// What members pay an organization (Pro and Network): a fee to join, courses
// and Library items. The money goes straight to the organization's
// own bank account through Paystack; DaveUp never holds it.
import { z } from "zod";
import type { ChurchPlan } from "./chat";

/** Plans that can charge people to join (the pricing table on the homepage). */
export const PAID_ACCESS_PLANS: readonly ChurchPlan[] = ["pro", "network"];
export const hasPaidAccess = (plan: string): boolean => (PAID_ACCESS_PLANS as readonly string[]).includes(plan);

export const ACCESS_FEE_MIN_NAIRA = 500;
export const ACCESS_FEE_MAX_NAIRA = 1_000_000;

export const PayoutCheckSchema = z.object({
  bankCode: z.string().trim().min(2).max(20),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "Enter the 10-digit account number"),
});
/** `accountName` is the name the administrator was shown and confirmed. */
export const PayoutSaveSchema = PayoutCheckSchema.extend({ accountName: z.string().trim().min(1).max(200) });

export const AccessSettingsSchema = z.object({
  enabled: z.boolean(),
  amountNaira: z
    .number()
    .int("Enter a whole amount in Naira")
    .min(ACCESS_FEE_MIN_NAIRA, `The fee must be at least ₦${ACCESS_FEE_MIN_NAIRA}`)
    .max(ACCESS_FEE_MAX_NAIRA, "The fee can be up to ₦1,000,000"),
  refundTerms: z.string().trim().min(10, "Say when you give refunds, and how to ask for one").max(600),
});

export const AccessPaySchema = z.object({ email: z.string().trim().toLowerCase().email("Enter a valid email address").max(200).optional() });
export const AccessVerifySchema = z.object({ reference: z.string().trim().min(6).max(100) });
export const AccessRefundSchema = z.object({ note: z.string().trim().min(3, "Say why, for your records").max(300) });

// ---- Paid Library items and courses ----

/** How long one payment lasts, in months. Null: no end date. */
export const ACCESS_PERIODS: readonly (number | null)[] = [12, 6, null];
export const accessPeriodLabel = (months: number | null): string => (months === null ? "No end date" : `${months} months`);

export const SaleSchema = z.object({
  amountNaira: AccessSettingsSchema.shape.amountNaira,
  accessMonths: z.union([z.literal(6), z.literal(12)]).nullable(),
  refundTerms: AccessSettingsSchema.shape.refundTerms,
});
export type SaleInput = z.infer<typeof SaleSchema>;

/** The price of an item, and where the viewer stands with it. */
export interface SaleDto {
  amountKobo: number;
  accessMonths: number | null;
  refundTerms: string;
  /** The organization can take payments now. */
  onSale: boolean;
  /** active: they can open it. ended: their time ran out, or it was refunded. */
  access: "none" | "active" | "ended";
  /** When access ends; null for no end date (or no access). */
  until: string | null;
}

/** Whether an organization can sell, and what is missing. */
export interface SellingDto {
  ok: boolean;
  reason: "plan" | "verify" | "payout" | "payments" | null;
  platformPercent: number;
  /** May set up the payout account. */
  admin: boolean;
}

export type PaymentKind = "join" | "course" | "resource";
export const PurchaseSchema = z.object({
  kind: z.enum(["course", "resource"]),
  id: z.string().uuid(),
  intakeId: z.string().uuid().nullable().optional(),
  /** The price they were shown. */
  amountKobo: z.number().int().positive(),
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(200).optional(),
});

/** DaveUp's share of a payment, in kobo. */
export const platformFeeKobo = (amountKobo: number, percent: number): number => Math.round((amountKobo * percent) / 100);

/** What someone sees before asking to join. */
export interface AccessFeeDto {
  amountKobo: number;
  refundTerms: string;
}

export interface BankDto {
  code: string;
  name: string;
}

export interface PayoutAccountDto {
  bankName: string;
  accountName: string;
  /** The last 4 digits. The full number is kept by Paystack only. */
  last4: string;
  updatedAt: string;
}

/** Administrators: the paid access page. */
export interface PaidAccessDto {
  /** The plan includes it. */
  allowed: boolean;
  /** DaveUp has verified the organization, which it needs before it can charge. */
  verified: boolean;
  /** Paystack is set up on this server. */
  paymentsOn: boolean;
  /** DaveUp's share of each payment, as a percentage. */
  platformPercent: number;
  payout: PayoutAccountDto | null;
  enabled: boolean;
  amountKobo: number | null;
  refundTerms: string;
  /** New people are being asked to pay now. */
  active: boolean;
}

export type AccessPaymentStatus = "pending" | "success" | "failed" | "abandoned";

export interface AccessSaleDto {
  id: string;
  personId: string;
  fullName: string;
  kind: PaymentKind;
  item: string;
  /** When what they bought ends; null when it does not. */
  accessUntil: string | null;
  amountKobo: number;
  platformFeeKobo: number;
  reference: string;
  channel: string | null;
  paidAt: string;
  payoutLast4: string;
  refundedAt: string | null;
  refundNote: string | null;
  /** Their request was declined and the money has not been marked as returned. */
  declined: boolean;
  /** The same person has paid more than once for this, and neither payment has ended or been returned. */
  paidTwice: boolean;
  /** What they bought has been removed since. */
  removed: boolean;
}

export interface AccessSalesDto {
  sales: AccessSaleDto[];
  /** Payments that have not been returned. */
  count: number;
  totalKobo: number;
}

/** Where a waiting member stands (the "Waiting for approval" page). */
export interface AccessStatusDto {
  state: "none" | "due" | "paid";
  churchName: string;
  amountKobo: number | null;
  refundTerms: string;
  /** Where the receipt goes, when their account has an email. */
  email: string | null;
}

export interface AccessPayDto {
  /** pay: go to Paystack. paid: an earlier payment has just been confirmed. none: nothing is due any more. */
  mode: "pay" | "paid" | "none";
  authorizationUrl: string | null;
  reference: string | null;
}

export interface AccessVerifyDto {
  status: AccessPaymentStatus;
  kind: PaymentKind;
  /** The course or Library item; null for joining, or when it is gone. */
  itemId: string | null;
  item: string;
  churchName: string;
  amountKobo: number;
  message: string;
}

/** My purchases and receipts. */
export interface AccessReceiptDto {
  id: string;
  churchName: string;
  kind: PaymentKind;
  itemId: string | null;
  item: string;
  accessUntil: string | null;
  amountKobo: number;
  reference: string;
  channel: string | null;
  paidAt: string;
  refundedAt: string | null;
}
