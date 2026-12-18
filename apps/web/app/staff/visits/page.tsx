"use client";
import { useState } from "react";
import type { StaffVisitsDto } from "@daveup/shared";
import { StaffScreen } from "@/components/staff/StaffShell";
import { Card, ErrorText, H1, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

const RANGES = [7, 30, 90] as const;
const fmt = (n: number) => n.toLocaleString();
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function Stat({ label, views, visitors }: { label: string; views: number; visitors: number }) {
  return (
    <Card className="h-full">
      <p className="text-[14px] text-ink-muted">{label}</p>
      <p className="mt-1 text-[30px] font-extrabold text-ink">{fmt(visitors)}</p>
      <p className="text-[14px] text-ink-muted">
        visitors · {fmt(views)} page {views === 1 ? "view" : "views"}
      </p>
    </Card>
  );
}

/** Visitors per day: one bar per day, the exact numbers on hover. */
function DailyBars({ daily }: { daily: StaffVisitsDto["daily"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.visitors));
  const h = hover === null ? null : daily[hover];
  return (
    <div>
      <div className="mb-2 flex h-6 items-baseline justify-between text-[14px]">
        <span className="font-semibold text-ink">Visitors per day</span>
        {h && (
          <span className="text-ink-muted">
            {dayLabel(h.date)}: <b className="text-ink">{fmt(h.visitors)}</b> visitors, {fmt(h.views)} views
          </span>
        )}
      </div>
      <div className="relative flex h-48 items-end gap-[2px] border-b border-surface-line" onMouseLeave={() => setHover(null)} role="img" aria-label="Visitors per day">
        {[0.5, 1].map((f) => (
          <span key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-surface-line/60" style={{ bottom: `${f * 100}%` }} aria-hidden />
        ))}
        <span className="pointer-events-none absolute -top-5 right-0 text-[12px] text-ink-muted">{fmt(max)}</span>
        {daily.map((d, i) => (
          <button
            key={d.date}
            type="button"
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            aria-label={`${dayLabel(d.date)}: ${d.visitors} visitors, ${d.views} views`}
            className="flex h-full min-w-0 flex-1 items-end"
          >
            <span className={`block w-full rounded-t-[4px] transition-opacity ${hover === null || hover === i ? "bg-brand" : "bg-brand opacity-40"}`} style={{ height: d.visitors ? `${Math.max(2, (d.visitors / max) * 100)}%` : 0 }} />
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-ink-muted">
        <span>{daily[0] && dayLabel(daily[0].date)}</span>
        <span>{daily.at(-1) && dayLabel(daily.at(-1)!.date)}</span>
      </div>
    </div>
  );
}

function Table({ title, head, rows, empty }: { title: string; head: string[]; rows: (string | number)[][]; empty: string }) {
  return (
    <Card>
      <p className="mb-3 text-[17px] font-bold text-ink">{title}</p>
      {rows.length === 0 ? (
        <p className="text-[15px] text-ink-muted">{empty}</p>
      ) : (
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left text-[13px] text-ink-muted">
              {head.map((h, i) => (
                <th key={h} className={`pb-2 font-semibold ${i ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-line">
            {rows.map((r) => (
              <tr key={String(r[0])}>
                {r.map((c, i) => (
                  <td key={i} className={`py-2 ${i ? "text-right tabular-nums text-ink" : "max-w-0 truncate pr-3 font-mono text-[14px] text-ink"}`}>
                    {typeof c === "number" ? fmt(c) : c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export default function StaffVisits() {
  const { ready } = useStaffGuard("stats");
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const v = useApi<StaffVisitsDto>(ready ? `/staff/visits?days=${days}` : null);
  if (!ready) return <Loading />;
  const d = v.data;
  return (
    <StaffScreen>
      <H1 sub="Visits to daveup.app: the website and the app. A visitor is one browser, counted without cookies and never linked to an account. DaveUp staff pages are not counted.">Site visits</H1>
      <div className="mb-4 inline-flex gap-1 rounded-xl bg-surface-line/60 p-1" role="tablist" aria-label="Period">
        {RANGES.map((r) => (
          <button key={r} role="tab" aria-selected={days === r} onClick={() => setDays(r)} className={`rounded-lg px-3 py-2 text-[14px] font-semibold ${days === r ? "bg-card text-ink shadow-sm" : "text-ink-muted"}`}>
            Last {r} days
          </button>
        ))}
      </div>
      <ErrorText>{v.error?.message}</ErrorText>
      {!d ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Today" {...d.today} />
            <Stat label="Last 7 days" {...d.last7Days} />
            <Stat label={`Last ${d.days} days`} {...d.range} />
            <Stat label="All time" {...d.allTime} />
          </div>
          <Card>
            <DailyBars daily={d.daily} />
            <p className="mt-3 text-[14px] text-ink-muted">
              In the last {d.days} days, {fmt(d.rangeSignedOut.visitors)} visitors browsed without signing in ({fmt(d.rangeSignedOut.views)} page views).
            </p>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Table title="Most visited pages" head={["Page", "Visitors", "Views"]} rows={d.topPages.map((p) => [p.path, p.visitors, p.views])} empty="No visits yet." />
            <Table
              title="Where visitors came from"
              head={["Site or campaign", "Visitors"]}
              rows={d.topSources.map((s) => [s.source, s.visitors])}
              empty="No referring sites yet. Add ?utm_source=instagram (for example) to links you share to see them here."
            />
          </div>
        </div>
      )}
    </StaffScreen>
  );
}
