// Plans, limits and prices. One source for the website, the web app and the
// API, so the price an organization is shown is the price it is charged.
//
// Pricing is per leader (a person who disciples others). Each leader seat
// includes 12 members; more members come in packs of 12. Basic is free for 1
// leader and up to 3 members. Pro and Campus seats come in groups of 5.
// Departments and cells are unlimited everywhere.
//
// Standard is a retired plan (December 2026): its subscriptions moved to Pro,
// at the same price. It stays in the types for old payment records.
//
// Amounts are in kobo (₦1 = 100 kobo), as Paystack expects.
import { z } from "zod";
import type { ChurchPlan } from "./chat";

export const BILLING_INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

/** Plans an administrator can buy online. Campus and Network are agreed with DaveUp and set by staff. */
export const SELF_SERVE_PLANS = ["basic", "pro"] as const;
export type SelfServePlan = (typeof SELF_SERVE_PLANS)[number];

export const PLAN_NAME: Record<ChurchPlan, string> = { basic: "Basic", standard: "Standard", pro: "Pro", campus: "Campus", network: "Network" };
const PLAN_RANK: Record<ChurchPlan, number> = { basic: 0, campus: 1, standard: 2, pro: 3, network: 4 };

/** Members each leader seat includes, and the size of an extra member pack. */
export const MEMBERS_PER_LEADER = 12;
export const MEMBER_PACK_SIZE = 12;
export const MAX_SEATS = 5000;
export const MAX_MEMBER_PACKS = 1000;

/** Yearly billing is two months free: 10 months' price for 12. */
export const MONTHS_CHARGED_PER_YEAR = 10;
export const GRACE_DAYS = 14;

export interface PlanInfo {
  /** Price per leader seat, per month and per year, in kobo. */
  leaderMonthKobo: number;
  leaderYearKobo: number;
  /** Fewest leader seats on this plan. */
  minLeaders: number;
  /** Most leader seats on this plan (null: no plan limit beyond MAX_SEATS). */
  maxLeaders: number | null;
  /** Seats are bought in groups of this many. */
  seatStep: number;
  /** Storage, in GB: total for Basic, per leader otherwise. */
  storageGb: number;
  /** Bought online (otherwise: talk to DaveUp). */
  selfServe: boolean;
}

export const PLAN_INFO: Record<ChurchPlan, PlanInfo> = {
  basic: { leaderMonthKobo: 0, leaderYearKobo: 0, minLeaders: 1, maxLeaders: 1, seatStep: 1, storageGb: 1, selfServe: true },
  standard: { leaderMonthKobo: 5_000_00, leaderYearKobo: 50_000_00, minLeaders: 1, maxLeaders: null, seatStep: 1, storageGb: 2, selfServe: false },
  pro: { leaderMonthKobo: 5_000_00, leaderYearKobo: 50_000_00, minLeaders: 5, maxLeaders: null, seatStep: 5, storageGb: 5, selfServe: true },
  campus: { leaderMonthKobo: 2_500_00, leaderYearKobo: 25_000_00, minLeaders: 10, maxLeaders: null, seatStep: 5, storageGb: 2, selfServe: false },
  network: { leaderMonthKobo: 4_000_00, leaderYearKobo: 40_000_00, minLeaders: 100, maxLeaders: null, seatStep: 1, storageGb: 5, selfServe: false },
};

/** A new paid plan starts with at most this many leaders (one group of 5); more can be added once it is active. */
export const START_MAX_LEADERS = 5;

/** Network's lower per-leader prices for larger agreements (monthly, kobo). */
export const NETWORK_TIERS = [
  { fromLeaders: 100, leaderMonthKobo: 4_000_00 },
  { fromLeaders: 500, leaderMonthKobo: 3_500_00 },
  { fromLeaders: 2000, leaderMonthKobo: 3_000_00 },
] as const;

/** An extra pack of 12 members, per month (yearly: 10 months). */
export const MEMBER_PACK_MONTH_KOBO = 1_800_00;

/** Extra storage, sold on every plan: 30 GB, per month (yearly: 10 months). */
export const STORAGE_PACK_GB = 30;
export const STORAGE_PACK_MONTH_KOBO = 3_000_00;
export const MAX_STORAGE_PACKS = 500;
export const GB = 1024 ** 3;

/** Add-ons that are not sold yet (shown on the pricing page as coming soon). */
export const COMING_ADDONS = {
  aiPack: { size: 100, kobo: 7_500_00 },
} as const;

