"use client";
// Paid access: the organization's payout account, and the fee to join.
// Courses and Library items have their own prices, set where they are made. Opened from Settings.
import { useState } from "react";
import { ACCESS_FEE_MAX_NAIRA, ACCESS_FEE_MIN_NAIRA, naira, type BankDto, type PaidAccessDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { fmtDate } from "@/components/console/billing";
import { Button, Card, ErrorText, Eyebrow, Field, H1, LinkButton, Loading, Pill, Row, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

/** Bank and account number, then the name Paystack finds, to confirm. */
function PayoutForm({ onSaved, onCancel }: { onSaved: (d: PaidAccessDto) => void; onCancel?: () => void }) {
  const banks = useApi<BankDto[]>("/admin/access/banks");
  const [bankCode, setBank] = useState("");
  const [accountNumber, setNumber] = useState("");
  const [found, setFound] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();
  const body = { bankCode, accountNumber };
  const edit = (f: () => void) => (f(), setFound(null), setError(null));

  const check = () => run(async () => setFound((await api<{ accountName: string }>("/admin/access/payout/check", { method: "POST", body })).accountName));
  const save = () => run(async () => onSaved(await api<PaidAccessDto>("/admin/access/payout", { method: "PUT", body: { ...body, accountName: found } })));

  return (
    <form className="mt-3" onSubmit={(e) => (e.preventDefault(), void (found ? save() : check()))}>
      <Field label="Bank">
        <select className={inputClass} value={bankCode} disabled={busy || !banks.data} onChange={(e) => edit(() => setBank(e.target.value))}>
          <option value="">{banks.loading ? "Loading banks…" : "Choose a bank"}</option>
          {banks.data?.map((b) => (
            <option key={b.code} value={b.code}>{b.name}</option>
          ))}
        </select>
      </Field>
      <Field label="Account number" hint="10 digits. Use your organization's account, not a personal one.">
        <input className={inputClass} inputMode="numeric" autoComplete="off" value={accountNumber} disabled={busy} onChange={(e) => edit(() => setNumber(e.target.value.replace(/\D/g, "").slice(0, 10)))} />
      </Field>
      {found && (
        <div className="mb-4 rounded-2xl border border-surface-line bg-surface p-4">
          <p className="text-[14px] text-ink-muted">This account belongs to</p>
          <p className="mt-0.5 break-words text-[18px] font-extrabold text-ink">{found}</p>
          <p className="mt-1 text-[14px] text-ink-muted">Everything members pay you will go here. All your administrators will be told.</p>
        </div>
      )}
      <ErrorText>{error ?? banks.error?.message}</ErrorText>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy || !bankCode || accountNumber.length !== 10}>
          {busy ? (found ? "Saving…" : "Checking…") : found ? "Use this account" : "Check account"}
        </Button>
        {onCancel && <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

function FeeForm({ d, onSaved }: { d: PaidAccessDto; onSaved: (d: PaidAccessDto) => void }) {
  const [amount, setAmount] = useState(d.amountKobo ? String(d.amountKobo / 100) : "");
  const [terms, setTerms] = useState(d.refundTerms);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const n = Number(amount);
  const amountOk = Number.isInteger(n) && n >= ACCESS_FEE_MIN_NAIRA && n <= ACCESS_FEE_MAX_NAIRA;
  const valid = amountOk && terms.trim().length >= 10;
  const canTurnOn = d.allowed && d.verified && d.paymentsOn && !!d.payout;
  const put = (body: object, message: string) =>
    run(async () => {
      setSaved(null);
      onSaved(await api<PaidAccessDto>("/admin/access", { method: "PUT", body }));
      setSaved(message);
    });
  const save = (enabled: boolean, message: string) => put({ enabled, amountNaira: n, refundTerms: terms.trim() }, message);
  // Turning off keeps what was saved, whatever is typed in the form.
  const turnOff = () => put({ enabled: false, amountNaira: d.amountKobo! / 100, refundTerms: d.refundTerms }, "Paid access is off. New members join free.");
  return (
    <form onSubmit={(e) => (e.preventDefault(), void save(d.enabled, "Saved."))}>
      <Field label="Fee in Naira" hint={`Paid once by each new member. ${naira(ACCESS_FEE_MIN_NAIRA * 100)} to ${naira(ACCESS_FEE_MAX_NAIRA * 100)}. People who have already asked to join keep the fee they were shown.`}>
        <input className={inputClass} inputMode="numeric" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 7))} />
      </Field>
      <Field label="Your refund terms" hint="People read this before they pay. Say when you give refunds and how to ask.">
        <textarea className={inputClass} rows={3} maxLength={600} value={terms} onChange={(e) => setTerms(e.target.value)} />
      </Field>
      <p className="mb-4 text-[14px] text-ink-muted">
        {d.platformPercent > 0 ? `DaveUp keeps ${d.platformPercent}% of each payment.` : "DaveUp takes no fee from these payments."} Paystack's own charge comes out of your part.
      </p>
      <ErrorText>{error}</ErrorText>
      {saved && <p role="status" className="mb-4 text-[14px] font-semibold text-ok">{saved}</p>}
      <div className="flex flex-wrap gap-3">
        {d.enabled ? (
          <>
            <Button type="submit" disabled={busy || !valid}>Save changes</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void turnOff()}>Turn off</Button>
          </>
        ) : (
          <>
            <Button type="button" disabled={busy || !valid || !canTurnOn} onClick={() => void save(true, "Paid access is on.")}>Turn on paid access</Button>
            <Button type="submit" variant="secondary" disabled={busy || !valid}>Save without turning on</Button>
          </>
        )}
      </div>
      {!d.enabled && !d.payout && <p className="mt-3 text-[14px] text-ink-muted">Add your payout account to turn this on.</p>}
    </form>
  );
}

