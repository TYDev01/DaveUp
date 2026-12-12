"use client";
// Team / Pitch: the two views of Home, stacked (V3).
import type { ReactNode } from "react";

/** Team | Pitch, the two views of Home. */
export function ViewSwitch({ onTeam, onPitch, on = "pitch", tone = "night", className = "" }: { onTeam?: () => void; onPitch?: () => void; on?: "team" | "pitch"; /** "night" over the pitch; "theme" follows light and dark. */ tone?: "night" | "theme"; className?: string }) {
  const item = (key: "team" | "pitch", label: string, icon: ReactNode, go?: () => void) => (
    <button
      role="tab"
      aria-selected={on === key}
      onClick={on === key ? undefined : go}
      aria-label={label}
      className={`flex h-[52px] w-[52px] flex-col items-center justify-center gap-[3px] rounded-2xl text-[11.5px] font-bold transition-colors ${
        tone === "night" ? (on === key ? "bg-white/[0.14] text-white" : "text-white/60 hover:text-white") : on === key ? "nav-active" : "text-ink-muted hover:text-ink"
      }`}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {icon}
      </svg>
      {label}
    </button>
  );
  return (
    <div role="tablist" aria-label="Home view" aria-orientation="vertical" className={`flex w-fit flex-col gap-0.5 rounded-[20px] p-1 ${tone === "night" ? "pitch-glass" : "glass-pill"} ${className}`}>
      {item(
        "team",
        "Team",
        <>
          <circle cx="12" cy="12" r="2.4" />
          <circle cx="12" cy="12" r="8.5" strokeDasharray="2.2 3.2" />
        </>,
        onTeam,
      )}
      {item(
        "pitch",
        "Pitch",
        <>
          <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
          <path d="M12 5.5v13" />
          <circle cx="12" cy="12" r="2.4" />
        </>,
        onPitch,
      )}
    </div>
  );
}
