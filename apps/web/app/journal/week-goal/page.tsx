"use client";
// Weekly goal settings (V3): optional and private. How many days a week, and
// the day the week starts. A missed day never resets your history.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { JournalListDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const STARTS: [0 | 1 | 6, string][] = [
  [1, "Monday"],
  [0, "Sunday"],
  [6, "Saturday"],
];

export default function WeekGoalPage() {
  const router = useRouter();
  const { ready } = useGuard("person");
  const list = useApi<JournalListDto>(ready ? "/journal" : null);
  const [days, setDays] = useState(3);
  const [startsOn, setStartsOn] = useState<0 | 1 | 6>(1);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (!list.data) return;
    setDays(list.data.stats.week.goal || 3);
    setStartsOn(list.data.stats.week.startsOn);
  }, [list.data]);
  if (!ready || list.loading || !list.data) return <Loading />;
  const off = list.data.stats.week.goal === 0;
  const save = (d: number) => run(async () => (await api("/journal/week-goal", { method: "PUT", body: { days: d, startsOn } }), router.push("/journal")));

  return (
    <Screen narrow>
      <div className="mb-5 flex items-center gap-3">
        <IconButton label="Back" href="/journal">
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        <div>
          <p className="text-[13px] text-ink-muted">Optional and private</p>
          <h1 className="font-display text-[28px] font-bold leading-tight text-ink">Your weekly goal</h1>
        </div>
      </div>
      {off && <p className="mb-4 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3 text-[14px] text-ink-muted">The weekly goal is off. Choose a number of days to turn it on.</p>}

      <p className="mb-2 text-[14px] font-semibold text-ink">Days per week</p>
      <div role="radiogroup" aria-label="Days per week" className="grid grid-cols-7 gap-1.5">
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <button key={n} role="radio" aria-checked={days === n} onClick={() => setDays(n)} className={`aspect-square rounded-2xl text-[17px] font-bold ${days === n ? "bg-[#5B8CFF] text-white" : "glass-pill text-ink"}`}>
            {n}
          </button>
        ))}
      </div>

      <label htmlFor="wk-start" className="mb-2 mt-6 block text-[14px] font-semibold text-ink">
        Week starts on
      </label>
      <select id="wk-start" className="glass-pill min-h-[48px] w-full rounded-2xl bg-transparent px-4 text-[15px] text-ink" value={startsOn} onChange={(e) => setStartsOn(Number(e.target.value) as 0 | 1 | 6)}>
        {STARTS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>

      <p className="mt-6 text-[14px] text-ink-muted">
        Want a nudge? Set a writing reminder in{" "}
        <a href="/reminders" className="font-semibold text-ink underline-offset-2 hover:underline">
          Reminders
        </a>
        .
      </p>

      <div className="glass-card mt-6 rounded-card p-4">
        <p className="text-[15px] font-semibold text-ink">No pressure</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[14px] text-ink-muted">
          <li>A missed day never resets your history.</li>
          <li>You can turn the weekly goal off.</li>
        </ul>
      </div>
      <ErrorText>{error}</ErrorText>
      <Button full className="mt-6" disabled={busy} onClick={() => void save(days)}>
        Save goal
      </Button>
      {!off && (
        <Button full variant="ghost" className="mt-2" disabled={busy} onClick={() => void save(0)}>
          Turn weekly goal off
        </Button>
      )}
    </Screen>
  );
}
