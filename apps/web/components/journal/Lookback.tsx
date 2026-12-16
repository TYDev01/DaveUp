"use client";
import { GlassAction, IconTile, Svg, paths } from "@/components/glass";

/**
 * The monthly look-back. It shows from the 25th to the end of the month,
 * looking back at this month, and in the first five days of a month, looking
 * back at the one before. Only the writer sees it.
 */
export function lookbackMonth(now = new Date()): Date | null {
  const day = now.getDate();
  if (day >= 25) return new Date(now.getFullYear(), now.getMonth(), 1);
  if (day <= 5) return new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return null;
}

export function LookbackBanner() {
  const month = lookbackMonth();
  if (!month) return null;
  return (
    <GlassAction variant="banner" href={`/journal/lookback/${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`} className="flex items-center justify-between rounded-card p-4">
      <span className="flex items-center gap-3.5">
        <IconTile tone="brand" size={40} radius="rounded-xl">
          <Svg size={20}>{paths.sparkle}</Svg>
        </IconTile>
        <span>
          <span className="block font-display text-[14px] font-semibold text-ink">Your {month.toLocaleDateString(undefined, { month: "long" })} look-back is ready</span>
          <span className="mt-0.5 block text-[12px] text-brand/75">Shown at month end · Only me</span>
        </span>
      </span>
      <Svg size={16} className="shrink-0 text-brand">
        {paths.chevron}
      </Svg>
    </GlassAction>
  );
}

/** December and January: the year wrap-up is ready (V3 "wrap"). */
export function WrapBanner() {
  const now = new Date();
  const m = now.getMonth();
  if (m !== 11 && m !== 0) return null;
  const year = m === 11 ? now.getFullYear() : now.getFullYear() - 1;
  return (
    <GlassAction variant="banner" href="/wrap" className="flex items-center justify-between rounded-card p-4">
      <span className="flex items-center gap-3.5">
        <IconTile tone="brand" size={40} radius="rounded-xl">
          <Svg size={20}>{paths.sparkle}</Svg>
        </IconTile>
        <span>
          <span className="block font-display text-[14px] font-semibold text-ink">Your {year} wrap-up is ready</span>
          <span className="mt-0.5 block text-[12px] text-brand/75">Your year in numbers · Only me</span>
        </span>
      </span>
      <Svg size={16} className="shrink-0 text-brand">
        {paths.chevron}
      </Svg>
    </GlassAction>
  );
}
