"use client";
// The in-call screen. Loaded only when a call starts, so the LiveKit client
// (a large library) is not downloaded with every page.
//
// Layouts: one-to-one (the other person full screen, you in a corner window you
// can drag or hide), gallery (everyone in a grid that fits the screen, in pages
// for big calls, people speaking first) and spotlight (a pinned person or a
// shared screen large, everyone else in a strip). The mixer (Mixer.tsx) offers
// more, along with levels for each person. Leaders of a group call can mute
// people, lock the call and spotlight someone for everyone. Anyone can send
// reactions.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ConnectionState, RoomEvent, Track, type Participant, type RemoteTrack, type Room } from "livekit-client";
import { CALL_REACTIONS, type CallDoorDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { messageSound } from "@/lib/sounds";
import { Av, Btn, Ic, Row, Sheet, type IcName } from "../spaces/kit";
import { BLUR_FAILED, BlurFailed, setCamera, useBlur } from "./blur";
import { RoomsBar, type Rooms } from "./Breakouts";
import { useMic, useMixer, type MicSettings } from "./desk";
import { CallIcon } from "./icons";
import { LOOK, MixerPanel, type Look, type MixerTab } from "./Mixer";

export interface ActiveCall {
  callId: string;
  conversationId: string;
  title: string;
  media: "audio" | "video";
  room: Room;
  startedAt: number;
  /** A leader in a group call: may mute other people, lock the call and let people in. */
  canModerate: boolean;
  /** One to one. */
  direct: boolean;
  /** Everyone else who has been in it while you were. */
  met: Set<string>;
  /** The breakout room you are in. 0: the call itself. */
  roomNo: number;
  /** What stays the same when you move to another room, where this screen starts again. */
  keep: { mic: boolean; cam: boolean; look?: Look; sound?: MicSettings; said: Map<number, Said[]> };
}

type Person = { p: Participant; local: boolean };

function useRoomVersion(room: Room) {
  const [, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((v) => v + 1);
    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.ParticipantMetadataChanged,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.AudioPlaybackStatusChanged,
      RoomEvent.ConnectionStateChanged,
    ] as const;
    for (const e of events) room.on(e, bump);
    return () => {
      for (const e of events) room.off(e, bump);
    };
  }, [room]);
}

