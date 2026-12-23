"use client";
// Paystack sends people back here with ?reference=... after paying to join
// (or cancelling). We ask the API to confirm the payment with Paystack.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { naira, type AccessVerifyDto } from "@daveup/shared";
import { AuthScreen, Card, H1, LinkButton, Loading } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";

const CHECKS = 12; // about a minute of checking for slower methods like bank transfer

export default function PaidToJoin() {
  const { me, loading } = useSession();
  const router = useRouter();
  const signedIn = !!me;
  const [result, setResult] = useState<AccessVerifyDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!signedIn) {
      router.replace("/signin");
      return;
    }
    const q = new URLSearchParams(window.location.search);
    const reference = q.get("reference") || q.get("trxref");
    if (!reference) {
      setError("No payment reference was given.");
      return;
    }
    let live = true;
    let n = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const r = await api<AccessVerifyDto>("/access/verify", { method: "POST", body: { reference } });
        if (!live) return;
        setResult(r);
        if (r.status === "pending" && ++n < CHECKS) timer = setTimeout(check, 5_000);
      } catch (e) {
        if (live) setError(e instanceof ApiError ? e.message : "We could not check the payment. It will show as soon as Paystack confirms it.");
      }
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [loading, signedIn, router]);

  if (!result && !error) return <Loading />;
  const ok = result?.status === "success";
  const waiting = result?.status === "pending";
  return (
    <AuthScreen>
      <H1>{ok ? "Payment received" : waiting ? "Waiting for confirmation" : "Payment not completed"}</H1>
      <Card className="mb-6">
        {ok && <p className="mb-2 text-[24px] font-extrabold text-ok">{naira(result!.amountKobo)}</p>}
        <p className="text-[16px] text-ink">{error ?? result!.message}</p>
        {waiting && <p className="mt-2 text-[14px] text-ink-muted">This page checks again by itself. You can also leave it: the payment is recorded as soon as Paystack confirms it.</p>}
      </Card>
      <div className="space-y-3">
        <LinkButton href="/pending">{ok || waiting ? "Continue" : "Back to payment"}</LinkButton>
        {ok && <LinkButton href="/purchases" variant="secondary">See your receipts</LinkButton>}
      </div>
    </AuthScreen>
  );
}
