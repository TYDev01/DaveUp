"use client";
// Journal (V3): Today, Entries, Plans and Folders. Private unless you share an
// entry with your discipler. Works without an organization ("Just me").
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { JournalEntryDto, JournalListDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { Fab, IconButton, PillTabs, ScreenHeader, SectionHeader, Svg, paths } from "@/components/glass";
import { CreateSheet } from "@/components/journal/CreateSheet";
import { EntriesTab, type EntriesLayout } from "@/components/journal/EntriesTab";
import { Folders } from "@/components/journal/Folders";
import { LookbackBanner, WrapBanner } from "@/components/journal/Lookback";
import { QuickCapture } from "@/components/journal/QuickCapture";
import { TaskList } from "@/components/journal/TaskList";
import { WeekCard } from "@/components/journal/WeekCard";
import { isKind, todayLong } from "@/components/journal/format";
import { EntryLinkCard, useJournalFolders } from "@/components/journal/organise";
import { AssignedToMe } from "@/components/together/Projects";
import { PlansTab } from "@/components/journal/plans";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

type Tab = "today" | "entries" | "plans" | "folders";
const TABS: { value: Tab; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "entries", label: "Entries" },
  { value: "plans", label: "Plans" },
  { value: "folders", label: "Folders" },
];
const LAYOUTS: EntriesLayout[] = ["timeline", "list", "calendar", "gallery"];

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
  // Old links (?entry=…) open the entry's page.
  const legacy = params.get("entry");
  useEffect(() => {
    if (legacy) router.replace(`/journal/${legacy}`);
  }, [legacy, router]);
  const kindParam = params.get("kind");
  const kind = isKind(kindParam) ? kindParam : null;
  const tabParam = params.get("tab") as Tab | null;
  const tab: Tab = kind ? "entries" : tabParam && TABS.some((t) => t.value === tabParam) ? tabParam : "today";
  const viewParam = params.get("view") as EntriesLayout | null;
  const layout: EntriesLayout = viewParam && LAYOUTS.includes(viewParam) ? viewParam : "timeline";

  const list = useApi<JournalListDto>(ready ? "/journal" : null);
  const plans = useApi<JournalEntryDto[]>(ready && tab === "plans" ? "/journal/plans" : null);
  const folders = useJournalFolders(ready && tab === "today");
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const go = useCallback(
    (t: Tab, extra: Record<string, string> = {}) => {
      const sp = new URLSearchParams({ ...(t === "today" ? {} : { tab: t }), ...extra });
      const s = sp.toString();
      router.replace(s ? `/journal?${s}` : "/journal", { scroll: false });
    },
    [router],
  );

  // A short note after saving or deleting, then tidy the address.
  useEffect(() => {
    const saved = params.get("saved");
    const deleted = params.get("deleted");
    if (!saved && !deleted) return;
    setToast(deleted ? "Moved to Recently deleted" : saved === "sermon" ? "Sermon notes saved to your journal" : "Saved to your journal");
    const sp = new URLSearchParams(params.toString());
    sp.delete("saved");
    sp.delete("deleted");
    router.replace(sp.toString() ? `/journal?${sp}` : "/journal", { scroll: false });
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [params, router]);

  const data = list.data;
  if (!ready || list.loading || !data || legacy) return <Loading />;

  const replace = (e: JournalEntryDto) => {
    const swap = (xs: JournalEntryDto[]) => xs.map((x) => (x.id === e.id ? e : x));
    list.setData({ ...data, entries: swap(data.entries), dueToday: swap(data.dueToday), plans: swap(data.plans) });
  };
  const openDue = data.dueToday.filter((e) => !e.doneAt).length;
  // Pinned entries first.
  const recent = [...data.entries.filter((e) => e.pinned), ...data.entries.filter((e) => !e.pinned)].slice(0, 3);

  return (
    <Screen nav narrow>
      <ScreenHeader
        eyebrow={todayLong()}
        title="Journal"
        actions={
          <>
            <IconButton label="Reminders" href="/reminders">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="12" cy="13" r="7" />
                <path d="M12 9v4l2.5 1.5M5 4L2.5 6.5M19 4l2.5 2.5" />
              </svg>
            </IconButton>
            <IconButton label="Search your journal" href="/journal/search">
              <Svg size={16}>{paths.search}</Svg>
            </IconButton>
            <IconButton label="Journal lock" href="/journal/lock">
              <Svg size={16}>{paths.lock}</Svg>
            </IconButton>
          </>
        }
      />

      <div className="space-y-4">
        <PillTabs label="Journal views" value={tab} options={TABS} onChange={(t) => go(t)} />

        {tab === "today" && (
          <>
            <WeekCard week={data.stats.week} streak={data.stats.streak} />
            <QuickCapture />
            <WrapBanner />
            <LookbackBanner />
            <AssignedToMe />
            {data.dueToday.length > 0 && (
              <section>
                <SectionHeader title="Due today" meta={`${openDue} ${openDue === 1 ? "item" : "items"}`} />
                <TaskList items={data.dueToday} tone="due" onChange={replace} />
              </section>
            )}
            <section>
              <SectionHeader title="Recent" action={data.entries.length > 0 ? { label: "See all", onClick: () => go("entries") } : undefined} />
              {recent.length === 0 ? (
                <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">Your entries will appear here. Only you can read them unless you share one.</p>
              ) : (
                <div className="space-y-3">
                  {recent.map((e) => (
                    <EntryLinkCard key={e.id} e={e} folders={folders.data?.folders} />
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === "entries" && <EntriesTab layout={layout} onLayout={(l) => go("entries", l === "timeline" ? {} : { view: l })} weekStartsOn={data.stats.week.startsOn} initialKind={kind} />}

        {tab === "plans" &&
          (plans.loading && !plans.data ? (
            <Loading />
          ) : (
            <PlansTab initial={params.get("plans")} plans={plans.data ?? []} onChange={(e) => plans.data && plans.setData(plans.data.map((x) => (x.id === e.id ? e : x)))} />
          ))}

        {tab === "folders" && <Folders counts={data.kindCounts} onOpenKind={(k) => go("entries", { kind: k })} />}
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
