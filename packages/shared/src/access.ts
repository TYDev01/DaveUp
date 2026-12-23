// Paid access to join (Pro and Network): an organization charges new members
// once, before it admits them. The money goes straight to the organization's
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
  /** The same person has more than one payment that has not been returned. */
  paidTwice: boolean;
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
  churchName: string;
  amountKobo: number;
  message: string;
}

/** My purchases and receipts. */
export interface AccessReceiptDto {
  id: string;
  churchName: string;
  item: string;
  amountKobo: number;
  reference: string;
  channel: string | null;
  paidAt: string;
  refundedAt: string | null;
}
