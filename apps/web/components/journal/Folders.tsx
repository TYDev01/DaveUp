"use client";
// Folders (V3): each entry lives in one folder (one level of subfolders),
// then smart views (filters, not folders), tags, and entries by type.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { JOURNAL_CREATE_GROUPS, JOURNAL_KINDS, JOURNAL_KIND_LABEL, type JournalKind } from "@daveup/shared";
import { Loading } from "@/components/ui";
import { IconTile, Svg, kindPaths, kindTone, paths } from "@/components/glass";
import { FolderDot, FolderSheet, orderedFolders, useJournalFolders } from "./organise";

const n = (x: number) => `${x} ${x === 1 ? "entry" : "entries"}`;

function Row({ href, lead, title, sub, depth = 0 }: { href: string; lead: ReactNode; title: string; sub: string; depth?: number }) {
  return (
    <Link href={href} className={`flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-[var(--glass-fill-hover)] ${depth ? "pl-11" : ""}`}>
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-ink">{title}</span>
        <span className="block text-[12.5px] text-ink-muted">{sub}</span>
      </span>
      <Svg size={15} className="shrink-0 text-ink-muted">
        {paths.chevron}
      </Svg>
    </Link>
  );
}

export function Folders({ counts, onOpenKind }: { counts: Partial<Record<JournalKind, number>>; onOpenKind: (k: JournalKind) => void }) {
  const f = useJournalFolders();
  const [creating, setCreating] = useState(false);
  if (f.loading && !f.data) return <Loading />;
  const d = f.data;
  const ordered = [...JOURNAL_CREATE_GROUPS.flatMap((g) => g.kinds), ...JOURNAL_KINDS.filter((k) => !JOURNAL_CREATE_GROUPS.some((g) => g.kinds.includes(k)))];
  const used = ordered.filter((k) => (counts[k] ?? 0) > 0);
  const icon = (p: ReactNode) => (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--glass-line)] bg-ink/[0.05] text-ink">
      <Svg size={16}>{p}</Svg>
    </span>
  );

  return (
    <div className="space-y-6">
      <section>
        <div className="mb-2 flex items-center justify-between">
          <p className="px-1 text-[13px] text-ink-muted">Each entry lives in one folder. One level of subfolders.</p>
          <button type="button" onClick={() => setCreating(true)} className="glass-pill flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold text-ink">
            <Svg size={13} stroke={2.4}>
              {paths.plus}
            </Svg>
            New folder
          </button>
        </div>
        <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          <Row href="/journal/folders/unfiled" lead={icon(paths.folder)} title="Unfiled" sub={`Default for new entries · ${n(d?.unfiled ?? 0)}`} />
          {orderedFolders(d?.folders ?? []).map((x) => (
            <Row key={x.id} href={`/journal/folders/${x.id}`} depth={x.depth} lead={<FolderDot colour={x.colour} size={12} />} title={x.name} sub={`${x.depth ? "Subfolder · " : ""}${n(x.count)}`} />
          ))}
        </div>
      </section>

      <section>
        <p className="mb-2 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">SMART VIEWS</p>
        <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          <Row href="/journal/view/pinned" lead={icon(paths.pin)} title="Pinned" sub={n(d?.pinned ?? 0)} />
          <Row href="/journal/view/favourites" lead={icon(paths.star)} title="Favourites" sub={n(d?.favourites ?? 0)} />
          <Row href="/journal/view/shared" lead={icon(paths.users)} title="Shared by me" sub={n(d?.sharedByMe ?? 0)} />
          <Row href="/journal/view/deleted" lead={icon(paths.trash)} title="Recently deleted" sub={`Kept for 30 days · ${n(d?.deleted ?? 0)}`} />
        </div>
      </section>

      <section>
        <p className="mb-2 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">TOGETHER AND MORE</p>
        <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          <Row href="/journal/shared" lead={icon(paths.users)} title="Shared with me" sub="Entries, projects, boards and notes" />
          <Row href="/journal/notes" lead={icon(paths.pencil)} title="Team notes" sub="Write together" />
          <Row href="/journal/boards" lead={icon(paths.star)} title="Vision boards" sub="See it. Plan it. Live it." />
          <Row href="/journal/events" lead={icon(paths.calendar)} title="Events" sub="Official conferences and trainings" />
          <Row href="/journal/lookback/past" lead={icon(paths.history)} title="Look-backs" sub="Your months, only you" />
          <Row href="/journal/materials" lead={icon(paths.download)} title="Storage" sub="Files you have added" />
        </div>
      </section>

      {d && d.tags.length > 0 && (
        <section>
          <p className="mb-2 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">TAGS</p>
          <div className="flex flex-wrap gap-2">
            {d.tags.map((t) => (
              <Link key={t.tag} href={`/journal/search?tag=${encodeURIComponent(t.tag)}`} className="glass-pill rounded-full px-3 py-1.5 text-[13.5px] font-semibold text-ink">
                #{t.tag} <span className="text-ink-muted">{t.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {used.length > 0 && (
        <section>
          <p className="mb-2 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">BY TYPE</p>
          <ul className="grid grid-cols-2 gap-2.5">
            {used.map((k) => (
              <li key={k}>
                <button type="button" onClick={() => onOpenKind(k)} className="glass-card glass-hover flex w-full items-center gap-3 rounded-2xl p-3.5 text-left">
                  <IconTile tone={kindTone(k)} size={36} radius="rounded-xl">
                    <Svg size={16}>{kindPaths[k]}</Svg>
                  </IconTile>
                  <span className="min-w-0">
                    <span className={`block truncate font-display text-[14px] font-bold ${kindTone(k) === "glow" ? "text-glow" : "text-ink"}`}>{JOURNAL_KIND_LABEL[k]}</span>
                    <span className="block text-[12px] text-ink-muted">{n(counts[k] ?? 0)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {creating && <FolderSheet folders={d?.folders ?? []} onDone={(x) => f.setData(x)} onClose={() => setCreating(false)} />}
    </div>
  );
}
