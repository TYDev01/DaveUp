// Leader insight, and the weekly brief that points to it: who has gone quiet,
// which monthly checks are late, what is waiting for an answer and what is on
// this week. For leaders on every plan but Basic.
import type { CalendarItemDto } from "./calendar";

/** Plans that include it (the pricing table on the homepage). */
export const hasInsight = (plan: string): boolean => plan !== "basic";
/** No sign of someone for this long counts as gone quiet. */
export const QUIET_DAYS = 14;
/** How far back the last sign of someone is looked up. */
export const QUIET_LOOK_BACK_DAYS = 90;
/** Meetings this many days ahead are "this week". */
export const INSIGHT_AHEAD_DAYS = 7;

export interface QuietPersonDto {
  personId: string;
  fullName: string;
  /** The last sign of them; null when there is none in the last 90 days (or since they joined). */
  lastAt: string | null;
  /** Whole days since then, or since they joined. */
  days: number;
  /** Set when you disciple them. */
  relationshipId: string | null;
  /** The spaces you lead that they are in. */
  spaces: string[];
}

export interface LateCheckDto {
  relationshipId: string;
  personId: string;
  fullName: string;
  full: boolean;
  dueOn: string;
  daysLate: number;
  waitingOn: "you" | "them" | "both";
}

export interface WaitingDto {
  kind: "disciple" | "space" | "member" | "discipler";
  /** A person's name, or the space's. */
  name: string | null;
  count: number;
  /** The oldest one. */
  since: string;
  href: string;
}

export interface LeaderInsightDto {
  /** People you disciple or lead in a space, longest quiet first. */
  quiet: QuietPersonDto[];
  /** Spaces you lead where nobody has done anything for a while. Their members are not listed one by one. */
  quietSpaces: { id: string; name: string; days: number }[];
  checks: LateCheckDto[];
  waiting: WaitingDto[];
  /** Your meetings and one-to-ones in the next 7 days. */
  meetings: CalendarItemDto[];
  /** How many people this looks at. */
  people: number;
}

/** What the brief carries: counts only, because it reaches inboxes and lock screens. */
export interface BriefCounts {
  quiet: number;
  quietSpaces: number;
  checks: number;
  waiting: number;
  meetings: number;
}
