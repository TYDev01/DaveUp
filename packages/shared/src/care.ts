// Care and community (V3 Tools): Activity and Celebrations.

/** One line in Activity: something that happened that concerns you. */
export interface ActivityItemDto {
  id: string;
  kind: string;
  /** Requests, plans and meetings with your discipler or disciples, or about your organization. */
  group: "requests" | "growth" | "organization" | "other";
  /** The part of DaveUp it opens in. */
  source: "spaces" | "journal" | "resources" | "growth" | "organization";
  /** Who did it, when it was a person in your organization. */
  byName: string | null;
  /** Someone asked to join a space you lead; null once anyone has answered. */
  request: { spaceId: string; personId: string } | null;
  title: string;
  text: string | null;
  href: string | null;
  createdAt: string;
  unread: boolean;
}

export interface ActivityDto {
  items: ActivityItemDto[];
  unread: number;
}

/** A birthday or wedding anniversary someone chose to share, in your current organization. */
export interface CelebrationDto {
  personId: string;
  fullName: string;
  preferredName: string | null;
  title: string | null;
  kind: "birthday" | "anniversary";
  /** Anniversaries: how many years. */
  years: number | null;
  /** What is happening with this year's greeting (administrators only). */
  state: "sent" | "skipped" | "scheduled" | "automatic" | null;
  month: number;
  day: number;
  /** 0 today, 1 tomorrow… */
  daysUntil: number;
  /** The next date it falls on (YYYY-MM-DD). */
  on: string;
  isMe: boolean;
}

/** How far ahead Celebrations looks. */
export const CELEBRATION_DAYS = 60;
