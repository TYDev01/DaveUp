"use client";
// One folder (V3 "Folder contents"): its subfolders and entries, and rename,
// move, new subfolder or delete. Deleting moves entries to Unfiled.
import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import type { JournalFoldersDto, JournalListDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen, Sheet } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { EntryLinkCard, FolderDot, FolderSheet, useJournalFolders } from "@/components/journal/organise";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function FolderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { ready } = useGuard("person");
  const folders = useJournalFolders(ready);
  const unfiled = id === "unfiled";
  const list = useApi<JournalListDto>(ready ? `/journal?folder=${unfiled ? "unfiled" : id}` : null);
  const [sheet, setSheet] = useState<null | "edit" | "sub" | "delete">(null);
  const { busy, error, run } = useAction();
  if (!ready || folders.loading || list.loading) return <Loading />;
  const all = folders.data?.folders ?? [];
  const f = all.find((x) => x.id === id);
  if (!unfiled && !f)
    return (
      <Screen narrow>
        <p className="py-16 text-center text-[15px] text-ink-muted">This folder is gone. Its entries are in Unfiled.</p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => router.push("/journal?tab=folders")}>
            Back to Folders
          </Button>
        </div>
      </Screen>
    );
  const subs = all.filter((x) => x.parentId === id);
  const entries = list.data?.entries ?? [];
  const parent = f?.parentId ? all.find((x) => x.id === f.parentId) : null;
  const remove = () =>
    run(async () => {
      await api<JournalFoldersDto>(`/journal/folders/${id}`, { method: "DELETE" });
      router.replace(parent ? `/journal/folders/${parent.id}` : "/journal?tab=folders");
    });

  return (
    <Screen narrow>
      <div className="mb-5 flex items-center gap-3">
        <IconButton label="Back" href={parent ? `/journal/folders/${parent.id}` : "/journal?tab=folders"}>
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-ink-muted">
            {parent ? `${parent.name} · ` : ""}Folder · {(unfiled ? folders.data?.unfiled : f?.count) ?? 0} entries
          </p>
          <h1 className="flex items-center gap-2 truncate font-display text-[28px] font-bold leading-tight text-ink">
            {f && <FolderDot colour={f.colour} size={14} />}
            {unfiled ? "Unfiled" : f!.name}
          </h1>
        </div>
      </div>

      {subs.length > 0 && (
        <section className="mb-5">
          <p className="mb-2 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">SUBFOLDERS</p>
          <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
            {subs.map((s) => (
              <Link key={s.id} href={`/journal/folders/${s.id}`} className="flex min-h-[56px] items-center gap-3 px-4 hover:bg-[var(--glass-fill-hover)]">
                <FolderDot colour={s.colour} size={12} />
                <span className="flex-1 text-[15px] font-semibold text-ink">{s.name}</span>
                <span className="text-[13px] text-ink-muted">{s.count}</span>
                <Svg size={15} className="text-ink-muted">
                  {paths.chevron}
                </Svg>
              </Link>
            ))}
          </div>
        </section>
      )}

      {entries.length ? (
        <div className="space-y-3">
          {entries.map((e) => (
            <EntryLinkCard key={e.id} e={e} />
          ))}
        </div>
      ) : (
        <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">{unfiled ? "Nothing unfiled. New entries land here until you move them." : "No entries here yet. Open an entry and choose Move to folder."}</p>
      )}

      {!unfiled && f && (
        <>
          <div className="glass-card mt-6 divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
            {!f.parentId && (
              <button type="button" onClick={() => setSheet("sub")} className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold text-ink hover:bg-[var(--glass-fill-hover)]">
                <Svg size={16}>{paths.plus}</Svg> New subfolder
              </button>
            )}
            <button type="button" onClick={() => setSheet("edit")} className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold text-ink hover:bg-[var(--glass-fill-hover)]">
              <Svg size={16}>{paths.pencil}</Svg> Rename, move or recolour
            </button>
            <button type="button" onClick={() => setSheet("delete")} className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold text-danger hover:bg-[var(--glass-fill-hover)]">
              <Svg size={16}>{paths.trash}</Svg> Delete folder
            </button>
          </div>
          <p className="mt-3 text-[13px] text-ink-muted">Deleting a folder moves its entries to Unfiled. It never deletes entries or changes who can see them.</p>
        </>
      )}
      <ErrorText>{error}</ErrorText>

      {sheet === "edit" && f && <FolderSheet folders={all} editing={f} onDone={(x) => folders.setData(x)} onClose={() => setSheet(null)} />}
      {sheet === "sub" && f && <FolderSheet folders={all} parentId={f.id} onDone={(x) => folders.setData(x)} onClose={() => setSheet(null)} />}
      {sheet === "delete" && f && (
        <Sheet title={`Delete “${f.name}”?`} onClose={() => setSheet(null)}>
          <p className="text-[15px] leading-relaxed text-ink-muted">
            {f.count + subs.reduce((t, s) => t + s.count, 0)} entries move to Unfiled{subs.length ? `, and its ${subs.length === 1 ? "subfolder goes" : `${subs.length} subfolders go`} too` : ""}. No entry is deleted.
          </p>
          <Button full variant="danger" className="mt-5" disabled={busy} onClick={() => void remove()}>
            Delete folder
          </Button>
          <Button full variant="ghost" className="mt-2" onClick={() => setSheet(null)}>
            Cancel
          </Button>
        </Sheet>
      )}
    </Screen>
  );
}
