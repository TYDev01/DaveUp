"use client";
// Certificates: mine, the printed sheet, and the public check.
import { useEffect, useState } from "react";
import { CERT_ACCENTS, type CertConfig, type CertificateCheckDto, type CertificateDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { certificatePdf } from "@/lib/certificatePdf";
import { Box, Btn, Input, Pending, Row, Sub, copyText, dayOf, plural, shareOrCopy, useMsg } from "./kit";

export type SheetData = Pick<CertificateDto, "personName" | "courseTitle" | "issuer" | "completedOn" | "steps" | "code">;
export const checkUrl = (code: string) => `${window.location.origin}/certificate/${code}`;

/** The certificate as it prints: A4 landscape, in the chosen design. */
export function Sheet({ d, c }: { d: CertConfig; c: SheetData }) {
  const left = d.layout === "minimal";
  const edge = d.layout === "classic" ? `3px double ${d.accent}` : d.layout === "modern" ? "1px solid #D1D5DB" : "0";
  return (
    <div className="rs-paper">
      <div
        style={{
          border: edge,
          borderTop: d.layout === "modern" ? `8px solid ${d.accent}` : edge,
          alignItems: left ? "flex-start" : "center",
          textAlign: left ? "left" : "center",
          fontFamily: d.layout === "classic" ? "Georgia, serif" : undefined,
        }}
      >
        <div style={{ fontWeight: 800, letterSpacing: 1, color: d.accent, textTransform: "uppercase" }}>{c.issuer}</div>
        <div style={{ fontSize: 14, fontWeight: 800, color: d.accent }}>{d.heading}</div>
        <div style={{ fontSize: 19, fontWeight: 800 }}>{c.personName}</div>
        <div>{d.line} {c.courseTitle}</div>
        {d.showDate && <div>{dayOf(c.completedOn)}</div>}
        {d.showSteps && <div>{plural(c.steps, "step")}</div>}
        {d.signers.length > 0 && <div style={{ borderTop: "1px solid #6B7280", paddingTop: 2, marginTop: 4 }}>{d.signers.map((s) => `${s.name}, ${s.title}`).join("  ·  ")}</div>}
        <div style={{ color: "#374151" }}>Check: daveup.app/certificate · Code {c.code}</div>
      </div>
    </div>
  );
}
export const ACCENTS = Object.entries(CERT_ACCENTS) as [string, CertConfig["accent"]][];

export function MyCertificate({ code }: { code: string }) {
  const list = useApi<CertificateDto[]>("/certificates");
  const m = useMsg();
  const c = list.data?.find((x) => x.code === code);
  const back = "/resources/academy/certificates";
  if (!c)
    return (
      <Sub back={back} title="Certificate">
        {list.data ? <Box>This certificate is not on your account. It may have been replaced by a corrected one.</Box> : <Pending error={list.error} retry={list.reload} />}
      </Sub>
    );
  return (
    <Sub back={back} eyebrow={c.courseTitle} title="Certificate">
      <div className="rs-cert">
        <div className="rs-eye ac">{c.issuer}</div>
        <div className="rs-mut">{c.design.heading}</div>
        <div style={{ fontSize: 26, lineHeight: 1.45, fontWeight: 800 }}>{c.personName}</div>
        <div style={{ fontSize: 15, lineHeight: 1.45 }}>{c.design.line} {c.courseTitle}</div>
        <div className="rs-mut">{dayOf(c.completedOn)}</div>
        <div style={{ borderTop: "1px solid var(--rln)", marginTop: 8, paddingTop: 10 }}>
          {c.design.signers.length > 0 && <div className="rs-sm">Signed by {c.design.signers.map((s) => `${s.name}, ${s.title}`).join(" and ")}</div>}
          <div className="rs-sm">Code: {c.code}</div>
        </div>
      </div>
      {c.revoked && (
        <Box>
          <div style={{ fontWeight: 800, color: "var(--er)" }}>No longer valid</div>
          <div className="rs-mut">{c.issuer} withdrew this certificate. Speak with them if you have questions.</div>
        </Box>
      )}
      {m.view}
      {!c.revoked && (
        <>
          <Btn disabled={m.busy} onClick={() => void m.run(async () => (await certificatePdf(c.design, c, checkUrl(c.code)), "PDF downloaded."))}>Download PDF</Btn>
          <div className="rs-g2">
            <Btn kind="line" onClick={() => void shareOrCopy({ title: "My certificate", url: checkUrl(c.code) }, checkUrl(c.code), "This device has no share menu, so the link was copied.").then((t) => m.say(t))}>Share</Btn>
            <Btn kind="line" onClick={() => void copyText(checkUrl(c.code)).then((ok) => m.say(ok ? "Verification link copied." : `Copying is blocked here. The link is ${checkUrl(c.code)}`, !ok))}>Copy link</Btn>
          </div>
          <div className="rs-sm">Anyone with the link or code can check your name, course, organization, date and certificate status.</div>
        </>
      )}
    </Sub>
  );
}

export function MyCertificates() {
  const list = useApi<CertificateDto[]>("/certificates");
  if (!list.data) return <Pending error={list.error} retry={list.reload} />;
  return (
    <>
      {list.data.map((c) => (
        <Row key={c.id} icon="award" title={c.courseTitle} sub={`${c.issuer} · ${dayOf(c.completedOn)}`} tag={c.revoked ? "Not valid" : "Valid"} tone={c.revoked ? "er" : "ok"} href={`/resources/certificates/${c.code}`} />
      ))}
      <div className="rs-mut">Finish a course to earn its certificate. Courses show whether one is offered.</div>
    </>
  );
}

/** The public page: no sign-in needed. */
export function CheckCertificate({ initial }: { initial: string }) {
  const [code, setCode] = useState(initial);
  const [seen, setSeen] = useState<CertificateCheckDto | null>(null);
  const m = useMsg();
  const check = (c: string) => m.run(async () => setSeen(await api<CertificateCheckDto>(`/certificates/check/${encodeURIComponent(c.trim())}`)));
  useEffect(() => {
    if (initial) void check(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the code in the link
  }, []);
  const c = seen?.certificate;
  return (
    <div className="rs">
      <div className="rs-head">
        <div>
          <small>daveup.app · No sign-in needed</small>
          <h1>Check a certificate</h1>
        </div>
      </div>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) void check(code);
        }}
      >
        <Input label="Certificate code" value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" onChange={(e) => setCode(e.target.value)} />
        <Btn type="submit" disabled={m.busy || !code.trim()}>Check</Btn>
      </form>
      <div aria-live="polite">
        {c ? (
          <Box>
            <div style={{ fontSize: 18, fontWeight: 800, color: "var(--ok)" }}>Valid certificate</div>
            <div>Name: {c.personName}</div>
            <div>Course: {c.courseTitle}</div>
            <div>Issued by: {c.issuer}</div>
            <div>Completed: {dayOf(c.completedOn)}</div>
          </Box>
        ) : seen?.revoked ? (
          <Box>
            <div style={{ fontSize: 18, fontWeight: 800, color: "var(--er)" }}>Revoked certificate</div>
            <div>This certificate is no longer valid. Contact the organization that issued it.</div>
          </Box>
        ) : seen ? (
          <Box>
            <div style={{ fontSize: 18, fontWeight: 800 }}>No certificate found</div>
            <div>Check the code and try again.</div>
          </Box>
        ) : null}
      </div>
      {m.view}
      <div className="rs-sm">This page shows nothing else about the person.</div>
    </div>
  );
}
