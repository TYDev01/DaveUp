"use client";
// An event session held in DaveUp: before you join, the waiting room, the
// meeting itself, the host's controls and what it counted for. Loaded only
// when a meeting is opened, because LiveKit's client is large.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Room, RoomEvent, Track, type Participant } from "livekit-client";
import type { EventAttendeeDto, EventDto, EventRoomDto, EventSessionDto } from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { messageSound } from "@/lib/sounds";
import { BLUR_FAILED, BlurFailed, canBlur, keepBlur, setCamera, useBlur, wantsBlur } from "../call/blur";
import { Box, Btn, Go, plural, useMsg, when } from "../resources/kit";
import { Av as Face, Btn as SBtn, Err, Ic, Lbl, Li, Row, Set as SSet, Sheet, Toggle, type IcName } from "../spaces/kit";
import { Page, Wait } from "./kit";

const E = "/journal/events";
const BEAT = 20_000;
type Chat = { id: string; name: string; text: string };
type Data = { t: "chat"; text: string } | { t: "hand"; on: boolean };
const pack = (d: Data) => new TextEncoder().encode(JSON.stringify(d));

export default function EventRoom({ id, sessionId }: { id: string; sessionId: string }) {
  const res = useApi<EventDto>(`/events/${id}`);
  const back = `${E}/${id}/sessions`;
  const s = res.data?.sessions.find((x) => x.id === sessionId);
  if (!res.data) return <Page back={back} title="Meeting"><Wait error={res.error} retry={res.reload} back={E} /></Page>;
  if (!s) return <Page back={back} title="Meeting"><div className="jr-empty">This session was removed.</div></Page>;
  return <Meeting e={res.data} s={s} />;
}