function useClock(since: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const mm = String(Math.floor(s / 60) % 60).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Width and height of an element, kept up to date. */
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

function VideoTrack({ track, mirror, fit = "contain" }: { track: Track; mirror?: boolean; fit?: "contain" | "cover" }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted className={`h-full w-full ${fit === "cover" ? "object-cover" : "object-contain"} ${mirror ? "-scale-x-100" : ""}`} />;
}

/** Silent while the mixer plays the sound instead. */
function AudioTrack({ track, silent }: { track: RemoteTrack; silent: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  useEffect(() => {
    if (ref.current) ref.current.muted = silent;
  }, [track, silent]);
  return <audio ref={ref} autoPlay />;
}

function isLeader(p: Participant): boolean {
  try {
    return !!JSON.parse(p.metadata || "{}").leader;
  } catch {
    return false;
  }
}

interface TileProps {
  p: Participant;
  local: boolean;
  /** Avatar size when the camera is off. */
  initials?: number;
  /** "contain" shows the whole picture (nobody's face is cut off); "cover" fills the box. */
  fit?: "contain" | "cover";
  compact?: boolean;
  className?: string;
  onSelect?: () => void;
  selectLabel?: string;
  onMute?: () => void;
  hand?: boolean;
  /** Hide the name (a raised hand still shows). */
  bare?: boolean;
  mirror?: boolean;
  extra?: ReactNode;
}

/** One person. Fills whatever box it is given; the layout decides the box. */
function Tile({ p, local, initials = 72, fit = "contain", compact, className = "", onSelect, selectLabel, onMute, hand, bare, mirror = true, extra }: TileProps) {
  const cam = p.getTrackPublication(Track.Source.Camera);
  const camTrack = cam && !cam.isMuted ? cam.track : undefined;
  const micOn = p.isMicrophoneEnabled;
  const Box = onSelect ? "button" : "div";
  return (
    <div className={`relative h-full w-full min-h-0 min-w-0 overflow-hidden rounded-[22px] border border-white/10 bg-[#0E1424] ${className}`}>
      <Box
        {...(onSelect ? { type: "button" as const, onClick: onSelect, "aria-label": selectLabel } : {})}
        className="flex h-full w-full items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
      >
        {camTrack ? <VideoTrack track={camTrack} mirror={local && mirror} fit={fit} /> : <Av id={p.identity} name={p.name || "?"} s={initials} dot={false} />}
      </Box>
      {/* Speaking outline drawn on top, so video never hides it and nothing outside clips it. */}
      <span className={`pointer-events-none absolute inset-0 rounded-[22px] border-[3px] transition-colors ${p.isSpeaking ? "border-[#5B8CFF]" : "border-transparent"}`} />
      {(!bare || hand) && <span
        className={`pointer-events-none absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-0.75rem)] items-center gap-1 rounded-lg bg-black/60 font-semibold ${compact ? "px-1.5 py-0.5 text-[12px]" : "px-2 py-1 text-[13px]"}`}
      >
        {!bare && <Ic n={micOn ? "mic" : "micOff"} s={compact ? 12 : 13} />}
        {!bare && <span className="truncate">{local ? "You" : p.name || "Member"}</span>}
        {hand && <span role="img" aria-label="Hand raised"><Ic n="hand" s={13} /></span>}
        {isLeader(p) && !compact && !bare && <span className="shrink-0 rounded bg-white/20 px-1 text-[12px] font-bold tracking-wide">Leader</span>}
      </span>}
      {onMute && micOn && !local && (
        <button
          type="button"
          onClick={onMute}
          aria-label={`Mute ${p.name || "this person"}`}
          title="Mute"
          className={`absolute right-1.5 top-1.5 flex items-center justify-center rounded-full bg-black/60 hover:bg-danger ${compact ? "h-7 w-7" : "h-9 w-9"}`}
        >
          <CallIcon name="micOff" size={compact ? 13 : 16} />
        </button>
      )}
      {extra}
    </div>
  );
}

const GAP = 12;
const MIN_TILE_W = 150;
const MIN_TILE_H = 140;
const MAX_PER_PAGE = 16;

/**
 * Columns for n tiles in a w x h box: the choice whose tiles hold the largest
 * picture of the right shape, square-ish on a phone held upright and
 * widescreen on a laptop (four people: 2 x 2 on both).
 */
function gridFor(n: number, w: number, h: number) {
  const aspect = h > w ? 1 : 16 / 9;
  let best = { cols: 1, tileW: w, tileH: h / n, score: -1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const tileW = (w - GAP * (cols - 1)) / cols;
    const tileH = (h - GAP * (rows - 1)) / rows;
    const score = Math.min(tileW / aspect, tileH);
    if (score > best.score) best = { cols, tileW, tileH, score };
  }
  return best;
}

/** How many tiles fit on one page without becoming too small to see. */
function perPage(w: number, h: number): number {
  const cols = Math.max(1, Math.floor((w + GAP) / (MIN_TILE_W + GAP)));
  const rows = Math.max(1, Math.floor((h + GAP) / (MIN_TILE_H + GAP)));
  return Math.max(2, Math.min(MAX_PER_PAGE, cols * rows));
}

/** People speaking now, or most recently, come first so they are on the first page. */
function bySpeaking(a: Person, b: Person): number {
  if (a.local !== b.local) return a.local ? -1 : 1;
  if (a.p.isSpeaking !== b.p.isSpeaking) return a.p.isSpeaking ? -1 : 1;
  return (b.p.lastSpokeAt?.getTime() ?? 0) - (a.p.lastSpokeAt?.getTime() ?? 0);
}

function Gallery({ people, tile }: { people: Person[]; tile: (x: Person, size: { initials: number }) => ReactNode }) {
  const box = useBoxSize<HTMLDivElement>();
  const [page, setPage] = useState(0);
  const size = perPage(box.w, box.h - 40);
  const paged = people.length > size;
  const pages = paged ? Math.ceil(people.length / size) : 1;
  const current = Math.min(page, pages - 1);
  const shown = paged ? [...people].sort(bySpeaking).slice(current * size, current * size + size) : people;
  const n = shown.length;
  const gridH = paged ? box.h - 40 : box.h;
  const g = gridFor(n, box.w, gridH);
  const initials = Math.round(Math.max(40, Math.min(112, Math.min(g.tileW, g.tileH) * 0.38)));
  // An odd last tile in a two-column grid sits centred on its own row, the same size as the others.
  const lastSpans = g.cols === 2 && n % 2 === 1 && n > 1;
  return (
    <div ref={box.ref} className="flex h-full w-full flex-col">
      {box.w > 0 && (
        <div className="mx-auto grid w-full max-w-6xl" style={{ height: gridH, gap: GAP, gridTemplateColumns: `repeat(${g.cols}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" }}>
          {shown.map((x, i) => (
            <div
              key={x.p.identity}
              className="min-h-0 min-w-0"
              style={lastSpans && i === n - 1 ? { gridColumn: "1 / -1", justifySelf: "center", width: `calc(50% - ${GAP / 2}px)` } : undefined}
            >
              {tile(x, { initials })}
            </div>
          ))}
        </div>
      )}
      {paged && (
        <div className="flex h-10 shrink-0 items-center justify-center gap-3 text-[13px] font-semibold">
          <button onClick={() => setPage(Math.max(0, current - 1))} disabled={current === 0} aria-label="Previous page" className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30">
            <CallIcon name="chevL" size={18} />
          </button>
          <span>
            Page {current + 1} of {pages} · {people.length} people
          </span>
          <button onClick={() => setPage(Math.min(pages - 1, current + 1))} disabled={current >= pages - 1} aria-label="Next page" className="rounded-full p-1.5 hover:bg-white/10 disabled:opacity-30">
            <CallIcon name="chevR" size={18} />
          </button>
        </div>
      )}
    </div>
  );
}

/** One large picture (a pinned person or a shared screen) and everyone else in a strip. */
function Spotlight({ main, strip }: { main: ReactNode; strip: ReactNode[] }) {
  return (
    <div className="flex h-full flex-col gap-3 md:flex-row">
      <div className="relative min-h-0 flex-1">{main}</div>
      {strip.length > 0 && (
        <div className="flex h-28 shrink-0 gap-2 overflow-x-auto md:h-auto md:w-52 md:flex-col md:overflow-y-auto md:overflow-x-hidden">
          {strip.map((t, i) => (
            <div key={i} className="aspect-[4/3] h-full shrink-0 md:h-auto md:w-full">
              {t}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Two pictures of the same size: above each other on a phone, next to each other on a wide screen. */
function Halves({ first, second }: { first: ReactNode; second: ReactNode }) {
  return (
    <div className="flex h-full flex-col gap-3 md:flex-row">
      <div className="relative min-h-0 min-w-0 flex-1">{first}</div>
      <div className="relative min-h-0 min-w-0 flex-1">{second}</div>
    </div>
  );
}

type Corner = "tl" | "tr" | "bl" | "br";
const CORNER_CLASS: Record<Corner, string> = { tl: "left-3 top-3", tr: "right-3 top-3", bl: "bottom-3 left-3", br: "bottom-3 right-3" };

/** Your own picture in a corner. Drag it to another corner, or hide it. */
function SelfWindow({ me, bare, mirror, onHide }: { me: Participant; bare: boolean; mirror: boolean; onHide: () => void }) {
  const [corner, setCorner] = useState<Corner>("br");
  const [drag, setDrag] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  const down = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
  };
  const move = (e: ReactPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved.current = true;
    setDrag({ ...drag, dx, dy });
  };
  const up = () => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (drag && el && parent && moved.current) {
      const r = el.getBoundingClientRect();
      const pr = parent.getBoundingClientRect();
      const cx = r.left + r.width / 2 - pr.left;
      const cy = r.top + r.height / 2 - pr.top;
      setCorner(`${cy < pr.height / 2 ? "t" : "b"}${cx < pr.width / 2 ? "l" : "r"}` as Corner);
    }
    setDrag(null);
  };

  return (
    <div
      ref={ref}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      style={drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
      className={`absolute z-10 aspect-[3/4] w-[30%] min-w-[104px] max-h-[calc(100%-1.5rem)] max-w-[200px] touch-none select-none shadow-2xl md:aspect-video md:w-[24%] md:max-w-[280px] ${CORNER_CLASS[corner]} ${drag ? "cursor-grabbing" : "cursor-grab transition-all duration-200"}`}
      title="Drag to move"
    >
      <Tile
        p={me}
        local
        initials={44}
        fit="cover"
        compact
        bare={bare}
        mirror={mirror}
        className="ring-1 ring-white/25"
        extra={
          <button type="button" onClick={onHide} aria-label="Hide my video" title="Hide my video" className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 hover:bg-black/80">
            <CallIcon name="eyeOff" size={14} />
          </button>
        }
      />
    </div>
  );
}

// ---- Reactions ----

type Floating = { id: number; emoji: string; name: string; left: number };
const REACTION_TOPIC = "reaction";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function useReactions(room: Room) {
  const [floating, setFloating] = useState<Floating[]>([]);
  const seq = useRef(0);
  const show = useCallback((emoji: string, name: string) => {
    const id = ++seq.current;
    setFloating((f) => [...f.slice(-24), { id, emoji, name, left: 8 + Math.random() * 60 }]);
    setTimeout(() => setFloating((f) => f.filter((x) => x.id !== id)), 3200);
  }, []);
  useEffect(() => {
    const onData = (payload: Uint8Array, participant?: Participant, _kind?: unknown, topic?: string) => {
      if (topic !== REACTION_TOPIC) return;
      try {
        const { emoji } = JSON.parse(decoder.decode(payload)) as { emoji?: string };
        if (emoji && (CALL_REACTIONS as readonly string[]).includes(emoji)) show(emoji, participant?.name || "Someone");
      } catch {
        /* not a reaction */
      }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => void room.off(RoomEvent.DataReceived, onData);
  }, [room, show]);
  const send = useCallback(
    (emoji: string) => {
      show(emoji, "You");
      void room.localParticipant.publishData(encoder.encode(JSON.stringify({ emoji })), { reliable: true, topic: REACTION_TOPIC }).catch(() => {});
    },
    [room, show],
  );
  return { floating, send };
}

function ReactionLayer({ floating }: { floating: Floating[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-live="polite">
      <style>{`@keyframes daveup-rise{0%{transform:translateY(0) scale(.6);opacity:0}12%{transform:translateY(-30px) scale(1.1);opacity:1}80%{opacity:1}100%{transform:translateY(-55vh) scale(1);opacity:0}}`}</style>
      {floating.map((f) => (
        <div key={f.id} className="absolute bottom-4 flex flex-col items-center" style={{ left: `${f.left}%`, animation: "daveup-rise 3.2s ease-out forwards" }}>
          <span className="text-[40px] leading-none drop-shadow-lg">{f.emoji}</span>
          <span className="mt-1 max-w-[120px] truncate rounded-full bg-black/55 px-2 py-0.5 text-[12px] font-semibold">{f.name}</span>
        </div>
      ))}
    </div>
  );
}

// ---- Chat and raised hands ----
// Both travel through the call itself and are gone when it ends.

export interface Said { id: number; name: string; mine: boolean; text: string }
const CHAT_TOPIC = "chat";
const HAND_TOPIC = "hand";
/** From a leader: lower every hand, or make someone large for everyone. */
const HOST_TOPIC = "host";

function useTalk({ room, canModerate: leads, keep, roomNo }: ActiveCall) {
  const [spot, setSpot] = useState<{ id: string; by: string } | null>(null);
  const spotRef = useRef(spot);
  spotRef.current = spot;
  const [said, setSaid] = useState<Said[]>(() => keep.said.get(roomNo) ?? []);
  useEffect(() => void keep.said.set(roomNo, said), [keep, roomNo, said]);
  const [unread, setUnread] = useState(0);
  const [hands, setHands] = useState<Set<string>>(new Set());
  const open = useRef(false);
  const mine = useRef(false);
  const seq = useRef(said.at(-1)?.id ?? 0);
  const post = useCallback((topic: string, v: object) => room.localParticipant.publishData(encoder.encode(JSON.stringify(v)), { reliable: true, topic }).catch(() => {}), [room]);
  useEffect(() => {
    const mark = (id: string, up: boolean) =>
      setHands((h) => {
        const n = new Set(h);
        if (up) n.add(id);
        else n.delete(id);
        return n;
      });
    const onData = (payload: Uint8Array, p?: Participant, _kind?: unknown, topic?: string) => {
      if (!p || (topic !== CHAT_TOPIC && topic !== HAND_TOPIC && topic !== HOST_TOPIC)) return;
      try {
        const v = JSON.parse(decoder.decode(payload)) as { text?: unknown; up?: unknown; lower?: unknown; spot?: unknown };
        if (topic === HOST_TOPIC) {
          // Who leads is in the token the server signed, so nobody can claim it.
          if (!isLeader(p)) return;
          if (v.lower === true) {
            mine.current = false;
            setHands(new Set());
          }
          if ("spot" in v) setSpot(typeof v.spot === "string" ? { id: v.spot, by: p.identity } : null);
          return;
        }
        if (topic === HAND_TOPIC) return mark(p.identity, v.up === true);
        if (typeof v.text !== "string" || !v.text.trim()) return;
        setSaid((l) => [...l.slice(-199), { id: ++seq.current, name: p.name || "Member", mine: false, text: (v.text as string).slice(0, 1000) }]);
        messageSound();
        if (!open.current) setUnread((n) => n + 1);
      } catch {
        /* not ours */
      }
    };
    const onGone = (p: Participant) => {
      mark(p.identity, false);
      setSpot((s) => (s && (s.id === p.identity || s.by === p.identity) ? null : s));
    };
    // Someone new does not know your hand is up, or whom you put in the spotlight.
    const onNew = () => {
      if (mine.current) void post(HAND_TOPIC, { up: true });
      if (spotRef.current?.by === room.localParticipant.identity) void post(HOST_TOPIC, { spot: spotRef.current.id });
    };
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.ParticipantDisconnected, onGone);
    room.on(RoomEvent.ParticipantConnected, onNew);
    return () => {
      room.off(RoomEvent.DataReceived, onData);
      room.off(RoomEvent.ParticipantDisconnected, onGone);
      room.off(RoomEvent.ParticipantConnected, onNew);
    };
  }, [room, post]);
  return {
    said,
    unread,
    hands,
    spot: spot?.id ?? null,
    lowerAll: () => {
      if (!leads) return;
      mine.current = false;
      setHands(new Set());
      void post(HOST_TOPIC, { lower: true });
    },
    spotlight: (id: string | null) => {
      if (!leads) return;
      setSpot(id ? { id, by: room.localParticipant.identity } : null);
      void post(HOST_TOPIC, { spot: id });
    },
    raise: () => {
      mine.current = !mine.current;
      const up = mine.current;
      const id = room.localParticipant.identity;
      setHands((h) => {
        const n = new Set(h);
        if (up) n.add(id);
        else n.delete(id);
        return n;
      });
      void post(HAND_TOPIC, { up });
    },
    say: (text: string) => {
      setSaid((l) => [...l.slice(-199), { id: ++seq.current, name: "You", mine: true, text }]);
      void post(CHAT_TOPIC, { text });
    },
    show: (v: boolean) => {
      open.current = v;
      if (v) setUnread(0);
    },
  };
}

function ChatSheet({ said, say, onClose }: { said: Said[]; say: (t: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [said.length]);
  const send = () => {
    if (!text.trim()) return;
    say(text.trim().slice(0, 1000));
    setText("");
  };
  return (
    <Sheet title="In-call chat" onClose={onClose}>
      <div aria-live="polite" style={{ minHeight: 120, maxHeight: 260, overflow: "auto", display: "flex", flexDirection: "column", gap: 6, padding: "4px 0" }}>
        {!said.length && <p style={{ color: "var(--t2)", fontSize: 14, textAlign: "center", margin: "28px 0" }}>No messages yet. Chat stays in this meeting.</p>}
        {said.map((x) => (
          <div key={x.id} className={`sp-m${x.mine ? " me" : ""}`}>
            {!x.mine && <span className="nm">{x.name.split(" ")[0]}</span>}
            <div className="sp-b" style={{ cursor: "default" }}>{x.text}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="sp-comp" style={{ padding: "8px 0 0", border: 0, background: "transparent" }}>
        <textarea
          rows={1}
          placeholder="Message everyone"
          aria-label="Message everyone"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="button" className="sp-send" aria-label="Send" disabled={!text.trim()} onClick={send}>
          <Ic n="send" s={22} />
        </button>
      </div>
    </Sheet>
  );
}

function PeopleSheet({ people, hands, canMute, onMute, onClose }: { people: Person[]; hands: Set<string>; canMute: boolean; onMute: (id?: string) => void; onClose: () => void }) {
  return (
    <Sheet title={`People (${people.length})`} onClose={onClose}>
      {people.map(({ p, local }) => (
        <Row
          key={p.identity}
          lead={<Av id={p.identity} name={p.name || "Member"} />}
          title={local ? "You" : p.name || "Member"}
          sub={`${isLeader(p) ? "Leader" : "Participant"}${hands.has(p.identity) ? " · Hand raised" : ""}`}
          end={
            canMute && !local && p.isMicrophoneEnabled ? (
              <Btn small alt onClick={() => onMute(p.identity)}>Mute</Btn>
            ) : (
              <Ic n={p.isMicrophoneEnabled ? "mic" : "micOff"} />
            )
          }
        />
      ))}
      {canMute && people.length > 1 && (
        <>
          <div style={{ height: 12 }} />
          <Btn alt onClick={() => onMute()}>Mute everyone</Btn>
        </>
      )}
    </Sheet>
  );
}

// ---- The door ----

const OPEN: CallDoorDto = { locked: false, waiting: [] };

/** For leaders: whether the call is locked and who is waiting outside. */
function useDoor(callId: string, leads: boolean, say: (t: string) => void) {
  const [door, setDoor] = useState(OPEN);
  const seen = useRef(0);
  const take = useCallback((d: CallDoorDto) => {
    if (d.waiting.length > seen.current) messageSound();
    seen.current = d.waiting.length;
    setDoor(d);
  }, []);
  const load = useCallback(() => {
    if (leads) void api<CallDoorDto>(`/calls/${callId}/door`).then(take, () => {});
  }, [callId, leads, take]);
  useEffect(load, [load]);
  useRealtimeEvent((e) => e.type === "call.door" && e.callId === callId && load());
  // People who gave up waiting drop off the list without an event.
  useEffect(() => {
    if (!door.locked) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [door.locked, load]);
  const post = (path: string, body: object, failed: string) => void api<CallDoorDto>(`/calls/${callId}/${path}`, { method: "POST", body }).then(take, () => say(failed));
  return {
    door,
    lock: (locked: boolean) => post("lock", { locked }, `Could not ${locked ? "lock" : "unlock"} the room just now. Try again.`),
    admit: (admit: boolean, personId?: string) => post("admit", { admit, personId }, "That did not work just now. Try again."),
  };
}

// ---- The screen ----

export default function CallScreen({ call, rooms, min, setMin, onLeave }: { call: ActiveCall; rooms: Rooms; min: boolean; setMin: (v: boolean) => void; onLeave: () => void }) {
  const { room } = call;
  useRoomVersion(room);
  const clock = useClock(call.startedAt);
  const [busy, setBusy] = useState(false);
  const [pinned, setPinned] = useState<string | null>(null);
  const [hideSelf, setHideSelf] = useState(false);
  const [tray, setTray] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { floating, send } = useReactions(room);
  const talk = useTalk(call);
  const [mixing, setMixing] = useState(false);
  const [tab, setTab] = useState<MixerTab>("audio");
  const [look, setLook] = useState<Look>(call.keep.look ?? LOOK);
  const door = useDoor(call.callId, call.canModerate, setNotice);
  const lastSpeaker = useRef<string | null>(null);
  const [sheet, setSheet] = useState<"chat" | "people" | null>(null);
  const show = (v: "chat" | "people" | null) => {
    talk.show(v === "chat");
    setSheet(v);
  };
  const selfToggleAt = useRef(0);

  const local = room.localParticipant;
  const remotes = [...room.remoteParticipants.values()];
  const people: Person[] = [{ p: local, local: true }, ...remotes.map((p) => ({ p, local: false }))];
  const share = people.map(({ p }) => ({ p, pub: p.getTrackPublication(Track.Source.ScreenShare) })).find((x) => x.pub?.track && !x.pub.isMuted);
  const audio = remotes.flatMap((p) => [...p.audioTrackPublications.values()].flatMap((pub) => (pub.track ? [{ id: p.identity, track: pub.track as RemoteTrack }] : [])));
  const mixer = useMixer(room, audio, new Set(remotes.filter(isLeader).map((p) => p.identity)));
  const mic = useMic(room, call.keep.sound);
  useEffect(() => {
    call.keep.look = look;
    call.keep.sound = mic.settings;
    // Not after the connection drops: everything counts as off then.
    if (room.state !== ConnectionState.Connected) return;
    call.keep.mic = local.isMicrophoneEnabled;
    call.keep.cam = local.isCameraEnabled;
  });
  const blur = useBlur(room);
  const canShare = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
  const pinnedPerson = pinned ? people.find((x) => x.p.identity === pinned) : undefined;
  // Your own choice comes before the leader's.
  const spotted = pinnedPerson ?? (talk.spot ? people.find((x) => x.p.identity === talk.spot) : undefined);

  // Tell people when a leader muted them (rather than leaving them wondering).
  useEffect(() => {
    const onMuted = (pub: { source?: Track.Source }, participant: Participant) => {
      if (participant !== room.localParticipant || pub.source !== Track.Source.Microphone) return;
      if (Date.now() - selfToggleAt.current < 2000) return;
      setNotice("A leader muted you. Tap the microphone when you want to speak.");
    };
    room.on(RoomEvent.TrackMuted, onMuted);
    return () => void room.off(RoomEvent.TrackMuted, onMuted);
  }, [room]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const toggle = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    selfToggleAt.current = Date.now();
    try {
      await fn();
    } catch (e) {
      /* permission denied: the button simply stays off */
      if (e instanceof BlurFailed) setNotice(BLUR_FAILED);
    } finally {
      setBusy(false);
    }
  };

  const mute = (personId?: string) =>
    void api<{ muted: number }>(`/calls/${call.callId}/mute`, { method: "POST", body: { personId, room: call.roomNo } })
      .then((r) => !personId && setNotice(r.muted ? `Muted ${r.muted} ${r.muted === 1 ? "person" : "people"}.` : "Everyone else is already muted."))
      .catch(() => setNotice("Could not mute just now. Try again."));

  const tileFor = (x: Person, opts: { initials?: number; compact?: boolean; fit?: "contain" | "cover" } = {}) => (
    <Tile
      p={x.p}
      local={x.local}
      initials={opts.initials}
      compact={opts.compact}
      fit={opts.fit}
      onSelect={() => setPinned(pinned === x.p.identity ? null : x.p.identity)}
      selectLabel={pinned === x.p.identity ? "Back to everyone" : `Enlarge ${x.local ? "yourself" : x.p.name || "this person"}`}
      onMute={call.canModerate ? () => mute(x.p.identity) : undefined}
      hand={talk.hands.has(x.p.identity)}
      bare={!look.names}
      mirror={look.mirror}
    />
  );

  const audioEls = audio.map(({ track }) => <AudioTrack key={track.sid} track={track} silent={mixer.playing} />);

  if (min) {
    return (
      <div className="sp sp-host" style={{ inset: "0 0 auto", height: 0, overflow: "visible", zIndex: 65 }}>
        {audioEls}
        <div className="sp-mini" role="region" aria-label="Call under way" style={{ maxWidth: 520, margin: "0 auto" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <Ic n={call.media === "video" ? "video" : "phone"} s={18} />
            <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{call.title}</b>
            <b style={{ fontVariantNumeric: "tabular-nums" }}>{clock}</b>
            {talk.unread > 0 && <b>· {talk.unread} new</b>}
          </span>
          <button type="button" onClick={() => setMin(false)}>Return</button>
          <button type="button" onClick={onLeave} aria-label="End call" style={{ background: "#E5484D" }}>
            <Ic n="phone" s={18} style={{ transform: "rotate(135deg)" }} />
          </button>
        </div>
      </div>
    );
  }

  const visible = hideSelf ? people.filter((x) => !x.local) : people;
  const large = (main: Person) => (
    <Spotlight main={tileFor(main, { initials: 112 })} strip={visible.filter((x) => x !== main).map((x) => tileFor(x, { initials: 40, compact: true, fit: "cover" }))} />
  );
  // Whoever is talking. Someone stays up until they stop, so two people talking at once do not flicker.
  const talkers = people.filter((x) => !x.local).sort(bySpeaking);
  const still = talkers.find((x) => x.p.identity === lastSpeaker.current && x.p.isSpeaking);
  const speaker = still ?? talkers[0] ?? people[0]!;
  lastSpeaker.current = speaker.p.identity;

  let stage: ReactNode;
  if (share && look.scene !== "camera") {
    const slides = (
      <div className="relative h-full overflow-hidden rounded-2xl bg-black">
        <VideoTrack track={share.pub!.track!} />
        <span className="absolute left-2 top-2 rounded-lg bg-black/60 px-2 py-1 text-[13px] font-semibold">{share.p === local ? "You are sharing your screen" : `${share.p.name}'s screen`}</span>
      </div>
    );
    stage =
      look.scene === "slides" ? (
        slides
      ) : look.layout === "side" ? (
        <Halves first={slides} second={tileFor(spotted ?? speaker, { initials: 96 })} />
      ) : (
        <Spotlight main={slides} strip={visible.map((x) => tileFor(x, { initials: 40, compact: true, fit: "cover" }))} />
      );
  } else if (spotted) {
    stage = large(spotted);
  } else if (remotes.length && look.layout === "grid") {
    stage = <Gallery people={visible} tile={(x, s) => tileFor(x, { initials: s.initials })} />;
  } else if (remotes.length && look.layout === "speaker") {
    stage = large(speaker);
  } else if (remotes.length && look.layout === "solo") {
    stage = tileFor(speaker, { initials: 112 });
  } else if (remotes.length && look.layout === "side") {
    const second = talkers.find((x) => x !== speaker) ?? people[0]!;
    stage = <Halves first={tileFor(speaker, { initials: 96 })} second={tileFor(second, { initials: 96 })} />;
  } else if (call.direct && !remotes.length) {
    stage = (
      <div className="flex h-full flex-col items-center justify-center gap-4 rounded-[22px] border border-white/10 bg-[#0E1424] text-center">
        <Av name={call.title} s={96} dot={false} />
        <p className="text-[15px] text-[#9AA6C0]">Calling {call.title.split(" ")[0]}…</p>
      </div>
    );
  } else if (remotes.length === 1) {
    stage = (
      <div className="relative h-full w-full">
        {tileFor({ p: remotes[0]!, local: false }, { initials: 112 })}
        {!hideSelf && <SelfWindow me={local} bare={!look.names} mirror={look.mirror} onHide={() => setHideSelf(true)} />}
      </div>
    );
  } else {
    stage = <Gallery people={visible} tile={(x, s) => tileFor(x, { initials: s.initials })} />;
  }

  const muted = !local.isMicrophoneEnabled;
  const flipMic = () => void toggle(() => local.setMicrophoneEnabled(muted));
  const waiting = door.door.waiting;
  return (
    <div className="sp sp-host" style={{ zIndex: 65 }}>
      <div className="sp-call-v" role="dialog" aria-label={`Call: ${call.title}`}>
      {audioEls}
      <header className="hd">
        <button type="button" className="sp-ib" onClick={() => setMin(true)} aria-label="Minimise call" title="Back to the app (the call continues)">
          <Ic n="back" s={24} style={{ transform: "rotate(-90deg)" }} />
        </button>
        <div className="min-w-0 flex-1">
          <b className="truncate">{call.title}</b>
          <small style={{ fontVariantNumeric: "tabular-nums" }}>{call.roomNo > 0 && `Room ${call.roomNo} · `}{remotes.length === 0 ? (call.direct ? "Ringing…" : "Waiting for others to join…") : `${clock} · ${people.length} in ${call.roomNo ? "this room" : "call"}`}</small>
        </div>
        {hideSelf && <HeadButton n="eye" label="Show me" onClick={() => setHideSelf(false)} />}
        <HeadButton n="users" label="People" onClick={() => show("people")} count={talk.hands.size} />
        <HeadButton n="thread" label="Chat" onClick={() => show("chat")} count={talk.unread} />
      </header>

      <RoomsBar r={rooms} leads={call.canModerate} />
      {waiting.length > 0 && (
        <div className="mx-door" role="status">
          <b>{waiting.length === 1 ? `${waiting[0]!.fullName} is waiting` : waiting.length === 2 ? `${waiting[0]!.fullName.split(" ")[0]} and ${waiting[1]!.fullName.split(" ")[0]} are waiting` : `${waiting.length} people are waiting`}</b>
          {waiting.length === 1 ? (
            <button type="button" onClick={() => door.admit(false, waiting[0]!.personId)}>Turn away</button>
          ) : (
            <button
              type="button"
              onClick={() => {
                mixer.open();
                setTab("host");
                setMixing(true);
              }}
            >
              Review
            </button>
          )}
          <button type="button" className="pr" onClick={() => door.admit(true, waiting.length === 1 ? waiting[0]!.personId : undefined)}>{waiting.length === 1 ? "Let in" : "Let all in"}</button>
        </div>
      )}

      {(!room.canPlaybackAudio || mixer.stuck) && (
        <button onClick={() => (mixer.wake(), void room.startAudio())} className="mx-auto mb-2 rounded-xl bg-warn-soft px-4 py-2 text-[14px] font-semibold text-warn">
          Tap to turn on call sound
        </button>
      )}

      {/* The mixer sits under the pictures on a phone, beside them on a wide screen. */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <main className="relative min-h-0 min-w-0 flex-1 px-3 pb-1 md:px-8">
          {stage}
          {pinnedPerson && !(share && look.scene !== "camera") && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
              <button onClick={() => setPinned(null)} className="pointer-events-auto rounded-full bg-black/60 px-3 py-1.5 text-[13px] font-semibold hover:bg-black/80">
                Back to everyone
              </button>
            </div>
          )}
          <ReactionLayer floating={floating} />
          {notice && (
            <div role="status" className="absolute inset-x-0 bottom-3 z-30 mx-auto w-fit max-w-[90%] rounded-xl bg-black/80 px-4 py-2.5 text-center text-[14px] font-semibold shadow-xl">
              {notice}
            </div>
          )}
        </main>
        {mixing && (
          <MixerPanel
            tab={tab}
            setTab={setTab}
            mixer={mixer}
            mic={mic}
            blur={blur}
            people={remotes.map((p) => ({ id: p.identity, name: p.name || "Member", leader: isLeader(p) }))}
            me={{ id: local.identity, leader: call.canModerate, muted, toggle: flipMic }}
            look={look}
            setLook={(l) => setLook((x) => ({ ...x, ...l }))}
            sharing={!!share}
            rooms={rooms}
            host={
              call.canModerate
                ? { door: door.door, lock: door.lock, admit: door.admit, muteAll: () => mute(), lowerHands: talk.lowerAll, hands: talk.hands.size, spotlight: talk.spot, setSpotlight: talk.spotlight }
                : null
            }
            onClose={() => setMixing(false)}
          />
        )}
      </div>

      {tray && (
        <div className="mx-auto mb-1 flex max-w-[95%] flex-wrap justify-center gap-1 rounded-2xl bg-white/10 p-1.5" role="group" aria-label="Send a reaction">
          {CALL_REACTIONS.map((e) => (
            <button key={e} onClick={() => send(e)} className="h-11 w-11 rounded-xl text-[24px] transition-transform hover:bg-white/15 active:scale-90" aria-label={`React ${e}`}>
              {e}
            </button>
          ))}
        </div>
      )}

      <footer className="sp-ctl mx-ctl">
        <Control n={muted ? "micOff" : "mic"} label={muted ? "Unmute" : "Mute"} on={muted} disabled={busy} onClick={flipMic} />
        <Control n={local.isCameraEnabled ? "video" : "videoOff"} label={local.isCameraEnabled ? "Turn camera off" : "Turn camera on"} on={!local.isCameraEnabled} disabled={busy} onClick={() => toggle(() => setCamera(room, !local.isCameraEnabled))} />
        {canShare && <Control n="share" label={local.isScreenShareEnabled ? "Stop sharing" : "Share screen"} on={local.isScreenShareEnabled} disabled={busy} onClick={() => toggle(() => local.setScreenShareEnabled(!local.isScreenShareEnabled))} />}
        {!call.direct && <Control n="hand" label={talk.hands.has(local.identity) ? "Lower hand" : "Raise hand"} on={talk.hands.has(local.identity)} onClick={talk.raise} />}
        <Control n="smile" label="Reactions" on={tray} onClick={() => setTray((v) => !v)} />
        <Control
          n="sliders"
          label={mixing ? "Close mixer" : "Open mixer"}
          on={mixing}
          onClick={() => {
            mixer.open();
            setMixing(!mixing);
          }}
        />
        <button type="button" className="end" onClick={onLeave} aria-label="End call" title="Leave the call">
          <Ic n="phone" s={24} style={{ transform: "rotate(135deg)" }} />
        </button>
      </footer>
      </div>
      {sheet === "chat" && <ChatSheet said={talk.said} say={talk.say} onClose={() => show(null)} />}
      {sheet === "people" && <PeopleSheet people={people} hands={talk.hands} canMute={call.canModerate} onMute={mute} onClose={() => show(null)} />}
    </div>
  );
}

const Control = ({ n, label, on, disabled, onClick }: { n: IcName; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) => (
  <button type="button" className={on ? "on" : ""} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <Ic n={n} s={24} />
  </button>
);
const HeadButton = ({ n, label, count, onClick }: { n: IcName; label: string; count?: number; onClick: () => void }) => (
  <button type="button" className="sp-ib" aria-label={count ? `${label}, ${count}` : label} title={label} onClick={onClick}>
    <Ic n={n} s={22} />
    {!!count && <span className="sp-dot">{count}</span>}
  </button>
);
