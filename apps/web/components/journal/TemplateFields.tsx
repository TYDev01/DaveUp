"use client";
// The parts of an entry its type asks for (JOURNAL_TEMPLATES): questions,
// lyrics and agenda, options to weigh, sessions, small steps, a prayer's
// status, a photo and a voice note. All of it lives in the entry's details.
import { useEffect, useRef, useState } from "react";
import type { JournalDetails, JournalMilestone, JournalSession, JournalTemplate, TemplateField } from "@daveup/shared";
import { ErrorText, Sheet } from "@/components/ui";
import { Check, GlassField, Svg, bareInput, paths } from "@/components/glass";
import { uploadJournalFile } from "@/components/together/kit";
import { useAction } from "@/lib/api";
import { PRAYER_LABEL } from "@/components/together/Answers";
import { NotesArea } from "./formParts";
import { todayIso } from "./format";

type P = { d: JournalDetails; set: (p: Partial<JournalDetails>) => void };
const seg = (on: boolean) => `min-h-[44px] min-w-0 flex-1 rounded-xl px-1 text-[13px] font-semibold ${on ? "bg-brand text-on-brand" : "text-ink-muted hover:text-ink"}`;
const add = "min-h-[44px] w-full rounded-2xl border border-dashed border-[var(--glass-line)] text-[14px] font-semibold text-accent hover:bg-[var(--glass-fill-hover)]";
const soft = "w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink [field-sizing:content] placeholder:text-ink-faint focus:outline-none";
const Label = ({ children }: { children: React.ReactNode }) => <p className="mb-2 text-[12px] font-semibold text-ink-muted">{children}</p>;

export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T | undefined; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="py-1">
      <Label>{label}</Label>
      <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
        {options.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={seg(value === v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The questions before or after the main words. Two short dates sit side by side. */
export function Questions({ fields, d, set }: P & { fields: TemplateField[] }) {
  const put = (k: string, v: string) => set({ fields: { ...d.fields, [k]: v } });
  return (
    <>
      {fields.map((f) => {
        const v = d.fields?.[f.key] ?? "";
        const id = `t-${f.key}`;
        if (f.type === "choice") return <Choice key={f.key} label={f.label} value={v || undefined} options={f.options!.map((o) => [o, o] as const)} onChange={(x) => put(f.key, x === v ? "" : x)} />;
        return (
          <GlassField key={f.key} label={f.label} htmlFor={id}>
            {f.type === "text" ? (
              <textarea id={id} rows={2} maxLength={4000} className={soft} placeholder={f.placeholder} value={v} onChange={(e) => put(f.key, e.target.value)} />
            ) : (
              <input id={id} type={f.type === "date" ? "date" : "text"} maxLength={300} className={bareInput} placeholder={f.placeholder} value={v} onChange={(e) => put(f.key, e.target.value)} />
            )}
          </GlassField>
        );
      })}
    </>
  );
}

export function PrayerStatus({ d, set }: P) {
  return <Choice label="Status" value={d.prayer ?? "praying"} options={(["praying", "waiting", "answered"] as const).map((p) => [p, PRAYER_LABEL[p]] as const)} onChange={(prayer) => set({ prayer, answeredOn: prayer === "answered" ? (d.answeredOn ?? todayIso()) : undefined })} />;
}

export function Blocks({ t, d, set }: P & { t: NonNullable<JournalTemplate["blocks"]> }) {
  const list = d.blocks ?? t.start.map((label) => ({ label, text: "" }));
  const put = (i: number, p: Partial<(typeof list)[number]>) => set({ blocks: list.map((b, j) => (j === i ? { ...b, ...p } : b)) });
  return (
    <>
      {list.map((b, i) => (
        <div key={i} className="glass-card rounded-2xl p-3.5">
          <div className="flex items-center gap-2">
            <input aria-label={`Name of ${t.label.toLowerCase()} ${i + 1}`} maxLength={80} className={`${bareInput} !text-[13px] !font-bold text-accent`} placeholder={`${t.label} ${i + 1}`} value={b.label} onChange={(e) => put(i, { label: e.target.value })} />
            <Remove label={b.label || `${t.label} ${i + 1}`} onClick={() => set({ blocks: list.filter((_, j) => j !== i) })} />
          </div>
          <textarea aria-label={b.label || `${t.label} ${i + 1}`} rows={2} maxLength={6000} className={soft} placeholder={t.placeholder} value={b.text} onChange={(e) => put(i, { text: e.target.value })} />
        </div>
      ))}
      {list.length < 30 && <button type="button" className={add} onClick={() => set({ blocks: [...list, { label: `${t.label} ${list.length + 1}`, text: "" }] })}>{t.add}</button>}
    </>
  );
}
const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" aria-label={`Remove ${label}`} onClick={onClick} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-faint hover:text-ink">
    <Svg size={14}>{paths.close}</Svg>
  </button>
);

/** Strategy: the options side by side, with what each gives and risks. */
export function Options({ d, set }: P) {
  const none = { name: "", benefit: "", risk: "" };
  const list = d.options?.length ? d.options : [none, none];
  const put = (i: number, p: Partial<typeof none>) => set({ options: list.map((o, j) => (j === i ? { ...o, ...p } : o)) });
  return (
    <>
      {list.map((o, i) => {
        const n = `Option ${String.fromCharCode(65 + i)}`;
        return (
          <div key={i} className="glass-card space-y-2 rounded-2xl p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-extrabold uppercase tracking-[0.1em] text-accent">{n}</p>
              {list.length > 2 && <Remove label={n} onClick={() => set({ options: list.filter((_, j) => j !== i) })} />}
            </div>
            {(["name", "benefit", "risk"] as const).map((k) => (
              <label key={k} className="block text-[12px] font-semibold text-ink-muted">
                {{ name: "Option name", benefit: "Benefit", risk: "Risk" }[k]}
                <input className={bareInput} maxLength={k === "name" ? 120 : 500} placeholder={{ name: "Add option", benefit: "Add benefit", risk: "Add risk" }[k]} value={o[k]} onChange={(e) => put(i, { [k]: e.target.value })} />
              </label>
            ))}
          </div>
        );
      })}
      {list.length < 8 && <button type="button" className={add} onClick={() => set({ options: [...list, none] })}>+ Add option</button>}
    </>
  );
}

/** An idea's small tests, ticked off as they happen. */
export function Steps({ d, set }: P) {
  const [text, setText] = useState("");
  const list = d.steps ?? [];
  const put = (steps: JournalMilestone[]) => set({ steps });
  const more = () => { if (text.trim()) { put([...list, { id: crypto.randomUUID(), title: text.trim() }]); setText(""); } };
  return (
    <div className="glass-card rounded-2xl p-3.5">
      <Label>First small test</Label>
      {list.map((s) => (
        <div key={s.id} className="flex items-center gap-3">
          <Check checked={!!s.doneOn} label={`${s.doneOn ? "Mark not done" : "Mark done"}: ${s.title}`} onChange={(v) => put(list.map((x) => (x.id === s.id ? { ...x, doneOn: v ? todayIso() : undefined } : x)))} />
          <span className={`flex-1 text-[14.5px] ${s.doneOn ? "text-ink-faint line-through" : "text-ink"}`}>{s.title}</span>
          <Remove label={s.title} onClick={() => put(list.filter((x) => x.id !== s.id))} />
        </div>
      ))}
      <div className="flex gap-2">
        <input aria-label="Test step" className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--glass-line)] bg-transparent px-3 text-[14px] text-ink placeholder:text-ink-faint" placeholder="Add a test step" maxLength={120} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), more())} />
        <button type="button" disabled={!text.trim()} onClick={more} className="min-h-[44px] rounded-xl px-3 text-[13.5px] font-bold text-accent disabled:opacity-40">Add</button>
      </div>
    </div>
  );
}

