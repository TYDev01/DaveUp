"use client";
// Building blocks for the Resources screens, matching Dv.html (see rs.css).
import Link from "next/link";
import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import type { LessonKind } from "@daveup/shared";
import { ApiError } from "@/lib/api";
import "./rs.css";

export const ICONS = {
  cap: "M2 9l10-4 10 4-10 4zM6 11v5c3 3 9 3 12 0v-5",
  teach: "M4 20l4-1L19 8l-3-3L5 16zM13 20h7",
  video: "M4 6h11v12H4zM15 10l5-3v10l-5-3",
  reading: "M5 4h10l4 4v12H5zM9 12h6M9 16h6",
  quiz: "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 18h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18",
  assignment: "M7 4h10v17H7zM10 3h4v3h-4zM10 11h4M10 15h4",
  live: "M12 12a1 1 0 1 0 0 .01M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14",
  audio: "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 0 2 2h13",
  award: "M12 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12M9 14l-2 7 5-3 5 3-2-7",
  people: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7M18 14a7 7 0 0 1 4 7",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v4M16 3v4",
  check: "M5 12l5 5 9-10",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  rules: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  folder: "M3 6h6l2 2h10v11H3z",
} as const;
export type IconName = keyof typeof ICONS;
export const KIND_ICON: Record<LessonKind, IconName> = { video: "video", reading: "reading", quiz: "quiz", assignment: "assignment", live: "live" };

