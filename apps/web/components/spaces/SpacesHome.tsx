"use client";
// Spaces home (V3): the title with Search, Meetings and More; four shortcuts
// (Favourites, Drafts, Files, Archived); filters; and one card of recent
// conversations. Favourites and drafts are kept on this device.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConversationDetailDto, ConversationSummaryDto, RecentFileDto, RelationshipDto, SupportThreadDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { ActionRow, Loading, Sheet } from "@/components/ui";
import { Avatar } from "@/components/home/line/model";
import { useMeetings, whenLabel } from "@/components/home/line/UpNext";
import { FileGlyph, PeoplePicker, fileSize, shortWhen } from "@/components/chat/kit";
import { useDrafts, useFavoriteChats } from "./prefs";
import { SupportGlyph, useSupport } from "@/components/support/Support";

type Filter = "all" | "unread" | "direct" | "cell";
type View = "recent" | "favourites" | "drafts" | "archived";

/** Debounced reload: a burst of events causes one request. */
function useSoonReload(reload: () => Promise<void> | void, ms = 250) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (t.current && clearTimeout(t.current)), []);
  return () => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => void reload(), ms);
  };
}

const I = ({ children, size = 20 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);

const ICON = {
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" />
    </>
  ),
  bookmark: <path d="M6.5 3.5h11a1 1 0 0 1 1 1V21l-6.5-4.2L5.5 21V4.5a1 1 0 0 1 1-1z" />,
  pencil: <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />,
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4" />
    </>
  ),
  people: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7" />,
  pin: <path d="M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v8" />,
  back: <path d="M15 18l-6-6 6-6" />,
  chat: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />,
};

const VIEW_TITLE: Record<View, string> = { recent: "Recent", favourites: "Favourites", drafts: "Drafts", archived: "Archived" };

