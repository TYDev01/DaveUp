"use client";
// Buying a course or a Library item: the price, who is paid, and the button
// that opens Paystack's page.
import { useState } from "react";
import { naira, type AccessPayDto, type SaleDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Box, Btn, Input, TextLink, useMsg } from "./kit";

/** The tag on a row: the price, or that they have it. Null: free. */
export const saleTag = (s: SaleDto | null, canEdit: boolean): string | null => (!s ? null : s.access === "active" ? "Bought" : s.access === "ended" && !canEdit ? "Ended" : naira(s.amountKobo));

export function SaleLines({ sale, org }: { sale: SaleDto; org: string }) {
  return (
    <Box>
      <div style={{ fontSize: 24, fontWeight: 800 }}>{naira(sale.amountKobo)}</div>
      <div>One payment. {sale.accessMonths ? `Access for ${sale.accessMonths} months.` : "No end date."}</div>
      <div className="rs-mut">Paid to {org}, who handle refunds.</div>
      <div className="rs-mut" style={{ whiteSpace: "pre-wrap" }}>{sale.refundTerms}</div>
    </Box>
  );
}

export function Buy({ kind, id, sale, intakeId = null, label, blocked = null, onPaid }: { kind: "course" | "resource"; id: string; sale: SaleDto; intakeId?: string | null; label: string; blocked?: string | null; onPaid?: () => void }) {
  const { me } = useSession();
  const m = useMsg();
  const [email, setEmail] = useState("");
  const known = me?.person.email;
  const buy = () =>
    m.run(async () => {
      const r = await api<AccessPayDto>("/purchases", { method: "POST", body: { kind, id, intakeId, amountKobo: sale.amountKobo, ...(known ? {} : { email: email.trim() }) } });
      if (r.mode === "pay" && r.authorizationUrl) {
        window.location.assign(r.authorizationUrl);
        await new Promise(() => {}); // stay busy while the browser leaves
      }
      // An earlier payment has just been confirmed.
      if (onPaid) onPaid();
      else window.location.reload();
    });
  if (!sale.onSale) return <Box>This is not on sale right now. Ask your organization about it.</Box>;
  return (
    <>
      {known ? <div className="rs-sm">Receipt sent to {known}</div> : <Input label="Email for your receipt" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      {m.view}
      <Btn disabled={m.busy || !!blocked || (!known && !email.trim())} onClick={() => void buy()}>{blocked ?? (m.busy ? "Opening Paystack…" : `${label} · ${naira(sale.amountKobo)}`)}</Btn>
      <div className="rs-sm">You pay on Paystack's secure page by card, bank transfer or USSD. It opens here only after the payment is confirmed.</div>
      {sale.access === "ended" && <TextLink href="/purchases">My purchases</TextLink>}
    </>
  );
}
