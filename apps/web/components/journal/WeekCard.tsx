"use client";
import { JOURNAL_WEEKLY_GOAL } from "@daveup/shared";
import { Badge, GlassCard, Svg, paths } from "@/components/glass";

/**
 * "Your week": the last seven days, today last, with a flexible goal of a few
 * days a week (missing a day is not a failure). Navy with a tick where you wrote.
 */
export function WeekCard({ lastSeven, streak }: { lastSeven: boolean[]; streak: number }) {
  const days = lastSeven.map((on, i) => {
    const d = new Date(Date.now() - (6 - i) * 86_400_000);
    return { on, letter: d.toLocaleDateString(undefined, { weekday: "narrow" }), name: d.toLocaleDateString(undefined, { weekday: "long" }), today: i === 6 };
  });
  const written = lastSeven.filter(Boolean).length;
  return (
    <GlassCard className="p-4">
      <div className="mb-3.5 flex items-center justify-between gap-2">
        <h2 className="font-display text-[14px] font-semibold text-ink">Your week</h2>
        <Badge tone="accent">
          {Math.min(written, JOURNAL_WEEKLY_GOAL)} of {JOURNAL_WEEKLY_GOAL} days · flexible goal
        </Badge>
      </div>
      <ol className="grid grid-cols-7 gap-1.5 text-center">
        {days.map((d, i) => (
          <li key={i} className="flex flex-col items-center gap-1.5">
            <span className={`text-[12px] ${d.today ? "font-bold text-brand" : "font-medium text-ink-faint"}`} aria-hidden>
              {d.letter}
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full ${d.on ? "bg-brand text-on-brand" : "border border-[var(--glass-line)] bg-ink/[0.02]"}`}
              aria-label={`${d.today ? "Today" : d.name}: ${d.on ? "wrote" : "no entry"}`}
            >
              {d.on && (
                <Svg size={16} stroke={3}>
                  {paths.check}
                </Svg>
              )}
            </span>
          </li>
        ))}
      </ol>
      {streak > 1 && <p className="mt-3 text-[12px] text-ink-muted">{streak} days in a row. Keep going.</p>}
    </GlassCard>
  );
}
