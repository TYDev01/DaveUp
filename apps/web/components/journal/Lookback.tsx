"use client";
import { useState } from "react";
import { JOURNAL_KIND_LABEL, type JournalKind, type JournalListDto } from "@daveup/shared";
import { Sheet } from "@/components/ui";
import { GlassAction, GlassCard, IconTile, Svg, paths } from "@/components/glass";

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

export function LookbackBanner({ data }: { data: JournalListDto }) {
  const [open, setOpen] = useState(false);
  const month = lookbackMonth();
  if (!month) return null;
  const name = month.toLocaleDateString(undefined, { month: "long" });
  const inMonth = data.entries.filter((e) => {
    const d = new Date(e.createdAt);
    return d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth();
  });
  const byKind = Object.entries(
    inMonth.reduce<Partial<Record<JournalKind, number>>>((acc, e) => ((acc[e.kind] = (acc[e.kind] ?? 0) + 1), acc), {}),
  ).sort((a, b) => b[1] - a[1]) as [JournalKind, number][];
  const takeaways = inMonth.map((e) => e.details.takeaway).filter((t): t is string => !!t);
  const wins = inMonth.filter((e) => e.kind === "win" || e.kind === "work_win");

  return (
    <>
      <GlassAction variant="banner" onClick={() => setOpen(true)} className="flex items-center justify-between rounded-card p-4">
        <span className="flex items-center gap-3.5">
          <IconTile tone="brand" size={40} radius="rounded-xl">
            <Svg size={20}>{paths.sparkle}</Svg>
          </IconTile>
          <span>
            <span className="block font-display text-[14px] font-semibold text-ink">Your {name} look-back is ready</span>
            <span className="mt-0.5 block text-[12px] text-brand/75">Shown at month end · Only me</span>
          </span>
        </span>
        <Svg size={16} className="shrink-0 text-brand">
          {paths.chevron}
        </Svg>
      </GlassAction>

      {open && (
        <Sheet title={`${name} look-back`} onClose={() => setOpen(false)}>
          {inMonth.length === 0 ? (
            <p className="text-[15px] text-ink-muted">Nothing written in {name} yet. Next month is a fresh page.</p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <GlassCard className="p-4">
                  <p className="font-display text-[28px] font-bold text-ink">{inMonth.length}</p>
                  <p className="text-[13px] text-ink-muted">{inMonth.length === 1 ? "entry" : "entries"}</p>
                </GlassCard>
                <GlassCard className="p-4">
                  <p className="font-display text-[28px] font-bold text-glow">{wins.length}</p>
                  <p className="text-[13px] text-ink-muted">{wins.length === 1 ? "win" : "wins"} celebrated</p>
                </GlassCard>
              </div>
              <GlassCard className="p-4">
                <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-muted">What you wrote most</p>
                <ul className="space-y-1.5">
                  {byKind.slice(0, 4).map(([k, n]) => (
                    <li key={k} className="flex justify-between text-[14px]">
                      <span className="text-ink">{JOURNAL_KIND_LABEL[k]}</span>
                      <span className="text-ink-muted">{n}</span>
                    </li>
                  ))}
                </ul>
              </GlassCard>
              {takeaways.length > 0 && (
                <div className="glass-glow rounded-2xl p-4">
                  <p className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-glow">
                    <Svg size={14}>{paths.star}</Svg>Key takeaways
                  </p>
                  <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink">
                    {takeaways.slice(0, 5).map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-[12px] text-ink-muted">Counted from your latest entries on this screen.</p>
            </div>
          )}
        </Sheet>
      )}
    </>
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
