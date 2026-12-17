"use client";
// What people reported, for DaveUp staff and (when the sender chose so) for
// the organization's administrators. Reported words are not copied here.
import { REPORT_REASON_LABEL, type ReportDto } from "@daveup/shared";
import { Button, Card } from "@/components/ui";

export function ReportList({ rows, busy, onHandled }: { rows: ReportDto[]; busy?: boolean; onHandled?: (r: ReportDto, handled: boolean) => void }) {
  if (!rows.length)
    return (
      <Card tone="soft">
        <p className="text-[15px]">No reports.</p>
      </Card>
    );
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[12px] font-bold ${r.handledAt ? "bg-ink/[0.08] text-ink-muted" : "bg-danger/10 text-danger"}`}>{r.handledAt ? "Handled" : "Open"}</span>
            <span className="text-[16px] font-bold text-ink">{REPORT_REASON_LABEL[r.reason]}</span>
            <span className="text-[13px] text-ink-muted">{new Date(r.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
          </div>
          <p className="mt-2 text-[14.5px] text-ink">
            {r.reporterName} reported {r.aboutName ? `${r.aboutName} (${r.targetType})` : `a ${r.targetType}`}
            {r.churchName ? ` · ${r.churchName}` : ""}
          </p>
          {r.details && <p className="mt-2 whitespace-pre-wrap break-words text-[14.5px] text-ink-muted">{r.details}</p>}
          {r.targetId && onHandled && <p className="mt-2 break-all text-[12px] text-ink-faint">Reference {r.targetId}</p>}
          {onHandled && (
            <Button variant={r.handledAt ? "ghost" : "secondary"} className="mt-3" disabled={busy} onClick={() => onHandled(r, !r.handledAt)}>
              {r.handledAt ? "Open again" : "Mark handled"}
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}
