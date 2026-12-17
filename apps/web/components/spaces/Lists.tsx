"use client";
// The screens behind the home shortcuts: search, favourites, drafts and
// scheduled, files, archived, and spaces you could join.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { mergeFor, type BroadcastResultDto, type BrowseSpaceDto, type CelebrationDto, type CelebrationSetting, type ConversationSummaryDto, type DirectoryPersonDto, type RecentFileDto, type SavedMessageDto, type ScheduledDto, type SpaceSearchDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { fileSize, isImage, shortWhen, uploadFile } from "../chat/kit";
import { shortDay } from "./Bubble";
import { sendsAt } from "./Compose";
import { JoinCode } from "./Create";
import { useDrafts, writeDraft } from "./drafts";
import { ConvAv, nameOf, placeOf } from "./faces";
import { ChatRow, RowMenu, isLive, openOf } from "./Home";
import { Av, Btn, Empty, Err, Grp, Ic, IconBtn, Li, Note, PURPOSE, Panel, Rad, Role, Row, SPACE_LABEL, Sec, Set, Sheet, Skel, SpaceAv, Tabs, Tile, View, useClose, useConfirm, useLayers, members } from "./kit";
import { useSpaces } from "./live";
import { PersonPanel } from "./People";

// ---- Search ----

