"use client";
// Journal (V3 redesign): Today, Entries, Plans and Folders. Private unless you
// share an entry with your discipler. Works without an organization ("Just me").
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { JOURNAL_KIND_LABEL, type JournalEntryDto, type JournalKind, type JournalListDto } from "@daveup/shared";
import { Button, Loading, Screen, inputClass } from "@/components/ui";
import { Fab, IconButton, PillTabs, ScreenHeader, SectionHeader, Svg, paths } from "@/components/glass";
import { CreateSheet } from "@/components/journal/CreateSheet";
import { EntryCard } from "@/components/journal/EntryCard";
import { Folders } from "@/components/journal/Folders";
import { LookbackBanner } from "@/components/journal/Lookback";
import { QuickCapture } from "@/components/journal/QuickCapture";
import { TaskList } from "@/components/journal/TaskList";
import { WeekCard } from "@/components/journal/WeekCard";
import { isKind, todayLong } from "@/components/journal/format";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

type Tab = "today" | "entries" | "plans" | "folders";
type Filter = "all" | "faith" | "impact" | "shared";
const TABS: { value: Tab; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "entries", label: "Entries" },
  { value: "plans", label: "Plans" },
  { value: "folders", label: "Folders" },
];

/** useSearchParams needs a Suspense boundary (Next 15). */
export default function JournalPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Journal />
    </Suspense>
  );
}