export interface PlanLimits {
  /** Leaders: approved disciplers. null = no limit. */
  disciplers: number | null;
  /** Members: people in a current discipleship relationship as the disciple. */
  disciples: number | null;
  /** Cells and departments: unlimited on every plan (kept for older screens). */
  cells: number | null;
}

/** Room an organization has: Basic 1 leader and 3 members; paid plans by seats and packs; Network unlimited. */
export function limitsFor(plan: ChurchPlan, seats: number, memberPacks: number): PlanLimits {
  if (plan === "basic") return { disciplers: 1, disciples: 3, cells: null };
  if (plan === "network" && seats === 0) return { disciplers: null, disciples: null, cells: null };
  return { disciplers: seats, disciples: seats * MEMBERS_PER_LEADER + memberPacks * MEMBER_PACK_SIZE, cells: null };
}

/** Storage a plan includes, in GB, before extra packs. */
export function includedStorageGb(plan: ChurchPlan, seats: number): number {
  return plan === "basic" ? PLAN_INFO.basic.storageGb : PLAN_INFO[plan].storageGb * Math.max(1, seats);
}

/** Room for files, in bytes. null = no limit (a Network without a seat limit). */
export function storageLimit(plan: ChurchPlan, seats: number, storagePacks: number): number | null {
  if (plan === "network" && seats === 0) return null;
  return (includedStorageGb(plan, seats) + storagePacks * STORAGE_PACK_GB) * GB;
}

/** "1 GB", "24.5 GB", "310 MB" */
export function storageSize(bytes: number): string {
  // Just under a GB reads "1 GB", not "1024 MB".
  if (bytes >= GB - 1024 ** 2 / 2) return `${(Math.round((bytes / GB) * 10) / 10).toLocaleString("en-NG")} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : "0 MB";
}

/** Price of one billing period, in kobo. Basic is free, apart from any extra storage. */
export function periodPrice(o: { plan: ChurchPlan; interval: BillingInterval; seats: number; memberPacks: number; storagePacks: number }): number {
  const months = o.interval === "year" ? MONTHS_CHARGED_PER_YEAR : 1;
  const storage = o.storagePacks * STORAGE_PACK_MONTH_KOBO * months;
  if (o.plan === "basic") return storage;
  const info = PLAN_INFO[o.plan];
  const leaders = o.seats * (o.interval === "year" ? info.leaderYearKobo : info.leaderMonthKobo);
  return leaders + o.memberPacks * MEMBER_PACK_MONTH_KOBO * months + storage;
}

export function isSelfServe(plan: ChurchPlan): plan is SelfServePlan {
  return (SELF_SERVE_PLANS as readonly string[]).includes(plan);
}

export interface Subscription {
  plan: ChurchPlan;
  seats: number;
  memberPacks: number;
  storagePacks: number;
  interval: BillingInterval | null;
}

/**
 * Whether moving from one subscription to another takes effect now (and is
 * paid now) or waits for the end of the paid period. Anything that adds room,
 * or moves to yearly, starts now; anything smaller waits, so an organization
 * never loses what it already paid for.
 */
export function changeStartsNow(from: Subscription, to: Subscription & { interval: BillingInterval }): boolean {
  if (from.interval === "year" && to.interval === "month") return false;
  if (PLAN_RANK[to.plan] !== PLAN_RANK[from.plan]) return PLAN_RANK[to.plan] > PLAN_RANK[from.plan];
  if (to.seats < from.seats || to.memberPacks < from.memberPacks || to.storagePacks < from.storagePacks) return false;
  if (to.seats > from.seats || to.memberPacks > from.memberPacks || to.storagePacks > from.storagePacks) return true;
  return from.interval === "month" && to.interval === "year";
}

/** Unused value of the current period, in kobo, credited against an upgrade paid now. */
export function unusedCredit(periodPriceKobo: number, periodStart: Date, periodEnd: Date, now: Date): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  const left = periodEnd.getTime() - now.getTime();
  if (total <= 0 || left <= 0) return 0;
  return Math.floor((periodPriceKobo * Math.min(left, total)) / total);
}

export function addInterval(d: Date, interval: BillingInterval, count = 1): Date {
  const out = new Date(d);
  if (interval === "year") out.setUTCFullYear(out.getUTCFullYear() + count);
  else out.setUTCMonth(out.getUTCMonth() + count);
  return out;
}

export function naira(kobo: number): string {
  return `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;
}