function Meeting({ e, s }: { e: EventDto; s: EventSessionDto }) {
  const { me } = useSession();
  const [mic, setMic] = useState(false);
  const [cam, setCam] = useState(false);
  const [blur, setBlur] = useState(wantsBlur);
  const [info, setInfo] = useState<EventRoomDto | null>(null);
  const [stage, setStage] = useState<"before" | "waiting" | "in" | "left">("before");
  const [link, setLink] = useState<"ok" | "weak" | "lost">("ok");
  const [room, setRoom] = useState<Room | null>(null);
  const live = useRef<Room | null>(null);
  const opening = useRef(false);
  const gone = useRef(false);
  const want = useRef({ mic, cam });
  want.current = { mic, cam };
  const m = useMsg();
  const { say } = m;
  const back = `${E}/${e.id}/sessions${s.canHost ? `/${s.id}` : ""}`;
  const start = new Date(s.startsAt).getTime();
  const url = `/events/sessions/${s.id}/room`;

  const close = useCallback(() => {
    const r = live.current;
    live.current = null;
    setRoom(null);
    if (r) { r.removeAllListeners(); void r.disconnect(); }
  }, []);
  // Leaving the page in any way ends the connection, even one still being made.
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; close(); };
  }, [close]);

  /** Ask to come in. Waiting answers come from here too, once the host says yes. */
  const enter = useCallback(async () => {
    if (opening.current || live.current) return;
    opening.current = true;
    try {
      const r = await api<EventRoomDto>(url, { method: "POST", body: { join: true } });
      if (gone.current) return;
      setInfo(r);
      if (r.state !== "in") return setStage(r.state === "waiting" ? "waiting" : "left");
      const next = new Room({ adaptiveStream: true, dynacast: true });
      next.on(RoomEvent.Reconnecting, () => setLink("weak"));
      next.on(RoomEvent.Reconnected, () => setLink("ok"));
      next.on(RoomEvent.Disconnected, () => { if (live.current === next) { close(); setLink("lost"); setStage("left"); } });
      await next.connect(r.url!, r.token!);
      if (gone.current) return void next.disconnect();
      live.current = next;
      setRoom(next);
      setLink("ok");
      setStage("in");
      try {
        if (want.current.mic) await next.localParticipant.setMicrophoneEnabled(true);
        if (want.current.cam && r.video) await setCamera(next, true);
      } catch (x) {
        say(x instanceof BlurFailed ? BLUR_FAILED : "Allow the microphone and camera in your browser to be heard and seen. You can still listen.", true);
      }
    } finally {
      opening.current = false;
    }
  }, [url, close, say]);

  // "Still here", which is how time in the meeting is counted. The waiting room asks more often.
  useEffect(() => {
    if (stage !== "in" && stage !== "waiting") return;
    let stop = false;
    const t = setInterval(() => {
      void (async () => {
        try {
          const r = await api<EventRoomDto>(url, { method: "POST", body: { join: false } });
          if (stop) return;
          setInfo(r);
          if (stage === "waiting" && r.state === "in") await enter();
          else if (r.state !== "in" && r.state !== "waiting") { close(); setStage("left"); }
        } catch { /* The next signal tries again. */ }
      })();
    }, stage === "waiting" ? 4000 : BEAT);
    return () => { stop = true; clearInterval(t); };
  }, [stage, url, enter, close]);

  const leave = async () => {
    // One last signal, so the time since the previous one counts.
    const last = api<EventRoomDto>(url, { method: "POST", body: { join: false } }).then(setInfo).catch(() => {});
    close();
    setLink("ok");
    setStage("left");
    await last;
  };
  const needed = Math.ceil((s.minutes * s.minPercent) / 100);

  if (stage === "in" && room)
    return <Call room={room} e={e} s={s} weak={link === "weak"} video={info?.video ?? s.video} myId={me?.person.id ?? ""} onLeave={() => void leave()} onEnd={() => { close(); setStage("left"); setInfo((i) => i && { ...i, state: "ended" }); }} />;
  if (stage === "waiting")
    return (
      <Full title={s.title} sub="Waiting room">
        <div className="sp-tiles" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "0 28px" }}>
          <span className="sp-av sp-pulse" style={{ width: 96, height: 96, background: "var(--br)", color: "#fff" }}><Ic n="clock" s={40} /></span>
          <h2 style={{ margin: "20px 0 6px", fontSize: 22, color: "#fff" }}>Waiting for the organizer to let you in</h2>
          <p style={{ margin: 0, color: "#9AA6C0", fontSize: 15, lineHeight: 1.45 }}>Keep this screen open. Your attendance time has not started.</p>
        </div>
        <div className="sp-ctl"><SBtn style={{ background: "#171F36", color: "#fff", border: 0, maxWidth: 340 }} onClick={() => setStage("before")}>Leave waiting room</SBtn></div>
      </Full>
    );
  if (stage === "left") {
    const done = !!info && info.minutes >= needed;
    const ended = info?.state === "ended";
    return (
      <Page back={back} eyebrow={ended ? "Meeting ended" : info?.state === "removed" ? "Removed from the meeting" : info?.state === "closed" ? "Not open" : info?.state === "locked" ? "Locked" : link === "lost" ? "Connection lost" : "You left the meeting"} title={s.title}>
        {info?.state === "removed" ? (
          <Box><b>You were removed</b><div className="rs-mut">You can rejoin only if the organizer allows it.</div></Box>
        ) : info?.state === "locked" ? (
          <Box><b>The organizer has locked this meeting</b><div className="rs-mut">No one new can join right now. Ask them to open it, then try again.</div></Box>
        ) : info?.state === "closed" ? (
          <Box><b>The meeting is not open now</b><div className="rs-mut">It opens 10 minutes before {when(s.startsAt)}.</div></Box>
        ) : s.canHost ? (
          <Box><b>{ended ? "Meeting ended" : "The meeting is still running"}</b><div className="rs-mut">{ended ? "Attendance was recorded from time in the meeting." : "Others can stay. End it for everyone from the organizer controls."}</div></Box>
        ) : s.attendance ? (
          <Box>
            <div className="rs-lead" style={{ color: done ? "var(--ok)" : undefined }}>{done ? "Counted as present" : "Not counted yet"}</div>
            <div className="rs-mut">You were in the meeting for {info?.minutes ?? 0} of {s.minutes} minutes. Needed: {needed}.{!done && !ended ? " Rejoin while it is still running." : ""}</div>
          </Box>
        ) : null}
        {m.view}
        {!ended && info?.state !== "closed" && <Btn disabled={m.busy} onClick={() => void m.run(enter)}>{info?.state === "removed" || info?.state === "locked" ? "Try again" : "Rejoin"}</Btn>}
        {s.canHost ? <Go href={`${E}/${e.id}/sessions/${s.id}`} kind="line">Review attendance</Go> : s.attendance && <Go href={`${E}/${e.id}/attendance`} kind="line">My attendance</Go>}
        <Go href={`${E}/${e.id}/sessions`} kind="line">Back to sessions</Go>
      </Page>
    );
  }
  const until = Math.ceil((start - Date.now()) / 60_000);
  const early = !s.canHost && until > 10;
  return (
    <Page back={back} eyebrow={s.ended ? "Ended" : until > 60 ? when(s.startsAt) : until > 0 ? `Starts in ${plural(until, "minute")}` : "Started"} title={s.title}>
      <Box><b>Online in DaveUp</b><div className="rs-mut">Join with audio. {s.video ? "Turn your camera on only if you want to. " : "This meeting is audio only. "}Audio only uses less data.</div></Box>
      <div className={s.video ? "rs-g2" : ""}>
        <Btn kind="line" aria-pressed={mic} onClick={() => setMic(!mic)}>{mic ? "Microphone on" : "Microphone off"}</Btn>
        {s.video && <Btn kind="line" aria-pressed={cam} onClick={() => setCam(!cam)}>{cam ? "Camera on" : "Camera off"}</Btn>}
      </div>
      {s.video && cam && canBlur() && <Btn kind="line" aria-pressed={blur} onClick={() => (keepBlur(!blur), setBlur(!blur))}>{blur ? "Background blurred" : "Blur my background"}</Btn>}
      <Box>
        <div className="rs-eye">Before you join</div>
        {s.canHost ? <div className="rs-mut">{s.waitingRoom ? "Attendees wait until you let them in." : "Attendees come straight in."} Organizer controls are at the top of the meeting.</div> : s.attendance && <div className="rs-mut">Attendance: stay at least {needed} of {s.minutes} minutes to count as present. The organizer can correct mistakes.</div>}
        <div className="rs-mut">DaveUp does not record this meeting. You can keep your microphone and camera off, or leave.</div>
      </Box>
      {m.view}
      {s.ended ? <div className="jr-empty">This meeting has ended.</div> : early ? <div className="jr-empty">You can join 10 minutes before the start.</div> : (
        <Btn disabled={m.busy} onClick={() => void m.run(async () => { try { await enter(); } catch (x) { if (x instanceof ApiError) throw x; return say("Could not connect to the meeting. Check your connection and try again.", true); } })}>{m.busy ? "Connecting…" : s.canHost ? "Start meeting" : "Join meeting"}</Btn>
      )}
    </Page>
  );
}

