"use client";
import Link from "next/link";
import type { JournalListDto } from "@daveup/shared";
import { Badge, Svg, paths } from "@/components/glass";

/**
 * "Your week": this calendar week from the day it starts, with a flexible goal
 * the person chooses (missing a day is not a failure). Tap to change the goal.
 */
export function WeekCard({ week, streak }: { week: JournalListDto["stats"]["week"]; streak: number }) {
  const start = new Date(`${week.startOn}T12:00:00`);
  const todayIso = new Date().toLocaleDateString("en-CA");
  const days = week.days.map((on, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const iso = d.toLocaleDateString("en-CA");
    return { on, letter: d.toLocaleDateString(undefined, { weekday: "narrow" }), name: d.toLocaleDateString(undefined, { weekday: "long" }), today: iso === todayIso, future: iso > todayIso };
  });
  const written = week.days.filter(Boolean).length;
  return (
    <Link href="/journal/week-goal" aria-label={`Your week: ${written} ${written === 1 ? "day" : "days"} written. Weekly goal settings`} className="glass-card glass-hover block rounded-card p-4">
      <div className="mb-3.5 flex items-center justify-between gap-2">
        <h2 className="font-display text-[14px] font-semibold text-ink">Your week</h2>
        <Badge tone="accent">{week.goal ? `${Math.min(written, week.goal)} of ${week.goal} days · flexible goal` : `${written} ${written === 1 ? "day" : "days"} this week`}</Badge>
      </div>
      <ol className="grid grid-cols-7 gap-1.5 text-center">
        {days.map((d, i) => (
          <li key={i} className="flex flex-col items-center gap-1.5">
            <span className={`text-[12px] ${d.today ? "font-bold text-brand" : "font-medium text-ink-faint"}`} aria-hidden>
              {d.letter}
            </span>
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full ${d.on ? "bg-brand text-on-brand" : d.today ? "border-2 border-brand/70" : d.future ? "border border-dashed border-[var(--glass-line)]" : "border border-[var(--glass-line)] bg-ink/[0.02]"}`}
              aria-label={`${d.today ? "Today" : d.name}: ${d.on ? "wrote" : d.future ? "still to come" : "no entry"}`}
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
    </Link>
  );
}