/** "Pro, 10 leaders and 30 GB extra storage" */
export function subscriptionLabel(plan: ChurchPlan, seats: number, memberPacks: number, storagePacks = 0): string {
  const parts: string[] = [];
  if (plan !== "basic" && !(plan === "network" && seats === 0)) {
    parts.push(`${seats} leader${seats === 1 ? "" : "s"}`);
    if (memberPacks > 0) parts.push(`${memberPacks} member pack${memberPacks === 1 ? "" : "s"}`);
  }
  if (storagePacks > 0) parts.push(`${storagePacks * STORAGE_PACK_GB} GB extra storage`);
  if (!parts.length) return PLAN_NAME[plan];
  return `${PLAN_NAME[plan]}, ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`;
}

// ---------- API shapes ----------

export const BillingSelectionSchema = z
  .object({
    plan: z.enum(SELF_SERVE_PLANS),
    interval: z.enum(BILLING_INTERVALS),
    seats: z.number().int().min(1).max(MAX_SEATS),
    memberPacks: z.number().int().min(0).max(MAX_MEMBER_PACKS).default(0),
    storagePacks: z.number().int().min(0).max(MAX_STORAGE_PACKS).default(0),
    /** A coupon code to apply (staff-made). */
    couponCode: z.string().trim().toUpperCase().max(32).optional().or(z.literal("")),
  })
  .superRefine((s, ctx) => {
    if (s.plan === "basic") {
      if (s.seats !== 1 || s.memberPacks !== 0) ctx.addIssue({ code: "custom", path: ["seats"], message: "Basic is 1 leader and up to 3 members" });
    } else if (s.seats < PLAN_INFO[s.plan].minLeaders) {
      ctx.addIssue({ code: "custom", path: ["seats"], message: `${PLAN_NAME[s.plan]} starts at ${PLAN_INFO[s.plan].minLeaders} leaders` });
    } else if (s.seats % PLAN_INFO[s.plan].seatStep !== 0) {
      ctx.addIssue({ code: "custom", path: ["seats"], message: `${PLAN_NAME[s.plan]} leaders come in groups of ${PLAN_INFO[s.plan].seatStep}` });
    } else if (PLAN_INFO[s.plan].maxLeaders !== null && s.seats > PLAN_INFO[s.plan].maxLeaders!) {
      ctx.addIssue({ code: "custom", path: ["seats"], message: `${PLAN_NAME[s.plan]} allows up to ${PLAN_INFO[s.plan].maxLeaders} leaders` });
    }
  });
export type BillingSelection = z.infer<typeof BillingSelectionSchema>;

export const BillingContactSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) });
export const BillingVerifySchema = z.object({ reference: z.string().trim().min(6).max(100) });
export const PlanEnquirySchema = z.object({
  plan: z.enum(["campus", "network", "pro"]),
  message: z.string().trim().min(10, "Tell us a little about your organization or network").max(2000),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
});

/** Staff set any plan by hand: pilots, Campus and Network agreements. (Not the retired Standard.) */
export const StaffPlanSchema = z.object({
  plan: z.enum(["basic", "pro", "campus", "network"]),
  /** Leader seats. 0 on Network means no limit. */
  seats: z.number().int().min(0).max(100_000).default(1),
  memberPacks: z.number().int().min(0).max(100_000).default(0),
  /** Extra storage, 30 GB each. */
  storagePacks: z.number().int().min(0).max(100_000).default(0),
  /** ISO date. When it passes the organization returns to Basic. Omit for no end. */
  until: z.string().date().optional().or(z.literal("")),
  note: z.string().trim().max(300).optional().or(z.literal("")),
  /**
   * billed: paid outside checkout under an agreement (counts as revenue).
   * complimentary: free from DaveUp (left out of revenue). Ignored for Basic.
   */
  billing: z.enum(["billed", "complimentary"]).default("complimentary"),
});

/**
 * free: Basic, nothing to pay. active: paid and renewing. canceling: paid,
 * ends at the period end. grace: a renewal failed or is unpaid; everything
 * keeps working until graceUntil. granted: set by DaveUp staff (pilot or agreement).
 */
export type BillingStatus = "free" | "active" | "canceling" | "grace" | "granted";

export interface BillingPaymentDto {
  id: string;
  reference: string;
  kind: "checkout" | "renewal";
  plan: ChurchPlan;
  interval: BillingInterval;
  seats: number;
  memberPacks: number;
  storagePacks: number;
  amountKobo: number;
  status: "pending" | "success" | "failed" | "abandoned";
  channel: string | null;
  paidAt: string | null;
  createdAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  failure: string | null;
}