function useRoom(room: Room) {
  const [, bump] = useState(0);
  useEffect(() => {
    const up = () => bump((n) => n + 1);
    const on = [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.ActiveSpeakersChanged, RoomEvent.AudioPlaybackStatusChanged] as const;
    for (const x of on) room.on(x, up);
    return () => { for (const x of on) room.off(x, up); };
  }, [room]);
}

/** The whole screen, as every call in DaveUp looks. */
function Full({ title, sub, head, children }: { title: string; sub: ReactNode; head?: ReactNode; children: ReactNode }) {
  return (
    <div className="sp sp-host">
      <div className="sp-call-v" role="dialog" aria-label={`Meeting: ${title}`}>
        <div className="hd">
          <div style={{ flex: 1, minWidth: 0 }}>
            <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</b>
            <small style={{ fontVariantNumeric: "tabular-nums" }}>{sub}</small>
          </div>
          {head}
        </div>
        {children}
      </div>
    </div>
  );
}

const SHOWN = 12;
function Call({ room, e, s, weak, video, myId, onLeave, onEnd }: { room: Room; e: EventDto; s: EventSessionDto; weak: boolean; video: boolean; myId: string; onLeave: () => void; onEnd: () => void }) {
  useRoom(room);
  const [hands, setHands] = useState<Record<string, boolean>>({});
  const [audioOnly, setAudioOnly] = useState(false);
  const [sheet, setSheet] = useState<"chat" | "people" | "host" | null>(null);
  const [unread, setUnread] = useState(0);
  const [chat, setChat] = useState<Chat[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [began] = useState(Date.now);
  const [secs, setSecs] = useState(0);
  const host = useHost(s);
  const blur = useBlur(room);
  const isOpen = useRef(false);
  isOpen.current = sheet === "chat";
  const local = room.localParticipant;
  useEffect(() => {
    const t = setInterval(() => setSecs(Math.floor((Date.now() - began) / 1000)), 1000);
    return () => clearInterval(t);
  }, [began]);
  useEffect(() => {
    const got = (bytes: Uint8Array, p?: Participant) => {
      if (!p) return;
      let d: Data;
      try { d = JSON.parse(new TextDecoder().decode(bytes)); } catch { return; }
      if (d.t === "hand") setHands((h) => ({ ...h, [p.identity]: !!(d as { on: boolean }).on }));
      if (d.t === "chat" && typeof d.text === "string") {
        const line = { id: crypto.randomUUID(), name: p.name || "Member", text: d.text.slice(0, 500) };
        setChat((c) => [...c.slice(-199), line]);
        messageSound();
        if (!isOpen.current) setUnread((n) => n + 1);
      }
    };
    room.on(RoomEvent.DataReceived, got);
    return () => void room.off(RoomEvent.DataReceived, got);
  }, [room]);
  const send = (d: Data) => local.publishData(pack(d), { reliable: true });
  const device = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await fn(); } catch (x) { setProblem(x instanceof BlurFailed ? BLUR_FAILED : "Allow this in your browser settings first."); }
    setBusy(false);
  };
  const hand = !!hands[myId];
  const remote = [...room.remoteParticipants.values()];
  const all: Participant[] = [local, ...remote];
  // People speaking or with a hand up come first, so they are seen in a big meeting.
  const order = [...all].sort((a, b) => Number(b.isSpeaking) - Number(a.isSpeaking) || Number(!!hands[b.identity]) - Number(!!hands[a.identity]));
  const quiet = (on: boolean) => {
    setAudioOnly(on);
    if (on && local.isCameraEnabled) void local.setCameraEnabled(false);
    for (const p of remote) p.videoTrackPublications.forEach((t) => t.setSubscribed(!on));
  };
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const raised = all.filter((p) => hands[p.identity]).length;
  const dim = weak ? { opacity: 0.35, pointerEvents: "none" as const } : undefined;
  return (
    <Full
      title={s.title}
      sub={weak ? "Weak connection" : `${clock} · ${all.length} in meeting · Live`}
      head={
        <>
          <Head n="users" label="People" count={raised} onClick={() => setSheet("people")} />
          {s.canHost && <Head n="tool" label="Organizer controls" count={host.waiting.length} onClick={() => setSheet("host")} />}
          <Head n="thread" label="Chat" count={unread} onClick={() => (setUnread(0), setSheet("chat"))} />
        </>
      }
    >
      {remote.map((p) => <Sound key={p.identity} p={p} />)}
      {weak && (
        <>
          <div className="sp-rcb" role="status"><span className="sp-spin" /><div><b>Reconnecting…</b><small>We keep trying. Time away is not counted. Rejoining adds to your earlier time.</small></div></div>
          <div className="sp-rcb-a">{video && !audioOnly && <button type="button" onClick={() => quiet(true)}>Continue with audio only</button>}<button type="button" onClick={onLeave}>Leave</button></div>
        </>
      )}
      {s.canHost && host.waiting.length > 0 && !weak && (
        <div className="sp-recb" role="status" style={{ background: "rgba(91,140,255,.18)", borderColor: "rgba(91,140,255,.5)" }}>
          <b style={{ color: "#fff" }}>{host.waiting.length} waiting</b>
          <button type="button" disabled={host.busy} onClick={() => host.act(host.waiting, "admit")} style={{ marginLeft: "auto", color: "#fff", fontWeight: 700, minHeight: 44, padding: "0 6px" }}>Let everyone in</button>
        </div>
      )}
      {!room.canPlaybackAudio && <div style={{ padding: "8px 16px" }}><SBtn onClick={() => void room.startAudio()}>Tap to hear the meeting</SBtn></div>}
      <Err onClose={() => setProblem(null)}>{problem}</Err>
      <div className="sp-tiles" style={{ overflowY: "auto", gridTemplateColumns: all.length === 1 ? "minmax(0,420px)" : "repeat(auto-fit,minmax(min(150px,100%),1fr))", justifyContent: "center", ...dim }}>
        {order.slice(0, SHOWN).map((p) => <Tile key={p.identity} p={p} me={p === local} video={!audioOnly || p === local} hand={!!hands[p.identity]} />)}
        {all.length > SHOWN && <small style={{ gridColumn: "1/-1", textAlign: "center", color: "#9AA6C0", fontSize: 13 }}>+ {all.length - SHOWN} more</small>}
      </div>
      <div className="sp-ctl" style={dim}>
        <Ctl n={local.isMicrophoneEnabled ? "mic" : "micOff"} label={local.isMicrophoneEnabled ? "Mute" : "Unmute"} on={!local.isMicrophoneEnabled} disabled={busy} onClick={() => void device(() => local.setMicrophoneEnabled(!local.isMicrophoneEnabled))} />
        {video && <Ctl n={local.isCameraEnabled ? "video" : "videoOff"} label={local.isCameraEnabled ? "Turn camera off" : "Turn camera on"} on={!local.isCameraEnabled} disabled={busy} onClick={() => void device(() => setCamera(room, !local.isCameraEnabled))} />}
        {video && <Ctl n="vol" label="Audio only" on={audioOnly} onClick={() => quiet(!audioOnly)} />}
        <Ctl n="hand" label={hand ? "Lower hand" : "Raise hand"} on={hand} onClick={() => (setHands({ ...hands, [myId]: !hand }), void send({ t: "hand", on: !hand }).catch(() => {}))} />
        <button type="button" className="end" aria-label="Leave" title="Leave the meeting" onClick={onLeave}><Ic n="phone" s={24} style={{ transform: "rotate(135deg)" }} /></button>
      </div>
      {sheet === "chat" && <ChatSheet chat={chat} onClose={() => setSheet(null)} say={async (t) => { await send({ t: "chat", text: t }); setChat((c) => [...c, { id: crypto.randomUUID(), name: "", text: t }]); }} />}
      {sheet === "people" && (
        <Sheet title={`People (${all.length})`} onClose={() => setSheet(null)}>
          {video && blur.can && (
            <SSet style={{ margin: "0 0 10px" }}>
              <Toggle title="Blur my background" sub={blur.busy ? "One moment…" : blur.failed ? "That did not work. Try again." : blur.on ? "Everyone sees you with it blurred" : "Off. Everyone can see your background"} on={blur.on} onChange={(v) => !blur.busy && void blur.set(v)} />
            </SSet>
          )}
          {all.map((p) => <Row key={p.identity} lead={<Face id={p.identity} name={p.name || "Member"} dot={false} />} title={p === local ? "You" : p.name || "Member"} sub={hands[p.identity] ? "Hand raised" : p.isSpeaking ? "Speaking" : "In the meeting"} end={<Ic n={p.isMicrophoneEnabled ? "mic" : "micOff"} />} />)}
        </Sheet>
      )}
      {sheet === "host" && <HostSheet e={e} s={s} host={host} onClose={() => setSheet(null)} onEnd={onEnd} />}
    </Full>
  );
}
const Ctl = ({ n, label, on, disabled, onClick }: { n: IcName; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) => <button type="button" className={on ? "on" : ""} aria-label={label} title={label} disabled={disabled} onClick={onClick}><Ic n={n} s={24} /></button>;
const Head = ({ n, label, count, onClick }: { n: IcName; label: string; count: number; onClick: () => void }) => (
  <button type="button" className="sp-ib" aria-label={count ? `${label}, ${count}` : label} title={label} onClick={onClick}><Ic n={n} />{count > 0 && <span className="sp-dot">{count}</span>}</button>
);

function ChatSheet({ chat, say, onClose }: { chat: Chat[]; say: (t: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [chat.length]);
  return (
    <Sheet title="Meeting chat" onClose={onClose}>
      <div role="log" aria-label="Meeting chat" style={{ minHeight: 120, maxHeight: 260, overflow: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
        {!chat.length && <p style={{ color: "var(--t2)", fontSize: 14, textAlign: "center", margin: "28px 0" }}>No messages yet. Chat stays in this meeting.</p>}
        {chat.map((c) => <div key={c.id} className={`sp-m${c.name ? "" : " me"}`}>{c.name && <span className="nm">{c.name}</span>}<div className="sp-b" style={{ cursor: "default" }}><div className="words">{c.text}</div></div></div>)}
        <div ref={end} />
      </div>
      <Err>{bad && "Not sent. Check your connection and try again."}</Err>
      <form className="sp-comp" style={{ padding: "8px 0 0", border: 0, background: "transparent" }} onSubmit={(x) => { x.preventDefault(); const t = text.trim(); if (t) void say(t).then(() => (setText(""), setBad(false)), () => setBad(true)); }}>
        <input placeholder="Message everyone" aria-label="Message everyone" autoComplete="off" maxLength={500} value={text} onChange={(x) => setText(x.target.value)} style={{ flex: 1 }} />
        <button type="submit" className="sp-send" aria-label="Send" disabled={!text.trim()}><Ic n="send" s={22} /></button>
      </form>
    </Sheet>
  );
}

/** Everyone is heard, including people whose tile is not on screen. */
function Sound({ p }: { p: Participant }) {
  const ref = useRef<HTMLAudioElement>(null);
  const track = p.getTrackPublication(Track.Source.Microphone)?.track;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return <audio ref={ref} autoPlay style={{ display: "none" }} />;
}
function Tile({ p, me, video, hand }: { p: Participant; me: boolean; video: boolean; hand: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const pub = p.getTrackPublication(Track.Source.Camera);
  const track = video && pub && !pub.isMuted ? pub.track : undefined;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  const name = p.name || "Member";
  return (
    <div className={`sp-tile${p.isSpeaking ? " speak" : ""}`} style={{ overflow: "hidden" }}>
      {track ? <video ref={ref} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover", transform: me ? "scaleX(-1)" : undefined }} /> : <Face id={p.identity} name={name} s={72} dot={false} />}
      <span className="nm"><Ic n={p.isMicrophoneEnabled ? "mic" : "micOff"} s={13} />{me ? "You" : name}{hand && <Ic n="hand" s={13} />}</span>
    </div>
  );
}

type Host = ReturnType<typeof useHost>;
/** Who is waiting, in, or taken out, for the person hosting. */
function useHost(s: EventSessionDto) {
  const { data, reload, setData } = useApi<EventAttendeeDto[]>(s.canHost ? `/events/sessions/${s.id}/attendance` : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!s.canHost) return;
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [reload, s.canHost]);
  const people = data ?? [];
  const at = (r: EventAttendeeDto["room"]) => people.filter((p) => p.room === r);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (x) { setError((x as Error).message); }
    setBusy(false);
  };
  return {
    busy, error, run, waiting: at("waiting"), inside: at("in"), out: at("removed"),
    act: (who: EventAttendeeDto[], action: "admit" | "remove" | "mute") => void run(async () => {
      for (const p of who) setData(await api<EventAttendeeDto[]>(`/events/sessions/${s.id}/room/${p.personId}`, { method: "POST", body: { action } }));
    }),
  };
}

function HostSheet({ e, s, host, onClose, onEnd }: { e: EventDto; s: EventSessionDto; host: Host; onClose: () => void; onEnd: () => void }) {
  const { me } = useSession();
  const [locked, setLocked] = useState(s.locked);
  const [sure, setSure] = useState(false);
  const url = `/events/sessions/${s.id}`;
  const others = host.inside.filter((p) => p.personId !== me?.person.id);
  return (
    <Sheet title="Organizer view" onClose={onClose}>
      <Err>{host.error}</Err>
      <Lbl first>Waiting room</Lbl>
      <SSet>
        {!host.waiting.length && <Li icon="users" title="No one is waiting" sub={s.waitingRoom ? "People wait until you let them in" : "People come straight in"} />}
        {host.waiting.map((p) => <Row key={p.personId} lead={<Face id={p.personId} name={p.name} dot={false} />} title={p.name} sub="Waiting to join" end={<SBtn small disabled={host.busy} onClick={() => host.act([p], "admit")}>Let in</SBtn>} />)}
        {host.waiting.length > 0 && <div style={{ padding: "8px 12px 12px" }}><SBtn alt disabled={host.busy} onClick={() => host.act(host.waiting, "admit")}>Let everyone in</SBtn></div>}
      </SSet>
      <Lbl>Meeting</Lbl>
      <SSet>
        <Li icon="micOff" title="Mute everyone" sub="They can unmute themselves" disabled={host.busy || !others.length} onClick={() => host.act(others, "mute")} />
        <Toggle icon="lock" title="Lock meeting" sub="No one new can join" on={locked} disabled={host.busy} onChange={(v) => void host.run(async () => { await api(`${url}/lock`, { method: "POST", body: { locked: v } }); setLocked(v); })} />
      </SSet>
      <Lbl>In the meeting</Lbl>
      <SSet>
        {!others.length && !host.out.length && <Li icon="users" title="Only you so far" />}
        {others.map((p) => <Row key={p.personId} lead={<Face id={p.personId} name={p.name} dot={false} />} title={p.name} sub={`In the meeting · ${p.minutes ? `${p.minutes} min` : "just now"}`} end={<SBtn small alt disabled={host.busy} onClick={() => host.act([p], "remove")}>Remove</SBtn>} />)}
        {host.out.map((p) => <Row key={p.personId} lead={<Face id={p.personId} name={p.name} dot={false} />} title={p.name} sub="Removed. Cannot rejoin unless you allow it" end={<SBtn small alt disabled={host.busy} onClick={() => host.act([p], "admit")}>Allow to rejoin</SBtn>} />)}
      </SSet>
      <div style={{ height: 16 }} />
      {sure && <p style={{ margin: "0 4px 10px", color: "var(--t2)", fontSize: 14 }}>Everyone leaves {e.name} now, and nobody can rejoin this meeting.</p>}
      <SBtn danger disabled={host.busy} onClick={() => (sure ? void host.run(async () => { await api(`${url}/end`, { method: "POST" }); onEnd(); }) : setSure(true))}>{sure ? "Yes, end it" : "End meeting for everyone"}</SBtn>
    </Sheet>
  );
}