/** A conference or seminar: one set of notes for each session. */
export function Sessions({ d, set }: P) {
  const list = d.sessions ?? [];
  const [open, setOpen] = useState<JournalSession | null>(null);
  const put = (s: JournalSession) => set({ sessions: list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s] });
  const field = (k: "title" | "speaker", label: string) => (
    <GlassField label={label} htmlFor={`se-${k}`}>
      <input id={`se-${k}`} className={bareInput} maxLength={120} value={open?.[k] ?? ""} onChange={(e) => setOpen({ ...open!, [k]: e.target.value })} />
    </GlassField>
  );
  return (
    <div className="space-y-2.5">
      <Label>Sessions</Label>
      {list.map((s, i) => (
        <button key={s.id} type="button" onClick={() => setOpen(s)} className="glass-card glass-hover flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl p-3.5 text-left">
          <span className="min-w-0">
            <span className="block text-[14.5px] font-semibold text-ink">Session {i + 1}: {s.title}</span>
            <span className="block text-[12.5px] text-ink-muted">{[s.speaker, s.on && new Date(`${s.on}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }), s.at].filter(Boolean).join(" · ") || "Add notes"}</span>
          </span>
          <Svg size={15}>{paths.chevron}</Svg>
        </button>
      ))}
      {list.length < 40 && <button type="button" className={add} onClick={() => setOpen({ id: crypto.randomUUID(), title: "", on: list.at(-1)?.on ?? (d.fields?.date || undefined) })}>+ Add session</button>}
      {open && (
        <Sheet title="Session notes" onClose={() => setOpen(null)}>
          <div className="space-y-2.5">
            {field("title", "Session title")}
            {field("speaker", "Speaker")}
            <div className="grid grid-cols-2 gap-2.5">
              <GlassField label="Date" htmlFor="se-on"><input id="se-on" type="date" className={bareInput} value={open.on ?? ""} onChange={(e) => setOpen({ ...open, on: e.target.value || undefined })} /></GlassField>
              <GlassField label="Start time" htmlFor="se-at"><input id="se-at" type="time" className={bareInput} value={open.at ?? ""} onChange={(e) => setOpen({ ...open, at: e.target.value || undefined })} /></GlassField>
            </div>
            <NotesArea id="se-notes" label="Notes" rows={5} maxLength={8000} placeholder="Capture the key points." value={open.notes ?? ""} onChange={(notes) => setOpen({ ...open, notes })} />
            <GlassField label="Key takeaway" htmlFor="se-take"><input id="se-take" className={bareInput} maxLength={500} value={open.takeaway ?? ""} onChange={(e) => setOpen({ ...open, takeaway: e.target.value })} /></GlassField>
            <button type="button" disabled={!open.title.trim()} onClick={() => (put(open), setOpen(null))} className="min-h-[50px] w-full rounded-2xl bg-brand text-[15px] font-bold text-on-brand disabled:opacity-40">Done</button>
            {list.some((s) => s.id === open.id) && <button type="button" onClick={() => (set({ sessions: list.filter((s) => s.id !== open.id) }), setOpen(null))} className="min-h-[44px] w-full text-[14px] font-semibold text-danger">Remove session</button>}
            <p className="text-[12.5px] text-ink-muted">Saved with the entry. After saving it, you can add materials to each session.</p>
          </div>
        </Sheet>
      )}
    </div>
  );
}

const fileUrl = (id: string) => `/api/journal-files/${id}/download?inline=1`;
export function Photo({ d, set, label }: P & { label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();
  return (
    <div>
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run(async () => set({ photoId: (await uploadJournalFile(f, undefined, true)).id })); }} />
      {d.photoId && <img src={fileUrl(d.photoId)} alt="Attached to this entry" className="mb-2 max-h-[320px] w-full rounded-2xl object-cover" />}
      <button type="button" disabled={busy} className={add} onClick={() => input.current?.click()}>{busy ? "Uploading…" : d.photoId ? "Change photo" : label}</button>
      {d.photoId && <button type="button" className="min-h-[44px] w-full text-[13.5px] font-semibold text-ink-muted" onClick={() => set({ photoId: undefined })}>Remove photo</button>}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Record up to ten minutes with the microphone, then keep it with the entry. */
const MAX_SECONDS = 600;
export function Voice({ d, set, label = "Voice memo", hint = "Record a melody or a thought" }: P & { label?: string; hint?: string }) {
  const [secs, setSecs] = useState<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const keep = useRef(true);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (secs === null) return;
    if (secs >= MAX_SECONDS) return rec.current?.stop();
    const t = setTimeout(() => setSecs(secs + 1), 1000);
    return () => clearTimeout(t);
  }, [secs]);
  // Leaving the page stops the microphone and keeps nothing.
  useEffect(() => () => { keep.current = false; if (rec.current?.state === "recording") rec.current.stop(); }, []);
  const start = () => run(async () => {
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") throw new Error("This browser cannot record. Add an audio file under Materials instead.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => { throw new Error("Allow the microphone in your browser settings to record."); });
    const r = new MediaRecorder(stream);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => void (e.data.size && parts.push(e.data));
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setSecs(null);
      if (!keep.current || !parts.length) return;
      const mime = (r.mimeType || "audio/webm").split(";")[0]!;
      const file = new File(parts, `Voice ${new Date().toLocaleDateString("en-CA")}.${mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm"}`, { type: mime });
      void run(async () => set({ voiceId: (await uploadJournalFile(file)).id }));
    };
    rec.current = r;
    keep.current = true;
    r.start(1000);
    setSecs(0);
  });
  const clock = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  return (
    <div className="glass-card rounded-2xl p-3.5">
      <div className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-[14.5px] font-semibold text-ink">{label}</span>
          <span className="block text-[12.5px] text-ink-muted" role="status">{secs !== null ? `Recording ${clock(secs)}` : busy ? "Saving the recording…" : d.voiceId ? "Saved with this entry" : hint}</span>
        </span>
        {secs !== null ? (
          <button type="button" onClick={() => rec.current?.stop()} className="min-h-[44px] rounded-full bg-danger px-5 text-[14px] font-bold text-on-brand motion-safe:animate-pulse">Stop</button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void start()} className="min-h-[44px] rounded-full bg-brand px-5 text-[14px] font-bold text-on-brand disabled:opacity-50">{d.voiceId ? "Record again" : "Record"}</button>
        )}
      </div>
      {d.voiceId && secs === null && (
        <div className="mt-3 flex items-center gap-2">
          <audio controls preload="metadata" className="h-11 min-w-0 flex-1" src={fileUrl(d.voiceId)} />
          <Remove label="voice note" onClick={() => set({ voiceId: undefined })} />
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Only what was answered, so an empty template leaves nothing behind. */
export function tidy(d: JournalDetails): JournalDetails {
  const some = <T,>(xs: T[] | undefined) => (xs?.length ? xs : undefined);
  const fields = Object.fromEntries(Object.entries(d.fields ?? {}).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  return {
    ...d,
    fields: Object.keys(fields).length ? fields : undefined,
    blocks: some(d.blocks?.filter((b) => b.text.trim() || (b.label.trim() && !/^(Verse 1|Chorus|Section \d+|Agenda item \d+)$/.test(b.label)))),
    options: some(d.options?.filter((o) => o.name.trim() || o.benefit.trim() || o.risk.trim())),
    steps: some(d.steps),
    sessions: some(d.sessions),
  };
}
