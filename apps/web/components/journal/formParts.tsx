"use client";
// Pieces shared by the journal editors.
import { Fragment, useRef, useState, type ReactNode } from "react";
import { JOURNAL_KIND_LABEL, type JournalListDto } from "@daveup/shared";
import { GlassField, Svg, bareInput } from "@/components/glass";
import { Button, ErrorText, Sheet } from "@/components/ui";
import { api, useAction } from "@/lib/api";
import { verseText } from "@/lib/verse";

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

type Insert = "verse" | "link" | null;
const BLOCKS = [
  { label: "Heading", hint: "Start a new part", mark: "## " },
  { label: "Checklist", hint: "Things to tick off", mark: "☐ " },
  { label: "Bullets", hint: "Organize points", mark: "• " },
  { label: "Numbers", hint: "Steps in order", mark: "1. " },
  { label: "Quote", hint: "Words that stood out", mark: "> " },
  { label: "Divider", hint: "Separate ideas", mark: "———\n" },
] as const;

/**
 * A textarea with a toolbar and an Insert menu (the / button, or "/" on an
 * empty line). It writes plain text that RichText shows formatted: **bold**,
 * _italic_, "## " headings, "> " quotes, "• " and "☐ " lines.
 */
export function NotesArea({ id, label, value, onChange, placeholder, rows = 4, maxLength }: { id: string; label: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; maxLength?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const at = useRef<[number, number]>([0, 0]);
  const [menu, setMenu] = useState(false);
  const [ask, setAsk] = useState<Insert>(null);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const { busy, error, setError, run } = useAction();

  /** Type `s` over the selection. The browser's own typing keeps Undo working. */
  const type = (s: string, from: number, to: number, caret = from + s.length, end = caret) => {
    const t = ref.current;
    if (!t) return;
    t.focus();
    t.setSelectionRange(from, to);
    if (!document.execCommand("insertText", false, s)) onChange(value.slice(0, from) + s + value.slice(to));
    requestAnimationFrame(() => t.setSelectionRange(caret, end));
  };
  const wrap = (mark: string) => {
    const t = ref.current;
    if (!t) return;
    const { selectionStart: a, selectionEnd: b } = t;
    // With text chosen, wrap it; otherwise add an empty pair and type inside it.
    type(mark + value.slice(a, b) + mark, a, b, a + mark.length, b + mark.length);
  };
  const startLine = (mark: string, a = ref.current?.selectionStart ?? value.length) => {
    const line = value.lastIndexOf("\n", a - 1) + 1;
    type(mark, line, line, a + mark.length);
  };
  const step = (how: "undo" | "redo") => (ref.current?.focus(), document.execCommand(how));
  const open = () => {
    const t = ref.current;
    at.current = t ? [t.selectionStart, t.selectionEnd] : [value.length, value.length];
    setNote("");
    setMenu(true);
  };
  /** A "/" that opened the menu is not part of what was written. */
  const slash = () => {
    const [a] = at.current;
    return value[a - 1] === "/" && (a === 1 || value[a - 2] === "\n") ? a - 1 : a;
  };
  const close = () => (setMenu(false), setAsk(null), setText(""), setError(null));
  const put = (s: string) => {
    const [from, to] = [slash(), at.current[1]];
    close();
    requestAnimationFrame(() => type(s, from, to));
  };
  const block = (mark: string) => {
    const [from, to] = [slash(), at.current[0]];
    close();
    requestAnimationFrame(() => {
      if (from !== to) type(mark, from, to);
      else startLine(mark, from);
    });
  };
  const chosen = () => {
    const [a, b] = at.current;
    const line = value.lastIndexOf("\n", slash() - 1) + 1;
    return (a !== b ? value.slice(a, b) : value.slice(line, slash())).replace(/^(☐|☑|•|##|>|\d+\.)\s*/, "").replace(/\*\*|_/g, "").trim();
  };
  const make = (kind: "task" | "goal" | "prayer") =>
    run(async () => {
      const words = chosen();
      if (!words) throw new Error("Select some words first, or put the cursor on a line.");
      await api("/journal", { method: "POST", body: { kind, title: words.split("\n")[0]!.slice(0, 120), body: words, aboutFaith: kind === "prayer" } });
      close();
      setNote(`${JOURNAL_KIND_LABEL[kind]} saved: ${words.split("\n")[0]!.slice(0, 40)}`);
    });
  const submit = () => run(async () => {
    if (ask === "verse") return put(await verseText(text));
    const url = /^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`;
    if (!URL.canParse(url) || !url.includes(".")) throw new Error("Type a full web address.");
    put(url);
  });
  const tool = "flex h-11 min-w-[44px] shrink-0 items-center justify-center rounded-xl px-2.5 text-[13px] font-semibold text-ink-muted hover:bg-ink/[0.06] hover:text-ink";
  const row = "flex min-h-[54px] w-full items-center justify-between gap-3 px-4 text-left hover:bg-[var(--glass-fill-hover)]";
  return (
    <GlassField label={label} htmlFor={id}>
      <textarea
        ref={ref}
        id={id}
        rows={rows}
        maxLength={maxLength}
        value={value}
        onChange={(e) => {
          const [v, c] = [e.target.value, e.target.selectionStart];
          onChange(v);
          if (v.length === value.length + 1 && v[c - 1] === "/" && (c === 1 || v[c - 2] === "\n")) {
            at.current = [c, c];
            setNote("");
            setMenu(true);
          }
        }}
        placeholder={placeholder}
        className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-ink [field-sizing:content] placeholder:text-ink-faint focus:outline-none"
      />
      <div className="no-scrollbar -mx-2 -mb-1 mt-1 flex items-center gap-0.5 overflow-x-auto border-t border-[var(--glass-line)] pt-1" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" className={`${tool} font-extrabold`} onClick={() => wrap("**")} aria-label="Bold">B</button>
        <button type="button" className={`${tool} italic`} onClick={() => wrap("_")} aria-label="Italic">I</button>
        <button type="button" className={tool} onClick={() => startLine("• ")} aria-label="Bulleted list">• List</button>
        <button type="button" className={tool} onClick={() => startLine("☐ ")} aria-label="Checklist">☐</button>
        <button type="button" className={tool} onClick={open} aria-label="Insert menu" aria-haspopup="dialog">/</button>
        <span className="flex-1" />
        <button type="button" className={tool} onClick={() => step("undo")} aria-label="Undo"><Svg size={16}><path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6" /></Svg></button>
        <button type="button" className={tool} onClick={() => step("redo")} aria-label="Redo"><Svg size={16}><path d="M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6" /></Svg></button>
      </div>
      {note && <p role="status" className="px-1 pt-1 text-[12.5px] font-semibold text-ok">{note}</p>}
      {menu && (
        <Sheet title={ask === "verse" ? "Bible verse" : ask === "link" ? "Link" : "Insert"} onClose={close}>
          {ask ? (
            <form onSubmit={(e) => (e.preventDefault(), void submit())}>
              <GlassField label={ask === "verse" ? "Reference (KJV)" : "Web address"} htmlFor={`${id}-ask`}>
                <input id={`${id}-ask`} autoFocus className={bareInput} placeholder={ask === "verse" ? "John 3:16" : "https://"} value={text} onChange={(e) => setText(e.target.value)} />
              </GlassField>
              <ErrorText>{error}</ErrorText>
              <Button type="submit" full className="mt-4" disabled={busy || !text.trim()}>Insert</Button>
            </form>
          ) : (
            <>
              <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
                {[
                  ...BLOCKS.map((b) => ({ label: b.label as string, hint: b.hint as string, run: () => block(b.mark) })),
                  { label: "Bible verse", hint: "KJV, checks the reference", run: () => setAsk("verse") },
                  { label: "Link", hint: "A web page", run: () => setAsk("link") },
                  { label: "Today’s date", hint: new Date().toLocaleDateString(undefined, { day: "numeric", month: "long" }), run: () => put(new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })) },
                  { label: "Task from text", hint: "The line or words you chose", run: () => void make("task") },
                  { label: "Goal from text", hint: "Turn it into a measure", run: () => void make("goal") },
                  { label: "Prayer from text", hint: "Track the answer", run: () => void make("prayer") },
                ].map((r) => (
                  <button key={r.label} type="button" disabled={busy} onClick={r.run} className={row}>
                    <span className="text-[15px] font-semibold text-ink">{r.label}</span>
                    <span className="text-[12.5px] text-ink-muted">{r.hint}</span>
                  </button>
                ))}
              </div>
              <ErrorText>{error}</ErrorText>
            </>
          )}
        </Sheet>
      )}
    </GlassField>
  );
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*\n]+\*\*|(?<![\w/])_[^_\n]+_(?!\w)|https?:\/\/[^\s<>"”]+)/g).map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i} className="font-bold text-ink">
            {p.slice(2, -2)}
          </strong>
        ) : p.startsWith("_") && p.endsWith("_") && p.length > 2 ? (
          <em key={i}>{p.slice(1, -1)}</em>
        ) : /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="break-all font-semibold text-accent underline">
            {p}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

/** Shows what the notes toolbar writes. Plain React text: nothing is read as HTML. */
export function RichText({ text }: { text: string }) {
  if (!/^(## |> |———$)/m.test(text)) return <Inline text={text} />;
  return (
    <>
      {text.split("\n").map((l, i) =>
        l.startsWith("## ") ? (
          <span key={i} className="block pt-2 font-display text-[1.15em] font-bold text-ink">
            <Inline text={l.slice(3)} />
          </span>
        ) : l.startsWith("> ") ? (
          <span key={i} className="block border-l-[3px] border-accent pl-3 italic">
            <Inline text={l.slice(2)} />
          </span>
        ) : l === "———" ? (
          <span key={i} role="separator" className="my-2 block h-px bg-[var(--glass-line)]" />
        ) : (
          <span key={i} className="block min-h-[1em]">
            <Inline text={l} />
          </span>
        ),
      )}
    </>
  );
}
