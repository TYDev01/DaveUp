"use client";
// Pieces shared by the journal editors.
import { Fragment, useRef, type ReactNode } from "react";
import type { JournalListDto } from "@daveup/shared";
import { GlassField, bareInput } from "@/components/glass";

/** Faith / Impact: what the entry is about. */
export function AboutChips({ faith, impact, onFaith, onImpact }: { faith: boolean; impact: boolean; onFaith: (v: boolean) => void; onImpact: (v: boolean) => void }) {
  const chip = (on: boolean) => `min-h-[40px] rounded-full px-4 text-[14px] font-semibold transition-colors ${on ? "bg-brand text-on-brand" : "glass-pill text-ink-muted"}`;
  return (
    <div>
      <p className="mb-2 text-[12px] font-semibold text-ink-muted">This is about</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={faith} onClick={() => onFaith(!faith)} className={chip(faith)}>
          Faith
        </button>
        <button type="button" aria-pressed={impact} onClick={() => onImpact(!impact)} className={chip(impact)}>
          Impact
        </button>
      </div>
    </div>
  );
}

/** Private, or shared with one of my disciplers. */
export function WhoCanSee({ targets, value, onChange }: { targets: JournalListDto["shareTargets"]; value: string | null; onChange: (v: string | null) => void }) {
  const opt = (on: boolean) => `min-h-[40px] flex-1 truncate rounded-xl px-2 text-[13px] transition-all ${on ? "bg-brand font-bold text-on-brand" : "font-semibold text-ink-muted hover:text-ink"}`;
  return (
    <div>
      <p className="mb-2 text-[12px] font-semibold text-ink-muted">Who can see this?</p>
      <div role="radiogroup" aria-label="Who can see this" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
        <button type="button" role="radio" aria-checked={value === null} onClick={() => onChange(null)} className={opt(value === null)}>
          Only me
        </button>
        {targets.map((t) => (
          <button key={t.relationshipId} type="button" role="radio" aria-checked={value === t.relationshipId} onClick={() => onChange(t.relationshipId)} className={opt(value === t.relationshipId)}>
            Share with {t.disciplerName.split(" ")[0]}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-ink-muted">
        {targets.length ? "Private by default. You can share or stop sharing later." : "Private. Once you walk with a discipler you can share an entry with them."}
      </p>
    </div>
  );
}

/** A due day and an optional time. */
export function DueFields({ on, at, onOn, onAt, label = "Due" }: { on: string; at: string; onOn: (v: string) => void; onAt: (v: string) => void; label?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2.5">
      <GlassField label={label} htmlFor="due-on">
        <input id="due-on" type="date" className={`${bareInput} [color-scheme:inherit]`} value={on} onChange={(e) => onOn(e.target.value)} />
      </GlassField>
      <GlassField label="Time (optional)" htmlFor="due-at">
        <input id="due-at" type="time" className={bareInput} value={at} onChange={(e) => onAt(e.target.value)} disabled={!on} />
      </GlassField>
    </div>
  );
}

/**
 * A textarea with a small B / I / • List toolbar. It writes **bold**, _italic_
 * and "• " lines, which RichText shows formatted.
 */
export function NotesArea({ id, label, value, onChange, placeholder, rows = 4, maxLength }: { id: string; label: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; maxLength?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrap = (mark: string) => {
    const t = ref.current;
    if (!t) return;
    const { selectionStart: a, selectionEnd: b } = t;
    // With text chosen, wrap it; otherwise add an empty pair and type inside it.
    const sel = value.slice(a, b);
    const next = value.slice(0, a) + mark + sel + mark + value.slice(b);
    onChange(next);
    requestAnimationFrame(() => {
      t.focus();
      t.setSelectionRange(a + mark.length, a + mark.length + sel.length);
    });
  };
  const bullet = () => {
    const t = ref.current;
    if (!t) return;
    const a = t.selectionStart;
    const lineStart = value.lastIndexOf("\n", a - 1) + 1;
    const next = value.slice(0, lineStart) + "• " + value.slice(lineStart);
    onChange(next);
    requestAnimationFrame(() => {
      t.focus();
      t.setSelectionRange(a + 2, a + 2);
    });
  };
  const tool = "flex h-8 min-w-[32px] items-center justify-center rounded-lg px-2 text-[12px] font-semibold text-ink-muted hover:bg-ink/[0.06] hover:text-ink";
  return (
    <GlassField
      label={label}
      htmlFor={id}
      trailing={
        <div className="-my-1.5 flex items-center gap-0.5" role="toolbar" aria-label="Formatting">
          <button type="button" className={`${tool} font-extrabold`} onClick={() => wrap("**")} aria-label="Bold">
            B
          </button>
          <button type="button" className={`${tool} italic`} onClick={() => wrap("_")} aria-label="Italic">
            I
          </button>
          <button type="button" className={tool} onClick={bullet} aria-label="Bulleted list">
            • List
          </button>
        </div>
      }
    >
      <textarea
        ref={ref}
        id={id}
        rows={rows}
        maxLength={maxLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink placeholder:text-ink-faint focus:outline-none"
      />
    </GlassField>
  );
}

/** Shows **bold** and _italic_ from the notes toolbar. Plain React text: nothing is read as HTML. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|_[^_\n]+_)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i} className="font-bold text-ink">
            {p.slice(2, -2)}
          </strong>
        ) : p.startsWith("_") && p.endsWith("_") && p.length > 2 ? (
          <em key={i}>{p.slice(1, -1)}</em>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}
