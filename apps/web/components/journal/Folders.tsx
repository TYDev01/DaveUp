"use client";
import { JOURNAL_CREATE_GROUPS, JOURNAL_KINDS, JOURNAL_KIND_LABEL, type JournalKind } from "@daveup/shared";
import { IconTile, Svg, kindPaths, kindTone } from "@/components/glass";

/**
 * Folders: your entries grouped by type, in the Create sheet's order (earlier
 * types after). Only types you have written show. Choosing one filters Entries.
 */
export function Folders({ counts, onOpen }: { counts: Partial<Record<JournalKind, number>>; onOpen: (k: JournalKind) => void }) {
  const ordered = [...JOURNAL_CREATE_GROUPS.flatMap((g) => g.kinds), ...JOURNAL_KINDS.filter((k) => !JOURNAL_CREATE_GROUPS.some((g) => g.kinds.includes(k)))];
  const used = ordered.filter((k) => (counts[k] ?? 0) > 0);
  if (used.length === 0) return <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">Folders fill up as you write. Each type of entry gets its own.</p>;
  return (
    <ul className="grid grid-cols-2 gap-2.5">
      {used.map((k) => (
        <li key={k}>
          <button type="button" onClick={() => onOpen(k)} className="glass-card glass-hover flex w-full items-center gap-3 rounded-2xl p-3.5 text-left">
            <IconTile tone={kindTone(k)} size={36} radius="rounded-xl">
              <Svg size={16}>{kindPaths[k]}</Svg>
            </IconTile>
            <span className="min-w-0">
              <span className={`block truncate font-display text-[14px] font-bold ${kindTone(k) === "glow" ? "text-glow" : "text-ink"}`}>{JOURNAL_KIND_LABEL[k]}</span>
              <span className="block text-[12px] text-ink-muted">
                {counts[k]} {counts[k] === 1 ? "entry" : "entries"}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
