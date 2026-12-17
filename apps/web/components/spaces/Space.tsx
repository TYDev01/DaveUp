"use client";
// A space from the inside: its home with channels, its details (members, files,
// settings), channels with their topics, and the people asking to join.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TOPIC_EMOJI, channelName, type CalledDto, type ChannelDetailDto, type ChannelDto, type FileDto, type SpaceDto, type SpaceMemberDto, type SpaceMeetingDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { useCalls } from "../call/CallProvider";
import { fileSize, isImage, shortWhen } from "../chat/kit";
import { shortDay } from "./Bubble";
import { MessageMembers } from "./Compose";
import { FilePanel } from "./Lists";
import { MeetingRow } from "./Meetings";
import { AddPeople, NamesPanel, PersonPanel } from "./People";
import { SpacePhotoSheet } from "./PhotoSheet";
import { AskPanel } from "./Questions";
import { Av, Badge, Btn, Chev, Choice, Empty, Err, Grp, Ic, IconBtn, Lbl, Li, Note, PURPOSE, Panel, Rad, Role, Row, SPACE_LABEL, Sec, Set, Sheet, Skel, SpaceAv, Tabs, Tile, Toggle, useClose, useConfirm, useLayers } from "./kit";
import { useSpaces } from "./live";

const kindOf = (s: SpaceDto) => (s.kind === "cell" ? PURPOSE[s.purpose] : SPACE_LABEL[s.kind]);
const chIcon = (c: { topicsOn: boolean; everyone: boolean }) => (c.topicsOn ? "thread" : c.everyone ? "hash" : "lock");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const roleLabel = (s: Pick<SpaceDto, "kind">, m: SpaceMemberDto) => (m.role === "leader" ? (s.kind === "dept" ? "Head" : s.kind === "general" ? "Admin" : "Leader") : m.isAdmin && s.kind === "general" ? "Admin" : null);