function Journal() {
  const { ready } = useGuard("person");
  const router = useRouter();
  const params = useSearchParams();
  const highlight = params.get("entry");
  const kindParam = params.get("kind");
  const kind: JournalKind | null = isKind(kindParam) ? kindParam : null;
  const tabParam = params.get("tab") as Tab | null;
  const tab: Tab = highlight || kind ? "entries" : tabParam && TABS.some((t) => t.value === tabParam) ? tabParam : "today";

  const list = useApi<JournalListDto>(ready ? "/journal" : null);
  // A folder (one kind) loads its own list.
  const folder = useApi<JournalListDto>(ready && kind ? `/journal?kind=${kind}` : null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState<string | null>(null);
  const [older, setOlder] = useState<JournalEntryDto[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const { busy, run } = useAction();

  const setTab = useCallback(
    (t: Tab, extra: Record<string, string> = {}) => {
      const sp = new URLSearchParams({ ...(t === "today" ? {} : { tab: t }), ...extra });
      const s = sp.toString();
      router.replace(s ? `/journal?${s}` : "/journal", { scroll: false });
      setOlder([]);
      setNextBefore(undefined);
    },
    [router],
  );

  // "Saved" after writing an entry, then tidy the address.
  useEffect(() => {
    const saved = params.get("saved");
    if (!saved) return;
    setToast(saved === "sermon" ? "Sermon notes saved to your journal" : "Saved to your journal");
    router.replace("/journal", { scroll: false });
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [params, router]);

  const data = list.data;
  const source = kind ? folder.data : data;
  const all = useMemo(() => {
    if (!source) return [];
    return [...source.entries, ...older.filter((o) => !source.entries.some((e) => e.id === o.id))];
  }, [source, older]);

  if (!ready || list.loading || !data || (kind && (folder.loading || !folder.data))) return <Loading />;

  // One change (a tick, an edit, a share) updates every list it appears in.
  const replace = (e: JournalEntryDto) => {
    const swap = (xs: JournalEntryDto[]) => xs.map((x) => (x.id === e.id ? e : x));
    list.setData({ ...data, entries: swap(data.entries), dueToday: swap(data.dueToday), plans: swap(data.plans) });
    if (folder.data) folder.setData({ ...folder.data, entries: swap(folder.data.entries) });
    setOlder(swap);
  };
  const drop = (id: string) => {
    const keep = (xs: JournalEntryDto[]) => xs.filter((x) => x.id !== id);
    list.setData({ ...data, entries: keep(data.entries), dueToday: keep(data.dueToday), plans: keep(data.plans) });
    if (folder.data) folder.setData({ ...folder.data, entries: keep(folder.data.entries) });
    setOlder(keep);
  };
  const more = nextBefore === undefined ? source!.nextBefore : nextBefore;
  const loadMore = () =>
    run(async () => {
      const r = await api<JournalListDto>(`/journal?before=${encodeURIComponent(more!)}${kind ? `&kind=${kind}` : ""}`);
      setOlder((o) => [...o, ...r.entries]);
      setNextBefore(r.nextBefore);
    });

  const term = (q ?? "").trim().toLowerCase();
  const entries = all.filter(
    (e) =>
      (filter === "all" || (filter === "faith" && e.aboutFaith) || (filter === "impact" && e.aboutImpact) || (filter === "shared" && !!e.sharedWith)) &&
      (!term || `${e.title ?? ""} ${e.body} ${e.details.takeaway ?? ""} ${e.details.speaker ?? ""} ${e.details.scripture ?? ""}`.toLowerCase().includes(term)),
  );
  const openDue = data.dueToday.filter((e) => !e.doneAt).length;
  const card = (e: JournalEntryDto) => <EntryCard key={e.id} e={e} targets={data.shareTargets} onChange={replace} onDelete={() => drop(e.id)} highlight={e.id === highlight} />;

  return (
    <Screen nav narrow>
      <ScreenHeader
        eyebrow={todayLong()}
        title="Journal"
        actions={
          <IconButton
            label="Search your journal"
            aria-pressed={q !== null}
            onClick={() => {
              if (tab !== "entries") setTab("entries");
              setQ((v) => (v === null ? "" : null));
            }}
          >
            <Svg size={16}>{paths.search}</Svg>
          </IconButton>
        }
      />

      <div className="space-y-4">
        <PillTabs label="Journal views" value={tab} options={TABS} onChange={(t) => setTab(t)} />

        {tab === "today" && (
          <>
            <WeekCard lastSeven={data.stats.lastSeven} streak={data.stats.streak} />
            <QuickCapture />
            <LookbackBanner data={data} />
            {data.dueToday.length > 0 && (
              <section>
                <SectionHeader title="Due today" meta={`${openDue} ${openDue === 1 ? "item" : "items"}`} />
                <TaskList items={data.dueToday} tone="due" onChange={replace} />
              </section>
            )}
            <section>
              <SectionHeader title="Recent" action={data.entries.length > 0 ? { label: "See all", onClick: () => setTab("entries") } : undefined} />
              {data.entries.length === 0 ? (
                <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">Your entries will appear here. Only you can read them unless you share one.</p>
              ) : (
                <div className="space-y-3">{data.entries.slice(0, 3).map(card)}</div>
              )}
            </section>
          </>
        )}

        {tab === "entries" && (
          <>
            {q !== null && <input className={inputClass} type="search" placeholder="Search your entries" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your entries" autoFocus />}
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
              {kind && (
                <button type="button" onClick={() => setTab("entries")} className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full bg-brand px-4 text-[14px] font-bold text-on-brand" aria-label={`Showing ${JOURNAL_KIND_LABEL[kind]} only. Show all types`}>
                  {JOURNAL_KIND_LABEL[kind]}
                  <Svg size={14} stroke={2.4}>
                    {paths.close}
                  </Svg>
                </button>
              )}
              {(["all", "faith", "impact", "shared"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`min-h-[40px] shrink-0 rounded-full px-4 text-[14px] font-semibold capitalize transition-colors ${filter === f ? "nav-active" : "glass-pill text-ink-muted"}`}>
                  {f}
                </button>
              ))}
            </div>
            {entries.length === 0 ? (
              <p className="py-8 text-center text-[15px] text-ink-muted">{all.length === 0 ? "Nothing written here yet." : "Nothing matches."}</p>
            ) : (
              <div className="space-y-3">{entries.map(card)}</div>
            )}
            {more && (
              <div className="flex justify-center">
                <Button variant="secondary" disabled={busy} onClick={() => void loadMore()}>
                  {busy ? "Loading…" : "Show older entries"}
                </Button>
              </div>
            )}
          </>
        )}

        {tab === "plans" && (
          <>
            <TaskList items={data.plans} tone="brand" onChange={replace} empty="No open goals, tasks or projects. Add one below, or use “I will act on it” in your sermon notes." />
            <div className="grid grid-cols-3 gap-2">
              {(["goal", "task", "project"] as const).map((k) => (
                <Link key={k} href={`/journal/new?kind=${k}`} className="glass-pill flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl text-[13px] font-semibold text-ink">
                  <Svg size={14} stroke={2.4}>
                    {paths.plus}
                  </Svg>
                  {JOURNAL_KIND_LABEL[k]}
                </Link>
              ))}
            </div>
          </>
        )}

        {tab === "folders" && <Folders counts={data.kindCounts} onOpen={(k) => setTab("entries", { kind: k })} />}
      </div>

      <Fab label="Create new entry" onClick={() => setCreating(true)} open={creating} />
      {creating && <CreateSheet onClose={() => setCreating(false)} />}

      {toast && (
        <div role="status" className="glass-card fixed bottom-[calc(168px+env(safe-area-inset-bottom))] left-1/2 z-40 -translate-x-1/2 rounded-full px-4 py-2.5 text-[14px] font-semibold text-ink motion-safe:animate-[sheet-up_.28s_ease-out] md:bottom-10">
          {toast}
        </div>
      )}
    </Screen>
  );
}
