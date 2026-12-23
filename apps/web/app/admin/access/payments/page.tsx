"use client";
// Payments from members (joining, courses, Library items): who paid, and recording refunds the organization made.
import { useState } from "react";
import { naira, type AccessSaleDto, type AccessSalesDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { fmtDate } from "@/components/console/billing";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function Payments() {
  const { ready } = useGuard("admin");
  const res = useApi<AccessSalesDto>(ready ? "/admin/access/sales" : null);
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const { busy, error, setError, run } = useAction();
  if (!ready || (res.loading && !res.data)) return <Loading />;
  const d = res.data;

  const open = (id: string | null) => (setAsking(id), setNote(""), setSent(false), setError(null));
  const refunded = (s: AccessSaleDto) =>
    run(async () => {
      res.setData(await api<AccessSalesDto>(`/admin/access/sales/${s.id}/refunded`, { method: "POST", body: { note: note.trim() } }));
      open(null);
    });

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/access" title="Payments" />
      <H1 sub="Paid to your organization's own bank account through Paystack.">Payments from members</H1>
      <ErrorText>{res.error?.message}</ErrorText>
      {d && d.sales.length === 0 && (
        <Card>
          <p className="text-[15px] text-ink-muted">No one has paid yet.</p>
        </Card>
      )}
      {d && d.sales.length > 0 && (
        <>
          <Card className="mb-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-[26px] font-extrabold text-ink">{naira(d.totalKobo)}</p>
                <p className="text-[14px] text-ink-muted">
                  {d.count === 1 ? "1 payment" : `${d.count.toLocaleString()} payments`}, before Paystack's charges. Refunds are left out.
                </p>
              </div>
              <a href="/api/admin/access/sales.csv" className="text-[15px] font-semibold text-brand hover:underline">
                Export records
              </a>
            </div>
          </Card>
          <Card className="mb-6">
            <ul className="divide-y divide-surface-line">
              {d.sales.map((s) => (
                <li key={s.id} className="py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[16px] font-semibold text-ink">{s.fullName}</p>
                      <p className="break-words text-[14px] text-ink">{s.item}</p>
                      <p className="break-words text-[13px] text-ink-muted">
                        {fmtDate(s.paidAt)} · to account ending {s.payoutLast4}{s.accessUntil ? ` · access until ${fmtDate(s.accessUntil)}` : ""} · {s.reference}
                      </p>
                      {(s.declined || s.paidTwice || s.removed) && (
                        <p className="mt-1 text-[14px] font-semibold text-warn">
                          {s.declined
                            ? "You declined their request. Check whether to refund them."
                            : s.paidTwice
                              ? "Paid more than once. Check whether to refund one."
                              : "What they bought has been removed. Check whether to refund them."}
                        </p>
                      )}
                      {s.refundedAt && (
                        <p className="mt-1 break-words text-[14px] text-ink-muted">
                          Refunded {fmtDate(s.refundedAt)}: {s.refundNote}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[16px] font-bold text-ink">{naira(s.amountKobo)}</p>
                      <Pill tone={s.refundedAt ? "grey" : "green"}>{s.refundedAt ? "Refunded" : "Paid"}</Pill>
                    </div>
                  </div>
                  {!s.refundedAt && asking !== s.id && (
                    <button type="button" onClick={() => open(s.id)} className="mt-1 min-h-[36px] text-[14px] font-semibold text-brand hover:underline" aria-label={`Record a refund to ${s.fullName}`}>
                      Record a refund
                    </button>
                  )}
                  {asking === s.id && (
                    <form className="mt-3 rounded-2xl border border-surface-line bg-surface p-4" onSubmit={(e) => (e.preventDefault(), void refunded(s))}>
                      <p className="mb-3 text-[14px] text-ink">
                        DaveUp does not hold this money, so it cannot send it back. Return it from your bank account first, then record it here. {s.fullName} will be told. {s.kind === "join" ? "This does not remove them from your organization." : `${s.item} closes for them as soon as you record it.`}
                      </p>
                      <Field label="Reason" hint={`${s.fullName} sees this.`}>
                        <input className={inputClass} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                      </Field>
                      <label className="mb-4 flex items-start gap-3 text-[15px] text-ink">
                        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={sent} onChange={(e) => setSent(e.target.checked)} />
                        We have sent {naira(s.amountKobo)} back to {s.fullName}
                      </label>
                      <ErrorText>{error}</ErrorText>
                      <div className="flex flex-wrap gap-3">
                        <Button type="submit" disabled={busy || !sent || note.trim().length < 3}>{busy ? "Saving…" : "Mark as refunded"}</Button>
                        <Button type="button" variant="secondary" onClick={() => open(null)}>Cancel</Button>
                      </div>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </ConsoleScreen>
  );
}
