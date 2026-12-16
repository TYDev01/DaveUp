"use client";
// "Up next" on Home: what needs you, soonest first, from real data only:
// replies you owe, assessments and monthly checks, your next meetings and
// journal items due today. When nothing is waiting, one gentle next step.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AssessmentHubDto, JournalListDto, MeDto, MeetingsDto, RelationshipDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { dueText, firstName } from "@/lib/labels";

export interface UpNextItem {
  key: string;
  when: string;
  title: string;
  sub?: string;
  href: string;
  /** For ordering: lower comes first. */
  rank: number;
}

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today", "Tomorrow", a weekday this week, or a date. */
export function whenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(d) - startOfDay(now)) / DAY);
  if (days < 0) return "Overdue";
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Next meetings for each relationship that is running. */
export function useMeetings(rels: RelationshipDto[]) {
  const ids = rels.filter((r) => r.status === "active").map((r) => r.id);
  const key = ids.join(",");
  const [data, setData] = useState<{ rel: RelationshipDto; m: MeetingsDto }[]>([]);
  useEffect(() => {
    if (!key) return setData([]);
    let live = true;
    void Promise.all(
      rels
        .filter((r) => r.status === "active")
        .map((rel) =>
          api<MeetingsDto>(`/relationships/${rel.id}/meetings`)
            .then((m) => ({ rel, m }))
            .catch(() => null),
        ),
    ).then((all) => live && setData(all.filter((x): x is { rel: RelationshipDto; m: MeetingsDto } => !!x)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return data;
}

/** The carousel shows at most this many; spare places are filled with suggestions. */
const UP_NEXT_MAX = 5;

export function useUpNext(me: MeDto, rels: RelationshipDto[], hub: AssessmentHubDto | null, journal: JournalListDto | null): UpNextItem[] {
  const meetings = useMeetings(rels);
  return useMemo(() => {
    const items: UpNextItem[] = [];
    const open = rels.filter((r) => ["requested", "accepted_baseline_pending", "active", "paused"].includes(r.status));

    for (const r of open) {
      if (r.status === "requested" && (r.awaiting === "me" || r.awaiting === "both"))
        items.push({
          key: `reply-${r.id}`,
          when: "Now",
          title: `Reply to ${firstName(r.other.fullName)}`,
          sub: r.initiatedBy === "church" ? "Suggested by your organization" : r.myRole === "disciple" ? "Invited you to be their disciple" : "Wants you as their discipler",
          href: `/relationships/${r.id}`,
          rank: 0,
        });
    }
    const b = hub?.myTestB;
    if (b?.status === "in_progress") items.push({ key: "testb", when: "Anytime", title: "Finish your self-assessment", sub: `${b.progress.answered} of ${b.progress.total} answered`, href: `/assessments/${b.id}`, rank: 2 });
    for (const t of hub?.testAsOwed ?? [])
      items.push({
        key: `a-${t.relationshipId}`,
        when: "This week",
        title: `Assessment about ${firstName(t.disciple.fullName)}`,
        sub: t.assessment ? `${t.assessment.progress.answered} of ${t.assessment.progress.total} answered` : "Not started",
        href: t.assessment ? `/assessments/${t.assessment.id}` : `/assessments?start=${t.relationshipId}`,
        rank: 2,
      });
    for (const c of hub?.checks ?? [])
      items.push({
        key: `c-${c.cycleId}`,
        when: c.due.state === "upcoming" ? whenLabel(c.dueOn) : c.due.state === "due_today" ? "Today" : "Overdue",
        title: `${c.kind === "full" ? "Full assessment" : "Monthly check"} ${c.role === "self" ? "about you" : `about ${firstName(c.person.fullName)}`}`,
        sub: dueText(c.due),
        href: c.assessment ? `/assessments/${c.assessment.id}` : "/assessments",
        rank: c.due.state === "upcoming" ? 3 + c.due.daysUntil : 1,
      });
    for (const { rel, m } of meetings) {
      const next = m.upcoming.find((x) => x.status === "scheduled");
      if (!next) continue;
      const days = Math.max(0, Math.round((startOfDay(new Date(next.scheduledAt)) - startOfDay(new Date())) / DAY));
      items.push({
        key: `m-${next.id}`,
        when: whenLabel(next.scheduledAt),
        title: `${rel.myRole === "discipler" ? "Check in with" : "Meet"} ${firstName(rel.other.fullName)}`,
        sub: `${timeOf(next.scheduledAt)}${next.place ? ` · ${next.place}` : ""}`,
        href: `/relationships/${rel.id}#meetings`,
        rank: 3 + days,
      });
    }
    for (const e of journal?.dueToday ?? [])
      items.push({
        key: `j-${e.id}`,
        when: e.due && new Date(e.due.at).getTime() < startOfDay(new Date()) ? "Overdue" : "Today",
        title: e.title || "Journal item",
        sub: e.due && !e.due.allDay ? timeOf(e.due.at) : "From your journal",
        href: `/journal?entry=${e.id}`,
        rank: 2.5,
      });

    // Top up to UP_NEXT_MAX with steady suggestions, most personal first.
    const extra: UpNextItem[] = [];
    for (const { rel, m } of meetings)
      if (rel.myRole === "discipler" && !m.upcoming.some((x) => x.status === "scheduled"))
        extra.push({ key: `plan-${rel.id}`, when: "This week", title: `Plan a meeting with ${firstName(rel.other.fullName)}`, sub: "Nothing scheduled yet", href: `/relationships/${rel.id}#meetings`, rank: 20 });
    if (!open.some((r) => r.myRole === "disciple")) extra.push({ key: "choose", when: "Anytime", title: "Choose a discipler", sub: "Someone to walk with you", href: "/disciplers", rank: 21 });
    if (me.disciplerStatus === null || me.disciplerStatus === "rejected")
      extra.push({ key: "disc-status", when: "Anytime", title: "Disciple others", sub: "Ask your organization for discipler status", href: "/discipler-request", rank: 22 });
    extra.push({ key: "journal", when: "Today", title: "Write in your journal", sub: "What did God show you today?", href: "/journal/new", rank: 23 });
    extra.push({ key: "training", when: "This week", title: "Take a training", sub: "Short courses to grow and lead", href: "/resources/academy/explore", rank: 24 });
    extra.push({ key: "library", when: "Anytime", title: "Explore the library", sub: "Articles, videos and guides", href: "/resources/library", rank: 25 });
    items.push(...extra.slice(0, Math.max(0, UP_NEXT_MAX - items.length)));

    return items.sort((a, b) => a.rank - b.rank);
  }, [me, rels, hub, journal, meetings]);
}

/** Phones: a swipeable row of cards with dots. */
const AUTO_MS = 4500;

export function UpNextCarousel({ items: all }: { items: UpNextItem[] }) {
  const items = all.slice(0, UP_NEXT_MAX);
  const row = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [hold, setHold] = useState(false);
  const resume = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onScroll = () => {
    const el = row.current;
    if (!el) return;
    const w = el.firstElementChild?.clientWidth ?? el.clientWidth;
    // At the far end the last cards can't line up at the start, so count the end as the last card.
    const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    setIndex(atEnd && el.scrollLeft > 0 ? items.length - 1 : Math.min(items.length - 1, Math.round(el.scrollLeft / (w + 10))));
  };

  const go = useCallback((i: number) => {
    const el = row.current;
    const card = el?.children[i] as HTMLElement | undefined;
    if (!el || !card) return;
    el.scrollTo({ left: card.offsetLeft - el.offsetLeft - parseFloat(getComputedStyle(el).paddingLeft), behavior: "smooth" });
  }, []);

  // Pause while the person is using it, and for a moment after.
  const pause = () => {
    clearTimeout(resume.current);
    setHold(true);
  };
  const release = () => {
    clearTimeout(resume.current);
    resume.current = setTimeout(() => setHold(false), AUTO_MS);
  };
  useEffect(() => () => clearTimeout(resume.current), []);

  // Slide on by itself; loop back after the last card.
  useEffect(() => {
    if (hold || items.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const el = row.current;
      if (!el || el.offsetParent === null) return; // hidden (wide screens)
      const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
      go(atEnd || index + 1 >= items.length ? 0 : index + 1);
    }, AUTO_MS);
    return () => clearInterval(t);
  }, [hold, index, items.length, go]);

  return (
    <section
      aria-label="Up next"
      aria-roledescription="carousel"
      onPointerEnter={(e) => e.pointerType === "mouse" && pause()}
      onPointerLeave={(e) => e.pointerType === "mouse" && release()}
      onTouchStart={pause}
      onTouchEnd={release}
      onFocus={pause}
      onBlur={release}
    >
      <div ref={row} onScroll={onScroll} className="no-scrollbar ml-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1">
        {items.map((it, i) => (
          <Link key={it.key} href={it.href} aria-label={`${i + 1} of ${items.length}: ${it.when}, ${it.title}`} className="glass-card glass-hover flex w-full shrink-0 snap-start md:w-[calc(50%-5px)] items-center gap-3 rounded-card px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className={`block text-[11px] font-bold uppercase tracking-[0.12em] ${it.when === "Now" || it.when === "Overdue" ? "text-glow" : "text-ink-muted"}`}>{it.when}</span>
              <span className="block truncate text-[15px] font-bold text-ink">{it.title}</span>
              {it.sub && <span className="block truncate text-[12.5px] text-ink-muted">{it.sub}</span>}
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted" aria-hidden>
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
        ))}
      </div>
      {items.length > 1 && (
        <div className="mt-1 flex justify-center pl-4">
          {items.map((it, i) => (
            <button key={it.key} onClick={() => (pause(), go(i), release())} aria-label={`Show ${i + 1} of ${items.length}`} aria-current={i === index} className="flex h-5 items-center px-[3px]">
              <i className={`block h-1 rounded-full transition-all ${i === index ? "w-4 bg-ink" : "w-1 bg-ink-faint/60"}`} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Wide screens: the same items as a list beside the orbit. */
export function UpNextList({ items }: { items: UpNextItem[] }) {
  return (
    <section aria-label="Up next" className="glass-card rounded-card p-4">
      <div className="mb-1 flex items-center justify-between px-1">
        <h2 className="font-display text-[15px] font-bold text-ink">Up next</h2>
        <span className="text-[12px] font-medium text-ink-muted">{items.length}</span>
      </div>
      <div className="divide-y divide-[var(--glass-line)]">
        {items.map((it) => (
          <Link key={it.key} href={it.href} className="-mx-1 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-[var(--glass-fill)]">
            <span className="min-w-0 flex-1">
              <span className={`block text-[11px] font-bold uppercase tracking-[0.12em] ${it.when === "Now" || it.when === "Overdue" ? "text-glow" : "text-ink-muted"}`}>{it.when}</span>
              <span className="block truncate text-[14.5px] font-semibold text-ink">{it.title}</span>
              {it.sub && <span className="block truncate text-[12.5px] text-ink-muted">{it.sub}</span>}
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted" aria-hidden>
              <path d="M9 6l6 6-6 6" />
            </svg>
          </Link>
        ))}
      </div>
    </section>
  );
}
