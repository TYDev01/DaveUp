"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { JOURNAL_CREATE_GROUPS, JOURNAL_KIND_HINT, JOURNAL_KIND_LABEL, type JournalKind } from "@daveup/shared";
import { IconButton, IconTile, Svg, kindPaths, kindTone, paths } from "@/components/glass";
import { recentKinds } from "./format";
import { Layer } from "@/components/ui";

/** One Create tile: a neutral squircle icon, the type and a short hint. */
export function KindTile({ kind }: { kind: JournalKind }) {
  const tone = kindTone(kind);
  return (
    <Link
      href={kind === "project" ? "/journal/projects/new" : `/journal/new?kind=${kind}`}
      className="glass-card glass-hover flex min-h-[84px] flex-col justify-between rounded-2xl p-2.5 text-left"
    >
      <IconTile tone={tone} size={26} radius="rounded-lg" className="mb-1.5 !border-transparent">
        <Svg size={14} stroke={2.2}>
          {kindPaths[kind]}
        </Svg>
      </IconTile>
      <span>
        <span className={`block font-display text-[13px] font-bold leading-tight ${tone === "glow" ? "text-glow" : "text-ink"}`}>{JOURNAL_KIND_LABEL[kind]}</span>
        <span className="mt-0.5 block truncate text-[12px] text-ink-muted">{JOURNAL_KIND_HINT[kind]}</span>
      </span>
    </Link>
  );
}

function Group({ label, kinds }: { label: string; kinds: JournalKind[] }) {
  return (
    <section aria-label={label}>
      <p className="mb-2 text-[12px] font-bold uppercase tracking-[0.14em] text-ink-muted">{label}</p>
      <div className="grid grid-cols-3 gap-2">
        {kinds.map((k) => (
          <KindTile key={k} kind={k} />
        ))}
      </div>
    </section>
  );
}

/** The 15 entry types in five groups, with the ones used last on this device first. */
export function KindGrid() {
  const [recent, setRecent] = useState<JournalKind[]>([]);
  useEffect(() => setRecent(recentKinds()), []);
  return (
    <div className="space-y-3.5">
      {recent.length > 0 && <Group label="Recent" kinds={recent} />}
      {JOURNAL_CREATE_GROUPS.map((g) => (
        <Group key={g.label} label={g.label} kinds={g.kinds} />
      ))}
    </div>
  );
}

function CreateHeader({ onClose, closeHref }: { onClose?: () => void; closeHref?: string }) {
  return (
    <div className="mb-4 flex items-start justify-between">
      <div>
        <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-muted">Recent types show first</p>
        <h2 className="mt-0.5 font-display text-[26px] font-bold leading-tight tracking-[-0.025em] text-ink">Create</h2>
      </div>
      <IconButton label="Close" size={40} onClick={onClose} href={closeHref}>
        <Svg size={16} stroke={2.2}>
          {paths.close}
        </Svg>
      </IconButton>
    </div>
  );
}

/** The Create sheet, sliding up over the journal (from the + button). */
export function CreateSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <Layer>
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgb(3_6_16/0.62)] backdrop-blur-[3px] md:items-center md:p-6" onClick={onClose}>
        <div
          role="dialog"
          aria-modal
          aria-label="Create"
          onClick={(e) => e.stopPropagation()}
          className="sheet-surface no-scrollbar max-h-[90dvh] w-full overflow-y-auto rounded-t-sheet px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2.5 shadow-2xl motion-safe:animate-[sheet-up_.28s_ease-out] md:max-w-lg md:rounded-sheet md:border"
        >
          <button type="button" onClick={onClose} aria-label="Close" className="mx-auto mb-2.5 block h-1 w-9 rounded-full bg-ink-faint/50" />
          <CreateHeader onClose={onClose} />
          <KindGrid />
        </div>
      </div>
    </Layer>
  );
}

/** The same choice as a page (/journal/new with no type chosen). */
export function CreatePage() {
  return (
    <div className="mx-auto max-w-lg">
      <CreateHeader closeHref="/journal" />
      <KindGrid />
    </div>
  );
}
