"use client";
import { useEffect, useRef, useState } from "react";
import { JOURNAL_KIND_LABEL, type JournalEntryDto, type JournalListDto } from "@daveup/shared";
import { Button, ErrorText, inputClass } from "@/components/ui";
import { Badge, Svg, kindTone, paths } from "@/components/glass";
import { api, useAction } from "@/lib/api";
import { aboutLabel, dueLabel, when } from "./format";
import { RichText } from "./formParts";

/**
 * One journal entry as a glass card (the "Recent" card): its type, time,
 * title and words, what it is about and who can see it. The ••• button opens
 * edit, share and delete. Sermon notes also show the speaker, scripture, key
 * takeaway and materials.
 */
export function EntryCard({
  e,
  targets,
  onChange,
  onDelete,
  highlight = false,
}: {
  e: JournalEntryDto;
  targets: JournalListDto["shareTargets"];
  onChange: (e: JournalEntryDto) => void;
  onDelete: () => void;
  highlight?: boolean;
}) {
  const [open, setOpen] = useState(highlight);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(e.body);
  const { busy, error, run } = useAction();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight]);

  const share = (relationshipId: string | null) => run(async () => onChange(await api<JournalEntryDto>(`/journal/${e.id}/share`, { method: "PUT", body: { relationshipId } })));
  const save = () =>
    run(async () => {
      // Details and due date are left out, so they stay as they are.
      onChange(await api<JournalEntryDto>(`/journal/${e.id}`, { method: "PUT", body: { kind: e.kind, aboutFaith: e.aboutFaith, aboutImpact: e.aboutImpact, title: e.title, body } }));
      setEditing(false);
    });
  const remove = () =>
    run(async () => {
      if (!confirm("Delete this entry? This cannot be undone.")) return;
      await api(`/journal/${e.id}`, { method: "DELETE" });
      onDelete();
    });

  const d = e.details;
  const tone = kindTone(e.kind);
  const about = aboutLabel(e);
  const sermonLine = [d.speaker, d.scripture && `${d.scripture}${d.bibleVersion ? ` (${d.bibleVersion})` : ""}`, d.series].filter(Boolean).join(" · ");

  return (
    <article ref={ref} className={`glass-card rounded-card p-4 ${highlight ? "!border-brand/40" : ""}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <Badge tone={tone === "glow" ? "glow" : tone === "accent" ? "accent" : "neutral"} dot={tone === "glow"}>
          {JOURNAL_KIND_LABEL[e.kind]}
        </Badge>
        <span className="text-[12px] font-medium text-ink-muted">{when(e.createdAt)}</span>
      </div>

      {e.title && <h3 className="font-display text-[16px] font-bold text-ink">{e.title}</h3>}
      {sermonLine && <p className="mt-0.5 text-[12px] font-medium text-ink-muted">{sermonLine}</p>}
      {editing ? (
        <textarea className={`${inputClass} mt-2 min-h-[140px] py-3`} value={body} onChange={(x) => setBody(x.target.value)} aria-label="Entry" autoFocus />
      ) : e.body.trim() === (e.title ?? "").trim() ? null : (
        <p className={`mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-ink/85 ${open ? "" : "line-clamp-3"}`}>
          <RichText text={e.body} />
        </p>
      )}

      {d.takeaway && (
        <div className="glass-glow mt-3 rounded-xl p-3">
          <p className="mb-0.5 flex items-center gap-1.5 text-[12px] font-bold text-glow">
            <Svg size={13}>{paths.star}</Svg>Key takeaway
          </p>
          <p className="text-[14px] text-ink">{d.takeaway}</p>
        </div>
      )}
      {open && d.materials && d.materials.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {d.materials.map((m, i) => (
            <li key={i}>
              <a href={m.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-accent hover:underline">
                <Svg size={14}>{paths.link}</Svg>
                {m.label || new URL(m.url).hostname}
              </a>
            </li>
          ))}
        </ul>
      )}
      {e.due && (
        <p className={`mt-2 text-[12px] font-semibold ${e.doneAt ? "text-ok" : "text-ink-muted"}`}>{e.doneAt ? "Done" : `Due ${dueLabel(e.due)}`}</p>
      )}

      <div className="mt-3 flex items-center justify-between border-t border-[var(--glass-line)] pt-2.5 text-[12px] text-ink-muted">
        <span>
          {about ? `${about} · ` : ""}
          {e.sharedWith ? `Shared with ${e.sharedWith.disciplerName.split(" ")[0]}` : "Only me"}
        </span>
        <button
          type="button"
          onClick={() => (setOpen((v) => !v), setEditing(false))}
          aria-expanded={open}
          aria-label={open ? "Hide entry options" : "Entry options"}
          className="-my-2 -mr-2 flex h-10 w-10 items-center justify-center rounded-full text-[16px] tracking-widest text-ink-faint hover:bg-ink/[0.06] hover:text-ink"
        >
          •••
        </button>
      </div>

      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {editing ? (
            <>
              <Button className="!min-h-[40px] !w-auto !px-4 text-[14px]" disabled={busy || !body.trim()} onClick={() => void save()}>
                Save
              </Button>
              <Button variant="ghost" className="!min-h-[40px] !w-auto !px-3 text-[14px]" onClick={() => (setEditing(false), setBody(e.body))}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="ghost" className="!min-h-[40px] !w-auto !px-3 text-[14px]" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {e.sharedWith ? (
            <Button variant="ghost" className="!min-h-[40px] !w-auto !px-3 text-[14px]" disabled={busy} onClick={() => void share(null)}>
              Stop sharing
            </Button>
          ) : (
            targets.map((t) => (
              <Button key={t.relationshipId} variant="ghost" className="!min-h-[40px] !w-auto !px-3 text-[14px]" disabled={busy} onClick={() => void share(t.relationshipId)}>
                Share with {t.disciplerName.split(" ")[0]}
              </Button>
            ))
          )}
          <span className="flex-1" />
          <Button variant="ghost" className="!min-h-[40px] !w-auto !px-3 text-[14px] !text-danger" disabled={busy} onClick={() => void remove()}>
            Delete
          </Button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </article>
  );
}
