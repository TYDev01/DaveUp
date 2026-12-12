// Care and community (V3 Tools): Activity and Celebrations.

/** One line in Activity: something that happened that concerns you. */
export interface ActivityItemDto {
  id: string;
  kind: string;
  /** Requests, plans and meetings with your discipler or disciples, or about your organization. */
  group: "requests" | "growth" | "organization" | "other";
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

/** A birthday someone chose to share, in your current organization. */
export interface CelebrationDto {
  personId: string;
  fullName: string;
  preferredName: string | null;
  title: string | null;
  kind: "birthday";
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

/** Merge fields for greeting templates. */
export function greetingFor(template: string, p: { fullName: string; preferredName: string | null; title: string | null }): string {
  const first = p.fullName.trim().split(/\s+/)[0] ?? p.fullName;
  const preferred = p.preferredName?.trim() || first;
  const titleName = p.title?.trim() ? `${p.title.trim()} ${preferred}` : preferred;
  return template.replace(/\{preferred_name\}/g, preferred).replace(/\{title_name\}/g, titleName).replace(/\{first_name\}/g, first);
}

export const DEFAULT_BIRTHDAY_TEMPLATE = "Happy birthday, {title_name}! 🎉 Thanking God for you today. May this year be your best yet.";