export interface StorageUse {
  usedBytes: number;
  /** null = no limit. */
  limitBytes: number | null;
}

/** Where an organization's storage goes (administrators). */
export interface StorageDto extends StorageUse {
  /** Extra packs on the plan. */
  packs: number;
  /** Each space with files, with its channels, largest first. */
  spaces: { id: string; name: string; bytes: number; files: number }[];
  /** All one-to-one and group chats together: administrators cannot open those. */
  chats: { bytes: number; files: number };
  library: { bytes: number; files: number };
  /** The largest files in spaces this administrator is in. */
  largest: StorageFileDto[];
}
export interface StorageFileDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  uploaderName: string;
  createdAt: string;
  conversationId: string;
  place: string;
  url: string;
  /** The message to delete to free the space; null when it is shared in several places. */
  messageId: string | null;
}

export interface BillingDto {
  /** False until Paystack keys are set on the server. */
  onlinePayments: boolean;
  plan: ChurchPlan;
  seats: number;
  memberPacks: number;
  storagePacks: number;
  interval: BillingInterval | null;
  status: BillingStatus;
  periodStart: string | null;
  periodEnd: string | null;
  graceUntil: string | null;
  grantedUntil: string | null;
  grantedNote: string | null;
  /** For a staff grant: paid under an agreement (true) or complimentary (false). */
  grantedBilled: boolean;
  /** A code saved in Plan and billing; it is used at the next payment. */
  savedCoupon: { code: string; label: string } | null;
  /** What the organization pays per period now, in kobo (0 when free or granted). */
  periodPriceKobo: number;
  nextChange: { plan: ChurchPlan; seats: number; memberPacks: number; storagePacks: number; interval: BillingInterval } | null;
  billingEmail: string | null;
  /** e.g. "Visa ending 4081"; renewals are charged to it automatically. */
  card: string | null;
  /** The answer to "How did you know about DaveUp?", once given. */
  heardAbout: HeardAbout | null;
  usage: { disciplers: number; disciples: number; cells: number };
  limits: PlanLimits;
  storage: StorageUse;
  payments: BillingPaymentDto[];
}

export interface BillingQuoteDto {
  /** pay: pay amountKobo now. schedule: takes effect at periodEnd, nothing to pay now. none: no change. */
  mode: "pay" | "schedule" | "none";
  amountKobo: number;
  creditKobo: number;
  /** Taken off by a coupon. */
  discountKobo: number;
  /** The coupon that applies, or why the code entered does not. */
  coupon: { code: string; label: string } | null;
  couponError: string | null;
  periodPriceKobo: number;
  /** When a scheduled change starts, or when the new period would end. */
  effectiveAt: string | null;
  periodEnd: string | null;
}

export interface BillingCheckoutDto {
  mode: "pay" | "schedule" | "none";
  /** Paystack's payment page; send the browser here. */
  authorizationUrl: string | null;
  reference: string | null;
}

export interface BillingVerifyDto {
  status: "success" | "pending" | "failed" | "abandoned";
  message: string;
  plan: ChurchPlan;
}

// ---------- Coupons ----------

/** The plans a coupon can be limited to. */
export const COUPON_PLANS = ["pro", "campus", "network"] as const;
export type CouponPlan = (typeof COUPON_PLANS)[number];

export const CouponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,32}$/, "Use 3 to 32 letters, numbers or dashes"),
  kind: z.enum(["percent", "amount"]),
  /** percent: 1 to 100. amount: Naira off (converted to kobo by the API). */
  value: z.number().positive(),
  /** How many payments it discounts: 1 = the first payment only. */
  payments: z.number().int().min(1).max(36).default(1),
  expiresOn: z.string().date().optional().or(z.literal("")),
  maxRedemptions: z.number().int().positive().optional().nullable(),
  note: z.string().trim().max(200).optional().or(z.literal("")),
  /** Plans it is for. Empty means every paid plan. */
  plans: z.array(z.enum(COUPON_PLANS)).max(3).default([]),
});

/** Save a code for the next payment, or clear it (null). */
export const SavedCouponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,32}$/, "Enter a code of 3 to 32 letters, numbers or dashes").nullable(),
});

