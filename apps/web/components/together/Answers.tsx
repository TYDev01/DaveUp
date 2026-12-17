"use client";
// What an entry answered besides its main words, in the order its template
// asks: the design's "View" screen for each kind of entry.
import { templateOf, type JournalDetails, type JournalKind } from "@daveup/shared";
import { Box, dayOf } from "../resources/kit";
import { RichText } from "../journal/formParts";

export const PRAYER_LABEL = { praying: "Praying", waiting: "Waiting", answered: "Answered" } as const;
const Part = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <div className="rs-sm" style={{ fontWeight: 700 }}>{label}</div>
    <div className="jr-pre">{children}</div>
  </div>
);

export function Answers({ kind, details: d, body, status = true }: { kind: JournalKind; details: JournalDetails; body: string; /** Show where a prayer stands; off where the page has its own control. */ status?: boolean }) {
  const t = templateOf(kind, d);
  const told = kind === "prayer" ? [{ key: "testimony", label: "Testimony", type: "text" as const }] : [];
  const said = [...(t?.before ?? []), ...(t?.after ?? []), ...told].map((f) => ({ ...f, value: d.fields?.[f.key] ?? "" })).filter((f) => f.value && f.value !== body);
  const photo = d.photoId ? <img className="jr-photo" src={`/api/journal-files/${d.photoId}/download?inline=1`} alt="" /> : null;
  const none = !said.length && !photo && !d.voiceId && !(status && d.prayer) && !d.steps?.length && !d.blocks?.length && !d.options?.length && !d.sessions?.length;
  if (none) return null;
  return (
    <div className="rs" style={{ animation: "none" }}>
      {photo}
      {(said.length > 0 || (status && d.prayer)) && (
        <Box>
          {status && d.prayer && <Part label="Status">{PRAYER_LABEL[d.prayer]}{d.answeredOn ? ` · ${dayOf(d.answeredOn)}` : ""}</Part>}
          {said.map((f) => <Part key={f.key} label={f.label.replace(" (optional)", "")}>{f.type === "date" ? dayOf(f.value) : <RichText text={f.value} />}</Part>)}
        </Box>
      )}
      {d.blocks?.map((b, i) => <Box key={i}><Part label={b.label || "Section"}>{b.text}</Part></Box>)}
      {d.voiceId && <Box><b>Voice memo</b><audio controls preload="none" src={`/api/journal-files/${d.voiceId}/download?inline=1`} /></Box>}
      {d.options?.map((o, i) => (
        <Box key={i}>
          <div className="rs-eye ac">Option {String.fromCharCode(65 + i)}</div>
          <b style={{ fontSize: 15 }}>{o.name || "Unnamed"}</b>
          {o.benefit && <Part label="Benefit">{o.benefit}</Part>}
          {o.risk && <Part label="Risk">{o.risk}</Part>}
        </Box>
      ))}
      {status && !!d.steps?.length && <Box><b>Small steps</b>{d.steps.map((s) => <div key={s.id} className="rs-mut">{s.doneOn ? "☑" : "☐"} {s.title}</div>)}</Box>}
      {d.sessions?.map((s, i) => (
        <Box key={s.id}>
          <div className="rs-eye ac">Session {i + 1}</div>
          <b style={{ fontSize: 15 }}>{s.title}</b>
          <div className="rs-sm">{[s.speaker, s.on && dayOf(s.on), s.at].filter(Boolean).join(" · ")}</div>
          {s.notes && <div className="jr-pre"><RichText text={s.notes} /></div>}
          {s.takeaway && <Part label="Key takeaway">{s.takeaway}</Part>}
        </Box>
      ))}
    </div>
  );
}
