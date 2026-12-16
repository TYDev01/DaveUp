"use client";
// An event session held in DaveUp: before you join, the waiting room, the
// meeting itself, the host's controls and what it counted for. Loaded only
// when a meeting is opened, because LiveKit's client is large.
import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type Participant } from "livekit-client";
import type { EventAttendeeDto, EventDto, EventRoomDto, EventSessionDto } from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Box, Btn, Go, Input, TextBtn, plural, useMsg, when } from "../resources/kit";
import { Av, Confirm, Page, Wait } from "./kit";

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
        if (want.current.cam && r.video) await next.localParticipant.setCameraEnabled(true);
      } catch {
        say("Allow the microphone and camera in your browser to be heard and seen. You can still listen.", true);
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
    return (
      <Page eyebrow={link === "weak" ? "Weak connection" : "Live · Online in DaveUp"} title={s.title}>
        {link === "weak" && <Box><b>Reconnecting…</b><div className="rs-mut">We keep trying. Time away is not counted. Rejoining adds to your earlier time.</div></Box>}
        <Call room={room} video={info?.video ?? s.video} myId={me?.person.id ?? ""} onLeave={() => void leave()} />
        {m.view}
        {s.canHost && <HostPanel s={s} onEnd={() => { close(); setStage("left"); setInfo((i) => i && { ...i, state: "ended" }); }} />}
      </Page>
    );
  if (stage === "waiting")
    return (
      <Page back={back} eyebrow="Waiting room" title={s.title}>
        <Box><div className="rs-lead">Waiting for the organizer to let you in</div><div className="rs-mut">Keep this screen open. Your attendance time has not started.</div></Box>
        <Btn kind="line" onClick={() => setStage("before")}>Leave waiting room</Btn>
      </Page>
    );
  if (stage === "left") {
    const done = !!info && info.minutes >= needed;
    const ended = info?.state === "ended";
    return (
      <Page back={back} eyebrow={ended ? "Meeting ended" : info?.state === "removed" ? "Removed from the meeting" : info?.state === "closed" ? "Not open" : link === "lost" ? "Connection lost" : "You left the meeting"} title={s.title}>
        {info?.state === "removed" ? (
          <Box><b>You were removed</b><div className="rs-mut">You can rejoin only if the organizer allows it.</div></Box>
        ) : info?.state === "closed" ? (
          <Box><b>The meeting is not open now</b><div className="rs-mut">It opens 10 minutes before {when(s.startsAt)}.</div></Box>
        ) : s.canHost ? (
          <Box><b>{ended ? "Meeting ended" : "The meeting is still running"}</b><div className="rs-mut">{ended ? "Attendance was recorded from time in the meeting." : "Others can stay. End it for everyone from the host controls."}</div></Box>
        ) : s.attendance ? (
          <Box>
            <div className="rs-lead" style={{ color: done ? "var(--ok)" : undefined }}>{done ? "Counted as present" : "Not counted yet"}</div>
            <div className="rs-mut">You were in the meeting for {info?.minutes ?? 0} of {s.minutes} minutes. Needed: {needed}.{!done && !ended ? " Rejoin while it is still running." : ""}</div>
          </Box>
        ) : null}
        {m.view}
        {!ended && info?.state !== "closed" && <Btn disabled={m.busy} onClick={() => void m.run(enter)}>{info?.state === "removed" ? "Try again" : "Rejoin"}</Btn>}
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
      <Box>
        <div className="rs-eye">Before you join</div>
        {s.canHost ? <div className="rs-mut">{s.waitingRoom ? "Attendees wait until you let them in." : "Attendees come straight in."} Host controls show under the meeting.</div> : s.attendance && <div className="rs-mut">Attendance: stay at least {needed} of {s.minutes} minutes to count as present. The organizer can correct mistakes.</div>}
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

const SHOWN = 12;
function Call({ room, video, myId, onLeave }: { room: Room; video: boolean; myId: string; onLeave: () => void }) {
  useRoom(room);
  const [hands, setHands] = useState<Record<string, boolean>>({});
  const [audioOnly, setAudioOnly] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [chat, setChat] = useState<Chat[]>([]);
  const [text, setText] = useState("");
  const m = useMsg();
  const isOpen = useRef(open);
  isOpen.current = open;
  const local = room.localParticipant;
  useEffect(() => {
    const got = (bytes: Uint8Array, p?: Participant) => {
      if (!p) return;
      let d: Data;
      try { d = JSON.parse(new TextDecoder().decode(bytes)); } catch { return; }
      if (d.t === "hand") setHands((h) => ({ ...h, [p.identity]: !!(d as { on: boolean }).on }));
      if (d.t === "chat" && typeof d.text === "string") {
        const line = { id: crypto.randomUUID(), name: p.name || "Member", text: d.text.slice(0, 500) };
        setChat((c) => [...c.slice(-199), line]);
        if (!isOpen.current) setUnread((n) => n + 1);
      }
    };
    room.on(RoomEvent.DataReceived, got);
    return () => void room.off(RoomEvent.DataReceived, got);
  }, [room]);
  const send = (d: Data) => local.publishData(pack(d), { reliable: true });
  const device = (fn: () => Promise<unknown>) => m.run(async () => { try { await fn(); } catch { m.say("Allow this in your browser settings first.", true); } });
  const hand = !!hands[myId];
  const remote = [...room.remoteParticipants.values()];
  const all: Participant[] = [local, ...remote];
  // People speaking or with a hand up come first, so they are seen in a big meeting.
  const order = all.sort((a, b) => Number(b.isSpeaking) - Number(a.isSpeaking) || Number(!!hands[b.identity]) - Number(!!hands[a.identity]));
  return (
    <>
      {remote.map((p) => <Sound key={p.identity} p={p} />)}
      {!room.canPlaybackAudio && <Btn onClick={() => void room.startAudio()}>Tap to hear the meeting</Btn>}
      <div className="jr-call">{order.slice(0, SHOWN).map((p) => <Tile key={p.identity} p={p} me={p === local} video={!audioOnly || p === local} hand={!!hands[p.identity]} />)}</div>
      {all.length > SHOWN && <div className="rs-sm" style={{ textAlign: "center" }}>+ {all.length - SHOWN} more</div>}
      <div className="rs-g2">
        <Btn kind="line" aria-pressed={local.isMicrophoneEnabled} onClick={() => void device(() => local.setMicrophoneEnabled(!local.isMicrophoneEnabled))}>{local.isMicrophoneEnabled ? "Microphone on" : "Microphone off"}</Btn>
        {video && <Btn kind="line" aria-pressed={local.isCameraEnabled} onClick={() => void device(() => local.setCameraEnabled(!local.isCameraEnabled))}>{local.isCameraEnabled ? "Camera on" : "Camera off"}</Btn>}
        <Btn kind="line" aria-pressed={hand} onClick={() => (setHands({ ...hands, [myId]: !hand }), void send({ t: "hand", on: !hand }).catch(() => {}))}>{hand ? "Hand raised" : "Raise hand"}</Btn>
        {video && <Btn kind="line" aria-pressed={audioOnly} onClick={() => { const on = !audioOnly; setAudioOnly(on); if (on && local.isCameraEnabled) void local.setCameraEnabled(false); for (const p of remote) p.videoTrackPublications.forEach((t) => t.setSubscribed(!on)); }}>{audioOnly ? "Audio only: on" : "Audio-only mode"}</Btn>}
      </div>
      {m.view}
      <div className="rs-g2">
        <Btn kind="line" aria-expanded={open} onClick={() => (setOpen(!open), setUnread(0))}>Meeting chat{unread ? ` · ${unread}` : ""}</Btn>
        <Btn kind="danger" onClick={onLeave}>Leave</Btn>
      </div>
      {open && (
        <Box>
          <div role="log" aria-label="Meeting chat" style={{ maxHeight: 240, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
            {chat.map((c) => <div key={c.id}><span className="rs-sm">{c.name}</span><div className="jr-pre">{c.text}</div></div>)}
            {!chat.length && <div className="rs-mut">Messages go to everyone here now, and are not kept after the meeting.</div>}
          </div>
          <form style={{ display: "contents" }} onSubmit={(x) => { x.preventDefault(); const t = text.trim(); if (t) void m.run(async () => { await send({ t: "chat", text: t }); setChat((c) => [...c, { id: crypto.randomUUID(), name: "You", text: t }]); setText(""); }); }}>
            <Input label="Message" maxLength={500} value={text} onChange={(x) => setText(x.target.value)} />
            <Btn type="submit" disabled={!text.trim()}>Send</Btn>
          </form>
        </Box>
      )}
    </>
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
    <div className={`jr-cam ${p.isSpeaking ? "talk" : ""}`}>
      {track ? <video ref={ref} playsInline muted style={me ? { transform: "scaleX(-1)" } : undefined} /> : <Av id={p.identity} name={name} />}
      <span>{hand ? "✋ " : ""}{me ? "You" : name}{p.isMicrophoneEnabled ? (p.isSpeaking ? " · Speaking" : "") : " · Muted"}</span>
    </div>
  );
}

function HostPanel({ s, onEnd }: { s: EventSessionDto; onEnd: () => void }) {
  const res = useApi<EventAttendeeDto[]>(`/events/sessions/${s.id}/attendance`);
  const { reload, setData } = res;
  const [sure, setSure] = useState("");
  const m = useMsg();
  useEffect(() => {
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [reload]);
  const people = res.data ?? [];
  const waiting = people.filter((p) => p.room === "waiting");
  const inside = people.filter((p) => p.room === "in");
  const out = people.filter((p) => p.room === "removed");
  const act = (who: EventAttendeeDto[], action: "admit" | "remove" | "mute", said: string) => m.run(async () => {
    for (const p of who) setData(await api<EventAttendeeDto[]>(`/events/sessions/${s.id}/room/${p.personId}`, { method: "POST", body: { action } }));
    return said;
  });
  return (
    <>
      <h2>Host controls</h2>
      {waiting.length > 0 && (
        <Box>
          <b>{plural(waiting.length, "attendee")} waiting</b>
          {waiting.map((p) => <div key={p.personId} className="jr-line"><Av id={p.personId} name={p.name} /><b className="mid">{p.name}</b><TextBtn disabled={m.busy} onClick={() => void act([p], "admit", `${p.name} can come in`)}>Let in</TextBtn></div>)}
          <Btn disabled={m.busy} onClick={() => void act(waiting, "admit", "Let in.")}>Let everyone in</Btn>
        </Box>
      )}
      {!waiting.length && s.waitingRoom && <div className="rs-mut">No one is waiting</div>}
      {inside.length > 0 && <Btn kind="line" disabled={m.busy} onClick={() => void act(inside, "mute", "Everyone is muted. People unmute themselves.")}>Mute everyone</Btn>}
      {inside.length > 0 && (
        <Box>
          {inside.map((p) => (
            <div key={p.personId} className="jr-line">
              <Av id={p.personId} name={p.name} />
              <div className="mid"><b>{p.name}</b><span className="s">In the meeting · {p.minutes} min</span></div>
              <TextBtn disabled={m.busy} aria-label={`Mute ${p.name}`} onClick={() => void act([p], "mute", `${p.name} is muted`)}>Mute</TextBtn>
              <TextBtn disabled={m.busy} aria-label={`Remove ${p.name}`} onClick={() => (sure === p.personId ? (setSure(""), void act([p], "remove", `${p.name} was removed`)) : setSure(p.personId))}>{sure === p.personId ? "Tap again" : "Remove"}</TextBtn>
            </div>
          ))}
        </Box>
      )}
      {out.map((p) => <Box key={p.personId}><div className="rs-mut">{p.name} was removed and cannot rejoin unless you allow it.</div><Btn kind="line" disabled={m.busy} onClick={() => void act([p], "admit", "They can rejoin.")}>Allow to rejoin</Btn></Box>)}
      {m.view}
      <Confirm label="End meeting for everyone" title="End the meeting?" text="Everyone leaves now, and nobody can rejoin." yes="End for everyone" onYes={async () => { await api(`/events/sessions/${s.id}/end`, { method: "POST" }); onEnd(); }} />
    </>
  );
}
