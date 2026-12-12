// Dates and labels shared by the journal screens.
import { JOURNAL_KINDS, type JournalEntryDto, type JournalKind } from "@daveup/shared";

/** "Today, 4:30 PM", "Yesterday", or "Fri 27 Nov". */
export function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today.getTime() - 86_400_000);
  const t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return t;
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** "6:00 PM", "Anytime", "Overdue · Tue 1 Dec", or "Thu 3 Dec · 6:00 PM". */
export function dueLabel(due: NonNullable<JournalEntryDto["due"]>): string {
  const d = new Date(due.at);
  const now = new Date();
  const time = due.allDay ? "Anytime" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (d.toDateString() === now.toDateString()) return time;
  const day = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (d < startOfToday) return `Overdue · ${day}`;
  return due.allDay ? day : `${day} · ${time}`;
}

/** "Faith, Impact", "Faith", or null. */
export function aboutLabel(e: Pick<JournalEntryDto, "aboutFaith" | "aboutImpact">): string | null {
  const parts = [e.aboutFaith && "Faith", e.aboutImpact && "Impact"].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** "Sunday, 29 November". */
export function todayLong(): string {
  return new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

/** Today as YYYY-MM-DD on this device. */
export function todayIso(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isKind(v: string | null): v is JournalKind {
  return !!v && (JOURNAL_KINDS as readonly string[]).includes(v);
}

// ---- Recent types show first (Create sheet). Kept on this device. ----
const RECENT_KEY = "daveup.journal.recentKinds";

export function recentKinds(): JournalKind[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((k): k is JournalKind => typeof k === "string" && isKind(k)).slice(0, 3) : [];
  } catch {
    return [];
  }
}

export function rememberKind(kind: JournalKind) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([kind, ...recentKinds().filter((k) => k !== kind)].slice(0, 3)));
  } catch {}
}
