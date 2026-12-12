"use client";
// The four numbers at the top of Home: line, reproducing, generations and
// trybe. Tap (or hover) one for what it means.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LineStatsDto } from "@daveup/shared";

type Key = "line" | "rep" | "gen" | "trybe";

const ICON: Record<Key, ReactNode> = {
  line: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
  rep: (
    <>
      <path d="M17 2l4 4-4 4" />
      <path d="M3 11V9a3 3 0 0 1 3-3h15" />
      <path d="M7 22l-4-4 4-4" />
      <path d="M21 13v2a3 3 0 0 1-3 3H3" />
    </>
  ),
  gen: (
    <>
      <path d="M12 3l9 5-9 5-9-5z" />
      <path d="M3 13l9 5 9-5" />
    </>
  ),
  trybe: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <circle cx="17" cy="9" r="2.3" />
      <path d="M16.5 14.2A5 5 0 0 1 21 19" />
    </>
  ),
};

export function StatChips({ stats, of }: { stats: LineStatsDto; /** Set when looking at someone else's line. */ of?: string }) {
  const [on, setOn] = useState<Key | null>(null);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const tip: Record<Key, string> = of
    ? {
        line: `${of} disciples ${stats.line} ${stats.line === 1 ? "person" : "people"} directly`,
        rep: `${stats.reproducing} of ${stats.line} are discipling others`,
        gen: `${stats.generations} ${stats.generations === 1 ? "generation" : "generations"} below ${of}`,
        trybe: `${stats.trybe} ${stats.trybe === 1 ? "person" : "people"} under ${of} across all generations`,
      }
    : {
        line: `Line: ${stats.line} of ${stats.cap} disciple places filled`,
        rep: `Reproducing: ${stats.reproducing} of ${stats.line} are discipling others`,
        gen: `Generations: ${stats.generations} ${stats.generations === 1 ? "level" : "levels"} from your line down`,
        trybe: `Trybe: ${stats.trybe} ${stats.trybe === 1 ? "person" : "people"} across all generations, of ${stats.trybeMax.toLocaleString()} in three full generations`,
      };
  const value: Record<Key, string> = {
    line: of ? `${stats.line}` : `${stats.line}/${stats.cap}`,
    rep: `${stats.reproducing}/${stats.line}`,
    gen: `${stats.generations}`,
    trybe: of ? `${stats.trybe}` : `${stats.trybe}/${stats.trybeMax}`,
  };

  useEffect(() => {
    if (!on) return;
    const close = () => {
      pinned.current = false;
      setOn(null);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [on]);

  const show = (k: Key) => {
    setOn(k);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => !pinned.current && setOn(null), 3600);
  };

  return (
    <div className="relative flex flex-col items-end">
      <div className="flex h-8 items-stretch rounded-full border border-[var(--glass-line)] bg-[var(--glass-fill)] px-1 backdrop-blur-md" aria-label="Line numbers">
        {(["line", "rep", "gen", "trybe"] as Key[]).map((k, i) => (
          <button
            key={k}
            aria-label={tip[k]}
            aria-expanded={on === k}
            onClick={(e) => {
              e.stopPropagation();
              if (on === k && pinned.current) {
                pinned.current = false;
                setOn(null);
              } else {
                pinned.current = true;
                show(k);
              }
            }}
            onMouseEnter={() => window.matchMedia("(hover: hover)").matches && !pinned.current && show(k)}
            onMouseLeave={() => window.matchMedia("(hover: hover)").matches && !pinned.current && setOn(null)}
            className={`relative flex items-center gap-1 rounded-full px-2 text-[12.5px] font-bold transition-colors ${k === "trybe" ? "text-glow" : "text-ink"} ${
              on === k ? "bg-[var(--glass-fill-hover)]" : "hover:bg-[var(--glass-fill-hover)]"
            } ${i ? "before:absolute before:-left-px before:top-1/2 before:h-3.5 before:w-px before:-translate-y-1/2 before:bg-[var(--glass-line)]" : ""}`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 opacity-70">
              {ICON[k]}
            </svg>
            <span className="tabular-nums">{value[k]}</span>
          </button>
        ))}
      </div>
      <p role="status" aria-live="polite" className={`absolute right-0 top-full z-20 mt-2 w-max max-w-[260px] rounded-2xl border border-[var(--glass-line)] bg-[var(--sheet-bg)] px-3.5 py-2 text-right text-[12.5px] font-medium leading-snug text-ink shadow-glass backdrop-blur-xl transition-opacity ${on ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        {on ? tip[on] : ""}
      </p>
    </div>
  );
}
