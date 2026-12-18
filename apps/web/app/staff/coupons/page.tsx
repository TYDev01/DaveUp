"use client";
// Coupon codes for paid plans, made by DaveUp staff: a percentage or a Naira
// amount off the first payment or a number of payments, with an optional
// expiry date and usage limit. Each organization can use a code once.
import { useState } from "react";
import { COUPON_PLANS, PLAN_NAME, couponLabel, couponPlansLabel, type CouponDto, type CouponPlan } from "@daveup/shared";
import { StaffScreen, fmtDateTime } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, Segmented, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

export default function StaffCoupons() {
  const { ready } = useStaffGuard("plans", "billing");
  const list = useApi<CouponDto[]>(ready ? "/staff/coupons" : null);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [payments, setPayments] = useState("1");
  const [expires, setExpires] = useState("");
  const [max, setMax] = useState("");
  const [note, setNote] = useState("");
  const [plans, setPlans] = useState<CouponPlan[]>([]);
  const { busy, error, run } = useAction();
  if (!ready || list.loading) return <Loading />;

  const create = () =>
    run(async () => {
      const c = await api<CouponDto>("/staff/coupons", {
        method: "POST",
        body: {
          code: code.trim().toUpperCase(),
          kind,
          value: Number(value),
          payments: Number(payments) || 1,
          expiresOn: expires || undefined,
          maxRedemptions: max ? Number(max) : null,
          note,
          plans,
        },
      });
      list.setData([c, ...(list.data ?? [])]);
      setCode("");
      setValue("");
      setPayments("1");
      setExpires("");
      setMax("");
      setNote("");
      setPlans([]);
    });
  const toggle = (c: CouponDto) =>
    run(async () => {
      const u = await api<CouponDto>(`/staff/coupons/${c.id}`, { method: "PUT", body: { active: !c.active } });
      list.setData((list.data ?? []).map((x) => (x.id === u.id ? u : x)));
    });

  return (
    <StaffScreen title="Coupons">
      <H1 sub="Codes take money off paid plans. Each organization can use a code once.">Coupons</H1>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        <Card>
          <p className="mb-4 text-[18px] font-extrabold text-ink">New coupon</p>
          <Field label="Code" hint="3 to 32 letters, numbers or dashes.">
            <input className={`${inputClass} uppercase`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="LAUNCH50" />
          </Field>
          <Segmented<"percent" | "amount">
            value={kind}
            onChange={setKind}
            options={[
              { value: "percent", label: "% off" },
              { value: "amount", label: "₦ off" },
            ]}
          />
          <Field label={kind === "percent" ? "Percentage off" : "Naira off each discounted payment"}>
            <input className={inputClass} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))} placeholder={kind === "percent" ? "20" : "5000"} />
          </Field>
          <Field label="Payments it discounts" hint="1 = the first payment only. 3 = the first payment and the next two renewals.">
            <input className={inputClass} inputMode="numeric" value={payments} onChange={(e) => setPayments(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <div className="mb-4">
            <p className="mb-1.5 text-[14px] font-semibold text-ink">Plans it is for</p>
            <div className="flex flex-wrap gap-2">
              {COUPON_PLANS.map((p) => {
                const on = plans.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPlans(on ? plans.filter((x) => x !== p) : [...plans, p])}
                    className={`min-h-[44px] rounded-xl border px-4 text-[14px] font-semibold ${on ? "border-brand bg-brand-soft text-brand" : "border-surface-line hover:bg-surface"}`}
                  >
                    {PLAN_NAME[p]}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[13px] text-ink-muted">{plans.length === 0 ? "None picked: every paid plan." : couponPlansLabel(COUPON_PLANS.filter((p) => plans.includes(p)))}</p>
          </div>
          <Field label="Expires on (optional)">
            <input className={inputClass} type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
          <Field label="Most organizations that can use it (optional)">
            <input className={inputClass} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field label="Note (optional)" hint="Only staff see this.">
            <input className={inputClass} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button full disabled={busy || code.trim().length < 3 || !Number(value)} onClick={() => void create()}>
            Create coupon
          </Button>
        </Card>

        <div className="space-y-3">
          {(list.data ?? []).length === 0 ? (
            <Card tone="soft">
              <p className="text-[15px] text-ink">No coupons yet.</p>
            </Card>
          ) : (
            list.data!.map((c) => (
              <Card key={c.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[20px] font-extrabold tracking-wider text-ink">{c.code}</p>
                    <p className="text-[15px] text-ink">
                      {couponLabel(c)} · {couponPlansLabel(c.plans)}
                    </p>
                    <p className="mt-1 text-[13px] text-ink-muted">
                      Used {c.redemptions}
                      {c.maxRedemptions ? ` of ${c.maxRedemptions}` : ""} times
                      {c.expiresAt ? ` · expires ${fmtDateTime(c.expiresAt)}` : ""}
                      {c.note ? ` · ${c.note}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={c.active ? "green" : "grey"}>{c.active ? "On" : "Off"}</Pill>
                    <Button variant="secondary" className="!min-h-[40px] !px-3 text-[14px]" disabled={busy} onClick={() => void toggle(c)}>
                      {c.active ? "Switch off" : "Switch on"}
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      </div>
    </StaffScreen>
  );
}
