"use client";
// Parts shared by the organization report and the Network report.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { REPORT_DAYS, type Compared, type NetworkReportDto, type OrgReportDto, type ReportDays } from "@daveup/shared";
import { Card, ErrorText, Eyebrow, Segmented } from "@/components/ui";
import { useApi } from "@/lib/api";

const TABS = [
  { href: "/admin/reports", label: "Growth and activity" },
  { href: "/admin/reports/received", label: "Sent by members" },
];

export function ReportTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Reports" className="mb-6 flex gap-5 border-b border-surface-line">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined} className={`-mb-px flex min-h-[44px] items-center border-b-2 text-[15px] font-semibold ${path === t.href ? "border-brand text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function PeriodPicker({ days, onChange }: { days: ReportDays; onChange: (d: ReportDays) => void }) {
  return <Segmented value={String(days)} options={REPORT_DAYS.map((d) => ({ value: String(d), label: `${d} days` }))} onChange={(v) => onChange(Number(v) as ReportDays)} />;
}

/** "3 more than the 30 days before": the change in words, so it needs no colour. */
export function change(c: Compared, days: number): string {
  const d = c.now - c.before;
  if (d === 0) return `Same as the ${days} days before`;
  return `${Math.abs(d).toLocaleString()} ${d > 0 ? "more" : "fewer"} than the ${days} days before`;
}

export function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="h-full">
      <p className="text-[14px] text-ink-muted">{label}</p>
      <p className="mt-1 text-[28px] font-extrabold leading-tight text-ink">{value}</p>
      {sub && <p className="mt-1 text-[13px] text-ink-muted">{sub}</p>}
    </Card>
  );
}

const dayLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Active people per day: one bar per day, the exact number on hover, focus or tap. */
export function ActiveBars({ daily }: { daily: OrgReportDto["daily"] }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.active));
  const shown = at === null ? null : daily[at];
  return (
    <div>
      <div className="mb-2 flex min-h-6 items-baseline justify-between gap-3 text-[14px]">
        <span className="font-semibold text-ink">Active members per day</span>
        <span className="text-ink-muted">{shown ? `${dayLabel(shown.date)}: ${shown.active}` : `Most in a day: ${Math.max(...daily.map((d) => d.active))}`}</span>
      </div>
      <div className="flex h-40 items-end gap-[2px] border-b border-surface-line" onMouseLeave={() => setAt(null)}>
        {daily.map((d, i) => (
          <button key={d.date} type="button" onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onClick={() => setAt(i)} aria-label={`${dayLabel(d.date)}: ${d.active} active`} className="flex h-full min-w-0 flex-1 items-end">
            <span className={`block w-full rounded-t-[3px] bg-brand ${at === null || at === i ? "" : "opacity-40"}`} style={{ height: d.active ? `${Math.max(2, (d.active / max) * 100)}%` : 0 }} />
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[12px] text-ink-muted">
        <span>{daily[0] && dayLabel(daily[0].date)}</span>
        <span>{daily.length > 0 && dayLabel(daily[daily.length - 1]!.date)}</span>
      </div>
    </div>
  );
}

/** The Network owner's report: totals, and members, leaders and seats by organization. Never what people do. */
export function NetworkReport() {
  const [days, setDays] = useState<ReportDays>(30);
  const res = useApi<NetworkReportDto>(`/network/report?days=${days}`);
  const r = res.data;
  return (
    <section className="mb-6" aria-label="Report across organizations">
      <Eyebrow className="mb-3">Report across organizations</Eyebrow>
      <PeriodPicker days={days} onChange={setDays} />
      <ErrorText>{res.error?.message}</ErrorText>
      {r && (
        <Card>
          <p className="text-[15px] text-ink">
            <b>{r.newMembers.now.toLocaleString()}</b> new {r.newMembers.now === 1 ? "member" : "members"} in {r.days} days. <span className="text-ink-muted">{change(r.newMembers, r.days)}.</span>
          </p>
          <ul className="mt-3 divide-y divide-surface-line border-t border-surface-line">
            {r.organizations.map((o) => (
              <li key={o.churchId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-3">
                <span className="min-w-0 truncate text-[15px] font-semibold text-ink">
                  {o.name}
                  {o.isOwner && <span className="font-normal text-ink-muted"> (owner)</span>}
                </span>
                <span className="text-[14px] tabular-nums text-ink-muted">
                  <b className="text-ink">{o.members.toLocaleString()}</b> {o.members === 1 ? "member" : "members"}, {o.newMembers.now.toLocaleString()} new · {o.leaders.toLocaleString()}
                  {o.seats === null ? "" : ` of ${o.seats.toLocaleString()}`} {o.seats === null && o.leaders === 1 ? "leader" : o.seats === null ? "leaders" : "leader seats used"}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}
