"use client";
// Organization reports: totals and trends for the whole organization or one
// space. Counts only. Reports members send about content are the other tab.
import { useState } from "react";
import { hasReports, type OrgReportDto, type ReportDays, type SpaceReportRow } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { ActiveBars, Figure, PeriodPicker, ReportTabs, change } from "@/components/console/reports";
import { Card, ErrorText, Eyebrow, H1, LinkButton, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const KIND: Record<SpaceReportRow["kind"], string> = { general: "Everyone", dept: "Department", cell: "Cell" };
const num = (n: number) => n.toLocaleString();

export default function OrgReports() {
  const { me, ready } = useGuard("admin");
  const [days, setDays] = useState<ReportDays>(30);
  const [space, setSpace] = useState<string | null>(null);
  const plan = me?.memberships.find((m) => m.churchId === me.membership?.churchId)?.plan ?? "basic";
  const included = hasReports(plan);
  const res = useApi<OrgReportDto>(ready && included ? `/admin/report?days=${days}${space ? `&spaceId=${space}` : ""}` : null);
  if (!ready) return <Loading />;
  const r = res.data;

  return (
    <ConsoleScreen>
      <ReportTabs />
      <H1 sub="Totals and trends only. Messages, journals, prayer requests and assessment answers never appear here.">{r?.space ? r.space.name : "Growth and activity"}</H1>
      {!included ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">Organization reports are part of the Pro and Network plans: who is joining, how active your spaces are, and how discipleship is growing.</p>
          <div className="mt-3">
            <LinkButton href="/admin/billing" variant="secondary">See plans</LinkButton>
          </div>
        </Card>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <PeriodPicker days={days} onChange={setDays} />
            {space && (
              <button type="button" onClick={() => setSpace(null)} className="min-h-[44px] text-[15px] font-semibold text-brand">
                Back to the whole organization
              </button>
            )}
          </div>
          <ErrorText>{res.error?.message}</ErrorText>
          {res.loading && !r ? <Loading /> : r && <Report r={r} onSpace={setSpace} />}
        </>
      )}
    </ConsoleScreen>
  );
}

function Report({ r, onSpace }: { r: OrgReportDto; onSpace: (id: string) => void }) {
  const d = r.discipleship;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="Active members" value={`${num(r.active.now)} of ${num(r.members)}`} sub={change(r.active, r.days)} />
        <Figure label="New members" value={num(r.newMembers.now)} sub={change(r.newMembers, r.days)} />
        <Figure label="Messages in spaces" value={num(r.messages.now)} sub={change(r.messages, r.days)} />
        <Figure label="Meetings held" value={num(r.meetings.held)} sub={r.meetings.averageCheckedIn === null ? "No check-ins recorded" : `${r.meetings.averageCheckedIn} people checked in on average`} />
      </div>
      <Card>
        <ActiveBars daily={r.daily} />
        <p className="mt-3 text-[14px] text-ink-muted">
          Active means a member wrote in {r.space ? "this space or checked in to one of its meetings" : "a space, checked in to a meeting or ticked a growth practice"}. Direct and group chats are not counted.
        </p>
      </Card>
      {d && (
        <Card>
          <Eyebrow className="mb-2">Discipleship</Eyebrow>
          <dl className="divide-y divide-surface-line text-[15px]">
            <Line label="Members with a discipler" value={`${num(d.withDiscipler)} of ${num(r.members)}`} />
            <Line label="Active pairs" value={num(d.pairs)} />
            <Line label="Approved leaders" value={num(d.leaders)} />
            <Line label="Finished their first assessment" value={`${num(d.assessed)} of ${num(r.members)}`} />
            <Line label={`One-to-one meetings in ${r.days} days`} value={num(d.oneToOnes)} />
          </dl>
        </Card>
      )}
      {r.spaces.length > 0 && (
        <Card>
          <Eyebrow className="mb-2">By space</Eyebrow>
          <ul className="divide-y divide-surface-line">
            {r.spaces.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onSpace(s.id)} className="flex min-h-[56px] w-full flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-2.5 text-left">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-ink">{s.name}</span>
                    <span className="block text-[13px] text-ink-muted">{KIND[s.kind]}</span>
                  </span>
                  <span className="text-[14px] tabular-nums text-ink-muted">
                    <b className="text-ink">{num(s.active)}</b> of {num(s.members)} active · {num(s.messages)} {s.messages === 1 ? "message" : "messages"} · {num(s.meetings)} {s.meetings === 1 ? "meeting" : "meetings"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-4 py-2.5">
    <dt className="text-ink-muted">{label}</dt>
    <dd className="font-bold tabular-nums text-ink">{value}</dd>
  </div>
);