/** One space, refreshed when something about it changes. */
function useSpace(id: string) {
  const s = useApi<SpaceDto>(`/spaces/${id}`);
  const { list } = useSpaces();
  useRealtimeEvent((e) => {
    if (e.type === "activity" || (e.type === "conversation" && (e.conversationId === id || s.data?.channels.some((c) => c.id === e.conversationId)))) void s.reload();
  });
  const unread = list.filter((c) => c.spaceId === id).map((c) => c.unread).join();
  useEffect(() => {
    if (s.data) void s.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);
  return s;
}

// ---- Space home ----

export function SpaceHome({ id, requests }: { id: string; requests?: boolean }) {
  const { data: s, error, reload } = useSpace(id);
  const { open } = useLayers();
  const { features } = useRealtime();
  const { can } = useSpaces();
  const calls = useCalls();
  const router = useRouter();
  const meetings = useApi<{ upcoming: SpaceMeetingDto[]; past: SpaceMeetingDto[] }>(s?.mine ? `/space-meetings?conversationId=${id}` : null);
  const files = useApi<FileDto[]>(s?.mine ? `/conversations/${id}/files` : null);
  // From a notification: straight to the people waiting.
  useEffect(() => {
    if (!requests) return;
    const t = setTimeout(() => open(() => <RequestsPanel id={id} />), 0);
    return () => clearTimeout(t);
  }, [requests, id, open]);
  if (!s)
    return (
      <div className="sp-view">
        <div className="sp-pad" />
        <div className="sp-top">
          <IconBtn n="back" s={24} label="Back" href="/messages" />
        </div>
        {error ? <Empty n="lock" title="This space is not available" action={<Btn half href="/messages">Back to Spaces</Btn>}>You may have left it, or it was removed.</Empty> : <Skel />}
      </div>
    );
  const details = (tab: Tab = "m") => open(() => <SpacePanel id={id} tab={tab} />);
  const live = !s.archived;
  const openChannel = (c: ChannelDto) => {
    if (!c.mine) return open(() => <JoinChannel s={s} c={c} onJoined={reload} />);
    router.push(c.topicsOn ? `/messages/channels/${c.id}` : `/messages/${c.id}`);
  };
  return (
    <div className="sp-view" key={id}>
      <div className="sp-pad" />
      <div className="sp-ch">
        <IconBtn n="back" s={24} label="Back" href="/messages" />
        <button type="button" className="who" onClick={() => details()}>
          <SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} s={44} />
          <div>
            <b>{s.name}</b>
            <small>
              {kindOf(s)} · {plural(s.members.length, "member")}
              {s.archived && " · Archived"}
            </small>
          </div>
        </button>
        <IconBtn n="info" label="Space details" onClick={() => details()} />
      </div>
      <div className="sp-scroll">
        <div className="sp-wide" style={{ paddingBottom: 40 }}>
          <div className="sp-acts">
            {live && s.mine && can.lead && features?.calls && (
              <button type="button" className="sp-act" onClick={() => calls.request(s.id, "video", s.name, false)}>
                <Ic n="video" s={22} />
                Meet
              </button>
            )}
            {([["m", "users", "Members"], ["f", "file", "Files"], ["s", "tool", "Settings"]] as const).map(([t, icon, label]) => (
              <button key={t} type="button" className="sp-act" onClick={() => details(t)}>
                <Ic n={icon} s={22} />
                {label}
              </button>
            ))}
          </div>
          {s.description && <p style={{ margin: "2px 20px 4px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45 }}>{s.description}</p>}
          {s.requests.length > 0 && <Row lead={<Tile n="users" soft />} title="Join requests" sub={`${s.requests.length} waiting for approval`} end={<Badge n={s.requests.length} />} onClick={() => open(() => <RequestsPanel id={id} />)} />}
          <p className="sp-sec">
            Channels
            <button type="button" className="sp-ib" aria-label="What are channels?" style={{ width: 44, height: 44, margin: "-12px -12px -12px 0", color: "var(--t2)" }} onClick={() => open(() => <ChannelHelp />)}>
              <Ic n="info" s={18} />
            </button>
          </p>
          <Grp>
            {s.channels.map((c) => (
              <Row
                key={c.id}
                lead={<Tile n={chIcon(c)} />}
                title={c.name}
                unread={c.unread > 0}
                sub={`${plural(c.memberCount, "member")}${c.topicsOn ? ` · ${plural(c.topicCount, "topic")}` : c.preview ? ` · ${c.preview}` : ""}`}
                end={<span className="end">{!c.mine ? <Role plain>Join</Role> : c.unread > 0 && <Badge n={c.unread} />}</span>}
                onClick={() => openChannel(c)}
              />
            ))}
            {s.canManage && live && <Row lead={<Tile n="plus" soft accent />} accent title="New channel" onClick={() => open(() => <NewChannel s={s} onMade={reload} />)} />}
          </Grp>
          {s.canManage && live && (
            <Grp style={{ marginTop: 10 }}>
              <Row lead={<Tile n="send" />} title="Message members" sub="Post here, send as DMs, or both" onClick={() => open(() => <MessageMembers spaceId={id} />)} />
            </Grp>
          )}
          {!!meetings.data?.upcoming.length && (
            <>
              <Sec>Upcoming meetings</Sec>
              <Grp>
                {meetings.data.upcoming.map((m) => (
                  <MeetingRow key={m.id} m={m} />
                ))}
              </Grp>
            </>
          )}
          {!!files.data?.length && (
            <>
              <Sec>Recent files</Sec>
              <Grp>
                {files.data.slice(0, 4).map((f) => (
                  <Row key={f.id} lead={<Tile soft n={isImage(f.mime) ? "image" : "file"} />} title={f.name} sub={`${fileSize(f.size)} · ${f.uploaderName}`} onClick={() => open(() => <FilePanel f={{ ...f, conversationId: id }} />)} />
                ))}
              </Grp>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ChannelHelp() {
  return (
    <Sheet title="Channels and topics">
      <p style={{ margin: "0 4px 14px", color: "var(--t2)", fontSize: 15, lineHeight: 1.5 }}>A space is the whole group. Inside it, channels are units, and topics are discussions inside a unit.</p>
      <Set>
        <Li icon="hash" title="Channels are units" sub="Like Photography or Videography in a Media department. Each has its own members" />
        <Li icon="lock" title="Open or private" sub="Open channels can be joined by anyone in the space. Private ones are added by leaders" />
        <Li icon="thread" title="Topics are discussions" sub="Titled threads in a channel, like Sunday shoot. Leaders can turn topics on per channel" />
        <Li icon="users" title="General is for everyone" sub="Every space has a general channel for all members" />
      </Set>
    </Sheet>
  );
}

function JoinChannel({ s, c, onJoined }: { s: SpaceDto; c: ChannelDto; onJoined: () => void }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const { reload } = useSpaces();
  return (
    <Sheet title={`#${c.name}`}>
      <div className="sp-hero" style={{ paddingTop: 2 }}>
        <Tile n={c.topicsOn ? "thread" : "hash"} s={64} />
        <h2>#{c.name}</h2>
        <p>
          {plural(c.memberCount, "member")} · {s.name}
        </p>
      </div>
      <p style={{ margin: "10px 6px 16px", color: "var(--t2)", fontSize: 15, lineHeight: 1.45, textAlign: "center" }}>{c.description || "A unit inside this space."}</p>
      <Err>{error}</Err>
      <Btn
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await api(`/channels/${c.id}/join`, { method: "POST" });
            await reload();
            onJoined();
            close();
          })
        }
      >
        {busy ? "Joining…" : "Join channel"}
      </Btn>
    </Sheet>
  );
}

function NewChannel({ s, onMade }: { s: SpaceDto; onMade: () => void }) {
  const close = useClose();
  const { open } = useLayers();
  const { reload } = useSpaces();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [description, setDesc] = useState("");
  const [everyone, setEveryone] = useState(true);
  const [anyone, setAnyone] = useState(false);
  const [topics, setTopics] = useState(false);
  return (
    <Sheet title="New channel">
      <Lbl htmlFor="sp-cn" first>Channel name</Lbl>
      <input id="sp-cn" placeholder="e.g. photography" maxLength={30} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      <Lbl htmlFor="sp-cd">Description (optional)</Lbl>
      <input id="sp-cd" placeholder="What is this unit for?" maxLength={80} value={description} onChange={(e) => setDesc(e.target.value)} />
      <Lbl>Who is in it</Lbl>
      <Set>
        <Choice icon="users" title="Everyone in the space" on={everyone} onPick={() => setEveryone(true)} />
        <Choice icon="lock" title="Selected members" sub="You choose who is added" on={!everyone} onPick={() => setEveryone(false)} />
      </Set>
      {!everyone && (
        <Set style={{ marginTop: 10 }}>
          <Toggle icon="users" title="Anyone in the space can join" sub="Otherwise it stays private" on={anyone} onChange={setAnyone} />
        </Set>
      )}
      <Set style={{ marginTop: 10 }}>
        <Toggle icon="thread" title="Use topics" sub="Titled discussions inside this channel" on={topics} onChange={setTopics} />
      </Set>
      <div style={{ height: 16 }} />
      <Err>{error}</Err>
      <Btn
        disabled={busy || !channelName(name)}
        onClick={() =>
          void run(async () => {
            const c = await api<{ id: string }>(`/spaces/${s.id}/channels`, { method: "POST", body: { name, description, everyone, open: !everyone && anyone, topics } });
            await reload();
            onMade();
            close();
            if (!everyone) open(() => <ChannelPanel id={c.id} adding />);
          })
        }
      >
        {busy ? "Creating…" : "Create channel"}
      </Btn>
    </Sheet>
  );
}

// ---- Topics of a channel ----

export function TopicsView({ id }: { id: string }) {
  const { data: c, error, reload } = useApi<ChannelDetailDto>(`/channels/${id}`);
  const { open } = useLayers();
  const { list } = useSpaces();
  useRealtimeEvent((e) => (e.type === "message" || e.type === "conversation") && void reload());
  useEffect(() => {
    if (c) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.filter((x) => x.parentId === id).map((x) => x.unread).join()]);
  return (
    <div className="sp-view" key={id}>
      <div className="sp-pad" />
      <div className="sp-ch">
        <IconBtn n="back" s={24} label="Back" href={c ? `/messages/spaces/${c.spaceId}` : "/messages"} />
        {c && (
          <button type="button" className="who" onClick={() => open(() => <ChannelPanel id={id} onChange={reload} />)}>
            <Tile n="thread" s={42} />
            <div>
              <b>#{c.name}</b>
              <small>
                {c.spaceName} · {plural(c.members.length, "member")}
              </small>
            </div>
          </button>
        )}
      </div>
      <div className="sp-scroll">
        <div className="sp-wide" style={{ paddingBottom: 40 }}>
          {error && !c ? (
            <Empty n="lock" title="This channel is not available">You may not be in it, or it was removed.</Empty>
          ) : !c ? (
            <Skel />
          ) : (
            <>
              {c.mine && (
                <Grp style={{ marginTop: 8 }}>
                  <Row lead={<Tile n="plus" accent />} accent title="New topic" sub="Start a titled discussion" onClick={() => open(() => <NewTopic id={id} />)} />
                </Grp>
              )}
              <Sec>Topics</Sec>
              {!c.topics.length ? (
                <Empty n="thread" title="No topics yet">Start one for an event, a project or any subject this unit needs to discuss.</Empty>
              ) : (
                <Grp>
                  {c.topics.map((t) => (
                    <Row
                      key={t.id}
                      href={`/messages/${t.id}`}
                      unread={t.unread > 0}
                      lead={<Tile>{t.emoji}</Tile>}
                      title={t.name}
                      sub={t.preview ?? "No messages yet"}
                      end={
                        <span className="end">
                          <span className="when">{shortWhen(t.at)}</span>
                          {t.unread > 0 && <Badge n={t.unread} />}
                        </span>
                      }
                    />
                  ))}
                </Grp>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function NewTopic({ id }: { id: string }) {
  const close = useClose();
  const router = useRouter();
  const { reload } = useSpaces();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState<string>(TOPIC_EMOJI[0]);
  return (
    <Sheet title="New topic">
      <Lbl htmlFor="sp-tn" first>Topic name</Lbl>
      <input id="sp-tn" maxLength={40} placeholder="e.g. Easter outreach" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
      <Lbl>Icon</Lbl>
      <div className="sp-ep" style={{ justifyContent: "flex-start" }}>
        {TOPIC_EMOJI.map((e) => (
          <button key={e} type="button" className={emoji === e ? "on" : ""} aria-pressed={emoji === e} aria-label={`Icon ${e}`} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <div style={{ height: 14 }} />
      <Err>{error}</Err>
      <Btn
        disabled={busy || !name.trim()}
        onClick={() =>
          void run(async () => {
            const t = await api<{ id: string }>(`/channels/${id}/topics`, { method: "POST", body: { name, emoji } });
            await reload();
            close();
            router.push(`/messages/${t.id}`);
          })
        }
      >
        {busy ? "Starting…" : "Start topic"}
      </Btn>
    </Sheet>
  );
}

// ---- Channel: who is in it, and its settings ----

export function ChannelPanel({ id, adding, onChange }: { id: string; adding?: boolean; onChange?: () => void }) {
  const ch = useApi<ChannelDetailDto>(`/channels/${id}`);
  const c = ch.data;
  const { me } = useSession();
  const { open, closeAll } = useLayers();
  const { reload } = useSpaces();
  const router = useRouter();
  const confirm = useConfirm();
  const { error, run } = useAction();
  const [add, setAdd] = useState(!!adding);
  const [sel, setSel] = useState<string[]>([]);
  const space = useApi<SpaceDto>(add && c ? `/spaces/${c.spaceId}` : null);
  const fresh = async () => {
    await ch.reload();
    void reload();
    onChange?.();
  };
  const pool = (space.data?.members ?? []).filter((m) => !c?.members.some((x) => x.personId === m.personId));
  return (
    <Panel title={add ? "Add people" : "Channel members"} right={c?.canManage && !add && !c.main ? <IconBtn n="edit" s={20} label="Edit channel" onClick={() => open(() => <EditChannel id={id} onSaved={fresh} />)} /> : undefined}>
      <Err>{error ?? ch.error?.message}</Err>
      {!c ? (
        !ch.error && <Skel />
      ) : add ? (
        <>
          {!space.data ? (
            <Skel />
          ) : !pool.length ? (
            <Empty n="users" title="Everyone is already in">All space members are in this channel.</Empty>
          ) : (
            <Grp style={{ marginTop: 8 }}>
              {pool.map((p) => (
                <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} />} title={p.fullName} sub={p.department} end={<Rad on={sel.includes(p.personId)} />} onClick={() => setSel((l) => (l.includes(p.personId) ? l.filter((x) => x !== p.personId) : [...l, p.personId]))} />
              ))}
            </Grp>
          )}
          <div style={{ padding: "14px 16px 28px", display: "flex", gap: 10 }}>
            <Btn half alt onClick={() => setAdd(false)}>Not now</Btn>
            <Btn
              half
              disabled={!sel.length}
              onClick={() =>
                void run(async () => {
                  await api(`/channels/${id}/people`, { method: "POST", body: { personIds: sel } });
                  setSel([]);
                  setAdd(false);
                  await fresh();
                })
              }
            >
              Add {sel.length || ""}
            </Btn>
          </div>
        </>
      ) : (
        <>
          <div className="sp-hero" style={{ paddingTop: 6 }}>
            <Tile n={chIcon(c)} s={64} />
            <h2>#{c.name}</h2>
            <p>
              {plural(c.members.length, "member")} · {c.everyone ? "Everyone in the space" : c.open ? "Open to the space" : "Private"}
            </p>
          </div>
          <Grp>
            {c.canManage && !c.everyone && <Row lead={<span className="sp-av s1" style={{ width: 48, height: 48, color: "var(--ac)" }}><Ic n="plus" s={22} /></span>} accent title="Add people" onClick={() => setAdd(true)} />}
            {c.members.map((m) => (
              <Row
                key={m.personId}
                lead={<Av id={m.personId} name={m.fullName} />}
                title={m.personId === me?.person.id ? "You" : m.fullName}
                sub={m.department ?? "Member"}
                end={
                  c.canManage &&
                  !c.everyone &&
                  m.personId !== me?.person.id && (
                    <IconBtn
                      n="x"
                      label={`Remove ${m.fullName}`}
                      onClick={() =>
                        void run(async () => {
                          await api(`/channels/${id}/people/${m.personId}`, { method: "DELETE" });
                          await fresh();
                        })
                      }
                    />
                  )
                }
              />
            ))}
          </Grp>
          {c.everyone ? (
            <Note style={{ marginBottom: 24 }}>Everyone in {c.spaceName} is in this channel automatically.</Note>
          ) : (
            c.mine && (
              <div style={{ padding: "14px 16px 28px" }}>
                <Btn
                  danger
                  onClick={() =>
                    confirm("Leave channel?", c.open ? "You can join again from the space." : "A leader can add you back.", "Leave channel", async () => {
                      await api(`/channels/${id}/people/${me!.person.id}`, { method: "DELETE" });
                      await reload();
                      closeAll();
                      router.push(`/messages/spaces/${c.spaceId}`);
                    })
                  }
                >
                  Leave channel
                </Btn>
              </div>
            )
          )}
        </>
      )}
    </Panel>
  );
}

function EditChannel({ id, onSaved }: { id: string; onSaved: () => void }) {
  const { data: c } = useApi<ChannelDetailDto>(`/channels/${id}`);
  return <Sheet title="Edit channel">{c ? <EditChannelForm c={c} onSaved={onSaved} /> : <Skel n={2} />}</Sheet>;
}
function EditChannelForm({ c, onSaved }: { c: ChannelDetailDto; onSaved: () => void }) {
  const close = useClose();
  const { open, closeAll } = useLayers();
  const router = useRouter();
  const { reload } = useSpaces();
  const confirm = useConfirm();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(c.name);
  const [topics, setTopics] = useState(c.topicsOn);
  const [anyone, setAnyone] = useState(c.open);
  return (
    <>
      <Lbl htmlFor="sp-ecn" first>Channel name</Lbl>
      <input id="sp-ecn" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} disabled={c.main} />
      <Set style={{ marginTop: 14 }}>
        {!c.main && <Toggle icon="thread" title="Use topics" sub="Titled discussions inside this channel" on={topics} onChange={setTopics} />}
        {!c.main && <Li icon="users" title="Members" sub={c.everyone ? "Everyone in the space" : `${c.members.length} selected`} end={<Chev />} onClick={() => open(() => <ChannelPanel id={c.id} />)} />}
        {!c.everyone && <Toggle icon="globe" title="Anyone in the space can join" sub="Otherwise it stays private" on={anyone} onChange={setAnyone} />}
        {c.main && <Li icon="users" title="Everyone in the space" sub="This is the space's own chat. Its name stays general" />}
      </Set>
      <div style={{ height: 16 }} />
      <Err>{error}</Err>
      {!c.main && (
        <>
          <Btn
            disabled={busy || !channelName(name)}
            onClick={() =>
              void run(async () => {
                await api(`/channels/${c.id}`, { method: "PATCH", body: { name, topics, ...(c.everyone ? {} : { open: anyone }) } });
                await reload();
                onSaved();
                close();
              })
            }
          >
            {busy ? "Saving…" : "Save"}
          </Btn>
          <div style={{ height: 10 }} />
          <Btn
            danger
            onClick={() =>
              confirm("Delete channel?", "Its topics and messages will be removed for everyone.", "Delete channel", async () => {
                await api(`/channels/${c.id}`, { method: "DELETE" });
                await reload();
                closeAll();
                router.push(`/messages/spaces/${c.spaceId}`);
              })
            }
          >
            Delete channel
          </Btn>
        </>
      )}
    </>
  );
}

// ---- Space details ----

type Tab = "m" | "f" | "s";

export function SpacePanel({ id, tab: first = "m" }: { id: string; tab?: Tab }) {
  const { data: s, error, reload } = useSpace(id);
  const { me } = useSession();
  const { open } = useLayers();
  const [tab, setTab] = useState<Tab>(first);
  const myId = me?.person.id;
  if (!s) return <Panel title="Space details">{error ? <Empty n="lock" title="This space is not available">You may have left it, or it was removed.</Empty> : <Skel />}</Panel>;
  const live = !s.archived;
  const head = s.kind === "dept" && s.members.find((m) => m.role === "leader");
  const order = [...s.members].sort((a, b) => Number(!!roleLabel(s, b)) - Number(!!roleLabel(s, a)));
  return (
    <Panel title={`${SPACE_LABEL[s.kind]} details`}>
      <div className="sp-hero">
        {s.canManage && live ? (
          <button type="button" className="sp-edav" aria-label="Change space photo" onClick={() => open(() => <SpacePhotoSheet s={s} onSaved={reload} />)}>
            <SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} s={76} />
            <span className="cam">
              <Ic n="camera" s={16} />
            </span>
          </button>
        ) : (
          <SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} s={76} />
        )}
        <h2>{s.name}</h2>
        <p>
          {s.kind === "cell" && `${PURPOSE[s.purpose]} · `}
          {SPACE_LABEL[s.kind]} · {plural(s.members.length, "member")}
          {s.endsOn && ` · Ends ${shortDay(`${s.endsOn}T12:00:00`)}`}
        </p>
        {s.archived && (
          <span className="sp-tag" style={{ marginTop: 6 }}>
            <Ic n="arch" s={12} />
            Archived
          </span>
        )}
      </div>
      {s.description && <p style={{ margin: "4px 24px 8px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45, textAlign: "center" }}>{s.description}</p>}
      {head && (
        <p style={{ margin: "0 24px 8px", textAlign: "center", fontSize: 13, color: "var(--t2)" }}>
          Department head: <b style={{ color: "var(--tx)" }}>{head.fullName}</b>
        </p>
      )}
      {s.canManage && live && (
        <div style={{ padding: "4px 16px 4px" }}>
          <Btn onClick={() => open(() => <MessageMembers spaceId={id} />)}>
            <Ic n="send" s={18} />
            Message members
          </Btn>
        </div>
      )}
      <Tabs items={[["m", "Members"], ["f", "Files"], ["s", "Settings"]]} value={tab} onChange={setTab} />
      {tab === "m" && (
        <div style={{ paddingTop: 8 }}>
          <Grp>
            {s.canManage && live && (
              <>
                <NamesRow s={s} />
                <Row lead={<Tile n="heart" s={48} />} title="Check in with members" sub="Ask how everyone is doing. Answers stay private" onClick={() => open(() => <AskPanel id={id} name={s.name} />)} />
              </>
            )}
            {s.canAdd && live && <Row lead={<span className="sp-av s1" style={{ width: 48, height: 48, color: "var(--ac)" }}><Ic n="plus" s={22} /></span>} accent title="Add people" onClick={() => open(() => <AddPeople s={s} onAdded={reload} />)} />}
            {s.requests.length > 0 && <Row lead={<span className="sp-av s1" style={{ width: 48, height: 48, color: "var(--ac)" }}><Ic n="users" s={22} /></span>} title="Join requests" sub="Waiting for approval" end={<Badge n={s.requests.length} />} onClick={() => open(() => <RequestsPanel id={id} />)} />}
            {order.map((m) => {
              const role = roleLabel(s, m);
              const you = m.personId === myId;
              return (
                <Row
                  key={m.personId}
                  lead={<Av id={m.personId} name={m.fullName} s={48} />}
                  title={you ? "You" : m.fullName}
                  sub={m.department ?? "Member"}
                  end={role && <Role>{role}</Role>}
                  onClick={() => open(() => (!you && s.kind !== "general" && s.canManage && live ? <MemberSheet s={s} m={m} onChange={reload} /> : <PersonPanel id={m.personId} />))}
                />
              );
            })}
          </Grp>
          {s.kind === "dept" && <Note style={{ marginBottom: 20 }}>Members ask to join, or are added by the department head and administrators.</Note>}
          {s.kind === "general" && <Note style={{ marginBottom: 20 }}>Everyone in your organization is here automatically.</Note>}
        </div>
      )}
      {tab === "f" && <SpaceFiles s={s} />}
      {tab === "s" && <SpaceSettings s={s} reload={reload} />}
    </Panel>
  );
}

function NamesRow({ s }: { s: SpaceDto }) {
  const { open } = useLayers();
  const names = useApi<CalledDto[]>(`/spaces/${s.id}/names`);
  const set = names.data?.filter((n) => n.title || n.name).length ?? 0;
  return <Row lead={<Tile n="edit" s={48} />} title="Names and titles" sub={names.data ? `${set} of ${names.data.length} set. For personalized messages` : "For personalized messages"} onClick={() => open(() => <NamesPanel s={s} onClose={() => void names.reload()} />)} />;
}

function SpaceFiles({ s }: { s: SpaceDto }) {
  const files = useApi<FileDto[]>(s.mine ? `/conversations/${s.id}/files` : null);
  const { open } = useLayers();
  if (!s.mine) return <Empty n="lock" title="Only for members">Join this space to see what is shared in it.</Empty>;
  if (!files.data) return files.error ? <Empty n="file" title="Could not load files">{files.error.message}</Empty> : <Skel n={2} />;
  if (!files.data.length) return <Empty n="file" title="No files yet">Photos and documents shared in this space will be kept here.</Empty>;
  return (
    <div className="sp-grid3" style={{ paddingTop: 8 }}>
      {files.data.map((f) => (
        <button key={f.id} type="button" className={`sp-ft${isImage(f.mime) ? "" : " doc"}`} onClick={() => open(() => <FilePanel f={{ ...f, conversationId: s.id }} />)}>
          <Ic n={isImage(f.mime) ? "image" : "file"} s={26} />
          <span style={{ wordBreak: "break-word" }}>{f.name}</span>
        </button>
      ))}
    </div>
  );
}

const NOTIFY = [["all", "All messages", "Every new message"], ["mentions", "Mentions only", "When you are mentioned or replied to"], ["mute", "Mute", "No alerts. Unread dots still show"]] as const;

function PickSheet<T extends string>({ title, items, value, onPick }: { title: string; items: readonly (readonly [T, string, string?])[]; value: T; onPick: (v: T) => Promise<unknown> }) {
  const close = useClose();
  const { error, run } = useAction();
  return (
    <Sheet title={title}>
      <Err>{error}</Err>
      <Set>
        {items.map(([v, name, sub]) => (
          <Choice
            key={v}
            title={name}
            sub={sub}
            on={v === value}
            onPick={() =>
              void run(async () => {
                await onPick(v);
                close();
              })
            }
          />
        ))}
      </Set>
    </Sheet>
  );
}

function SpaceSettings({ s, reload }: { s: SpaceDto; reload: () => Promise<void> }) {
  const { open, closeAll } = useLayers();
  const { me } = useSession();
  const live = useSpaces();
  const router = useRouter();
  const confirm = useConfirm();
  const { busy, error, run } = useAction();
  const [copied, setCopied] = useState(false);
  const save = async (body: object) => {
    await api(`/spaces/${s.id}`, { method: "PATCH", body });
    await reload();
    await live.reload();
  };
  const flip = (body: object) => void run(() => save(body));
  return (
    <div style={{ paddingBottom: 30 }}>
      <Err>{error}</Err>
      {s.mine && (
        <Set style={{ margin: "8px 16px 0" }}>
          <Li
            icon="bell"
            title="Notifications"
            sub={s.notify === "all" ? "All messages" : s.notify === "mentions" ? "Mentions only" : "Muted"}
            end={<Chev />}
            onClick={() =>
              open(() => (
                <PickSheet
                  title="Notifications"
                  items={NOTIFY}
                  value={s.notify}
                  onPick={async (notify) => {
                    await api(`/conversations/${s.id}/mine`, { method: "PUT", body: { notify } });
                    await reload();
                    await live.reload();
                  }}
                />
              ))
            }
          />
        </Set>
      )}
      {s.canManage && !s.archived && (
        <>
          <p className="sp-lbl" style={{ margin: "18px 20px 8px" }}>Group settings</p>
          <Set style={{ margin: "0 16px" }}>
            {s.kind !== "general" && <Li icon="edit" title="Name and description" sub={s.name} end={<Chev />} onClick={() => open(() => <EditSpace s={s} save={save} />)} />}
            <Toggle icon="lock" title={s.kind === "general" ? "Only admins can send" : "Only leaders can send"} sub="Members can read but not post" on={s.adminsOnly} disabled={busy} onChange={(adminsOnly) => flip({ adminsOnly })} />
            <Toggle icon="thread" title="Replies in threads" on={s.threads} disabled={busy} onChange={(threads) => flip({ threads })} />
            <Toggle icon="smile" title="Reactions" on={s.reactions} disabled={busy} onChange={(reactions) => flip({ reactions })} />
            {s.kind === "cell" && (
              <>
                <Li
                  icon="users"
                  title="Who can add people"
                  sub={s.membersAdd ? "All members" : "Leaders only"}
                  end={<Chev />}
                  onClick={() => open(() => <PickSheet title="Who can add people" items={[["leaders", "Leaders only"], ["all", "All members"]]} value={s.membersAdd ? "all" : "leaders"} onPick={(v) => save({ membersAdd: v === "all" })} />)}
                />
                <Li
                  icon="eye"
                  title="Privacy"
                  sub={s.visibility === "private" ? "Private" : "Visible to organization"}
                  end={<Chev />}
                  onClick={() => open(() => <PickSheet title="Privacy" items={[["private", "Private", "Only people added can find it"], ["org", "Visible to organization", "Anyone in the organization can find and join"]]} value={s.visibility} onPick={(visibility) => save({ visibility })} />)}
                />
              </>
            )}
            {s.code && (
              <Li
                icon="link"
                title={copied ? "Code copied" : "Invite code"}
                sub={`${s.code}. People in your organization join with it`}
                onClick={() =>
                  void navigator.clipboard?.writeText(s.code!).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  })
                }
              />
            )}
            <Li icon="hash" title="Manage channels" sub={plural(s.channels.length, "channel")} end={<Chev />} onClick={() => open(() => <ManageChannels id={s.id} />)} />
          </Set>
        </>
      )}
      <p className="sp-lbl" style={{ margin: "18px 20px 8px" }}>Membership</p>
      <Set style={{ margin: "0 16px" }}>
        {s.kind === "cell" ? (
          <>
            {s.mine && !s.archived && (
              <Li
                icon="out"
                danger
                title="Leave Cell"
                sub="You can be added back by a leader"
                onClick={() =>
                  confirm(`Leave ${s.name}?`, "You will stop getting messages from this Cell. A leader can add you back.", "Leave Cell", async () => {
                    await api(`/spaces/${s.id}/people/${me!.person.id}`, { method: "DELETE" });
                    await live.reload();
                    closeAll();
                    router.push("/messages");
                  })
                }
              />
            )}
          </>
        ) : (
          <div style={{ padding: "14px 18px", fontSize: 14, lineHeight: 1.45, color: "var(--t2)", display: "flex", gap: 10 }}>
            <span style={{ flex: "none", paddingTop: 2 }}>
              <Ic n="lock" s={16} />
            </span>
            {s.kind === "dept" ? "Department membership is managed by your organization. Ask the department head or an admin to change yours." : "This space is automatic for everyone in the organization. Nobody can leave it."}
          </div>
        )}
        {s.kind !== "general" &&
          s.canManage &&
          (s.archived ? (
            <Li
              icon="arch"
              title={`Restore ${s.kind === "cell" ? "Cell" : "department"}`}
              sub="Make it active again"
              onClick={() =>
                void run(async () => {
                  await api(`/spaces/${s.id}/restore`, { method: "POST" });
                  await reload();
                  await live.reload();
                })
              }
            />
          ) : (
            <Li
              icon="arch"
              danger
              title={`Archive ${s.kind === "cell" ? "Cell" : "department"}`}
              sub="Keeps messages, stops new ones"
              onClick={() =>
                confirm(`Archive ${s.name}?`, "Messages stay readable, but nobody can post. You can restore it later.", `Archive ${s.kind === "cell" ? "Cell" : "department"}`, async () => {
                  await api(`/spaces/${s.id}/archive`, { method: "POST" });
                  await reload();
                  await live.reload();
                })
              }
            />
          ))}
      </Set>
    </div>
  );
}

function EditSpace({ s, save }: { s: SpaceDto; save: (b: object) => Promise<void> }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(s.name);
  const [description, setDesc] = useState(s.description ?? "");
  const [endsOn, setEnds] = useState(s.endsOn ?? "");
  return (
    <Sheet title="Name and description">
      <Lbl htmlFor="es-n" first>Name</Lbl>
      <input id="es-n" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <Lbl htmlFor="es-d">Description</Lbl>
      <textarea id="es-d" rows={3} value={description} maxLength={500} onChange={(e) => setDesc(e.target.value)} style={{ borderRadius: 16 }} />
      {s.kind === "cell" && s.purpose === "project" && (
        <>
          <Lbl htmlFor="es-e">Ends on (optional)</Lbl>
          <input id="es-e" type="date" value={endsOn} onChange={(e) => setEnds(e.target.value)} />
        </>
      )}
      <div style={{ height: 16 }} />
      <Err>{error}</Err>
      <Btn
        disabled={busy || name.trim().length < 2}
        onClick={() =>
          void run(async () => {
            await save({ name, description, ...(s.purpose === "project" ? { endsOn: endsOn || null } : {}) });
            close();
          })
        }
      >
        {busy ? "Saving…" : "Save"}
      </Btn>
    </Sheet>
  );
}

function ManageChannels({ id }: { id: string }) {
  const { data: s, reload } = useSpace(id);
  const { open } = useLayers();
  return (
    <Sheet title="Channels">
      {!s ? (
        <Skel n={2} />
      ) : (
        <>
          <Set>
            {s.channels.map((c) => (
              <Li key={c.id} icon={chIcon(c)} title={c.name} sub={`${plural(c.memberCount, "member")}${c.topicsOn ? " · topics" : ""}`} end={<Chev />} onClick={() => open(() => <EditChannel id={c.id} onSaved={reload} />)} />
            ))}
          </Set>
          <div style={{ height: 12 }} />
          <Btn alt onClick={() => open(() => <NewChannel s={s} onMade={reload} />)}>New channel</Btn>
        </>
      )}
    </Sheet>
  );
}

function MemberSheet({ s, m, onChange }: { s: SpaceDto; m: SpaceMemberDto; onChange: () => Promise<void> }) {
  const close = useClose();
  const { open } = useLayers();
  const confirm = useConfirm();
  const { error, busy, run } = useAction();
  const leads = m.role === "leader";
  const word = s.kind === "dept" ? "department" : "Cell";
  return (
    <Sheet title={m.fullName}>
      <Err>{error}</Err>
      <Set>
        <Li
          icon="eye"
          title="View profile"
          onClick={() => {
            close();
            open(() => <PersonPanel id={m.personId} />);
          }}
        />
        <Li
          icon="users"
          disabled={busy}
          title={leads ? "Remove as leader" : s.kind === "dept" ? "Make department head" : "Make leader"}
          sub={leads ? "They become a member" : "Leaders can add people and archive"}
          onClick={() =>
            void run(async () => {
              await api(`/spaces/${s.id}/people/${m.personId}`, { method: "PATCH", body: { role: leads ? "member" : "leader" } });
              await onChange();
              close();
            })
          }
        />
        <Li
          icon="out"
          danger
          title={`Remove from ${word}`}
          onClick={() => {
            close();
            confirm(`Remove ${m.fullName}?`, `They will no longer see this ${word}.`, "Remove", async () => {
              await api(`/spaces/${s.id}/people/${m.personId}`, { method: "DELETE" });
              await onChange();
            });
          }}
        />
      </Set>
    </Sheet>
  );
}

// ---- Join requests ----

export function RequestsPanel({ id }: { id: string }) {
  const { data: s, error: loadError, reload } = useSpace(id);
  const { error, busy, run } = useAction();
  const answer = (personId: string, approve: boolean) =>
    void run(async () => {
      await api(`/spaces/${id}/requests/${personId}`, { method: "POST", body: { approve } });
      await reload();
    });
  return (
    <Panel title="Join requests">
      <Err>{error ?? loadError?.message}</Err>
      {!s ? (
        !loadError && <Skel n={2} />
      ) : (
        <>
          <p style={{ margin: "12px 20px 4px", color: "var(--t2)", fontSize: 14, lineHeight: 1.4 }}>People who asked to join {s.name}. {s.kind === "dept" ? "The department head or an admin approves them." : "A leader approves them."}</p>
          {!s.requests.length ? (
            <Empty n="check" title="No requests">New requests will show up here.</Empty>
          ) : (
            <Grp>
              {s.requests.map((r) => (
                <Row
                  key={r.personId}
                  lead={<Av id={r.personId} name={r.fullName} s={48} />}
                  title={r.fullName}
                  sub={`Asked ${shortWhen(r.at)}`}
                  end={
                    <>
                      <Btn small disabled={busy} onClick={() => answer(r.personId, true)}>Approve</Btn>
                      <IconBtn n="x" label={`Decline ${r.fullName}`} disabled={busy} onClick={() => answer(r.personId, false)} />
                    </>
                  }
                />
              ))}
            </Grp>
          )}
        </>
      )}
    </Panel>
  );
}