export interface CouponDto {
  id: string;
  code: string;
  kind: "percent" | "amount";
  /** percent: 1 to 100; amount: kobo. */
  value: number;
  payments: number;
  expiresAt: string | null;
  maxRedemptions: number | null;
  redemptions: number;
  active: boolean;
  note: string | null;
  /** Plans it is for; empty means every paid plan. */
  plans: CouponPlan[];
  createdAt: string;
}

/** "Every paid plan", "Pro only", "Campus and Network". */
export function couponPlansLabel(plans: readonly string[]): string {
  if (plans.length === 0) return "Every paid plan";
  const names = plans.map((p) => PLAN_NAME[p as ChurchPlan] ?? p);
  return names.length === 1 ? `${names[0]} only` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// ---------- Sales leads ("Talk to us") ----------

export const LEAD_STATUSES = ["new", "contacted", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = { new: "New", contacted: "Contacted", won: "Won", lost: "Lost" };

export const LeadStatusSchema = z.object({ status: z.enum(LEAD_STATUSES) });
export const LeadNoteSchema = z.object({ body: z.string().trim().min(1, "Write a note").max(2000) });

export interface LeadNoteDto {
  id: string;
  /** request: sent by the organization from the app. note: written by staff. */
  kind: "request" | "note";
  plan: CouponPlan | null;
  body: string;
  phone: string | null;
  author: string | null;
  createdAt: string;
}

export interface SalesLeadDto {
  id: string;
  churchId: string;
  churchName: string;
  city: string | null;
  /** The plan asked about most recently. */
  plan: CouponPlan;
  currentPlan: ChurchPlan;
  status: LeadStatus;
  source: "in_app" | "staff";
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  requests: number;
  createdAt: string;
  updatedAt: string;
  notes: LeadNoteDto[];
}

/** "20% off the first payment", "₦5,000 off 3 payments". */
export function couponLabel(c: { kind: "percent" | "amount"; value: number; payments: number }): string {
  const off = c.kind === "percent" ? `${c.value}% off` : `${naira(c.value)} off`;
  return c.payments === 1 ? `${off} the first payment` : `${off} ${c.payments} payments`;
}

/** The discount a coupon gives on one payment, in kobo (never more than the payment). */
export function couponDiscount(c: { kind: "percent" | "amount"; value: number }, amountKobo: number): number {
  const d = c.kind === "percent" ? Math.floor((amountKobo * c.value) / 100) : c.value;
  return Math.max(0, Math.min(amountKobo, d));
}

/** "How did you know about DaveUp?": asked once, optionally, on the payment page. */
export const HEARD_ABOUT = ["referral", "organization", "whatsapp", "facebook", "instagram", "tiktok", "youtube", "x", "linkedin", "search", "event", "advert", "other"] as const;
export type HeardAbout = (typeof HEARD_ABOUT)[number];
export const HEARD_ABOUT_LABEL: Record<HeardAbout, string> = {
  referral: "A friend or colleague told me",
  organization: "Through an organization I belong to",
  whatsapp: "WhatsApp",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  x: "X (Twitter)",
  linkedin: "LinkedIn",
  search: "Google or another search engine",
  event: "An event or conference",
  advert: "An advert",
  other: "Something else",
};
export const HeardAboutSchema = z.object({
  source: z.enum(HEARD_ABOUT),
  /** Who referred them (name, phone, email or code), or what "something else" was. */
  detail: z.string().trim().max(200).optional(),
});

/** Staff console: how organizations found DaveUp. */
export interface StaffMarketingDto {
  channels: { source: HeardAbout; organizations: number }[];
  /** Organizations that have not answered. */
  unanswered: number;
  /** Referrals and "something else" answers, newest first, so referrers can be rewarded. */
  details: { churchId: string; churchName: string; source: HeardAbout; detail: string; at: string }[];
}

/** Staff console: site visits (page views, and unique visitors by a random browser id). */
export interface StaffVisitsDto {
  days: number;
  today: { views: number; visitors: number };
  last7Days: { views: number; visitors: number };
  /** The last `days` days. */
  range: { views: number; visitors: number };
  /** The same, counting only visitors who were not signed in (the public website). */
  rangeSignedOut: { views: number; visitors: number };
  allTime: { views: number; visitors: number };
  daily: { date: string; views: number; visitors: number }[];
  topPages: { path: string; views: number; visitors: number }[];
  /** Where visitors came from: a campaign tag (utm_source) or the referring site. */
  topSources: { source: string; visitors: number }[];
}
