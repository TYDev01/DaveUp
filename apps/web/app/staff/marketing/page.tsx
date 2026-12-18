"use client";
import Link from "next/link";
import { HEARD_ABOUT_LABEL, type StaffMarketingDto } from "@daveup/shared";
import { fmtDate, StaffScreen } from "@/components/staff/StaffShell";
import { Card, ErrorText, H1, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

/** "How did you know about DaveUp?" answers from the payment page. */
export default function StaffMarketing() {
  const { ready } = useStaffGuard("stats");
  const m = useApi<StaffMarketingDto>(ready ? "/staff/marketing" : null);
  if (!ready) return <Loading />;
  const d = m.data;
  const answered = d ? d.channels.reduce((t, c) => t + c.organizations, 0) : 0;
  const max = d ? Math.max(1, ...d.channels.map((c) => c.organizations)) : 1;
  return (
    <StaffScreen>
      <H1 sub="What organizations answered to “How did you know about DaveUp?” on the payment page. The question is optional and asked once.">Marketing channels</H1>
      <ErrorText>{m.error?.message}</ErrorText>
      {!d ? (
        <Loading />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <p className="mb-1 text-[17px] font-bold text-ink">Organizations by channel</p>
            <p className="mb-4 text-[14px] text-ink-muted">
              {answered} answered · {d.unanswered} not yet
            </p>
            {d.channels.length === 0 ? (
              <p className="text-[15px] text-ink-muted">No answers yet.</p>
            ) : (
              <ul className="space-y-3">
                {d.channels.map((c) => (
                  <li key={c.source}>
                    <div className="mb-1 flex justify-between gap-3 text-[15px]">
                      <span className="text-ink">{HEARD_ABOUT_LABEL[c.source]}</span>
                      <span className="font-semibold tabular-nums text-ink">
                        {c.organizations} <span className="font-normal text-ink-muted">({Math.round((c.organizations / answered) * 100)}%)</span>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-surface-line/60">
                      <div className="h-2 rounded-full bg-brand" style={{ width: `${(c.organizations / max) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <p className="mb-1 text-[17px] font-bold text-ink">Referrals and other answers</p>
            <p className="mb-3 text-[14px] text-ink-muted">Who referred each organization, so you can thank and reward them.</p>
            {d.details.length === 0 ? (
              <p className="text-[15px] text-ink-muted">None yet.</p>
            ) : (
              <ul className="divide-y divide-surface-line">
                {d.details.map((x) => (
                  <li key={x.churchId} className="py-2.5">
                    <Link href={`/staff/churches/${x.churchId}`} className="text-[15px] font-semibold text-ink hover:text-brand">
                      {x.churchName}
                    </Link>
                    <p className="text-[14px] text-ink-muted">
                      {x.source === "referral" ? "Referred by" : "Said"} <b className="text-ink">{x.detail}</b> · {fmtDate(x.at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </StaffScreen>
  );
}