export const Ico = ({ d, size = 20, color = "currentColor" }: { d: string; size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

const TABS = [
  ["you", "For you", "/resources"],
  ["bible", "Bible", "/resources/bible"],
  ["academy", "Academy", "/resources/academy"],
  ["library", "Library", "/resources/library"],
] as const;
export type Tab = (typeof TABS)[number][0];

/** A top-level screen: "Resources" and the four tabs. */
export function Root({ tab, children }: { tab: Tab; children: ReactNode }) {
  return (
    <div className="rs">
      <h1 className="root">Resources</h1>
      <nav className="rs-tabs" aria-label="Resources sections">
        {TABS.map(([id, label, href]) => (
          <Link key={id} href={href} aria-current={tab === id ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}

/** A screen you go back from. */
export function Sub({ back, eyebrow, title, children }: { back: string; eyebrow?: ReactNode; title: ReactNode; children: ReactNode }) {
  return (
    <div className="rs">
      <div className="rs-head">
        <Link href={back} aria-label="Back" className="rs-back">
          <Ico d="M15 6l-6 6 6 6" color="var(--tx)" />
        </Link>
        <div>
          {eyebrow && <small>{eyebrow}</small>}
          <h1>{title}</h1>
        </div>
      </div>
      {children}
    </div>
  );
}

export const Box = ({ children, className = "" }: { children: ReactNode; className?: string }) => <div className={`rs-card ${className}`}>{children}</div>;

type Kind = "primary" | "line" | "danger";
const cls = (k: Kind) => `rs-btn ${k === "primary" ? "" : k}`;
export const Btn = ({ kind = "primary", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind }) => (
  <button type="button" className={cls(kind)} {...rest}>
    {children}
  </button>
);
export const Go = ({ href, kind = "primary", children }: { href: string; kind?: Kind; children: ReactNode }) =>
  /^https?:|^\/api\//.test(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cls(kind)}>
      {children}
    </a>
  ) : (
    <Link href={href} className={cls(kind)}>
      {children}
    </Link>
  );
export const TextLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="rs-link">
    {children}
  </Link>
);
export const TextBtn = (p: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" className="rs-link" {...p} />;

export type Tone = "ok" | "wn" | "er" | "t2";
export const Tag = ({ tone = "ok", children }: { tone?: Tone; children: ReactNode }) => <span className={`rs-tag ${tone}`}>{children}</span>;

/** A row: icon, title, a line under it, an optional tag, and a chevron when it opens something. */
export function Row({ icon, title, sub, tag, tone, href, onClick, locked }: { icon: IconName; title: ReactNode; sub?: ReactNode; tag?: ReactNode; tone?: Tone; href?: string; onClick?: () => void; locked?: boolean }) {
  const inner = (
    <>
      <span className="ic">
        <Ico d={ICONS[icon]} />
      </span>
      <span className="mid">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {tag && <Tag tone={tone}>{tag}</Tag>}
      {(href || onClick) && <Ico d="M9 6l6 6-6 6" size={18} color="var(--t2)" />}
    </>
  );
  if (href && !locked) return <Link href={href} className="rs-row">{inner}</Link>;
  if (onClick) return <button type="button" className="rs-row" onClick={onClick}>{inner}</button>;
  return <div className={`rs-row ${locked ? "locked" : ""}`}>{inner}</div>;
}

type F = { label: ReactNode };
export const Input = ({ label, ...rest }: F & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="rs-f">
    {label}
    <input {...rest} />
  </label>
);
export const Area = ({ label, rows = 3, ...rest }: F & TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <label className="rs-f">
    {label}
    <textarea rows={rows} {...rest} />
  </label>
);
export const Select = ({ label, options, ...rest }: F & { options: (string | [string, string])[] } & SelectHTMLAttributes<HTMLSelectElement>) => (
  <label className="rs-f">
    {label}
    <select {...rest}>
      {options.map((o) => {
        const [v, l] = typeof o === "string" ? [o, o] : o;
        return (
          <option key={v} value={v}>
            {l}
          </option>
        );
      })}
    </select>
  </label>
);
export const Check = ({ on, set, children, disabled }: { on: boolean; set: (v: boolean) => void; children: ReactNode; disabled?: boolean }) => (
  <label className="rs-chk">
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
    {children}
  </label>
);

export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <div className="rs-bar" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <i style={{ width: `${max ? Math.min(100, Math.round((value / max) * 100)) : 0}%` }} />
    </div>
  );
}

/** The status line under an action: what happened, or what went wrong. */
export function useMsg() {
  const [m, setM] = useState<{ text: string; bad: boolean }>({ text: "", bad: false });
  const [busy, setBusy] = useState(false);
  return {
    busy,
    say: (text: string, bad = false) => setM({ text, bad }),
    run: async (fn: () => Promise<string | void>) => {
      setBusy(true);
      setM({ text: "", bad: false });
      try {
        const text = await fn();
        if (text) setM({ text, bad: false });
        return true;
      } catch (e) {
        setM({ text: e instanceof ApiError ? e.message : e instanceof TypeError ? "You appear to be offline. Nothing was saved." : "Something went wrong. Please try again.", bad: true });
        return false;
      } finally {
        setBusy(false);
      }
    },
    view: (
      <div role="status" className={`rs-msg ${m.bad ? "bad" : ""}`}>
        {m.text}
      </div>
    ),
  };
}

export const Loading = () => (
  <>
    <div className="rs-sk" />
    <div className="rs-sk" />
    <div className="rs-sk" />
  </>
);

/** Loading, offline, "no organization" and not-found states for a screen that needs data. */
export function Pending({ error, retry }: { error: ApiError | null; retry: () => void }) {
  if (!error) return <Loading />;
  if (error.status === 403)
    return (
      <>
        <Box>
          <div className="rs-lead">No courses yet</div>
          <div className="rs-mut">Courses and the library come from an organization. Join one to see them. Your Journal and Bible work without one.</div>
        </Box>
        <Go href="/start?choose=1">Join or set up an organization</Go>
        <Go href="/resources" kind="line">Back to my verse</Go>
      </>
    );
  const offline = error.status === 0;
  return (
    <>
      <Box>
        <div className="rs-lead">{offline ? "You are offline" : error.status === 404 ? "Not found" : "Could not load"}</div>
        <div className="rs-mut">{offline ? "This could not load. Bible books you have opened before may still open." : error.message}</div>
      </Box>
      <Btn onClick={retry}>Try again</Btn>
      {offline && <Go href="/resources/bible" kind="line">Open the Bible</Go>}
    </>
  );
}

const opts = (o: Intl.DateTimeFormatOptions) => (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleString("en-GB", o);
/** "Sat, 5 Dec, 10:00" */
export const when = opts({ weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const longWhen = opts({ weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
export const dayOf = opts({ day: "numeric", month: "long", year: "numeric" });
export const shortDay = opts({ weekday: "short", day: "numeric", month: "short" });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Copy, saying so either way. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Open the phone's share menu, or copy when there is none. Returns what to tell the person. */
export async function shareOrCopy(data: ShareData, copy: string, copied: string): Promise<string> {
  if (navigator.share && (!data.files || navigator.canShare?.(data))) {
    try {
      await navigator.share(data);
      return "";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "";
    }
  }
  return (await copyText(copy)) ? copied : "Sharing is not available here. Select the text and copy it.";
}

/** Open a new Journal entry with these words already in it. */
export const journalHref = (kind: "note" | "reflection" | "task", title: string, body = "") => `/journal/new?${new URLSearchParams({ kind, title: title.slice(0, 120), body: body.slice(0, 1500) })}`;
