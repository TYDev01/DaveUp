// The daily growth plan: small items checked off each day, beside the plan a
// disciple and discipler agree for 30 to 90 days. Doing them moves live scores.
import { z } from "zod";
import { AREAS } from "./areas";
import { priestItemCount, type Domain } from "./questions";
import { DOMAIN_MAX } from "./scoring";

export const GROWTH_WINDOW_DAYS = 14;
/** The most practice can add to either score, out of 120. */
export const GROWTH_BONUS_MAX = 40;
export const GROWTH_MAX_ITEMS = 12;

/** Which score an area's items move: the side most of its questions are on. */
export const areaDomain = (area: number): Domain => (priestItemCount(area) >= 3 ? "priest" : "king");

export interface PracticeRate {
  area: number;
  /** 0 to 1 over the last 14 days. */
  rate: number;
}

/** Points the last 14 days add: up to 4 an area, averaged over that area's items. */
export function growthBonus(rates: PracticeRate[]): { areas: Record<number, number>; priest: number; king: number } {
  const areas: Record<number, number> = {};
  const sum = { priest: 0, king: 0 };
  for (const { number } of AREAS) {
    const of = rates.filter((r) => r.area === number);
    if (!of.length) continue;
    const b = Math.round((of.reduce((s, r) => s + Math.min(1, r.rate), 0) / of.length) * 4);
    areas[number] = b;
    sum[areaDomain(number)] += b;
  }
  return { areas, priest: Math.min(GROWTH_BONUS_MAX, sum.priest), king: Math.min(GROWTH_BONUS_MAX, sum.king) };
}

/** A score in percent with the practice points added. */
export const livePercent = (base: number, bonus: number) => Math.min(100, base + Math.round((bonus * 100) / DOMAIN_MAX));

export const GrowthItemSchema = z.object({
  title: z.string().trim().min(1, "Write what to do").max(120),
  area: z.number().int().min(1).max(12),
});
export type GrowthItemInput = z.infer<typeof GrowthItemSchema>;
export const GrowthUpdateSchema = z.object({ body: z.string().trim().min(1, "Write something first").max(4000) });

export interface GrowthItemDto {
  id: string;
  /** "practice" comes from the agreed plan and is changed there. */
  kind: "item" | "practice";
  title: string;
  area: number | null;
  /** A group task, the discipler's own task, the person's idea, or the agreed plan. */
  from: "group" | "discipler" | "self" | "plan";
  status: "ok" | "pending" | "changes";
  note: string | null;
  doneToday: boolean;
  /** Practices only: times this week, and the number agreed. */
  week: { done: number; of: number } | null;
}
export interface GrowthPlanViewDto {
  /** me: my own plan. disciple: someone I disciple. group: tasks for all of them. */
  view: "me" | "disciple" | "group";
  person: { id: string; name: string } | null;
  /** Who the updates go to or come from; null with no discipler. */
  discipler: { id: string; name: string } | null;
  relationshipId: string | null;
  /** How many people a group task goes to. */
  disciples: number;
  items: GrowthItemDto[];
  streak: number;
  /** Assessed scores in percent, and the points practice added. Null before an assessment. */
  scores: { priest: number | null; king: number | null } | null;
  bonus: { priest: number; king: number; areas: Record<number, number> };
  updates: { id: string; body: string; at: string; group: boolean }[];
  /** What was checked off lately, newest first. */
  done: { title: string; at: string }[];
}
