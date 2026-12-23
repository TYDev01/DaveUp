"use client";
// Choose a plan and pay. Priced per leader: Pro starts with 5 leaders, and
// more can be added in groups of 5 once it is active. Coupons made by DaveUp
// staff take money off.
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  HEARD_ABOUT,
  HEARD_ABOUT_LABEL,
  MAX_SEATS,
  MEMBERS_PER_LEADER,
  MONTHS_CHARGED_PER_YEAR,
  PLAN_INFO,
  MAX_STORAGE_PACKS,
  START_MAX_LEADERS,
  STORAGE_PACK_GB,
  STORAGE_PACK_MONTH_KOBO,
  includedStorageGb,
  naira,
  storageSize,
  subscriptionLabel,
  type BillingCheckoutDto,
  type BillingDto,
  type BillingInterval,
  type BillingQuoteDto,
  type HeardAbout,
  type SelfServePlan,
} from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { Button, Card, ErrorText, Field, H1, Loading, Segmented, TopBar, inputClass } from "@/components/ui";
import { fmtDate } from "@/components/console/billing";
import { api, ApiError, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

/** Round up to a whole number of groups, within min and max. */
const fit = (n: number, min: number, max: number, step: number) => Math.max(min, Math.min(max - (max % step), Math.ceil((Number.isFinite(n) ? n : min) / step) * step));

function Stepper({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  // Typing is a draft until the field is left (or Enter), then it snaps to a group of `step`.
  const [draft, setDraft] = useState<string | null>(null);
  const set = (n: number) => onChange(fit(n, min, max, step));
  const commit = () => {
    if (draft !== null) set(Number(draft) || min);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={`Fewer ${label}`} disabled={value <= min} onClick={() => set(value - step)} className="h-11 w-11 rounded-full border border-surface-line text-[22px] font-bold text-ink disabled:opacity-40">
        −
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className="h-11 w-16 rounded-2xl glass-card text-center text-[18px] font-extrabold text-ink"
      />
      <button type="button" aria-label={`More ${label}`} disabled={value >= max} onClick={() => set(value + step)} className="h-11 w-11 rounded-full border border-surface-line text-[22px] font-bold text-ink disabled:opacity-40">
        +
      </button>
    </div>
  );
}

function PlanCard({ title, price, note, children, selected, onChoose }: { title: string; price: string; note: string; children: ReactNode; selected?: boolean; onChoose?: () => void }) {
  return (
    <button
      type="button"
      onClick={onChoose}
      aria-pressed={selected}
      className={`w-full rounded-card border bg-card p-5 text-left transition-colors ${selected ? "border-2 border-brand shadow-md" : "border-surface-line hover:border-brand-line"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[20px] font-extrabold text-ink">{title}</span>
        <span className="text-[18px] font-extrabold text-ink">{price}</span>
      </div>
      <p className="mt-1 text-[14px] font-semibold text-ok">{note}</p>
      <div className="mt-2 text-[15px] text-ink-muted">{children}</div>
    </button>
  );
}

export default function ChangePlan() {
  const { me, ready } = useGuard("admin");
  const router = useRouter();
  const billing = useApi<BillingDto>(ready ? "/billing" : null);
  const { busy, error, run } = useAction();
  const [plan, setPlan] = useState<SelfServePlan>("pro");
  const [interval, setPeriod] = useState<BillingInterval>("month");
  const [seats, setSeats] = useState(1);
  const [storage, setStorage] = useState(0);
  const [quote, setQuote] = useState<BillingQuoteDto | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState("");
  const [started, setStarted] = useState(false);
  const [heard, setHeard] = useState<HeardAbout | "">("");
  const [heardDetail, setHeardDetail] = useState("");

  // Start from the organization's current plan, or the plan picked on the pricing page.
  const b = billing.data;
  const active = !!b && (b.status === "active" || b.status === "canceling") && !!b.periodEnd && new Date(b.periodEnd) > new Date();
  useEffect(() => {
    if (!b || started) return;
    setStarted(true);
    const q = new URLSearchParams(window.location.search);
    const forStorage = q.get("for") === "storage";
    const wanted = q.get("plan");
    // Coming to add storage: one more pack than now.
    setStorage(b.storagePacks + (forStorage ? 1 : 0));
    if (b.status !== "free" && (b.plan === "standard" || b.plan === "pro")) {
      // Older subscriptions can have any number of leaders: show the nearest group of 5.
      setPlan("pro");
      setSeats(fit(b.seats, PLAN_INFO.pro.minLeaders, MAX_SEATS, PLAN_INFO.pro.seatStep));
      if (b.interval) setPeriod(b.interval);
    } else {
      if (wanted === "basic" || wanted === "pro") setPlan(wanted);
      else if (b.plan === "basic" && (forStorage || b.status !== "free")) setPlan("basic");
      if (b.interval) setPeriod(b.interval);
      setSeats(PLAN_INFO.pro.minLeaders);
    }
  }, [b, started]);

  const minSeats = PLAN_INFO[plan].minLeaders;
  const step = PLAN_INFO[plan].seatStep;
  const maxSeats = plan === "basic" ? 1 : active ? (PLAN_INFO[plan].maxLeaders ?? MAX_SEATS) : START_MAX_LEADERS;
  const choose = (p: SelfServePlan) => {
    setPlan(p);
    setSeats((n) => (p === "basic" ? 1 : fit(n, PLAN_INFO[p].minLeaders, active ? (PLAN_INFO[p].maxLeaders ?? MAX_SEATS) : START_MAX_LEADERS, PLAN_INFO[p].seatStep)));
  };

  // Price for the current choice, from the server (it knows the credit for unused time and the coupon).
  useEffect(() => {
    if (!b) return;
    let live = true;
    api<BillingQuoteDto>("/billing/quote", { method: "POST", body: { plan, interval, seats: plan === "basic" ? 1 : seats, memberPacks: 0, storagePacks: storage, couponCode: (plan !== "basic" && applied) || undefined } })
      .then((q) => live && (setQuote(q), setQuoteError(null)))
      .catch((e) => live && (setQuote(null), setQuoteError(e instanceof ApiError ? e.message : "Could not work out the price")));
    return () => {
      live = false;
    };
  }, [b, plan, interval, seats, storage, applied]);

  if (!ready || billing.loading) return <Loading />;
  if (!b) {
    return (
      <ConsoleScreen>
        <TopBar back="/admin/billing" title="Choose a plan" />
        <ErrorText>{billing.error?.message}</ErrorText>
      </ConsoleScreen>
    );
  }

  const yearly = interval === "year";
  const per = (p: "pro") => naira(yearly ? PLAN_INFO[p].leaderYearKobo : PLAN_INFO[p].leaderMonthKobo);
  const needEmail = !b.billingEmail && !me!.person.email;

  const go = () =>
    run(async () => {
      if (needEmail) await api("/billing/contact", { method: "PUT", body: { email } });
      if (heard) await api("/billing/heard-about", { method: "PUT", body: { source: heard, detail: heardDetail.trim() || undefined } });
      const r = await api<BillingCheckoutDto>("/billing/checkout", { method: "POST", body: { plan, interval, seats: plan === "basic" ? 1 : seats, memberPacks: 0, storagePacks: storage, couponCode: (plan !== "basic" && applied) || undefined } });
      if (r.mode === "pay" && r.authorizationUrl) window.location.assign(r.authorizationUrl);
      else router.push(new URLSearchParams(window.location.search).get("setup") ? "/admin/setup" : "/admin/billing");
    });

  const cta =
    quote?.mode === "pay"
      ? quote.amountKobo === 0
        ? (plan === "basic" ? "Add storage" : "Start my plan")
        : `Pay ${naira(quote.amountKobo)}`
      : quote?.mode === "schedule"
        ? `Change on ${fmtDate(quote.effectiveAt)}`
        : "This is your current plan";

  return (
    <ConsoleScreen>
      <TopBar back="/admin/billing" title="Choose a plan" />
      <H1 sub="Pay only for the leaders who disciple. Each leader includes 12 members. Owners and admins who only manage settings are free.">Choose a plan</H1>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-start">
        {/* Plans */}
        <div>
          <Segmented
            value={interval}
            onChange={setPeriod}
            options={[
              { value: "month", label: "Monthly" },
              { value: "year", label: "Yearly, 2 months free" },
            ]}
          />
          <div className="space-y-3">
            <PlanCard title="Basic" price="Free forever" note="No card needed" selected={plan === "basic"} onChoose={() => choose("basic")}>
              1 leader and up to 3 members. Unlimited departments and cells, journal and assessments. {PLAN_INFO.basic.storageGb} GB storage.
            </PlanCard>
            <PlanCard title="Pro" price={`${per("pro")} / leader / ${interval}`} note={`From ${PLAN_INFO.pro.minLeaders} leaders, in groups of ${PLAN_INFO.pro.seatStep}`} selected={plan === "pro"} onChoose={() => choose("pro")}>
              For growing organizations, fellowships and coaching groups. {MEMBERS_PER_LEADER} members and {PLAN_INFO.pro.storageGb} GB storage per leader, leader insight, group training, organization reports and paid access for your programs.
            </PlanCard>
            <a href="/admin/billing/talk?plan=campus" className="block rounded-card glass-card p-5 hover:border-brand-line">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[20px] font-extrabold text-ink">Campus</span>
                <span className="text-[18px] font-extrabold text-brand">Talk to us</span>
              </div>
              <p className="mt-1 text-[14px] font-semibold text-ok">{naira(PLAN_INFO.campus.leaderMonthKobo)} per leader a month</p>
              <p className="mt-2 text-[15px] text-ink-muted">For verified campus fellowships and student groups. From {PLAN_INFO.campus.minLeaders} leaders, in groups of {PLAN_INFO.campus.seatStep}.</p>
            </a>
            <a href="/admin/billing/talk?plan=network" className="block rounded-card glass-card p-5 hover:border-brand-line">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[20px] font-extrabold text-ink">Network</span>
                <span className="text-[18px] font-extrabold text-brand">Talk to us</span>
              </div>
              <p className="mt-1 text-[14px] font-semibold text-ok">{naira(PLAN_INFO.network.leaderMonthKobo)} per leader a month</p>
              <p className="mt-2 text-[15px] text-ink-muted">Denominations, ministries and training programs. One contract and one invoice, from {PLAN_INFO.network.minLeaders} leaders across at least 5 organizations.</p>
            </a>
          </div>
        </div>

        {/* Leaders, coupon and payment */}
        <div className="space-y-4 lg:sticky lg:top-24">
          {plan !== "basic" && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[17px] font-bold text-ink">Leaders</p>
                  <p className="mt-0.5 text-[14px] text-ink-muted">
                    People who disciple others. You have {b.usage.disciplers} now.{" "}
                    {active ? `Leaders come in groups of ${step}. Added leaders are charged for the rest of this period; fewer leaders start at renewal.` : `Start with ${START_MAX_LEADERS}; add more in groups of ${step} once your plan is active.`}
                  </p>
                </div>
                <Stepper label="leaders" value={fit(seats, minSeats, maxSeats, step)} min={minSeats} max={maxSeats} step={step} onChange={setSeats} />
              </div>
            </Card>
          )}

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[17px] font-bold text-ink">Extra storage</p>
                <p className="mt-0.5 text-[14px] text-ink-muted">
                  Packs of {STORAGE_PACK_GB} GB, {naira(STORAGE_PACK_MONTH_KOBO * (yearly ? MONTHS_CHARGED_PER_YEAR : 1))} a {interval} each. You use {storageSize(b.storage.usedBytes)}; this choice gives you {(includedStorageGb(plan, seats) + storage * STORAGE_PACK_GB).toLocaleString()} GB.
                </p>
              </div>
              <Stepper label="storage packs" value={storage} min={0} max={MAX_STORAGE_PACKS} step={1} onChange={setStorage} />
            </div>
          </Card>

          {plan !== "basic" && (
            <Card>
              <p className="mb-2 text-[17px] font-bold text-ink">Coupon code</p>
              <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), setApplied(code.trim().toUpperCase()))}>
                <input className={`${inputClass} uppercase`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter a code" autoCapitalize="characters" aria-label="Coupon code" />
                <Button type="submit" variant="secondary" className="shrink-0" disabled={!code.trim()}>
                  Apply
                </Button>
              </form>
              {quote?.coupon && (
                <p className="mt-2 text-[14px] font-semibold text-ok">
                  {quote.coupon.code}: {quote.coupon.label}.{" "}
                  {applied ? (
                    <button className="font-semibold text-ink-muted underline" onClick={() => (setApplied(""), setCode(""))}>
                      Remove
                    </button>
                  ) : (
                    <span className="font-normal text-ink-muted">Your saved code. You can clear it in Plan and billing.</span>
                  )}
                </p>
              )}
              {quote?.couponError && <p className="mt-2 text-[14px] font-semibold text-danger">{quote.couponError}</p>}
            </Card>
          )}

          <Card tone="soft">
            <p className="text-[17px] font-bold text-ink">
              {subscriptionLabel(plan, plan === "basic" ? 1 : seats, 0, storage)}, {yearly ? "yearly" : "monthly"}
            </p>
            {quoteError ? (
              <p className="mt-1 text-[15px] text-danger">{quoteError}</p>
            ) : !quote ? (
              <p className="mt-1 text-[15px] text-ink-muted">Working out the price…</p>
            ) : quote.mode === "pay" ? (
              <div className="mt-2 space-y-1 text-[15px] text-ink">
                <p className="flex justify-between">
                  <span className="text-ink-muted">{plan === "basic" ? "Extra storage" : storage > 0 ? "Plan and storage" : "Plan"}</span>
                  <span>{naira(quote.periodPriceKobo)}</span>
                </p>
                {quote.creditKobo > 0 && (
                  <p className="flex justify-between">
                    <span className="text-ink-muted">Unused time on your current plan</span>
                    <span>−{naira(quote.creditKobo)}</span>
                  </p>
                )}
                {quote.discountKobo > 0 && (
                  <p className="flex justify-between text-ok">
                    <span>Coupon {quote.coupon?.code}</span>
                    <span>−{naira(quote.discountKobo)}</span>
                  </p>
                )}
                <p className="flex justify-between border-t border-surface-line pt-2 text-[17px] font-extrabold">
                  <span>Today</span>
                  <span>{naira(quote.amountKobo)}</span>
                </p>
                <p className="pt-1 text-[14px] text-ink-muted">
                  Paid to {fmtDate(quote.periodEnd)}, then renews each {interval}. Cancel any time.
                </p>
              </div>
            ) : quote.mode === "schedule" ? (
              <p className="mt-1 text-[15px] text-ink">Starts on {fmtDate(quote.effectiveAt)}, when your paid period ends. Nothing to pay now, and you keep what you have until then.</p>
            ) : (
              <p className="mt-1 text-[15px] text-ink-muted">{b.status === "free" ? "Basic is free. Nothing to do." : "This is what you have now."}</p>
            )}
          </Card>

          {quote?.mode === "pay" && quote.amountKobo > 0 && needEmail && (
            <Field label="Billing email" hint="The receipt goes here.">
              <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="accounts@yourorganization.org" />
            </Field>
          )}

          {!b.heardAbout && (
            <Card>
              <label htmlFor="heard-about" className="block text-[16px] font-bold text-ink">
                How did you know about DaveUp? <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <p className="mb-3 mt-0.5 text-[14px] text-ink-muted">It helps us reach more organizations, and thank the people who refer you.</p>
              <select id="heard-about" className={inputClass} value={heard} onChange={(e) => setHeard(e.target.value as HeardAbout | "")}>
                <option value="">Choose one</option>
                {HEARD_ABOUT.map((h) => (
                  <option key={h} value={h}>
                    {HEARD_ABOUT_LABEL[h]}
                  </option>
                ))}
              </select>
              {(heard === "referral" || heard === "other") && (
                <div className="mt-3">
                  <Field label={heard === "referral" ? "Who referred you? (optional)" : "Tell us where (optional)"} hint={heard === "referral" ? "Their name, phone number or email, so we can thank them." : undefined}>
                    <input className={inputClass} value={heardDetail} onChange={(e) => setHeardDetail(e.target.value)} maxLength={200} />
                  </Field>
                </div>
              )}
              {heard && quote?.mode === "none" && (
                <Button
                  variant="secondary"
                  className="mt-3"
                  disabled={busy}
                  onClick={() => void run(async () => billing.setData(await api<BillingDto>("/billing/heard-about", { method: "PUT", body: { source: heard, detail: heardDetail.trim() || undefined } })))}
                >
                  Save answer
                </Button>
              )}
            </Card>
          )}

          <ErrorText>{error}</ErrorText>
          {quote?.mode === "pay" && quote.amountKobo > 0 && !b.onlinePayments ? (
            <p className="text-[15px] text-ink">
              Online payment is being set up.{" "}
              <a className="font-semibold text-brand underline" href="/admin/billing/talk">
                Contact DaveUp
              </a>{" "}
              to change plan now.
            </p>
          ) : (
            <Button full disabled={busy || !quote || quote.mode === "none" || (quote.mode === "pay" && quote.amountKobo > 0 && needEmail && !email)} onClick={() => void go()}>
              {busy && quote?.mode === "pay" ? "Opening the payment page…" : cta}
            </Button>
          )}
          <p className="text-[14px] text-ink-muted">Billed in Naira by card, bank transfer or USSD. You are not charged until the payment is confirmed, and a receipt is emailed. Departments and cells are unlimited on every plan.</p>
        </div>
      </div>
    </ConsoleScreen>
  );
}