export default function PaidAccess() {
  const { ready } = useGuard("admin");
  const res = useApi<PaidAccessDto>(ready ? "/admin/access" : null);
  const [changing, setChanging] = useState(false);
  if (!ready || (res.loading && !res.data)) return <Loading />;
  const d = res.data;
  const canSetUp = d?.allowed && d.verified && d.paymentsOn;

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/settings" title="Paid access" />
      <H1 sub="Charge for joining, courses and Library items. The money goes straight to your organization's bank account.">Paid access</H1>
      <ErrorText>{res.error?.message}</ErrorText>

      {d && !d.allowed && (
        <Card className="mb-4">
          <p className="mb-4 text-[15px] text-ink">{d.enabled ? "Your plan no longer includes paid access, so new members join free. Your settings are kept." : "Pro and Network organizations can charge for joining, courses and Library items."}</p>
          <LinkButton href="/admin/billing" variant="secondary">See plans</LinkButton>
        </Card>
      )}
      {d?.allowed && !d.verified && (
        <Card className="mb-4 border-warn/40 bg-warn-soft">
          <p className="text-[15px] text-ink">DaveUp needs to verify your organization before it can charge.</p>
        </Card>
      )}
      {d?.allowed && !d.paymentsOn && (
        <Card className="mb-4 border-warn/40 bg-warn-soft">
          <p className="text-[15px] text-ink">Online payment is still being set up on DaveUp.</p>
        </Card>
      )}

      {d && (canSetUp || d.payout) && (
        <Card className="mb-4">
          <Eyebrow className="mb-1">Payout account</Eyebrow>
          {d.payout && (
            <div className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-[16px] font-semibold text-ink">{d.payout.accountName}</p>
                <p className="text-[14px] text-ink-muted">{d.payout.bankName}, ending {d.payout.last4} · Set {fmtDate(d.payout.updatedAt)}</p>
              </div>
              {canSetUp && !changing && (
                <button type="button" onClick={() => setChanging(true)} className="min-h-[36px] shrink-0 text-[14px] font-semibold text-brand hover:underline">Change</button>
              )}
            </div>
          )}
          {!d.payout && <p className="text-[14px] text-ink-muted">Paystack checks the account and pays into it. DaveUp keeps only the name and last 4 digits.</p>}
          {canSetUp && (changing || !d.payout) && <PayoutForm onSaved={(n) => (res.setData(n), setChanging(false))} onCancel={d.payout ? () => setChanging(false) : undefined} />}
        </Card>
      )}

      {d && (canSetUp || d.enabled) && (
        <Card className="mb-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <Eyebrow>Fee to join</Eyebrow>
            <Pill tone={d.active ? "green" : "grey"}>{d.active ? "On" : "Off"}</Pill>
          </div>
          <p className="mb-4 text-[14px] text-ink-muted">Optional. New members pay it once, before you admit them.</p>
          <FeeForm d={d} onSaved={res.setData} />
        </Card>
      )}

      {d && (d.allowed || d.payout) && (
        <Card className="mb-6">
          <div className="divide-y divide-surface-line">
            <Row href="/admin/access/payments" title="Payments" sub="Who has paid, refunds and export" />
            <Row href="/resources/teach" title="Paid courses" sub="Set a price in the course's price step" />
            <Row href="/resources/teach/library" title="Paid Library items" sub="Set a price when you add or edit an item" />
          </div>
        </Card>
      )}
    </ConsoleScreen>
  );
}
