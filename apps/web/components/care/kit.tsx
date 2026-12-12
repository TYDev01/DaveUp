"use client";
// Shared pieces for the V3 Tools pages (Activity, Celebrations, Reminders,
// Year wrap-up, How discipleship works): grouped glass lists, section titles,
// empty states and switches, in the prototype's "sp-grp / sp-sec" style.
import Link from "next/link";
import type { ReactNode } from "react";

export function Ico({ d, size = 22 }: { d: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {typeof d === "string" ? <path d={d} /> : d}
    </svg>
  );
}

export const ICONS = {
  bell: "M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2 2 0 0 0 4 0",
  cake: "M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M4 16c1.5 1 3 1 4 0s2.5-1 4 0 2.5 1 4 0 2.5-1 4 0M12 12V8M12 5.5a1 1 0 1 0 0-.01",
  gift: "M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z",
  heart: "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  alarm: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2 2M5 3L2 6M22 6l-3-3",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  check: "M20 6L9 17l-5-5",
  calendar: "M3 5h18v16H3zM3 10h18M8 3v4M16 3v4",
  chat: "M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z",
  draft: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  archive: "M3 4h18v5H3zM5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4",
  route: "M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a4 4 0 0 1 4-4h4M18 9v6a4 4 0 0 1-4 4h-4",
  assess: "M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 8h6M9 12h6M9 16h3",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  lead: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6",
  book: "M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5zM4 19.5A2.5 2.5 0 0 1 6.5 17H20",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z",
  box: "M3 7h18v13H3zM3 7l3-4h12l3 4M9 11h6",
  cap: "M2 9l10-5 10 5-10 5zM6 11v5c3 2 9 2 12 0v-5",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  chart: "M5 20V10M12 20V4M19 20v-7",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4",
  card: "M2 5h20v14H2zM2 10h20",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  plus: "M12 5v14M5 12h14",
  back: "M15 18l-6-6 6-6",
  share: "M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v14",
} as const;

/** A small uppercase section title above a grouped list. */
export function Sec({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`mb-2 mt-7 px-1 text-[13px] font-extrabold tracking-[0.12em] text-ink-muted ${className}`}>{children}</p>;
}

/** Rows in one rounded glass card, separated by hairlines. */
export function Group({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card ${className}`}>{children}</div>;
}

/** One row in a Group: leading icon or avatar, a title and a line, then a trailing control. */
export function Item({
  href,
  onClick,
  lead,
  icon,
  title,
  sub,
  trailing,
  chevron = true,
  soon,
}: {
  href?: string;
  onClick?: () => void;
  lead?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  trailing?: ReactNode;
  chevron?: boolean;
  soon?: boolean;
}) {
  const body = (
    <>
      {lead ??
        (icon ? (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-ink/[0.06] text-ink">
            <Ico d={icon} />
          </span>
        ) : null)}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold text-ink">{title}</span>
        {sub && <span className="mt-0.5 block text-[13.5px] leading-snug text-ink-muted">{sub}</span>}
      </span>
      {soon && <span className="shrink-0 rounded-full border border-[var(--glass-line)] px-2 py-0.5 text-[11.5px] font-bold text-ink-muted">Soon</span>}
      {trailing}
      {!soon && chevron && (href || onClick) && !trailing && (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted" aria-hidden>
          <path d="M9 18l6-6-6-6" />
        </svg>
      )}
    </>
  );
  const cls = "flex min-h-[64px] w-full items-center gap-3.5 px-4 py-3 text-left";
  if (soon) return <div className={`${cls} opacity-70`}>{body}</div>;
  // A control at the end (a switch) must not sit inside the row's button.
  if (onClick && trailing && !href)
    return (
      <div className="flex min-h-[64px] w-full items-center gap-3 pr-4 hover:bg-[var(--glass-fill-hover)]">
        <button type="button" onClick={onClick} className="flex min-w-0 flex-1 items-center gap-3.5 py-3 pl-4 text-left">
          {lead ??
            (icon ? (
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-ink/[0.06] text-ink">
                <Ico d={icon} />
              </span>
            ) : null)}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-semibold text-ink">{title}</span>
            {sub && <span className="mt-0.5 block text-[13.5px] leading-snug text-ink-muted">{sub}</span>}
          </span>
        </button>
        {trailing}
      </div>
    );
  if (href) return <Link href={href} className={`${cls} hover:bg-[var(--glass-fill-hover)]`}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={`${cls} hover:bg-[var(--glass-fill-hover)]`}>{body}</button>;
  return <div className={cls}>{body}</div>;
}

export function Empty({ icon, title, text, children }: { icon: string; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink-muted">
        <Ico d={icon} size={28} />
      </span>
      <p className="mt-4 font-display text-[19px] font-bold text-ink">{title}</p>
      <p className="mt-1.5 max-w-sm text-[14.5px] leading-relaxed text-ink-muted">{text}</p>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}

/** An on/off switch (the prototype's bright blue). */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={(e) => (e.stopPropagation(), onChange(!on))}
      className={`relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors ${on ? "bg-[#5B8CFF]" : "bg-ink/20"}`}
    >
      <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-[left] ${on ? "left-[23px]" : "left-[3px]"}`} />
    </button>
  );
}

/** Pill tabs under a page title. */
export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1">
      {options.map(([v, label]) => (
        <button
          key={v}
          role="tab"
          aria-selected={value === v}
          onClick={() => onChange(v)}
          className={`min-h-[40px] shrink-0 rounded-full px-4 text-[14.5px] font-semibold ${value === v ? "bg-ink text-surface" : "border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink-muted hover:text-ink"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** "Just now", "3 h", "Yesterday", "12 Mar". */
export function ago(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  const m = Math.round((now - t) / 60000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min`;
  if (m < 60 * 24 && new Date(t).toDateString() === new Date(now).toDateString()) return `${Math.round(m / 60)} h`;
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (new Date(t).toDateString() === y.toDateString()) return "Yesterday";
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Title row with a back button, as on every prototype sub-view. */
export function PageHead({ title, back, sub, action }: { title: string; back: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5">
      <div className="flex items-center gap-3">
        <Link href={back} aria-label="Back" className="glass-pill flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink">
          <Ico d={ICONS.back} size={20} />
        </Link>
        <h1 className="min-w-0 flex-1 text-balance font-display text-[26px] font-bold leading-[1.15] tracking-[-0.02em] text-ink md:text-[32px]">{title}</h1>
        {action}
      </div>
      {sub && <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{sub}</p>}
    </div>
  );
}
