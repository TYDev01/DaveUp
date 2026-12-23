"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorText, Field, H1, Loading, AuthScreen, inputClass } from "@/components/ui";
import { nextStep, useSession } from "@/lib/session";
import { api, useAction, useApi } from "@/lib/api";
import { switchOrganization } from "@/components/OrgSwitcher";
import { naira, type AccessPayDto, type AccessStatusDto, type MeDto } from "@daveup/shared";

/** Other organizations the person belongs to, to carry on there meanwhile. */
function Elsewhere({ me }: { me: MeDto }) {
  const others = me.memberships.filter((m) => m.churchId !== me.membership?.churchId && m.status === "approved" && !m.suspended);
  const data = (
    <Link href="/account/data" className="mt-8 inline-block text-[15px] font-semibold text-brand hover:underline">
      Your data: download or delete
    </Link>
  );
  if (!others.length) return data;
  return (
    <div className="mt-8">
      <p className="mb-2 text-[14px] font-semibold text-ink-muted">Meanwhile, go to</p>
      <div className="space-y-2">
        {others.map((m) => (
          <button key={m.churchId} onClick={() => void switchOrganization(m.churchId)} className="flex w-full items-center justify-between rounded-2xl glass-card px-4 py-3 text-left hover:border-brand-line">
            <span>
              <span className="block text-[16px] font-bold text-ink">{m.churchName}</span>
              <span className="text-[14px] text-ink-muted">{m.churchCity}</span>
            </span>
            <span className="text-[14px] font-semibold text-brand">Open</span>
          </button>
        ))}
      </div>
      {data}
    </div>
  );
}

/** The organization charges people to join: pay on Paystack's page. */
function PayToJoin({ s, onChange }: { s: AccessStatusDto; onChange: () => Promise<unknown> }) {
  const [email, setEmail] = useState("");
  const { busy, error, run } = useAction();
  const pay = () =>
    run(async () => {
      const r = await api<AccessPayDto>("/access/pay", { method: "POST", body: s.email ? {} : { email: email.trim() } });
      if (r.mode === "pay" && r.authorizationUrl) {
        window.location.assign(r.authorizationUrl);
        await new Promise(() => {}); // stay busy while the browser leaves
      }
      await onChange();
    });
  return (
    <form onSubmit={(e) => (e.preventDefault(), void pay())}>
      <Card className="mb-6">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[15px] font-semibold text-ink">Total</p>
          <p className="text-[24px] font-extrabold text-ink">{naira(s.amountKobo!)}</p>
        </div>
        <dl className="mt-3 divide-y divide-surface-line border-t border-surface-line text-[14px]">
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-ink-muted">Paid to</dt>
            <dd className="min-w-0 text-right font-semibold text-ink">{s.churchName}</dd>
          </div>
          {s.email && (
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-ink-muted">Receipt sent to</dt>
              <dd className="min-w-0 break-words text-right font-semibold text-ink">{s.email}</dd>
            </div>
          )}
        </dl>
        <p className="mt-2 whitespace-pre-line text-[14px] text-ink-muted">
          <span className="font-semibold text-ink">Refunds, handled by {s.churchName}:</span> {s.refundTerms}
        </p>
      </Card>
      {!s.email && (
        <Field label="Email for your receipt">
          <input className={inputClass} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      )}
      <ErrorText>{error}</ErrorText>
      <Button type="submit" disabled={busy || (!s.email && !email.trim())}>
        {busy ? "Opening Paystack…" : `Pay ${naira(s.amountKobo!)}`}
      </Button>
      <p className="mt-3 text-[14px] text-ink-muted">You pay on Paystack's secure page by card, bank transfer or USSD.</p>
    </form>
  );
}

export default function Pending() {
  const { me, loading, reload } = useSession();
  const router = useRouter();
  const { busy, run } = useAction();
  const step = nextStep(me);
  const waiting = !loading && step === "/pending" && !!me?.membership && me.membership.churchStatus !== "suspended";
  const access = useApi<AccessStatusDto>(waiting ? "/access/status" : null);

  useEffect(() => {
    if (!loading && step !== "/pending") router.replace(step);
  }, [loading, step, router]);

  if (loading || step !== "/pending" || !me?.membership) return <Loading />;

  if (me.membership.churchStatus === "suspended") {
    return (
      <AuthScreen>
        <H1 sub="DaveUp has paused access for your organization. Your data is safe and nothing has been deleted.">Access paused</H1>
        <Card className="mb-6">
          <p className="text-[14px] text-ink-muted">Your organization</p>
          <p className="mt-1 text-[20px] font-extrabold text-ink">{me.membership.churchName}</p>
          <p className="text-[15px] text-ink-muted">{me.membership.churchCity}</p>
          <p className="mt-4 text-[15px] text-ink">Please speak with your organization administrator. They have been sent the details by email.</p>
        </Card>
        <Button variant="secondary" disabled={busy} onClick={() => run(reload)}>
          {busy ? "Checking…" : "Check again"}
        </Button>
        <Elsewhere me={me} />
      </AuthScreen>
    );
  }

  if (access.loading && !access.data) return <Loading />;
  if (access.data?.state === "due") {
    return (
      <AuthScreen>
        <H1 sub={`${me.membership.churchName} charges a fee to join. An administrator reviews your request once it is paid.`}>Pay to join</H1>
        <PayToJoin s={access.data} onChange={async () => Promise.all([access.reload(), reload()])} />
        <Elsewhere me={me} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen>
      <H1 sub="Your organization administrator needs to approve you before you can start.">Waiting for approval</H1>
      <Card className="mb-6">
        <p className="text-[14px] text-ink-muted">Request sent to</p>
        <p className="mt-1 text-[20px] font-extrabold text-ink">{me.membership.churchName}</p>
        <p className="text-[15px] text-ink-muted">{me.membership.churchCity}</p>
        {access.data?.state === "paid" && <p className="mt-3 text-[15px] font-semibold text-ok">Your payment is confirmed.</p>}
      </Card>
      <ErrorText>{access.error?.message}</ErrorText>
      <Button variant="secondary" disabled={busy} onClick={() => run(async () => void (await Promise.all([access.reload(), reload()])))}>
        {busy ? "Checking…" : "Check again"}
      </Button>
      <Elsewhere me={me} />
    </AuthScreen>
  );
}
