"use client";
import Link from "next/link";
import { useState } from "react";
import { JOURNAL_KIND_LABEL, type JournalEntryDto } from "@daveup/shared";
import { Check } from "@/components/glass";
import { api } from "@/lib/api";
import { aboutLabel, dueLabel } from "./format";

/** One tickable row: checkbox, title, and "Faith · 6:00 PM". */
function TaskRow({ e, tone, onChange }: { e: JournalEntryDto; tone: "due" | "brand"; onChange: (e: JournalEntryDto) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = !!e.doneAt;
  const toggle = async (next: boolean) => {
    setBusy(true);
    setError(null);
    // Tick at once; put it back if saving fails.
    onChange({ ...e, doneAt: next ? new Date().toISOString() : null });
    try {
      onChange(await api<JournalEntryDto>(`/journal/${e.id}/done`, { method: "PUT", body: { done: next } }));
    } catch (err) {
      onChange(e);
      setError(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const title = e.title || e.body.split("\n")[0];
  const due = e.due ? dueLabel(e.due) : null;
  const overdue = !done && !!due?.startsWith("Overdue");
  return (
    <li className="flex items-center gap-3.5 p-3.5 transition-colors hover:bg-ink/[0.03]">
      <Check checked={done} onChange={(v) => void toggle(v)} label={`${done ? "Mark not done" : "Mark done"}: ${title}`} tone={tone} disabled={busy} />
      <Link href={`/journal?entry=${e.id}`} className="min-w-0 flex-1">
        <p className={`truncate text-[14px] font-semibold transition-all ${done ? "text-ink-faint line-through" : "text-ink"}`}>{title}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" aria-hidden />
          <span>{aboutLabel(e) ?? JOURNAL_KIND_LABEL[e.kind]}</span>
          {due && <span className={overdue ? "font-semibold text-due" : ""}>· {due}</span>}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-[12px] text-danger">
            {error}
          </p>
        )}
      </Link>
    </li>
  );
}

/** A glass list of tickable items: "Due today" (orange boxes) and Plans (navy). */
export function TaskList({ items, tone = "due", onChange, empty }: { items: JournalEntryDto[]; tone?: "due" | "brand"; onChange: (e: JournalEntryDto) => void; empty?: string }) {
  if (items.length === 0) return empty ? <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">{empty}</p> : null;
  return (
    <ul className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
      {items.map((e) => (
        <TaskRow key={e.id} e={e} tone={tone} onChange={onChange} />
      ))}
    </ul>
  );
}
