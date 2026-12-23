"use client";
// My purchases and receipts: what this person has paid, to any organization.
import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { naira, type AccessReceiptDto } from "@daveup/shared";
import { fmtDate } from "@/components/console/billing";
import { Card, ErrorText, H1, Loading, Pill, Screen, TopBar } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useSession } from "@/lib/session";

const ended = (r: AccessReceiptDto) => !!r.accessUntil && new Date(r.accessUntil) < new Date();

export default function Purchases() {
  const { me, loading } = useSession();
  const router = useRouter();
  const receipts = useApi<AccessReceiptDto[]>(me ? "/me/receipts" : null);
  useEffect(() => {
    if (!loading && !me) router.replace("/signin");
  }, [loading, me, router]);
  if (!me || (receipts.loading && !receipts.data)) return <Loading />;
  const member = me.membership?.status === "approved";

  return (
    <Screen nav={member} narrow>
      <TopBar back={true} title="Purchases and receipts" />
      <H1 sub="Payments go to the organization's own account. For questions or a refund, contact the organization.">Purchases and receipts</H1>
      <ErrorText>{receipts.error?.message}</ErrorText>
      {receipts.data?.length === 0 && (
        <Card>
          <p className="text-[15px] text-ink-muted">You have not paid for anything on DaveUp.</p>
        </Card>
      )}
      <div className="space-y-3">
        {receipts.data?.map((r) => (
          <Card key={r.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-words text-[16px] font-bold text-ink">{r.item}</p>
                <p className="text-[14px] text-ink-muted">{r.churchName}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-[16px] font-bold text-ink">{naira(r.amountKobo)}</p>
                <Pill tone={r.refundedAt || ended(r) ? "grey" : "green"}>{r.refundedAt ? "Refunded" : ended(r) ? "Ended" : "Paid"}</Pill>
              </div>
            </div>
            <p className="mt-3 break-words text-[13px] text-ink-muted">
              {fmtDate(r.paidAt)} · Reference {r.reference}
              {r.refundedAt ? ` · Refunded ${fmtDate(r.refundedAt)}` : r.accessUntil ? ` · Access ${ended(r) ? "ended" : "until"} ${fmtDate(r.accessUntil)}` : ""}
            </p>
            {r.itemId && (
              <Link href={r.kind === "course" ? `/resources/academy/${r.itemId}` : `/resources/library/${r.itemId}`} className="mt-3 inline-block text-[15px] font-semibold text-brand hover:underline">
                {r.refundedAt || ended(r) ? "See it again" : "Open"}
              </Link>
            )}
          </Card>
        ))}
      </div>
    </Screen>
  );
}