export function SpacesHome({ selectedId }: { selectedId: string | null }) {
  const { me } = useSession();
  const list = useApi<ConversationSummaryDto[]>("/conversations");
  const { epoch } = useRealtime();
  const router = useRouter();
  const { busy, run, error } = useAction();
  const soon = useSoonReload(list.reload);
  const fav = useFavoriteChats(me?.membership?.churchId);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<View>("recent");
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState<null | "files" | "meetings" | "more" | "new">(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const support = useSupport();

  useRealtimeEvent((e) => {
    if (e.type === "message" || e.type === "conversation" || e.type === "read" || e.type === "message.changed" || e.type.startsWith("call.")) soon();
  });
  useEffect(() => {
    if (epoch > 1) soon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);
  // Links from Tools: /messages?view=favourites|drafts|archived, ?sheet=files|meetings.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get("view");
    const sh = q.get("sheet");
    if (v === "favourites" || v === "drafts" || v === "archived") setView(v);
    if (sh === "files" || sh === "meetings") setSheet(sh);
    if (v || sh) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const all = list.data ?? [];
  const drafts = useDrafts(all.map((c) => c.id));
  const files = useApi<RecentFileDto[]>("/files/recent");
  const live = all.filter((c) => !c.archived);
  const counts = {
    favourites: live.filter((c) => fav.has(c.id)).length,
    drafts: Object.keys(drafts).length,
    files: files.data?.length ?? 0,
    archived: all.filter((c) => c.archived).length,
    unread: live.filter((c) => c.unread > 0).length,
  };

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    let base = view === "archived" ? all.filter((c) => c.archived) : view === "favourites" ? live.filter((c) => fav.has(c.id)) : view === "drafts" ? all.filter((c) => drafts[c.id]) : live;
    if (view === "recent") base = base.filter((c) => (filter === "all" ? true : filter === "unread" ? c.unread > 0 : c.kind === filter));
    if (n) base = base.filter((c) => c.title.toLowerCase().includes(n) || c.lastMessage?.preview.toLowerCase().includes(n));
    // Favourites first, then newest.
    return [...base].sort((a, b) => Number(fav.has(b.id)) - Number(fav.has(a.id)) || (b.lastMessage?.at ?? b.lastMessageAt).localeCompare(a.lastMessage?.at ?? a.lastMessageAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, filter, view, q, fav.ids, drafts]);

  // DaveUp Support stays pinned in Recent (and shows under Unread when it has a reply waiting).
  const showSupport =
    view === "recent" && (filter === "all" || (filter === "unread" && (support.data?.unread ?? 0) > 0)) && (!q.trim() || "daveup support".includes(q.trim().toLowerCase()) || !!support.data?.messages.some((m) => m.body.toLowerCase().includes(q.trim().toLowerCase())));

  const startChat = (ids: string[]) =>
    run(async () => {
      const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: ids[0] } });
      setSheet(null);
      await list.reload();
      router.push(`/messages/${c.id}`);
    });

  const empty =
    q.trim()
      ? ["Nothing matches that search", "Try a name or a word from a message."]
      : view === "favourites"
        ? ["No favourites yet", "Open a conversation and tap the bookmark to keep it here."]
        : view === "drafts"
          ? ["No drafts", "Unsent messages are kept here on this device."]
          : view === "archived"
            ? ["Nothing archived", "Cells your organization archives appear here, read only."]
            : filter === "unread"
              ? ["All caught up", "No unread messages."]
              : filter === "cell"
                ? ["You are not in a cell yet", "Your organization administrator adds people to cells."]
                : ["No conversations yet", "Start a chat with anyone in your organization."];

  return (
    <div className="relative flex h-full flex-col">
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto pb-28">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 pb-4 pt-[max(1.25rem,env(safe-area-inset-top))]">
          <h1 className="font-display text-[32px] font-extrabold leading-none tracking-tight text-ink">Spaces</h1>
          <div className="flex items-center gap-2">
            <RoundButton label="Search" active={searching} onClick={() => (setSearching((v) => !v), setQ(""))}>
              {ICON.search}
            </RoundButton>
            <RoundButton label="Meetings" onClick={() => setSheet("meetings")}>
              {ICON.calendar}
            </RoundButton>
            <RoundButton label="More" onClick={() => setSheet("more")}>
              {ICON.more}
            </RoundButton>
          </div>
        </div>

        {searching && (
          <div className="px-4 pb-4">
            <label className="glass-input flex min-h-[48px] items-center gap-3 rounded-2xl px-4 text-ink-muted">
              <I>{ICON.search}</I>
              <input
                ref={searchRef}
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && (setSearching(false), setQ(""))}
                placeholder="Search people, cells and messages"
                aria-label="Search people, cells and messages"
                className="h-full min-w-0 flex-1 bg-transparent py-3 text-[16px] text-ink outline-none placeholder:text-ink-faint"
              />
            </label>
          </div>
        )}

        {/* Shortcuts */}
        {view === "recent" && !q && (
          <div className="grid grid-cols-2 gap-2.5 px-4 pb-4">
            <Tile icon={ICON.bookmark} title="Favourites" count={counts.favourites} onClick={() => setView("favourites")} />
            <Tile icon={ICON.pencil} title="Drafts" count={counts.drafts} onClick={() => setView("drafts")} />
            <Tile icon={ICON.file} title="Files" count={counts.files} onClick={() => setSheet("files")} />
            <Tile icon={ICON.archive} title="Archived" count={counts.archived} onClick={() => setView("archived")} />
          </div>
        )}

        {/* Filters, or the way back from a shortcut */}
        {view === "recent" ? (
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-4" role="tablist" aria-label="Show">
            {(
              [
                ["all", "All"],
                ["unread", counts.unread ? `Unread ${counts.unread}` : "Unread"],
                ["direct", "People"],
                ["cell", "Cells"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={filter === k}
                onClick={() => setFilter(k)}
                className={`min-h-[40px] shrink-0 rounded-2xl px-4 text-[14px] font-semibold transition-colors ${filter === k ? "bg-brand text-white" : "glass-pill text-ink-muted hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <div className="px-4 pb-3">
            <button onClick={() => setView("recent")} className="glass-pill flex min-h-[40px] items-center gap-1.5 rounded-2xl pl-2.5 pr-4 text-[14px] font-semibold text-ink">
              <I size={18}>{ICON.back}</I>
              All conversations
            </button>
          </div>
        )}

        {error && <p className="px-4 pb-2 text-[13px] text-danger">{error}</p>}

        <section aria-label={VIEW_TITLE[view]} className="px-4">
          <h2 className="mb-2 px-1 font-display text-[15px] font-bold text-ink">{VIEW_TITLE[view]}</h2>
          {list.loading ? (
            <Loading />
          ) : list.error ? (
            <p className="p-4 text-[14px] text-danger">{list.error.message}</p>
          ) : shown.length === 0 && !showSupport ? (
            <div className="glass-card rounded-card px-6 py-10 text-center">
              <p className="text-[15px] font-semibold text-ink">{empty[0]}</p>
              <p className="mt-1 text-[13.5px] text-ink-muted">{empty[1]}</p>
            </div>
          ) : (
            <ul className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
              {showSupport && (
                <li>
                  <SupportRow thread={support.data} selected={selectedId === "support"} />
                </li>
              )}
              {shown.map((c) => (
                <li key={c.id}>
                  <ConversationRow c={c} selected={c.id === selectedId} favourite={fav.has(c.id)} draft={drafts[c.id]} onFavourite={() => fav.toggle(c.id)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <button onClick={() => setSheet("new")} aria-label="New chat" title="New chat" className="absolute bottom-5 right-5 z-10 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white shadow-fab transition-transform active:scale-95">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {sheet === "new" && <PeoplePicker title="New chat" busy={busy} onPick={startChat} onClose={() => setSheet(null)} />}
      {sheet === "files" && <FilesSheet files={files.data} loading={files.loading} conversations={all} onClose={() => setSheet(null)} />}
      {sheet === "meetings" && <MeetingsSheet onClose={() => setSheet(null)} />}
      {sheet === "more" && (
        <Sheet title="Spaces" onClose={() => setSheet(null)}>
          <div className="space-y-3">
            <ActionRow onClick={() => setSheet("new")} icon={<I size={22}>{ICON.chat}</I>} title="New chat" sub="Message anyone in your organization" />
            <ActionRow onClick={() => (setView("archived"), setSheet(null))} icon={<I size={22}>{ICON.archive}</I>} title="Archived" sub={counts.archived ? `${counts.archived} archived` : "Nothing archived"} />
            {me?.membership?.isAdmin && <ActionRow href="/admin/cells" icon={<I size={22}>{ICON.people}</I>} title="Manage cells" sub="Groups, leaders and members" />}
          </div>
        </Sheet>
      )}
    </div>
  );
}

function RoundButton({ label, children, onClick, active, badge = 0 }: { label: string; children: ReactNode; onClick: () => void; active?: boolean; badge?: number }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={active} title={label} className={`relative flex h-11 w-11 items-center justify-center rounded-full border border-[var(--glass-line)] transition-colors ${active ? "bg-brand text-white" : "bg-[var(--glass-fill)] text-ink hover:bg-[var(--glass-fill-hover)]"}`}>
      <I>{children}</I>
      {badge > 0 && <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-glow px-1 text-center text-[11px] font-extrabold leading-5 text-[#07090F]">{badge > 99 ? "99+" : badge}</span>}
    </button>
  );
}

function Tile({ icon, title, count, onClick }: { icon: ReactNode; title: string; count: number; onClick: () => void }) {
  return (
    <button onClick={onClick} className="glass-card glass-hover flex items-center gap-3 rounded-[20px] p-3 text-left">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink">
        <I>{icon}</I>
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-bold text-ink">{title}</span>
        <span className="block text-[12.5px] text-ink-muted">
          {count} {count === 1 ? "item" : "items"}
        </span>
      </span>
    </button>
  );
}

/** DaveUp Support, pinned at the top of Recent (V3). */
function SupportRow({ thread, selected }: { thread: SupportThreadDto | null; selected: boolean }) {
  const last = thread?.messages.at(-1);
  const unread = thread?.unread ?? 0;
  const preview = last ? `${last.fromStaff ? "" : "You: "}${last.body}` : "Ask the DaveUp team anything";
  return (
    <Link href="/support" aria-current={selected ? "page" : undefined} aria-label={`DaveUp Support${unread ? `, ${unread} unread` : ""}`} className={`flex items-center gap-3 px-3.5 py-3 transition-colors ${selected ? "bg-[var(--glass-fill-hover)]" : "hover:bg-[var(--glass-fill)]"}`}>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand text-on-brand">
        <SupportGlyph size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`truncate text-[15.5px] text-ink ${unread ? "font-extrabold" : "font-bold"}`}>DaveUp Support</span>
          {last && <span className={`ml-auto shrink-0 text-[12px] ${unread ? "font-semibold text-ink" : "text-ink-muted"}`}>{shortWhen(last.createdAt)}</span>}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={`truncate text-[13.5px] ${unread ? "font-semibold text-ink" : "text-ink-muted"}`}>{preview}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {unread > 0 ? (
              <span className="min-w-[20px] rounded-full bg-white px-1.5 text-center text-[11.5px] font-extrabold leading-5 text-[#07090F]">{unread}</span>
            ) : (
              <span className="text-ink-muted" aria-label="Pinned">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 17v5M9 3h6l-1 7 4 3H6l4-3z" />
                </svg>
              </span>
            )}
          </span>
        </span>
      </span>
    </Link>
  );
}

/** One conversation in the Recent card. */
export function ConversationRow({ c, selected, favourite, draft, onFavourite }: { c: ConversationSummaryDto; selected: boolean; favourite: boolean; draft?: string; onFavourite: () => void }) {
  const preview = c.activeCall
    ? `${c.activeCall.media === "video" ? "Video" : "Voice"} call in progress`
    : c.lastMessage
      ? `${c.kind === "cell" && c.lastMessage.senderName ? `${c.lastMessage.senderName.split(" ")[0]}: ` : ""}${c.lastMessage.preview}`
      : c.kind === "cell"
        ? `${c.memberCount} members`
        : "No messages yet";
  return (
    <div className={`group relative flex items-center gap-3 px-3.5 py-3 transition-colors ${selected ? "bg-[var(--glass-fill-hover)]" : "hover:bg-[var(--glass-fill)]"}`}>
      <Link href={`/messages/${c.id}`} aria-current={selected ? "page" : undefined} className="absolute inset-0" aria-label={`${c.title}${c.unread ? `, ${c.unread} unread` : ""}`} />
      <span className="pointer-events-none relative">
        {c.kind === "cell" ? (
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill-hover)] text-ink">
            <I size={22}>{ICON.people}</I>
          </span>
        ) : (
          <Avatar name={c.title} seed={c.otherPersonId ?? c.id} size={48} />
        )}
        {c.activeCall && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 animate-pulse rounded-full border-2 border-[rgb(var(--c-page))] bg-ok" title="Call in progress" />}
      </span>
      <span className="pointer-events-none min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`truncate text-[15.5px] text-ink ${c.unread ? "font-extrabold" : "font-bold"}`}>{c.title}</span>
          {c.archived && <span className="shrink-0 rounded-md bg-[var(--glass-fill-hover)] px-1.5 text-[11px] font-semibold text-ink-muted">Archived</span>}
          <span className={`ml-auto shrink-0 text-[12px] ${c.unread ? "font-semibold text-ink" : "text-ink-muted"}`}>{shortWhen(c.lastMessage?.at ?? c.lastMessageAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={`truncate text-[13.5px] ${draft ? "text-accent" : c.unread ? "font-semibold text-ink" : "text-ink-muted"}`}>{draft ? `Draft: ${draft}` : preview}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {favourite && (
              <span className="text-ink-muted" aria-label="Favourite">
                <I size={14}>{ICON.pin}</I>
              </span>
            )}
            {c.unread > 0 && <span className="min-w-[22px] rounded-full bg-white px-1.5 text-center text-[12px] font-extrabold leading-[22px] text-[#07090F]">{c.unread > 99 ? "99+" : c.unread}</span>}
          </span>
        </span>
      </span>
      {/* Pointer devices: a quick way to pin from the list. */}
      <button
        onClick={onFavourite}
        aria-label={favourite ? `Remove ${c.title} from favourites` : `Add ${c.title} to favourites`}
        aria-pressed={favourite}
        className={`relative hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-[var(--glass-fill-hover)] hover:text-ink [@media(hover:hover)]:group-hover:flex ${favourite ? "text-accent" : ""}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill={favourite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden>
          {ICON.bookmark}
        </svg>
      </button>
    </div>
  );
}

function FilesSheet({ files, loading, conversations, onClose }: { files: RecentFileDto[] | null; loading: boolean; conversations: ConversationSummaryDto[]; onClose: () => void }) {
  const title = new Map(conversations.map((c) => [c.id, c.title]));
  return (
    <Sheet title="Files" onClose={onClose}>
      {loading ? (
        <Loading />
      ) : !files?.length ? (
        <p className="py-6 text-center text-[14px] text-ink-muted">Files shared in your chats and cells appear here.</p>
      ) : (
        <ul className="divide-y divide-[var(--glass-line)]">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 py-3">
              <FileGlyph mime={f.mime} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14.5px] font-semibold text-ink">{f.name}</span>
                <span className="block truncate text-[12.5px] text-ink-muted">
                  {fileSize(f.size)} · {f.uploaderName.split(" ")[0]} · {title.get(f.conversationId) ?? "Chat"} · {shortWhen(f.createdAt)}
                </span>
              </span>
              <span className="flex shrink-0 gap-3 text-[13px] font-bold text-brand">
                <Link href={`/messages/${f.conversationId}`} onClick={onClose} className="hover:underline">
                  Chat
                </Link>
                <a href={f.url} className="hover:underline">
                  Download
                </a>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

/** Upcoming meetings from the relationships you are walking in. */
function MeetingsSheet({ onClose }: { onClose: () => void }) {
  const rels = useApi<RelationshipDto[]>("/relationships");
  const meetings = useMeetings(rels.data ?? []);
  const upcoming = meetings
    .flatMap(({ rel, m }) => m.upcoming.filter((x) => x.status === "scheduled").map((x) => ({ rel, x })))
    .sort((a, b) => a.x.scheduledAt.localeCompare(b.x.scheduledAt));
  return (
    <Sheet title="Meetings" onClose={onClose}>
      {rels.loading ? (
        <Loading />
      ) : upcoming.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-muted">No meetings scheduled. Plan one from a discipleship relationship.</p>
      ) : (
        <ul className="divide-y divide-[var(--glass-line)]">
          {upcoming.map(({ rel, x }) => (
            <li key={x.id}>
              <Link href={`/relationships/${rel.id}#meetings`} onClick={onClose} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-[var(--glass-fill)]">
                <Avatar name={rel.other.fullName} seed={rel.other.personId} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold uppercase tracking-[0.12em] text-ink-muted">{whenLabel(x.scheduledAt)}</span>
                  <span className="block truncate text-[15px] font-semibold text-ink">
                    {rel.myRole === "discipler" ? "Check in with" : "Meet"} {rel.other.fullName.split(" ")[0]}
                  </span>
                  <span className="block truncate text-[12.5px] text-ink-muted">
                    {new Date(x.scheduledAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                    {x.place ? ` · ${x.place}` : ""}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
