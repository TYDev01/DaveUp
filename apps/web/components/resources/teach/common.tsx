"use client";
import { useRef, useState, type ReactNode } from "react";
import { ACCESS_FEE_MAX_NAIRA, ACCESS_FEE_MIN_NAIRA, ACCESS_PERIODS, accessPeriodLabel, naira, type CourseDto, type CourseManageDto, type LibraryFileDto, type LibraryScope, type SaleDto, type SaleInput, type SellingDto } from "@daveup/shared";
import { uploadLibraryFile } from "@/components/library/kit";
import { ApiError, useApi } from "@/lib/api";
import { Area, Box, Btn, Input, Pending, Select, Sub, TextLink } from "../kit";

export const T = "/resources/teach";

/** Load the course (or its management view) behind a teaching screen. */
export function WithCourse({ id, title, back = `${T}/${id}`, children }: { id: string; title: string; back?: string; children: (c: CourseDto, set: (c: CourseDto) => void) => ReactNode }) {
  const res = useApi<CourseDto>(`/training/${id}`);
  if (!res.data) return <Sub back={back} title={title}><Pending error={res.error} retry={res.reload} /></Sub>;
  return <>{children(res.data, res.setData)}</>;
}
export function WithManage({ id, title, children }: { id: string; title: string; children: (m: CourseManageDto, reload: () => Promise<void>) => ReactNode }) {
  const res = useApi<CourseManageDto>(`/teach/courses/${id}`);
  if (!res.data) return <Sub back={`${T}/${id}`} title={title}><Pending error={res.error} retry={res.reload} /></Sub>;
  return <>{children(res.data, res.reload)}</>;
}

/** A button that uploads one file, in the design's outline style. */
export function FileBtn({ scope, file, set, accept, children }: { scope: LibraryScope; file: LibraryFileDto | null; set: (f: LibraryFileDto | null) => void; accept?: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [p, setP] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr("");
    setP(0);
    try {
      set(await uploadLibraryFile(f, scope, setP));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "The upload failed. Please try again.");
    } finally {
      setP(null);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept={accept} onChange={(e) => void pick(e.target.files?.[0])} />
      <Btn kind="line" disabled={p !== null} onClick={() => input.current?.click()}>
        {p !== null ? `Uploading… ${Math.round(p * 100)}%` : file ? <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{file.name}</span> : children}
      </Btn>
      {file && <button type="button" className="rs-link" onClick={() => set(null)}>Remove file</button>}
      {err && <div role="alert" className="rs-msg bad">{err}</div>}
    </>
  );
}

/** A main button that says what is still needed while it cannot be used. */
export function Save({ ready, busy, need, onClick, children }: { ready: boolean; busy: boolean; need: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="rs-btn" style={{ flexDirection: "column", padding: "8px 12px" }} disabled={!ready || busy} onClick={onClick}>
      {children}
      {!ready && <span style={{ fontSize: 12, fontWeight: 600 }}>{need}</span>}
    </button>
  );
}

export const localIso = (day: string, time: string) => new Date(`${day}T${time}`).toISOString();
export const dayPart = (iso: string) => new Date(iso).toLocaleDateString("en-CA");
export const timePart = (iso: string) => new Date(iso).toTimeString().slice(0, 5);

// ---- Free or paid ----

/** The price fields' state, for a course or a Library item. */
export function useSale(sale: SaleDto | null) {
  const [paid, setPaid] = useState(!!sale);
  const [amount, setAmount] = useState(sale ? String(sale.amountKobo / 100) : "");
  const [months, setMonths] = useState(String(sale ? (sale.accessMonths ?? "") : 12));
  const [terms, setTerms] = useState(sale?.refundTerms ?? "");
  const n = Number(amount);
  const ok = Number.isInteger(n) && n >= ACCESS_FEE_MIN_NAIRA && n <= ACCESS_FEE_MAX_NAIRA && terms.trim().length >= 10;
  const value: SaleInput | null = paid ? { amountNaira: n, accessMonths: months ? (Number(months) as 6 | 12) : null, refundTerms: terms.trim() } : null;
  const changed = paid !== !!sale || (paid && !!sale && (n * 100 !== sale.amountKobo || value!.accessMonths !== sale.accessMonths || value!.refundTerms !== sale.refundTerms));
  return { had: !!sale, paid, setPaid, amount, setAmount, months, setMonths, terms, setTerms, value, changed, ready: !paid || ok, need: "A paid item needs a price and refund terms." };
}

const WHY: Record<NonNullable<SellingDto["reason"]>, string> = {
  plan: "Pro and Network organizations can charge. You can still publish this free.",
  verify: "DaveUp needs to verify your organization before it can charge. You can still publish this free.",
  payout: "Your organization needs a payout account before it can charge. You can still publish this free.",
  payments: "Online payment is still being set up on DaveUp. You can still publish this free.",
};

export function SaleFields({ s, label }: { s: ReturnType<typeof useSale>; label: string }) {
  const res = useApi<SellingDto>("/teach/selling");
  const d = res.data;
  const cannot = d && !d.ok ? d.reason : null;
  return (
    <>
      <Select label={label} value={s.paid ? "paid" : "free"} disabled={!d || (!!cannot && !s.paid)} options={[["free", "Free"], ["paid", "Paid"]]} onChange={(e) => s.setPaid(e.target.value === "paid")} />
      {cannot && (
        <Box>
          <div>{s.had ? "New people cannot buy this right now. People who bought it keep it." : WHY[cannot]}</div>
          {d!.admin && cannot === "payout" && <TextLink href="/admin/access">Add a payout account</TextLink>}
          {d!.admin && cannot === "plan" && <TextLink href="/admin/billing">See plans</TextLink>}
          {!d!.admin && <div className="rs-mut">Ask an administrator about this.</div>}
        </Box>
      )}
      {s.paid && (
        <>
          <div className="rs-g2">
            <Input label="Price in Naira" inputMode="numeric" autoComplete="off" value={s.amount} onChange={(e) => s.setAmount(e.target.value.replace(/\D/g, "").slice(0, 7))} />
            <Select label="Access period" value={s.months} options={ACCESS_PERIODS.map((m): [string, string] => [String(m ?? ""), accessPeriodLabel(m)])} onChange={(e) => s.setMonths(e.target.value)} />
          </div>
          <Area label="Refund terms" rows={2} maxLength={600} placeholder="When you give refunds, and how to ask" value={s.terms} onChange={(e) => s.setTerms(e.target.value)} />
          <div className="rs-sm">
            {naira(ACCESS_FEE_MIN_NAIRA * 100)} to {naira(ACCESS_FEE_MAX_NAIRA * 100)}. The money goes straight to your organization's bank account.{d ? (d.platformPercent > 0 ? ` DaveUp keeps ${d.platformPercent}%.` : " DaveUp takes no fee.") : ""} Paystack's own charge comes out of your part. Changes apply to new buyers only.
          </div>
        </>
      )}
    </>
  );
}
