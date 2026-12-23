"use client";
// Spaces home (Dv.html "home"): four shortcuts, filters, and every chat and
// space in one list. Touch and hold a row (or right-click) for its menu.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ConversationSummaryDto, RecentFileDto, ScheduledDto, SavedMessageDto, SupportThreadDto } from "@daveup/shared";
import { useActivityUnread } from "@/lib/activity";
import { api, useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { shortWhen } from "../chat/kit";
import { Badge, Btn, Chips, Empty, Err, Grp, Ic, IconBtn, Li, Row, Sec, Set, Sheet, Skel, SupportAv, Tile, useClose, useConfirm, useLayers, type IcName } from "./kit";
import { ConvAv, nameOf, placeOf } from "./faces";
import { useDrafts } from "./drafts";
import { useSpaces } from "./live";
import { CreateCell, CreateDepartment, JoinCode } from "./Create";
import { NewMessage } from "./Compose";
import { ScheduleMeeting } from "./Meetings";
import { PersonPanel } from "./People";
import { NotifySettings, PrivacySettings } from "./Settings";
import { SpacePanel } from "./Space";

type Filter = "all" | "unread" | "mentions" | "dept" | "cell" | "channels" | "topics" | "people";
const CHIPS = [["all", "All"], ["unread", "Unread"], ["mentions", "Mentions"], ["dept", "Departments"], ["cell", "Cells"], ["channels", "Channels"], ["topics", "Topics"], ["people", "People"]] as const;

const isRoot = (c: ConversationSummaryDto) => c.kind !== "channel" && c.kind !== "topic";
export const isLive = (c: ConversationSummaryDto) => !c.archived && !c.shelf;

/** A channel that holds topics opens its topics, not a chat. */
export const openOf = (c: ConversationSummaryDto) => (c.topicsOn ? `/messages/channels/${c.id}` : `/messages/${c.id}`);

function useRows(filter: Filter) {
  const { list } = useSpaces();
  return useMemo(() => {
    const live = list.filter(isLive);
    const hasChannels = new globalThis.Set(live.map((c) => c.parentId).filter(Boolean));
    const shown = live.filter((c) => {
      if (c.kind === "channel" && c.topicsOn) return false;
      // Extra channels and topics come up when there is something new in them, or under their own filter.
      if (c.kind === "channel" && !c.unread && filter !== "channels") return false;
      if (c.kind === "topic" && !c.unread && filter !== "topics") return false;
      switch (filter) {
        case "unread": return c.unread > 0;
        case "mentions": return c.mentioned && c.unread > 0;
        case "dept": return c.spaceKind === "dept";
        case "cell": return c.spaceKind === "cell";
        case "channels": return c.kind === "channel" || ((c.kind === "dept" || c.kind === "cell") && hasChannels.has(c.id));
        case "topics": return c.kind === "topic";
        case "people": return c.kind === "direct" || c.kind === "group";
        default: return true;
      }
    });
    const rank = (c: ConversationSummaryDto) => (c.kind === "general" ? 2 : c.pinned ? 1 : 0);
    return shown.sort((a, b) => rank(b) - rank(a) || b.lastMessageAt.localeCompare(a.lastMessageAt));
  }, [list, filter]);
}

export function ChatRow({ c, draft, current, onHold }: { c: ConversationSummaryDto; draft?: string; current?: boolean; onHold?: () => void }) {
  const { list } = useSpaces();
  const place = placeOf(c, list);
  const m = c.lastMessage;
  const who = !m?.senderName || (c.kind === "direct" && m.senderName !== "You") ? "" : `${m.senderName.split(" ")[0]}: `;
  return (
    <Row
      href={openOf(c)}
      current={current}
      onHold={onHold}
      unread={c.unread > 0}
      lead={<ConvAv c={c} s={52} />}
      title={nameOf(c)}
      sub={
        draft ? (
          <>
            <span style={{ color: "var(--dg)", fontWeight: 600 }}>Draft: </span>
            {draft}
          </>
        ) : (
          <>
            {place && `${place} · `}
            {c.activeCall ? <b style={{ color: "var(--ac)" }}>{c.activeCall.participantCount} in a call now</b> : m ? who + m.preview : "No messages yet"}
          </>
        )
      }
      end={
        <span className="end">
          {m && <span className="when">{shortWhen(m.at)}</span>}
          {c.unread > 0 ? (
            <Badge n={c.unread} mute={c.muted} />
          ) : c.muted ? (
            <span style={{ color: "var(--t2)" }} role="img" aria-label="Muted"><Ic n="bellOff" s={16} /></span>
          ) : (
            (c.pinned || c.kind === "general") && <span style={{ color: "var(--t2)" }} role="img" aria-label="Pinned"><Ic n="pin" s={14} /></span>
          )}
        </span>
      }
    />
  );
}

export function SupportRow({ current }: { current?: boolean }) {
  const t = useApi<SupportThreadDto>("/support");
  useRealtimeEvent((e) => e.type === "support" && void t.reload());
  const last = t.data?.messages[t.data.messages.length - 1];
  return (
    <Row
      href="/support"
      current={current}
      unread={!!t.data?.unread}
      lead={<SupportAv s={52} />}
      title="DaveUp Support"
      sub={last ? (last.fromStaff ? last.body : `You: ${last.body}`) : "Ask the DaveUp team anything"}
      end={
        <span className="end">
          {last && <span className="when">{shortWhen(last.createdAt)}</span>}
          {t.data?.unread ? <Badge n={t.data.unread} /> : <span style={{ color: "var(--t2)" }}><Ic n="pin" s={14} /></span>}
        </span>
      }
    />
  );
}

export function SpacesHome({ selectedId }: { selectedId: string | null }) {
  const { me } = useSession();
  const { open } = useLayers();
  const { list, loaded, failed, can, online, reload } = useSpaces();
  const bell = useActivityUnread(true);
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useRows(filter);
  const drafts = useDrafts(list.map((c) => c.id));
  const files = useApi<RecentFileDto[]>("/files/recent");
  const saved = useApi<SavedMessageDto[]>("/messages/saved");
  const waiting = useApi<ScheduledDto[]>("/scheduled");
  const onlyGeneral = loaded && list.length === 0;

  const quick: [string, IcName, string, number][] = [
    ["/messages/saved", "mark", "Favourites", (saved.data?.length ?? 0) + list.filter((c) => c.favourite).length],
    ["/messages/drafts", "edit", "Drafts", Object.keys(drafts).length + (waiting.data?.length ?? 0)],
    ["/messages/files", "file", "Files", files.data?.length ?? 0],
    ["/messages/archived", "arch", "Archived", list.filter((c) => isRoot(c) && c.shelf !== "cleared" && (c.archived || c.shelf === "archived")).length],
  ];

  return (
    <div className="sp-view" style={{ animation: "none" }}>
      <div className="sp-pad" />
      <div className="sp-top big">
        <div className="sp-ttl">
          <span className="sp-eb">{me?.membership?.churchName}</span>
          <h1 className="sp-h1">Spaces</h1>
        </div>
        <IconBtn fill n="search" s={20} label="Search" href="/messages/search" />
        <IconBtn fill n="cal" s={20} label="Calendar" href="/calendar" />
        <IconBtn fill n="bell" s={20} label="Notifications" href="/activity" count={bell} />
        <IconBtn fill n="more" s={20} label="More" onClick={() => open(() => <MoreSheet />)} />
      </div>
      <div className="sp-scroll">
        {!online && (
          <div className="sp-banner" role="status">
            <Ic n="wifi" />
            <span>
              <b>You are offline.</b> Messages will send when you are back online.
            </span>
          </div>
        )}
        <div className="sp-quick">
          {quick.map(([href, icon, name, n]) => (
            <Link key={href} href={href} className="sp-qc">
              <Tile n={icon} s={40} />
              <span className="mid">
                <b>{name}</b>
                <small>
                  {n} {n === 1 ? "item" : "items"}
                </small>
              </span>
            </Link>
          ))}
        </div>
        <Chips items={CHIPS} value={filter} onChange={setFilter} />
        <Sec>Recent</Sec>
        {!loaded ? (
          failed ? (
            <Empty n="wifi" title="Could not load your chats" action={<Btn half onClick={() => void reload()}>Try again</Btn>}>
              Check your connection, then try again.
            </Empty>
          ) : (
            <Skel />
          )
        ) : (
          <>
            {(rows.length > 0 || filter === "all") && (
              <Grp>
                {filter === "all" && <SupportRow />}
                {rows.map((c) => (
                  <ChatRow key={c.id} c={c} draft={drafts[c.id]} current={c.id === selectedId} onHold={() => open(() => <RowMenu c={c} />)} />
                ))}
              </Grp>
            )}
            {onlyGeneral && (
              <Empty n="users" title="Nothing here yet">
                Your spaces and chats will show up here.
              </Empty>
            )}
            {!rows.length &&
              filter !== "all" &&
              (filter === "unread" ? (
                <Empty n="check" title="You are all caught up">
                  No unread messages right now.
                </Empty>
              ) : (
                <Empty n="thread" title="Nothing here yet">
                  Spaces and chats of this kind will show up here.
                </Empty>
              ))}
          </>
        )}
        <div style={{ height: 110 }} />
      </div>
      <button type="button" className="sp-fab" aria-label="New" onClick={() => open(() => <StartSheet />)}>
        <Ic n="plus" s={26} />
      </button>
    </div>
  );
}

function StartSheet() {
  const { open } = useLayers();
  const { can } = useSpaces();
  const close = useClose();
  const go = (el: React.ReactNode) => () => {
    close();
    open(() => el);
  };
  return (
    <Sheet title="Start something">
      <Set>
        <Li icon="thread" title="New message" sub="Send to spaces or people" onClick={go(<NewMessage />)} />
        {can.lead && <Li icon="users" title="Create a Cell" sub="House fellowship or project team" onClick={go(<CreateCell />)} />}
        {can.admin && <Li icon="brief" title="Create a department" sub="Admins set the head and members" onClick={go(<CreateDepartment />)} />}
        {can.lead && <Li icon="video" title="Schedule a meeting" sub="Pick a time and invite a space" onClick={go(<ScheduleMeeting />)} />}
        <Li icon="globe" title="Browse spaces" sub="Find departments and cells" href="/messages/browse" />
        <Li icon="link" title="Join with a code" sub="From a leader of a Cell" onClick={go(<JoinCode />)} />
      </Set>
      {!can.lead && <Note2>Leaders and admins create Cells, departments and meetings.</Note2>}
    </Sheet>
  );
}
const Note2 = ({ children }: { children: React.ReactNode }) => <p style={{ margin: "12px 6px 0", color: "var(--t2)", fontSize: 13, lineHeight: 1.4 }}>{children}</p>;

function MoreSheet() {
  const { open } = useLayers();
  const close = useClose();
  const go = (el: React.ReactNode) => () => {
    close();
    open(() => el);
  };
  return (
    <Sheet title="More">
      <Set>
        <Li icon="mark" title="Favourite messages" sub="Only you can see these" href="/messages/saved" />
        <Li icon="cake" title="Celebrations" sub="Birthdays and anniversaries" href="/celebrations" />
        <Li icon="heart" title="Check-ins" sub="Questions leaders ask their spaces" href="/messages/check-ins" />
        <Li icon="cal" title="Calendar" sub="Meetings, events, tasks and celebrations" href="/calendar" />
        <Li icon="video" title="Meetings" sub="Join, answer and check in" href="/messages/meetings" />
        <Li icon="arch" title="Archived and ended" sub="Spaces you can read but not post in" href="/messages/archived" />
        <Li icon="bell" title="Notifications" sub="Mentions, messages and reminders" onClick={go(<NotifySettings />)} />
        <Li icon="lock" title="Privacy" sub="Online status and read receipts" onClick={go(<PrivacySettings />)} />
      </Set>
    </Sheet>
  );
}

const MUTE: [string, number | null][] = [["1 hour", 1], ["8 hours", 8], ["Until I turn it back on", null]];
export function MuteSheet({ id, name, onDone }: { id: string; name: string; onDone?: () => void }) {
  const close = useClose();
  const mine = useMine(id);
  return (
    <Sheet title={`Mute ${name}`}>
      <Err>{mine.error}</Err>
      <Set>
        {MUTE.map(([label, muteHours]) => (
          <Li key={label} icon="bellOff" title={label} onClick={async () => (await mine.set({ muteHours }, { muted: true })) && (onDone?.(), close())} />
        ))}
      </Set>
    </Sheet>
  );
}

/** How you keep a conversation: pinned, muted, put away. */
export function useMine(id: string) {
  const { patch, reload } = useSpaces();
  const [error, setError] = useState<string | null>(null);
  const set = async (body: object, show: Partial<ConversationSummaryDto> = {}) => {
    patch(id, show);
    try {
      const c = await api<ConversationSummaryDto>(`/conversations/${id}/mine`, { method: "PUT", body });
      patch(id, c);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      void reload();
      return false;
    }
  };
  return { set, error };
}

export function RowMenu({ c }: { c: ConversationSummaryDto }) {
  const { open } = useLayers();
  const close = useClose();
  const confirm = useConfirm();
  const router = useRouter();
  const { reload } = useSpaces();
  const { me } = useSession();
  const mine = useMine(c.id);
  const [copied, setCopied] = useState(false);
  const fixed = c.kind === "general";
  const away = c.shelf === "archived";
  const act = (body: object, show: Partial<ConversationSummaryDto>) => async () => (await mine.set(body, show)) && close();
  const then = (el: React.ReactNode) => () => {
    close();
    open(() => el);
  };
  const path = openOf(c);
  return (
    <Sheet title={nameOf(c)}>
      <Err>{mine.error}</Err>
      <Set>
        {!fixed && !away && !c.archived && <Li icon="pin" title={c.pinned ? "Unpin" : "Pin to top"} onClick={act({ pinned: !c.pinned }, { pinned: !c.pinned })} />}
        {c.unread ? (
          <Li
            icon="check"
            title="Mark as read"
            onClick={async () => {
              await api(`/conversations/${c.id}/read`, { method: "POST", body: { seq: Number.MAX_SAFE_INTEGER } }).catch(() => {});
              await reload();
              close();
            }}
          />
        ) : (
          <Li icon="mark" title="Mark as unread" onClick={act({ markedUnread: true }, { unread: 1 })} />
        )}
        {c.muted ? <Li icon="bell" title="Unmute" onClick={act({ muteHours: 0 }, { muted: false })} /> : <Li icon="bellOff" title="Mute" onClick={then(<MuteSheet id={c.id} name={nameOf(c)} />)} />}
        <Li icon="mark" title={c.favourite ? "Remove bookmark" : "Bookmark"} sub={c.favourite ? undefined : "Keep it in Favourites"} onClick={act({ favourite: !c.favourite }, { favourite: !c.favourite })} />
        <Li
          icon="link"
          title={copied ? "Link copied" : "Copy link"}
          sub="Opens for people who are in it"
          onClick={() => {
            void navigator.clipboard?.writeText(location.origin + path).then(() => {
              setCopied(true);
              setTimeout(close, 900);
            });
          }}
        />
        {!fixed && !c.archived && <Li icon="arch" title={away ? "Unarchive" : "Archive"} sub={away ? "Move it back to Recent" : "Hide it from Recent. Find it in Archived"} onClick={act({ shelf: away ? null : "archived" }, { shelf: away ? null : "archived" })} />}
        {c.spaceId && <Li icon="info" title="Space details" onClick={then(<SpacePanel id={c.spaceId} />)} />}
        {c.kind === "direct" && c.otherPersonId && <Li icon="users" title="View profile" onClick={then(<PersonPanel id={c.otherPersonId} />)} />}
        {c.kind === "cell" && !c.archived && (
          <Li
            icon="out"
            danger
            title="Leave Cell"
            onClick={() => {
              close();
              confirm(`Leave ${c.title}?`, "You will stop getting messages from this Cell. A leader can add you back.", "Leave Cell", async () => {
                await api(`/spaces/${c.id}/people/${me!.person.id}`, { method: "DELETE" });
                await reload();
                router.push("/messages");
              });
            }}
          />
        )}
      </Set>
      {fixed && <Note2>This chat is always pinned at the top.</Note2>}
    </Sheet>
  );
}
