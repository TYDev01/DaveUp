"use client";
// Smart views (V3): Pinned, Favourites, Shared by me (filters, not folders),
// and Recently deleted, where entries wait 30 days before going for good.
import { use, useState } from "react";
import { JOURNAL_BIN_DAYS, JOURNAL_KIND_LABEL, type JournalEntryDto, type JournalListDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen, Sheet } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { EntryLinkCard } from "@/components/journal/organise";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const VIEWS = {
  pinned: { title: "Pinned", eyebrow: "Smart view", empty: "Nothing pinned. Open an entry, tap ••• and choose Pin to the top." },
  favourites: { title: "Favourites", eyebrow: "Smart view", empty: "No favourites yet. Tap the star on an entry to add it." },
  shared: { title: "Shared by me", eyebrow: "Smart view", empty: "You have not shared any entries. Open one and choose Who can see this?" },
  deleted: { title: "Recently deleted", eyebrow: `Kept for ${JOURNAL_BIN_DAYS} days`, empty: "Nothing here. Deleted entries wait here for 30 days." },
} as const;
type View = keyof typeof VIEWS;

export default function SmartViewPage({ params }: { params: Promise<{ view: string }> }) {
  const { view: raw } = use(params);
  const view: View = raw in VIEWS ? (raw as View) : "pinned";
  const { ready } = useGuard("person");
  const list = useApi<JournalListDto>(ready ? `/journal?view=${view}` : null);
  const [forever, setForever] = useState<JournalEntryDto | null>(null);
  const { busy, error, run } = useAction();
  if (!ready || list.loading) return <Loading />;
  const entries = list.data?.entries ?? [];
  const drop = (id: string) => list.data && list.setData({ ...list.data, entries: entries.filter((e) => e.id !== id) });
  const v = VIEWS[view];
  const daysLeft = (e: JournalEntryDto) => Math.max(0, JOURNAL_BIN_DAYS - Math.floor((Date.now() - new Date(e.deletedAt!).getTime()) / 86_400_000));

  return (
    <Screen narrow>
      <div className="mb-5 flex items-center gap-3">
        <IconButton label="Back" href="/journal?tab=folders">
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        <div>
          <p className="text-[13px] text-ink-muted">{v.eyebrow}</p>
          <h1 className="font-display text-[28px] font-bold leading-tight text-ink">{v.title}</h1>
        </div>
      </div>

      {!entries.length ? (
        <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">{v.empty}</p>
      ) : view !== "deleted" ? (
        <div className="space-y-3">
          {entries.map((e) => (
            <EntryLinkCard key={e.id} e={e} />
          ))}
        </div>
      ) : (
        <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          {entries.map((e) => (
            <div key={e.id} className="p-4">
              <p className="truncate text-[15px] font-semibold text-ink">{e.title || e.body.split("\n")[0] || "Untitled"}</p>
              <p className="text-[13px] text-ink-muted">
                {JOURNAL_KIND_LABEL[e.kind]} · {daysLeft(e) === 1 ? "1 day" : `${daysLeft(e)} days`} left
              </p>
              <div className="mt-2 flex gap-1">
                <Button variant="ghost" className="!min-h-[38px] !w-auto !px-3 text-[14px]" disabled={busy} onClick={() => void run(async () => (await api(`/journal/${e.id}/restore`, { method: "POST" }), drop(e.id)))}>
                  Restore
                </Button>
                <Button variant="ghost" className="!min-h-[38px] !w-auto !px-3 text-[14px] !text-danger" disabled={busy} onClick={() => setForever(e)}>
                  Delete forever
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {view === "deleted" && entries.length > 0 && <p className="mt-4 text-[13px] leading-relaxed text-ink-muted">Restore returns an entry to its folder, or Unfiled if the folder is gone. It stays Only me until you share it again.</p>}
      <ErrorText>{error}</ErrorText>

      {forever && (
        <Sheet title="Delete forever?" onClose={() => setForever(null)}>
          <p className="text-[15px] leading-relaxed text-ink-muted">“{forever.title || forever.body.split("\n")[0]}” and its versions will be gone for good. This cannot be undone.</p>
          <Button
            full
            variant="danger"
            className="mt-5"
            disabled={busy}
            onClick={() => void run(async () => (await api(`/journal/${forever.id}/forever`, { method: "DELETE" }), drop(forever.id), setForever(null)))}
          >
            Delete forever
          </Button>
          <Button full variant="ghost" className="mt-2" onClick={() => setForever(null)}>
            Cancel
          </Button>
        </Sheet>
      )}
    </Screen>
  );
}
