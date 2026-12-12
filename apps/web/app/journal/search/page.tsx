"use client";
// Search and filters (V3): words in titles, text, tags and sermon details, by
// type, tag, folder, access and date. Views you save are kept on this device.
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { JOURNAL_CREATE_GROUPS, JOURNAL_KIND_LABEL, type JournalKind, type JournalListDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { folderPath, orderedFolders, useJournalFolders } from "@/components/journal/organise";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

type Access = "any" | "me" | "shared";
type When = "any" | "week" | "month" | "year";
interface Filters {
  q: string;
  kind: JournalKind | "";
  tag: string;
  folder: string;
  access: Access;
  when: When;
}
interface Saved extends Filters {
  name: string;
}

const SAVED_KEY = "daveup.journal.savedSearches";
const EMPTY: Filters = { q: "", kind: "", tag: "", folder: "", access: "any", when: "any" };
const KINDS: JournalKind[] = JOURNAL_CREATE_GROUPS.flatMap((g) => g.kinds);
const WHEN_LABEL: Record<When, string> = { any: "Any date", week: "Past week", month: "Past month", year: "This year" };

const chip = (on: boolean) => `min-h-[36px] shrink-0 rounded-full px-3.5 text-[13.5px] font-semibold ${on ? "bg-[#5B8CFF] text-white" : "glass-pill text-ink-muted hover:text-ink"}`;

export default function SearchPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Search />
    </Suspense>
  );
}