type STab = "people" | "spaces" | "messages" | "files";
export function SearchView() {
  const { me } = useSession();
  const { list } = useSpaces();
  const { open } = useLayers();
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [tab, setTab] = useState<STab>("people");
  const dir = useApi<DirectoryPersonDto[]>("/people/directory");
  const found = useApi<SpaceSearchDto>(asked ? `/spaces/search?q=${encodeURIComponent(asked)}` : null);
  useEffect(() => {
    const t = setTimeout(() => setAsked(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const s = q.trim().toLowerCase();
  const people = (dir.data ?? []).filter((p) => p.personId !== me?.person.id && p.fullName.toLowerCase().includes(s));
  const spaces = list.filter((c) => c.spaceId && `${c.title} ${c.spaceName}`.toLowerCase().includes(s));
  const none = <Empty n="search" title={s ? "No results" : "Search Spaces"}>{s ? "Try another word or name." : "Find people, spaces, messages and files."}</Empty>;
  const waiting = !!asked && !found.data && !found.error;
  return (
    <div className="sp-view">
      <div className="sp-pad" />
      <div className="sp-top">
        <IconBtn n="back" s={24} label="Back" href="/messages" />
        <input type="search" autoFocus placeholder="Search" aria-label="Search Spaces" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
      </div>
      <Tabs items={[["people", "People"], ["spaces", "Spaces"], ["messages", "Messages"], ["files", "Files"]]} value={tab} onChange={setTab} />
      <div className="sp-scroll">
        <div className="sp-wide" style={{ paddingBottom: 40 }}>
          {tab === "people" &&
            (!dir.data ? (
              <Skel />
            ) : !people.length ? (
              none
            ) : (
              <Grp>
                {people.map((p) => (
                  <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} s={48} />} title={p.fullName} sub={p.department ?? "Member"} onClick={() => open(() => <PersonPanel id={p.personId} />)} />
                ))}
              </Grp>
            ))}
          {tab === "spaces" &&
            (!spaces.length ? (
              none
            ) : (
              <Grp>
                {spaces.map((c) => (
                  <Row key={c.id} href={openOf(c)} lead={<ConvAv c={c} s={48} />} title={nameOf(c)} sub={placeOf(c, list) ?? `${members(c.memberCount)}`} />
                ))}
              </Grp>
            ))}
          {tab === "messages" &&
            (waiting ? (
              <Skel />
            ) : !asked || !found.data?.messages.length ? (
              none
            ) : (
              <Grp>
                {found.data.messages.map((m) => (
                  <Row key={`${m.id}:${m.at}`} href={`/messages/${m.conversationId}?m=${m.id}`} lead={<Tile soft n="thread" s={48} />} title={m.title} sub={`${m.senderName.split(" ")[0]}: ${m.body}`} end={<span className="when">{shortWhen(m.at)}</span>} />
                ))}
              </Grp>
            ))}
          {tab === "files" &&
            (waiting ? (
              <Skel />
            ) : !asked || !found.data?.files.length ? (
              none
            ) : (
              <Grp>
                {found.data.files.map((f) => (
                  <FileRow key={f.id} f={f} />
                ))}
              </Grp>
            ))}
        </div>
      </div>
    </div>
  );
}

// ---- Files ----

export type FileLike = Pick<RecentFileDto, "id" | "conversationId" | "name" | "mime" | "size" | "url"> & { uploaderName: string };
const kindIcon = (mime: string) => (isImage(mime) ? "image" : mime.startsWith("audio/") ? "vol" : "file");

function FileRow({ f }: { f: FileLike }) {
  const { open } = useLayers();
  const { list } = useSpaces();
  const c = list.find((x) => x.id === f.conversationId);
  return <Row lead={<Tile n={kindIcon(f.mime)} s={48} />} title={f.name} sub={[fileSize(f.size), f.uploaderName, c && nameOf(c)].filter(Boolean).join(" · ")} onClick={() => open(() => <FilePanel f={f} />)} />;
}

export function FilePanel({ f }: { f: FileLike }) {
  const { open } = useLayers();
  const { list } = useSpaces();
  const c = list.find((x) => x.id === f.conversationId);
  const [bad, setBad] = useState(false);
  return (
    <Panel title={f.name}>
      <div style={{ padding: 16 }}>
        {isImage(f.mime) && !bad ? (
          <a href={`${f.url}?inline=1`} target="_blank" rel="noopener" style={{ display: "block" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- private, behind the session cookie */}
            <img src={`${f.url}?inline=1`} alt={f.name} onError={() => setBad(true)} style={{ width: "100%", maxHeight: 420, objectFit: "contain", borderRadius: 20, background: "var(--s1)" }} />
          </a>
        ) : (
          <div className="sp-img" style={{ width: "100%", height: 260, margin: 0, borderRadius: 20, background: "var(--s1)", border: "1px solid var(--ln)", color: "var(--t2)" }}>
            <Ic n={kindIcon(f.mime)} s={56} />
          </div>
        )}
        {f.mime.startsWith("audio/") && <audio controls src={`${f.url}?inline=1`} style={{ width: "100%", marginTop: 12 }} />}
        <h2 style={{ margin: "16px 4px 2px", fontSize: 20, wordBreak: "break-word" }}>{f.name}</h2>
        <p style={{ margin: "0 4px", color: "var(--t2)", fontSize: 14 }}>
          {fileSize(f.size)} · Shared by {f.uploaderName}
          {c && ` in ${nameOf(c)}`}
        </p>
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          {c && <Btn half alt href={openOf(c)}>Open {c.spaceId ? "space" : "chat"}</Btn>}
          <Btn half onClick={() => open(() => <ShareFile f={f} />)}>Share</Btn>
        </div>
        <a href={f.url} download={f.name} className="sp-btn alt full" style={{ marginTop: 10 }}>
          Download
        </a>
      </div>
    </Panel>
  );
}

/** A copy goes to the other chat, so people there can open it. */
function ShareFile({ f }: { f: FileLike }) {
  const { list } = useSpaces();
  const close = useClose();
  const { busy, error, run } = useAction();
  const [done, setDone] = useState<number | null>(null);
  return (
    <Sheet title="Share to">
      <Err>{error}</Err>
      {busy && <p role="status" style={{ margin: "0 4px 10px", color: "var(--t2)", fontSize: 14 }}>Sharing… {done !== null && `${Math.round(done * 100)}%`}</p>}
      {list
        .filter((c) => isLive(c) && !c.topicsOn && c.id !== f.conversationId)
        .map((c) => (
          <Row
            key={c.id}
            lead={<ConvAv c={c} />}
            title={nameOf(c)}
            sub={placeOf(c, list)}
            onClick={() =>
              !busy &&
              void run(async () => {
                const res = await fetch(f.url, { credentials: "same-origin" });
                if (!res.ok) throw new Error("That file could not be opened");
                await uploadFile(c.id, new File([await res.blob()], f.name, { type: f.mime }), setDone);
                close();
              })
            }
          />
        ))}
    </Sheet>
  );
}

export function FilesView() {
  const l = useApi<RecentFileDto[]>("/files/recent");
  const [tab, setTab] = useState<"all" | "img" | "doc">("all");
  const rows = l.data?.filter((f) => tab === "all" || (tab === "img") === isImage(f.mime));
  return (
    <View title="Files" tabs={<Tabs items={[["all", "All"], ["img", "Photos"], ["doc", "Documents"]]} value={tab} onChange={setTab} />}>
      {!rows ? (
        l.error ? <Empty n="wifi" title="Could not load files">{l.error.message}</Empty> : <Skel />
      ) : !rows.length ? (
        <Empty n="file" title="No files">Files shared in your spaces will be kept here.</Empty>
      ) : (
        <Grp>
          {rows.map((f) => (
            <FileRow key={f.id} f={f} />
          ))}
        </Grp>
      )}
    </View>
  );
}

// ---- Favourites ----

export function SavedView() {
  const { list } = useSpaces();
  const l = useApi<SavedMessageDto[]>("/messages/saved");
  const chats = list.filter((c) => c.favourite);
  return (
    <View title="Favourites">
      {!l.data ? (
        l.error ? <Empty n="wifi" title="Could not load favourites">{l.error.message}</Empty> : <Skel />
      ) : !l.data.length && !chats.length ? (
        <Empty n="mark" title="No favourites yet">Open any message and tap Add to favourites. Only you can see them.</Empty>
      ) : (
        <>
          {chats.length > 0 && (
            <>
              <Sec>Bookmarked chats</Sec>
              <Grp>
                {chats.map((c) => (
                  <Row key={c.id} href={openOf(c)} lead={<ConvAv c={c} s={48} />} title={nameOf(c)} sub={placeOf(c, list)} />
                ))}
              </Grp>
              {l.data.length > 0 && <Sec>Messages</Sec>}
            </>
          )}
          {l.data.length > 0 && (
            <Grp>
              {l.data.map((m) => (
                <Row key={`${m.id}:${m.at}`} href={`/messages/${m.conversationId}?m=${m.id}`} lead={<Av id={m.senderId} name={m.senderName} s={48} />} title={m.senderName} sub={m.text} sub2={m.title} end={<span className="when">{shortWhen(m.at)}</span>} />
              ))}
            </Grp>
          )}
        </>
      )}
    </View>
  );
}

// ---- Drafts and scheduled ----

function DraftArt({ later }: { later?: boolean }) {
  const br = "var(--br)", ac = "var(--ac)", tx = "var(--tx)";
  return (
    <svg viewBox="0 0 140 120" width="140" height="120" aria-hidden>
      <ellipse cx="70" cy="108" rx="40" ry="5" fill="var(--ln)" />
      {later ? (
        <>
          <rect x="26" y="34" width="88" height="62" rx="12" fill={br} />
          <path d="M28 40l42 30 42-30" stroke="#fff" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity=".85" />
          <circle cx="104" cy="34" r="22" fill={tx} />
          <circle cx="104" cy="34" r="18" fill="none" stroke={br} strokeWidth="3" />
          <path d="M104 24v10l7 4" stroke={br} strokeWidth="3.5" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <>
          <rect x="34" y="26" width="60" height="74" rx="10" fill={br} opacity=".4" transform="rotate(-9 64 63)" />
          <rect x="42" y="20" width="60" height="76" rx="10" fill={br} />
          <path d="M54 40h36M54 52h36M54 64h20" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".85" />
          <path d="M80 66l22-22 8 8-22 22-10 2z" fill={ac} />
          <path d="M80 66l-2 10 10-2" fill="#fff" opacity=".9" />
          <path d="M54 76h14" stroke={ac} strokeWidth="4" strokeLinecap="round" strokeDasharray="1 8" />
        </>
      )}
    </svg>
  );
}
const ArtEmpty = ({ later, title, children }: { later?: boolean; title: string; children: ReactNode }) => (
  <div className="sp-empty" style={{ paddingTop: 56 }}>
    <DraftArt later={later} />
    <b style={{ marginTop: 16 }}>{title}</b>
    <p>{children}</p>
  </div>
);

export function DraftsView({ first }: { first: "drafts" | "scheduled" }) {
  const { list, can } = useSpaces();
  const { open } = useLayers();
  const [tab, setTab] = useState(first);
  const drafts = useDrafts(list.map((c) => c.id));
  const later = useApi<ScheduledDto[]>("/scheduled");
  const cel = useApi<CelebrationDto[]>(can.admin ? "/celebrations" : null);
  const set = useApi<CelebrationSetting>(can.admin ? "/celebrations/settings" : null);
  const auto = (cel.data ?? []).filter((c) => c.state === "automatic" && c.daysUntil <= 14);
  const mine = list.filter((c) => drafts[c.id]);
  const waiting = (later.data?.length ?? 0) + auto.length;
  return (
    <View title="Drafts and scheduled" tabs={<Tabs items={[["drafts", `Drafts${mine.length ? ` · ${mine.length}` : ""}`], ["scheduled", `Scheduled${waiting ? ` · ${waiting}` : ""}`]]} value={tab} onChange={setTab} />}>
      {tab === "drafts" ? (
        !mine.length ? (
          <ArtEmpty title="Unfinished thoughts live here">Start writing anywhere and leave it. It waits here until you come back to finish and send.</ArtEmpty>
        ) : (
          <>
            <Grp>
              {mine.map((c) => (
                <div key={c.id} style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <Row href={`/messages/${c.id}`} lead={<ConvAv c={c} />} title={nameOf(c)} sub={drafts[c.id]} />
                  </span>
                  <IconBtn n="trash" s={20} label={`Delete draft to ${nameOf(c)}`} onClick={() => writeDraft(c.id, "")} />
                </div>
              ))}
            </Grp>
            <Note>Drafts are kept on this device.</Note>
          </>
        )
      ) : !later.data ? (
        later.error ? <Empty n="wifi" title="Could not load scheduled messages">{later.error.message}</Empty> : <Skel n={2} />
      ) : !waiting ? (
        <ArtEmpty later title="Nothing waiting to go out">Pick the right moment for a message: Monday morning, after service, or a birthday.</ArtEmpty>
      ) : (
        <>
          {later.data.length > 0 && (
            <Grp>
              {later.data.map((s) => (
                <Row key={s.id} lead={<Tile n="clock" s={48} />} title={s.label} sub={s.body} sub2={s.error ? <span style={{ color: "var(--dg)" }}>Not sent. {s.error}</span> : `Sends ${sendsAt(s.sendAt)}`} onClick={() => open(() => <ScheduledSheet s={s} onChange={later.reload} />)} />
              ))}
            </Grp>
          )}
          {auto.length > 0 && (
            <>
              <Sec>Automatic greetings</Sec>
              <Grp>
                {auto.map((c) => (
                  <Row
                    key={c.personId + c.kind}
                    href="/celebrations"
                    lead={<Tile n={c.kind === "birthday" ? "cake" : "heart"} s={48} />}
                    title={c.fullName}
                    sub={set.data ? mergeFor((c.kind === "birthday" ? set.data.birthdayText : set.data.anniversaryText).replace(/\{years\}/g, String(c.years ?? "")), { fullName: c.fullName, title: c.title, name: c.preferredName }) : undefined}
                    sub2={`Sends ${shortDay(`${c.on}T12:00:00`)}${set.data ? `, ${hourLabel(set.data.hour)}` : ""}`}
                  />
                ))}
              </Grp>
            </>
          )}
        </>
      )}
    </View>
  );
}
export const hourLabel = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`;

function ScheduledSheet({ s, onChange }: { s: ScheduledDto; onChange: () => Promise<void> }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const { reload } = useSpaces();
  const act = (fn: () => Promise<unknown>) =>
    void run(async () => {
      await fn();
      await onChange();
      void reload();
      close();
    });
  return (
    <Sheet title="Scheduled message">
      <Set>
        <Li icon="users" title="To" sub={s.label} />
        <Li icon="clock" title={s.error ? "Not sent" : "Sends"} sub={s.error ?? sendsAt(s.sendAt)} />
        <Li icon="edit" title="Message" sub={<span style={{ whiteSpace: "pre-wrap" }}>{s.body}</span>} />
      </Set>
      <Err>{error}</Err>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
        <Btn disabled={busy} onClick={() => act(() => api<BroadcastResultDto>(`/scheduled/${s.id}/send`, { method: "POST" }))}>{s.error ? "Try again now" : "Send now"}</Btn>
        <Btn danger disabled={busy} onClick={() => act(() => api(`/scheduled/${s.id}`, { method: "DELETE" }))}>{s.error ? "Delete" : "Cancel schedule"}</Btn>
      </div>
    </Sheet>
  );
}

// ---- Archived ----

export function ArchivedView() {
  const { list, loaded, patch } = useSpaces();
  const { open } = useLayers();
  const router = useRouter();
  const confirm = useConfirm();
  const roots = useMemo(() => list.filter((c) => c.kind !== "channel" && c.kind !== "topic" && c.shelf !== "cleared"), [list]);
  const spaces = roots.filter((c) => c.archived);
  const mine = roots.filter((c) => !c.archived && c.shelf === "archived");
  const [sel, setSel] = useState<string[] | null>(null);
  const clear = () =>
    confirm(`Remove ${sel!.length} ${sel!.length === 1 ? "space" : "spaces"}?`, "They are cleared from your Archived list. Other members are not affected.", "Remove", async () => {
      for (const id of sel!) {
        await api<ConversationSummaryDto>(`/conversations/${id}/mine`, { method: "PUT", body: { shelf: "cleared" } });
        patch(id, { shelf: "cleared" });
      }
      setSel(null);
    });
  return (
    <div className="sp-view">
      <div className="sp-pad" />
      <div className="sp-top">
        <IconBtn n="back" s={24} label="Back" href="/messages" />
        <h1 className="sp-h1">Archived</h1>
        {spaces.length > 0 && <Btn small alt onClick={() => setSel(sel ? null : [])}>{sel ? "Done" : "Select"}</Btn>}
      </div>
      <div className="sp-scroll">
        <div className="sp-wide" style={{ paddingBottom: sel ? 120 : 40 }}>
          {!loaded ? (
            <Skel />
          ) : !spaces.length && !mine.length ? (
            <Empty n="arch" title="Nothing archived">Archived Cells and chats you put away are kept here to read.</Empty>
          ) : (
            <>
              {spaces.length > 0 && (
                <>
                  <Sec>Spaces</Sec>
                  <Grp>
                    {spaces.map((c) => (
                      <Row
                        key={c.id}
                        lead={<ConvAv c={c} s={48} />}
                        title={nameOf(c)}
                        sub={`Archived${c.spaceKind === "cell" ? ` · ${PURPOSE[c.purpose]}` : ""}`}
                        end={sel && <Rad on={sel.includes(c.id)} />}
                        onClick={() => (sel ? setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id]) : router.push(`/messages/${c.id}`))}
                      />
                    ))}
                  </Grp>
                </>
              )}
              {mine.length > 0 && (
                <>
                  <Sec>Archived by you</Sec>
                  <Grp>
                    {mine.map((c) => (
                      <ChatRow key={c.id} c={c} onHold={() => open(() => <RowMenu c={c} />)} />
                    ))}
                  </Grp>
                  <Note>Touch and hold a chat (or right-click) to unarchive it.</Note>
                </>
              )}
              {spaces.length > 0 && !sel && <Note>Tap Select to remove spaces you no longer take part in. Removing only clears them from your list.</Note>}
            </>
          )}
        </div>
      </div>
      {sel && (
        <div className="sp-selbar">
          <Btn half alt onClick={() => setSel(sel.length === spaces.length ? [] : spaces.map((c) => c.id))}>{sel.length === spaces.length ? "Clear" : "Select all"}</Btn>
          <Btn half danger disabled={!sel.length} onClick={clear}>Remove{sel.length ? ` (${sel.length})` : ""}</Btn>
        </div>
      )}
    </div>
  );
}

// ---- Browse ----

export function BrowseView() {
  const l = useApi<BrowseSpaceDto[]>("/spaces/browse");
  const { open } = useLayers();
  const group = (kind: "dept" | "cell", title: string) => {
    const rows = l.data!.filter((s) => s.kind === kind);
    return (
      <>
        <Sec>{title}</Sec>
        {!rows.length ? (
          <p style={{ margin: "0 20px", color: "var(--t2)", fontSize: 14 }}>Nothing to join right now.</p>
        ) : (
          <Grp>
            {rows.map((s) => (
              <Row key={s.id} lead={<SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} s={48} />} title={s.name} sub={`${s.kind === "cell" ? `${PURPOSE[s.purpose]} · ` : ""}${members(s.memberCount)}`} end={<Role plain={s.join !== "waiting"}>{s.join === "waiting" ? "Pending" : s.join === "ask" ? "Request" : "Join"}</Role>} onClick={() => open(() => <JoinSheet s={s} onJoined={l.reload} />)} />
            ))}
          </Grp>
        )}
      </>
    );
  };
  return (
    <View title="Browse spaces">
      <Grp>
        <Row lead={<span className="sp-av sq s1" style={{ width: 48, height: 48, color: "var(--ac)" }}><Ic n="link" s={22} /></span>} title="Join with an invite code" sub="From the leader of a Cell" onClick={() => open(() => <JoinCode />)} />
      </Grp>
      {!l.data ? (
        l.error ? <Empty n="wifi" title="Could not load spaces">{l.error.message}</Empty> : <Skel />
      ) : (
        <>
          {group("dept", "Departments you can join")}
          {group("cell", "Cells you can find")}
        </>
      )}
    </View>
  );
}

function JoinSheet({ s, onJoined }: { s: BrowseSpaceDto; onJoined: () => Promise<void> }) {
  const close = useClose();
  const router = useRouter();
  const { reload } = useSpaces();
  const { busy, error, run } = useAction();
  return (
    <Sheet title={s.name}>
      <div className="sp-hero" style={{ paddingTop: 4 }}>
        <SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} s={72} />
        <h2>{s.name}</h2>
        <p>
          {s.kind === "cell" && `${PURPOSE[s.purpose]} · `}
          {SPACE_LABEL[s.kind]} · {members(s.memberCount)}
        </p>
      </div>
      <p style={{ margin: "10px 6px 16px", color: "var(--t2)", fontSize: 15, lineHeight: 1.45, textAlign: "center" }}>{s.description}</p>
      {s.join !== "open" && <p style={{ margin: "0 6px 14px", color: "var(--t2)", fontSize: 13, textAlign: "center" }}>A department head or admin approves new members.</p>}
      <Err>{error}</Err>
      {s.join === "waiting" ? (
        <Btn alt disabled>Request sent</Btn>
      ) : (
        <Btn
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api(`/spaces/${s.id}/join`, { method: "POST" });
              await onJoined();
              await reload();
              close();
              if (s.join === "open") router.push(`/messages/${s.id}`);
            })
          }
        >
          {busy ? "One moment…" : s.join === "ask" ? "Request to join" : "Join Cell"}
        </Btn>
      )}
    </Sheet>
  );
}
