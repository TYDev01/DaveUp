// The team calendar: everything with a date that a member can already see in
// their organization, in one place. It adds no access of its own.
import { z } from "zod";

export const CALENDAR_KINDS = ["meeting", "event", "class", "task", "one_to_one", "celebration"] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

/** Most days one request covers: a month grid with the weeks around it. */
export const CALENDAR_MAX_DAYS = 62;

const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31")
  .refine((v) => {
    const t = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v;
  }, "That date does not exist");

export const CalendarQuerySchema = z
  .object({ from: Day, to: Day })
  .refine((v) => v.from <= v.to, "The end is before the start")
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 < CALENDAR_MAX_DAYS, `Ask for up to ${CALENDAR_MAX_DAYS} days`);

export interface CalendarItemDto {
  id: string;
  kind: CalendarKind;
  title: string;
  /** Where it belongs or who it is with: a space, project, event or person. */
  detail: string;
  /** Either a moment... */
  startsAt: string | null;
  minutes: number | null;
  /** ...or whole days, first and last. */
  on: string | null;
  until: string | null;
  /** A finished task. */
  done: boolean;
  /** Mine: a task given to me, or a meeting I host. */
  mine: boolean;
  href: string;
}