function Search() {
  const { ready } = useGuard("person");
  const params = useSearchParams();
  const [f, setF] = useState<Filters>({ ...EMPTY, tag: params.get("tag") ?? "" });
  const [q, setQ] = useState(f.q);
  const [saved, setSaved] = useState<Saved[]>([]);
  const folders = useJournalFolders(ready);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const t = setTimeout(() => setF((x) => ({ ...x, q: q.trim() })), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    try {
      setSaved(JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]"));
    } catch {
      setSaved([]);
    }
  }, []);
  const store = (next: Saved[]) => (setSaved(next), localStorage.setItem(SAVED_KEY, JSON.stringify(next)));

  const active = !!(f.q || f.kind || f.tag || f.folder || f.access !== "any" || f.when !== "any");
  const qs = new URLSearchParams({
    ...(f.q ? { q: f.q } : {}),
    ...(f.kind ? { kind: f.kind } : {}),
    ...(f.tag ? { tag: f.tag } : {}),
    ...(f.folder ? { folder: f.folder } : {}),
    ...(f.access === "shared" ? { view: "shared" } : {}),
  }).toString();
  const results = useApi<JournalListDto>(ready && active ? `/journal?${qs}` : null);
  const shown = useMemo(() => {
    const since = f.when === "week" ? Date.now() - 7 * 86_400_000 : f.when === "month" ? Date.now() - 31 * 86_400_000 : f.when === "year" ? new Date(new Date().getFullYear(), 0, 1).getTime() : 0;
    return (results.data?.entries ?? []).filter((e) => (f.access !== "me" || !e.sharedWith) && new Date(e.createdAt).getTime() >= since);
  }, [results.data, f.access, f.when]);

  if (!ready) return <Loading />;
  const fl = folders.data?.folders ?? [];
  const tags = folders.data?.tags ?? [];
  const describe = (s: Filters) =>
    [s.q && `“${s.q}”`, s.kind && JOURNAL_KIND_LABEL[s.kind], s.tag && `#${s.tag}`, s.folder && (s.folder === "unfiled" ? "Unfiled" : folderPath(fl, s.folder)), s.access !== "any" && (s.access === "me" ? "Only me" : "Shared"), s.when !== "any" && WHEN_LABEL[s.when]]
      .filter(Boolean)
      .join(" · ");

  return (
    <Screen narrow>
      <div className="mb-4 flex items-center gap-3">
        <h1 className="flex-1 font-display text-[28px] font-bold leading-tight text-ink">Search</h1>
        <IconButton label="Close" href="/journal?tab=entries">
          <Svg size={16} stroke={2.2}>
            {paths.close}
          </Svg>
        </IconButton>
      </div>
      <div className="glass-pill flex min-h-[52px] items-center gap-2.5 rounded-2xl px-4">
        <Svg size={17} className="text-ink-muted">
          {paths.search}
        </Svg>
        <input type="search" aria-label="Search titles, text and tags" className="min-w-0 flex-1 bg-transparent text-[16px] text-ink placeholder:text-ink-faint focus:outline-none" placeholder="Search titles, text and tags" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>

      <p className="mb-2 mt-5 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">TYPE</p>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        <button onClick={() => set("kind", "")} className={chip(!f.kind)} aria-pressed={!f.kind}>
          All
        </button>
        {KINDS.map((k) => (
          <button key={k} onClick={() => set("kind", f.kind === k ? "" : k)} className={chip(f.kind === k)} aria-pressed={f.kind === k}>
            {JOURNAL_KIND_LABEL[k]}
          </button>
        ))}
      </div>

      {tags.length > 0 && (
        <>
          <p className="mb-2 mt-5 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">TAG</p>
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
            {tags.map((t) => (
              <button key={t.tag} onClick={() => set("tag", f.tag.toLowerCase() === t.tag.toLowerCase() ? "" : t.tag)} className={chip(f.tag.toLowerCase() === t.tag.toLowerCase())} aria-pressed={f.tag.toLowerCase() === t.tag.toLowerCase()}>
                #{t.tag}
              </button>
            ))}
          </div>
        </>
      )}

      <p className="mb-2 mt-5 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">ACCESS, DATE AND FOLDER</p>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        <select aria-label="Access" className="glass-pill min-h-[38px] shrink-0 rounded-full bg-transparent px-3 text-[13.5px] font-semibold text-ink" value={f.access} onChange={(e) => set("access", e.target.value as Access)}>
          <option value="any">Any access</option>
          <option value="me">Only me</option>
          <option value="shared">Shared by me</option>
        </select>
        <select aria-label="Date" className="glass-pill min-h-[38px] shrink-0 rounded-full bg-transparent px-3 text-[13.5px] font-semibold text-ink" value={f.when} onChange={(e) => set("when", e.target.value as When)}>
          {(Object.keys(WHEN_LABEL) as When[]).map((w) => (
            <option key={w} value={w}>
              {WHEN_LABEL[w]}
            </option>
          ))}
        </select>
        <select aria-label="Folder" className="glass-pill min-h-[38px] shrink-0 rounded-full bg-transparent px-3 text-[13.5px] font-semibold text-ink" value={f.folder} onChange={(e) => set("folder", e.target.value)}>
          <option value="">Any folder</option>
          <option value="unfiled">Unfiled</option>
          {orderedFolders(fl).map((x) => (
            <option key={x.id} value={x.id}>
              {x.depth ? "  " : ""}
              {x.name}
            </option>
          ))}
        </select>
      </div>

      {active && (
        <div className="mt-4 flex gap-3">
          <button
            type="button"
            onClick={() => {
              const name = window.prompt("Name this view", describe(f).slice(0, 40));
              if (name?.trim()) store([{ ...f, name: name.trim().slice(0, 40) }, ...saved.filter((s) => s.name !== name.trim())].slice(0, 12));
            }}
            className="text-[14px] font-semibold text-[#8FB0FF] hover:underline"
          >
            Save this view
          </button>
          <button type="button" onClick={() => (setF(EMPTY), setQ(""))} className="text-[14px] font-semibold text-ink-muted hover:text-ink">
            Clear
          </button>
        </div>
      )}

      <div className="mt-5">
        {!active ? (
          saved.length > 0 ? (
            <>
              <p className="mb-2 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">SAVED VIEWS</p>
              <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
                {saved.map((s) => (
                  <div key={s.name} className="flex items-center">
                    <button type="button" onClick={() => (setF(s), setQ(s.q))} className="min-h-[56px] min-w-0 flex-1 px-4 py-2 text-left hover:bg-[var(--glass-fill-hover)]">
                      <span className="block truncate text-[15px] font-semibold text-ink">{s.name}</span>
                      <span className="block truncate text-[12.5px] text-ink-muted">{describe(s)}</span>
                    </button>
                    <button type="button" aria-label={`Remove saved view ${s.name}`} onClick={() => store(saved.filter((x) => x.name !== s.name))} className="mr-2 flex h-10 w-10 items-center justify-center rounded-full text-ink-faint hover:text-ink">
                      <Svg size={14}>{paths.close}</Svg>
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-center text-[14px] text-ink-muted">Type a word or choose a filter. Only your own journal is searched.</p>
          )
        ) : results.loading && !results.data ? (
          <Loading />
        ) : !shown.length ? (
          <div className="py-8 text-center">
            <p className="font-display text-[17px] font-bold text-ink">No results</p>
            <p className="mt-1 text-[14px] text-ink-muted">Try another word or remove a filter.</p>
          </div>
        ) : (
          <>
            <p className="mb-2 text-[13px] text-ink-muted">
              {shown.length}
              {results.data?.nextBefore ? "+" : ""} {shown.length === 1 ? "result" : "results"}
            </p>
            <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
              {shown.map((e) => (
                <Link key={e.id} href={`/journal/${e.id}`} className="block px-4 py-3 hover:bg-[var(--glass-fill-hover)]">
                  <span className="flex items-center justify-between gap-2 text-[12px] font-bold tracking-[0.04em] text-ink-muted">
                    {JOURNAL_KIND_LABEL[e.kind].toUpperCase()}
                    <span className="font-medium tracking-normal">{new Date(e.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[15px] font-semibold text-ink">{e.title || e.body.split("\n")[0]}</span>
                  {e.title && e.body.trim() !== e.title.trim() && <span className="line-clamp-1 block text-[13.5px] text-ink-muted">{e.body}</span>}
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </Screen>
  );
}
