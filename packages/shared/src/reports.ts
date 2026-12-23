// Organization reports: totals and trends for administrators (Pro and Network).
// Counts only. Nothing here names a person or carries what anyone wrote,
// answered or scored.
import { z } from "zod";
import type { ChurchPlan } from "./chat";

export const REPORT_DAYS = [7, 30, 90] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];

/** Plans that include organization reports (the pricing table on the homepage). */
export const REPORT_PLANS: readonly ChurchPlan[] = ["pro", "network"];
export const hasReports = (plan: string): boolean => (REPORT_PLANS as readonly string[]).includes(plan);

const Days = z.coerce
  .number()
  .refine((n): n is ReportDays => (REPORT_DAYS as readonly number[]).includes(n), "Choose 7, 30 or 90 days")
  .default(30);
export const OrgReportQuerySchema = z.object({ days: Days, spaceId: z.string().uuid().optional() });
export const NetworkReportQuerySchema = z.object({ days: Days });

/** A figure for the period, and for the same number of days before it. */
export interface Compared {
  now: number;
  before: number;
}

export interface SpaceReportRow {
  id: string;
  name: string;
  kind: "general" | "dept" | "cell";
  members: number;
  /** Members who wrote a message or checked in to a meeting there. */
  active: number;
  messages: number;
  meetings: number;
}

export interface OrgReportDto {
  days: ReportDays;
  /** The space this report is about, or null for the whole organization. */
  space: { id: string; name: string } | null;
  members: number;
  /** Joined in the period and still here. */
  newMembers: Compared;
  /** Members who did something: wrote in a space, checked in to a meeting or (whole organization only) ticked a growth practice. */
  active: Compared;
  /** Messages in spaces. Direct and group chats are never counted. */
  messages: Compared;
  /** One entry per day of the period, oldest first. */
  daily: { date: string; active: number }[];
  meetings: {
    held: number;
    /** Average people checked in, over meetings with check-in; null when there were none. */
    averageCheckedIn: number | null;
  };
  /** Whole organization only. */
  discipleship: {
    withDiscipler: number;
    pairs: number;
    leaders: number;
    /** Members who finished their first assessment, at any time. */
    assessed: number;
    /** One-to-one meetings recorded as held, in the period. */
    oneToOnes: number;
  } | null;
  /** Every current space, busiest first. Whole organization only. */
  spaces: SpaceReportRow[];
}

export interface NetworkReportDto {
  days: ReportDays;
  members: number;
  newMembers: Compared;
  leaders: number;
  organizations: {
    churchId: string;
    name: string;
    isOwner: boolean;
    members: number;
    newMembers: Compared;
    leaders: number;
    /** null when the network has no seat limit. */
    seats: number | null;
  }[];
}
