"use client";
import type { ReactNode } from "react";
import { IconTile, Svg, paths } from "@/components/glass";

/**
 * One answer to "How will you use DaveUp?": a glass card that lights up (soft
 * blue edge and glow) when chosen. A radio, so arrow keys and screen readers work.
 */
export function ModeCard({ icon, title, sub, selected, onSelect }: { icon: ReactNode; title: string; sub: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`glass-card glass-hover flex w-full items-center gap-4 rounded-card p-4 text-left ${selected ? "!border-accent/45 !bg-accent/[0.06] shadow-[0_12px_28px_-8px_rgb(255_255_255/0.22)]" : ""}`}
    >
      <IconTile tone={selected ? "accent" : "neutral"} size={48}>
        <Svg size={20}>{icon}</Svg>
      </IconTile>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-[16px] font-semibold text-ink">{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-muted">{sub}</span>
      </span>
      <Svg size={16} stroke={2.2} className={`shrink-0 ${selected ? "text-brand" : "text-ink-faint"}`}>
        {paths.chevron}
      </Svg>
    </button>
  );
}

export const modeIcons = { me: paths.user, join: paths.users, setup: paths.building };
