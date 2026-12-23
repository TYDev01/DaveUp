"use client";
// Paystack sends people back with ?reference=... after paying an organization
// (or cancelling). We ask the API to confirm the payment with Paystack.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { naira, type AccessVerifyDto } from "@daveup/shared";
import { AuthScreen, Card, H1, LinkButton, Loading } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";

const CHECKS = 12; // about a minute of checking for slower methods like bank transfer

/** `home`: where to go when we do not know what the payment was for. */
export function PaymentReturn({ home }: { home: string }) {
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
  const join = result ? result.kind === "join" : home === "/pending";
  const item = result?.itemId ? (result.kind === "course" ? `/resources/academy/${result.itemId}` : `/resources/library/${result.itemId}`) : null;
  const next = join ? "/pending" : (item ?? home);
  return (
    <AuthScreen>
      <H1>{ok ? "Payment received" : waiting ? "Confirming your payment" : "Payment not completed"}</H1>
      <Card className="mb-6">
        {ok && <p className="mb-2 text-[24px] font-extrabold text-ok">{naira(result!.amountKobo)}</p>}
        <p className="text-[16px] text-ink">{error ?? result!.message}</p>
        {waiting && <p className="mt-2 text-[14px] text-ink-muted">Do not pay again. This page checks by itself. You can also leave it: the payment is recorded as soon as Paystack confirms it.</p>}
        {result && !ok && !waiting && <p className="mt-2 text-[14px] text-ink-muted">If money left your account, do not pay again yet. Contact {result.churchName} with your bank reference.</p>}
      </Card>
      <div className="space-y-3">
        <LinkButton href={next}>{ok || waiting ? (join ? "Continue" : result?.kind === "course" ? "Open the course" : item ? "Open it" : "Continue") : join ? "Back to payment" : "Go back"}</LinkButton>
        {ok && (
          <LinkButton href="/purchases" variant="secondary">
            See your receipts
          </LinkButton>
        )}
      </div>
    </AuthScreen>
  );
}
