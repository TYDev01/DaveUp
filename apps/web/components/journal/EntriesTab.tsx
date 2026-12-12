"use client";
// Entries (V3): Timeline, List, Calendar and Gallery, with type, tag and
// access filters. Each entry opens its own page.
import Link from "next/link";
import { useMemo, useState } from "react";
import { JOURNAL_CREATE_GROUPS, JOURNAL_KIND_LABEL, type JournalEntryDto, type JournalKind, type JournalListDto } from "@daveup/shared";
import { Button, Loading } from "@/components/ui";
import { IconTile, Svg, kindPaths, kindTone, paths } from "@/components/glass";
import { api, useApi } from "@/lib/api";
import { dueLabel } from "./format";
import { EntryLinkCard, useJournalFolders } from "./organise";

export type EntriesLayout = "timeline" | "list" | "calendar" | "gallery";
type Access = "any" | "me" | "shared";

const LAYOUTS: { v: EntriesLayout; label: string; icon: keyof typeof paths }[] = [
  { v: "timeline", label: "Timeline", icon: "timeline" },
  { v: "list", label: "List", icon: "list" },
  { v: "calendar", label: "Calendar", icon: "calendar" },
  { v: "gallery", label: "Gallery", icon: "grid" },
];

const ALL_KINDS: JournalKind[] = JOURNAL_CREATE_GROUPS.flatMap((g) => g.kinds);
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function dayGroup(isoDate: string): string {
  const d = new Date(isoDate);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  const week = new Date();
  week.setDate(week.getDate() - 6);
  if (d >= new Date(week.getFullYear(), week.getMonth(), week.getDate())) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

const filterSelect = "glass-pill min-h-[38px] shrink-0 rounded-full bg-transparent px-3 text-[13.5px] font-semibold text-ink";

export function EntriesTab({ layout, onLayout, weekStartsOn, initialKind }: { layout: EntriesLayout; onLayout: (l: EntriesLayout) => void; weekStartsOn: 0 | 1 | 6; initialKind?: JournalKind | null }) {
  const [kind, setKind] = useState<JournalKind | "">(initialKind ?? "");
  const [tag, setTag] = useState("");
  const [access, setAccess] = useState<Access>("any");
  const folders = useJournalFolders();
  const qs = new URLSearchParams({ ...(kind ? { kind } : {}), ...(tag ? { tag } : {}), ...(access === "shared" ? { view: "shared" } : {}) }).toString();

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Entries layout" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
        {LAYOUTS.map((l) => (
          <button key={l.v} role="tab" aria-selected={layout === l.v} onClick={() => onLayout(l.v)} className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl text-[13.5px] font-semibold ${layout === l.v ? "bg-ink text-surface" : "text-ink-muted hover:text-ink"}`}>
            <Svg size={14}>{paths[l.icon]}</Svg>
            <span className="hidden min-[400px]:inline">{l.label}</span>
          </button>
        ))}
      </div>

      {layout !== "calendar" && (
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          <select aria-label="Type" className={filterSelect} value={kind} onChange={(e) => setKind(e.target.value as JournalKind | "")}>
            <option value="">All types</option>
            {ALL_KINDS.map((k) => (
              <option key={k} value={k}>
                {JOURNAL_KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <select aria-label="Tag" className={filterSelect} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">All tags</option>
            {(folders.data?.tags ?? []).map((t) => (
              <option key={t.tag} value={t.tag}>
                #{t.tag}
              </option>
            ))}
          </select>
          <select aria-label="Access" className={filterSelect} value={access} onChange={(e) => setAccess(e.target.value as Access)}>
            <option value="any">Any access</option>
            <option value="me">Only me</option>
            <option value="shared">Shared by me</option>
          </select>
        </div>
      )}

      {layout === "calendar" ? (
        <Calendar weekStartsOn={weekStartsOn} />
      ) : (
        <Paged key={`${layout}?${qs}`} path={`/journal${qs ? `?${qs}` : ""}`} layout={layout} onlyMe={access === "me"} folders={folders.data?.folders} />
      )}
    </div>
  );
}

/** Load a filtered list and older pages on request. */
function Paged({ path, layout, onlyMe, folders }: { path: string; layout: Exclude<EntriesLayout, "calendar">; onlyMe: boolean; folders?: NonNullable<ReturnType<typeof useJournalFolders>["data"]>["folders"] }) {
  const first = useApi<JournalListDto>(path);
  const [older, setOlder] = useState<JournalEntryDto[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [newest, setNewest] = useState(true);
  const more = next === undefined ? first.data?.nextBefore : next;
  const all = useMemo(() => {
    const xs = [...(first.data?.entries ?? []), ...older].filter((e) => !onlyMe || !e.sharedWith);
    return newest ? xs : [...xs].reverse();
  }, [first.data, older, onlyMe, newest]);
  if (first.loading && !first.data) return <Loading />;
  if (first.error) return <p className="py-8 text-center text-[15px] text-ink-muted">Entries could not load. Try again in a moment.</p>;
  const loadMore = async () => {
    if (!more) return;
    setBusy(true);
    try {
      const r = await api<JournalListDto>(`${path}${path.includes("?") ? "&" : "?"}before=${encodeURIComponent(more)}`);
      setOlder((o) => [...o, ...r.entries]);
      setNext(r.nextBefore);
    } finally {
      setBusy(false);
    }
  };
  if (!all.length)
    return (
      <div className="py-10 text-center">
        <p className="font-display text-[17px] font-bold text-ink">{path.includes("?") ? "No results" : "Your journal starts here"}</p>
        <p className="mt-1 text-[14px] text-ink-muted">{path.includes("?") || onlyMe ? "Try another filter." : "No entries yet. Write a quick note to begin."}</p>
      </div>
    );

  let body;
  if (layout === "timeline") {
    const groups: [string, JournalEntryDto[]][] = [];
    for (const e of all) {
      const g = dayGroup(e.createdAt);
      const last = groups.at(-1);
      if (last && last[0] === g) last[1].push(e);
      else groups.push([g, [e]]);
    }
    body = groups.map(([g, xs]) => (
      <section key={g}>
        <p className="mb-2 mt-1 px-1 text-[13px] font-extrabold tracking-[0.1em] text-ink-muted">{g.toUpperCase()}</p>
        <div className="space-y-3">
          {xs.map((e) => (
            <EntryLinkCard key={e.id} e={e} folders={folders} />
          ))}
        </div>
      </section>
    ));
  } else if (layout === "list") {
    body = (
      <>
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => setNewest(!newest)} className="glass-pill min-h-[38px] rounded-full px-3.5 text-[13.5px] font-semibold text-ink">
            {newest ? "Newest first" : "Oldest first"} ⇅
          </button>
          <span className="text-[13px] text-ink-muted">{all.length} shown</span>
        </div>
        <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          {all.map((e) => (
            <Link key={e.id} href={`/journal/${e.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-[var(--glass-fill-hover)]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-ink">
                  {e.pinned && "📌 "}
                  {e.title || e.body.split("\n")[0]}
                </span>
                <span className="block text-[12.5px] text-ink-muted">{JOURNAL_KIND_LABEL[e.kind]}</span>
              </span>
              <span className="shrink-0 text-[12.5px] text-ink-muted">{dayGroup(e.createdAt) === "Today" ? "Today" : new Date(e.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
            </Link>
          ))}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <div className="grid grid-cols-2 gap-3">
          {all.map((e) => {
            const tone = kindTone(e.kind);
            return (
              <Link key={e.id} href={`/journal/${e.id}`} className="glass-card glass-hover flex aspect-[4/5] flex-col overflow-hidden rounded-card">
                <span className={`flex flex-1 items-center justify-center ${tone === "glow" ? "bg-glow/10" : tone === "accent" ? "bg-[#5B8CFF]/12" : "bg-ink/[0.05]"}`}>
                  <IconTile tone={tone === "neutral" ? "neutral" : tone} size={52} radius="rounded-2xl">
                    <Svg size={24}>{kindPaths[e.kind]}</Svg>
                  </IconTile>
                </span>
                <span className="p-3">
                  <span className="block text-[11.5px] font-bold tracking-[0.06em] text-ink-muted">{JOURNAL_KIND_LABEL[e.kind].toUpperCase()}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[14px] font-semibold text-ink">{e.title || e.body.split("\n")[0]}</span>
                </span>
              </Link>
            );
          })}
        </div>
        <p className="text-center text-[12.5px] text-ink-muted">Each card shows its type. Pictures in entries are coming.</p>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {body}
      {more && (
        <div className="flex justify-center">
          <Button variant="secondary" disabled={busy} onClick={() => void loadMore()}>
            {busy ? "Loading…" : "Show older entries"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A month grid with a dot on days that have entries or things due; tap a day to see them. */
function Calendar({ weekStartsOn }: { weekStartsOn: 0 | 1 | 6 }) {
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [day, setDay] = useState(() => iso(new Date()));
  const from = iso(month);
  const to = iso(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const data = useApi<JournalListDto>(`/journal?from=${from}&to=${to}`);
  const byDay = useMemo(() => {
    const m = new Map<string, { written: JournalEntryDto[]; due: JournalEntryDto[] }>();
    const slot = (k: string) => m.get(k) ?? (m.set(k, { written: [], due: [] }), m.get(k)!);
    for (const e of data.data?.entries ?? []) {
      slot(iso(new Date(e.createdAt))).written.push(e);
      if (e.due) slot(iso(new Date(e.due.at))).due.push(e);
    }
    return m;
  }, [data.data]);
  const lead = (month.getDay() - weekStartsOn + 7) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + ((weekStartsOn + i) % 7)).toLocaleDateString(undefined, { weekday: "narrow" }));
  const today = iso(new Date());
  const sel = byDay.get(day);
  const shift = (n: number) => {
    const m = new Date(month.getFullYear(), month.getMonth() + n, 1);
    setMonth(m);
    setDay(iso(m.getMonth() === new Date().getMonth() && m.getFullYear() === new Date().getFullYear() ? new Date() : m));
  };
  return (
    <div className="space-y-4">
      <div className="glass-card rounded-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-ink/[0.06]">
            <Svg size={16}>{paths.back}</Svg>
          </button>
          <p className="font-display text-[17px] font-bold text-ink">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
          <button type="button" aria-label="Next month" onClick={() => shift(1)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-ink/[0.06]">
            <Svg size={16}>{paths.chevron}</Svg>
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {names.map((n, i) => (
            <span key={i} className="pb-1 text-[12px] font-semibold text-ink-muted" aria-hidden>
              {n}
            </span>
          ))}
          {cells.map((c, i) => {
            if (c === null) return <span key={`x${i}`} />;
            const k = iso(new Date(month.getFullYear(), month.getMonth(), c));
            const has = byDay.get(k);
            const on = k === day;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setDay(k)}
                aria-pressed={on}
                aria-label={`${new Date(`${k}T12:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}${has ? `: ${has.written.length} written, ${has.due.length} due` : ""}`}
                className={`relative flex aspect-square flex-col items-center justify-center rounded-xl text-[14px] font-semibold ${on ? "bg-[#5B8CFF] text-white" : k === today ? "border border-[#5B8CFF]/60 text-ink" : "text-ink hover:bg-ink/[0.06]"}`}
              >
                {c}
                {has && (
                  <span className="absolute bottom-1 flex gap-0.5">
                    {has.written.length > 0 && <i className={`h-1 w-1 rounded-full ${on ? "bg-white" : "bg-[#8FB0FF]"}`} />}
                    {has.due.length > 0 && <i className={`h-1 w-1 rounded-full ${on ? "bg-white" : "bg-due"}`} />}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <section>
        <p className="mb-2 px-1 font-display text-[16px] font-bold text-ink">{new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
        {data.loading && !data.data ? (
          <Loading />
        ) : !sel ? (
          <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">Nothing written or due on this day.</p>
        ) : (
          <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
            {[...sel.due.map((e) => ({ e, due: true })), ...sel.written.filter((e) => !sel.due.includes(e)).map((e) => ({ e, due: false }))].map(({ e, due }) => (
              <Link key={`${e.id}${due}`} href={`/journal/${e.id}`} className="flex min-h-[56px] items-center gap-3 px-4 py-2.5 hover:bg-[var(--glass-fill-hover)]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${due ? "bg-due" : "bg-[#8FB0FF]"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink">{e.title || e.body.split("\n")[0]}</span>
                  <span className="block text-[12.5px] text-ink-muted">
                    {due && e.due ? `${e.doneAt ? "Done" : dueLabel(e.due)} · ${JOURNAL_KIND_LABEL[e.kind]}` : `${new Date(e.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · ${JOURNAL_KIND_LABEL[e.kind]}`}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
