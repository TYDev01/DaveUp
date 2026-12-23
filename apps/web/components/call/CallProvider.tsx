"use client";
// Audio and video calls. Holds the one live call of this tab, shows the
// incoming-call card when someone rings, and the in-call screen. Media goes
// through LiveKit; the API decides who may join and signs the token.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { Participant, Room } from "livekit-client";
import { CALL_RING_SECONDS, CALL_WAIT_SECONDS, type BreakoutEnterDto, type BreakoutsDto, type CallJoinDto, type CallMedia, type CallWaitDto } from "@daveup/shared";
import { api, ApiError } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { connectedSound, endedSound, startRing, stopRing } from "@/lib/sounds";
import { Av, Ic } from "../spaces/kit";
import type { ActiveCall } from "./CallScreen";
import { NO_ROOMS } from "./Breakouts";
import { BLUR_FAILED, BlurFailed, setCamera } from "./blur";
import { EndedPanel, PreJoin, WaitingPanel, type Ended, type Wanted } from "./Panels";
import { CallIcon } from "./icons";

export { CallIcon };

const CallScreen = dynamic(() => import("./CallScreen"), { ssr: false });

interface Incoming {
  callId: string;
  conversationId: string;
  media: CallMedia;
  fromId: string;
  fromName: string;
  title: string;
}

type Active = ActiveCall;
type Join = { direct: boolean; mic: boolean; cam: boolean; calling?: boolean };
type Got = CallJoinDto | CallWaitDto;

interface CallValue {
  active: { callId: string; conversationId: string } | null;
  /** Call from a conversation. One person rings at once; a group gets ready first. Already in a call: back to it. */
  request: (conversationId: string, media: CallMedia, title: string, direct: boolean) => void;
  /** Join a call that is under way. */
  join: (callId: string, title: string) => Promise<void>;
}

const Ctx = createContext<CallValue>({ active: null, request: () => {}, join: async () => {} });
export const useCalls = () => useContext(Ctx);

export function CallProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  /** Outside a locked call, until a leader lets us in. */
  const [waiting, setWaiting] = useState<{ callId: string; title: string; o: Join } | null>(null);
  const [over, setOver] = useState<Ended | null>(null);
  const [min, setMin] = useState(false);
  const activeRef = useRef<Active | null>(null);
  activeRef.current = active;
  const [rooms, setRooms] = useState<BreakoutsDto>(NO_ROOMS);
  const [moving, setMoving] = useState<number | null>(null);
  const [moved, setMoved] = useState<string | null>(null);

  const ringing = !!incoming && !active;
  useEffect(() => {
    if (!ringing) return;
    startRing("incoming");
    return stopRing;
  }, [ringing]);

  // Stop ringing after a while even if the "ended" event is missed.
  useEffect(() => {
    if (!incoming) return;
    const t = setTimeout(() => setIncoming(null), (CALL_RING_SECONDS + 5) * 1000);
    return () => clearTimeout(t);
  }, [incoming]);

  const finish = useCallback((message: string | null) => {
    const a = activeRef.current;
    if (!a) return;
    activeRef.current = null;
    setActive(null);
    setRooms(NO_ROOMS);
    setMoved(null);
    setMin(false);
    a.room.removeAllListeners();
    void a.room.disconnect();
    stopRing();
    endedSound();
    // Nobody came: a line is enough. Otherwise the summary, with room for notes.
    if (a.met.size) setOver({ title: a.title, direct: a.direct, people: a.met.size + 1, seconds: Math.max(1, Math.round((Date.now() - a.startedAt) / 1000)) });
    else {
      setEnded(message && a.direct ? "No answer" : "Call ended");
      setTimeout(() => setEnded(null), 4000);
    }
  }, []);

  const leave = useCallback(async () => {
    const a = activeRef.current;
    if (!a) return;
    finish(null);
    await api(`/calls/${a.callId}/leave`, { method: "POST" }).catch(() => {});
  }, [finish]);

  useRealtimeEvent((e) => {
    if (e.type === "call.ring" && e.fromId !== me?.person.id && !activeRef.current) {
      setIncoming({ callId: e.callId, conversationId: e.conversationId, media: e.media, fromId: e.fromId, fromName: e.fromName, title: e.title });
      setWanted(null);
    }
    if (e.type === "call.ended") {
      setIncoming((i) => (i?.callId === e.callId ? null : i));
      if (waiting?.callId === e.callId) {
        setWaiting(null);
        setError("The call ended before you were let in.");
      }
      if (activeRef.current?.callId === e.callId) finish("Call ended");
    }
  });

  // Closing the tab: tell the API straight away (LiveKit also notices, a bit later).
  useEffect(() => {
    const onHide = () => {
      const a = activeRef.current;
      if (a) navigator.sendBeacon(`/api/calls/${a.callId}/leave`);
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  // ---- Breakout rooms ----
  // Each is a LiveKit room of its own. The API says which one is yours; moving
  // there means connecting to it and leaving the one before.

  const lost = useRef<(room: Room, elsewhere: boolean) => void>(() => {});
  /** What every room of the call listens for, whichever one you are in. */
  const wire = useCallback((lk: typeof import("livekit-client"), a: Active, arrived: (p: Participant) => void) => {
    a.room.on(lk.RoomEvent.Disconnected, (why) => lost.current(a.room, why === lk.DisconnectReason.DUPLICATE_IDENTITY));
    a.room.on(lk.RoomEvent.ParticipantConnected, arrived);
  }, []);

  const enterRoom = useCallback(
    async (n: number): Promise<boolean> => {
      const a = activeRef.current;
      if (!a) return false;
      setMoving(n);
      let next: Room | null = null;
      try {
        const [t, lk] = await Promise.all([api<BreakoutEnterDto>(`/calls/${a.callId}/breakouts/enter`, { method: "POST", body: { room: n } }), import("livekit-client")]);
        next = new lk.Room({ adaptiveStream: true, dynacast: true });
        const b: Active = { ...a, room: next, roomNo: n };
        wire(lk, b, (p) => {
          b.met.add(p.identity);
          connectedSound();
        });
        await next.connect(t.url, t.token);
        // Left the call while this was connecting.
        if (activeRef.current !== a) {
          void next.disconnect();
          return false;
        }
        for (const id of next.remoteParticipants.keys()) b.met.add(id);
        activeRef.current = b;
        a.room.removeAllListeners();
        await a.room.disconnect();
        if (activeRef.current !== b) return false;
        setActive(b);
        setMoved(n ? `You are in Room ${n}` : "You are back in the main call");
        connectedSound();
        const { mic, cam } = a.keep;
        try {
          if (mic) await next.localParticipant.setMicrophoneEnabled(true);
          if (cam) await setCamera(next, true);
        } catch (e) {
          setError(e instanceof BlurFailed ? BLUR_FAILED : "Your microphone or camera did not come back on. Turn it on again below.");
        }
        return true;
      } catch {
        void next?.disconnect();
        return false;
      } finally {
        setMoving(null);
      }
    },
    [wire],
  );

  const turn = useRef({ busy: false, again: false, acted: "" });
  /**
   * Go where the API says you belong. Someone who chose to step out of their
   * room is left alone until a leader moves them or the rooms change.
   */
  const settle = useCallback(
    async (dropped = false) => {
      const t = turn.current;
      if (!activeRef.current || activeRef.current.direct) return;
      if (t.busy) return void (t.again = true);
      t.busy = true;
      try {
        do {
          t.again = false;
          const a: Active | null = activeRef.current;
          if (!a) return;
          // Also when the connection went while something else was under way.
          const off = dropped || a.room.state === "disconnected";
          let b: BreakoutsDto;
          try {
            b = await api<BreakoutsDto>(`/calls/${a.callId}/breakouts`);
          } catch {
            if (off) finish("Call ended");
            return;
          }
          if (activeRef.current !== a) return;
          setRooms(b);
          const key = b.rooms ? `${b.round}:${b.mine}` : "";
          let to = a.roomNo;
          if (!b.rooms) to = 0;
          else if (key !== t.acted) to = b.mine;
          // Another time, other people: a room's chat stays with the ones who were in it.
          if (key.split(":")[0] !== t.acted.split(":")[0]) for (const n of [...a.keep.said.keys()]) if (n) a.keep.said.delete(n);
          t.acted = key;
          if (to === a.roomNo && !off) continue;
          const there = await enterRoom(to);
          if (!there && off) return finish("Call ended");
          // Tried again the next time anything changes, or the connection comes back.
          if (!there) t.acted = "retry";
          if (!there && activeRef.current) setError(to ? `Could not move you to Room ${to}. Use the button at the top to try again.` : "Could not bring you back to the main call. Use the button at the top to try again.");
          dropped = false;
          // The rooms may have closed while you were on the way.
          if (there) t.again = true;
        } while (t.again);
      } finally {
        t.busy = false;
      }
    },
    [enterRoom, finish],
  );
  lost.current = (room, elsewhere) => {
    const a = activeRef.current;
    if (a?.room !== room) return;
    // A leader closing the rooms disconnects everyone in them.
    if (a.roomNo && !elsewhere) void settle(true);
    else finish("Call ended");
  };
  useRealtimeEvent((e) => {
    const a = activeRef.current;
    if (!a || a.direct) return;
    if (e.type === "hello" || (e.type === "call.rooms" && e.callId === a.callId) || (e.type === "call.update" && e.callId === a.callId && a.canModerate && rooms.rooms > 0)) void settle();
  });
  const goTo = async (n: number) => {
    const t = turn.current;
    if (t.busy) return;
    t.busy = true;
    const there = await enterRoom(n).finally(() => (t.busy = false));
    if (!there && activeRef.current) setError("Could not move you just now. Try again.");
    void settle();
  };
  const lead = async (path: string, body: object, failed: string) => {
    const a = activeRef.current;
    if (!a) return;
    try {
      setRooms(await api<BreakoutsDto>(`/calls/${a.callId}/breakouts${path}`, { method: "POST", body }));
      // Yourself included, even if the event is missed.
      void settle();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : failed);
    }
  };
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 4000);
    return () => clearTimeout(t);
  }, [moved]);

  const connect = useCallback(
    async (getJoin: () => Promise<Got>, title: string, o: Join) => {
      if (activeRef.current || connecting) return;
      setError(null);
      setConnecting(true);
      let room: Room | null = null;
      try {
        // Load the LiveKit client only now, alongside the join request.
        const [j, lk] = await Promise.all([getJoin(), import("livekit-client")]);
        if ("waiting" in j) {
          setIncoming(null);
          return setWaiting({ callId: j.callId, title, o });
        }
        setWaiting(null);
        room = new lk.Room({ adaptiveStream: true, dynacast: true });
        const a: Active = { callId: j.call.id, conversationId: j.call.conversationId, title, media: j.call.media, room, startedAt: Date.now(), canModerate: j.canModerate, direct: o.direct, met: new Set(), roomNo: 0, keep: { mic: o.mic, cam: o.cam, said: new Map() } };
        const arrived = (id: string) => {
          if (o.direct && !a.met.size) a.startedAt = Date.now();
          a.met.add(id);
          stopRing();
          connectedSound();
        };
        wire(lk, a, (p) => arrived(p.identity));
        await room.connect(j.url, j.token);
        for (const id of room.remoteParticipants.keys()) a.met.add(id);
        activeRef.current = a;
        setMin(false);
        setActive(a);
        if (o.direct && o.calling && !a.met.size) startRing("outgoing");
        else connectedSound();
        try {
          await room.localParticipant.setMicrophoneEnabled(o.mic);
          if (o.cam) await setCamera(room, true);
        } catch (e) {
          setError(e instanceof BlurFailed ? BLUR_FAILED : "Allow microphone and camera access in your browser to be heard and seen.");
        }
        // Breakout rooms may be open already, and one of them yours.
        turn.current.acted = "";
        void settle();
      } catch (err) {
        void room?.disconnect();
        setError(err instanceof ApiError ? err.message : "Could not connect the call. Check your connection and try again.");
      } finally {
        setConnecting(false);
      }
    },
    [connecting, wire, settle],
  );

  const start = useCallback(
    (conversationId: string, media: CallMedia, title: string, o: { direct: boolean; mic: boolean; cam: boolean }) =>
      connect(() => api<Got>(`/conversations/${conversationId}/calls`, { method: "POST", body: { media } }), title, { ...o, calling: true }),
    [connect],
  );
  const enter = useCallback((callId: string, title: string, o: { direct: boolean; mic: boolean; cam: boolean }) => connect(() => api<Got>(`/calls/${callId}/join`, { method: "POST" }), title, o), [connect]);
  const request = useCallback(
    (conversationId: string, media: CallMedia, title: string, direct: boolean) => {
      if (activeRef.current) return setMin(false);
      if (direct) void start(conversationId, media, title, { direct, mic: true, cam: media === "video" });
      else setWanted({ title, media, conversationId });
    },
    [start],
  );
  const join = useCallback(async (callId: string, title: string) => {
    if (activeRef.current) return setMin(false);
    setWanted({ title, media: "video", callId });
  }, []);

  // Ask again every few seconds, and as soon as a leader answers.
  const asking = useRef(false);
  const ask = useCallback(async () => {
    if (!waiting || asking.current || activeRef.current) return;
    asking.current = true;
    try {
      const j = await api<Got>(`/calls/${waiting.callId}/join`, { method: "POST" });
      if (!("waiting" in j) && waitingRef.current === waiting) await connect(async () => j, waiting.title, waiting.o);
    } catch (err) {
      // Turned away, or the call is over. Anything else (a lost connection) is worth another try.
      if (err instanceof ApiError && [403, 404, 409].includes(err.status) && waitingRef.current === waiting) {
        setWaiting(null);
        setError(err.message);
      }
    } finally {
      asking.current = false;
    }
  }, [waiting, connect]);
  const waitingRef = useRef(waiting);
  waitingRef.current = waiting;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void ask(), CALL_WAIT_SECONDS * 1000);
    return () => clearInterval(t);
  }, [waiting, ask]);
  useRealtimeEvent((e) => e.type === "call.door" && e.callId === waiting?.callId && void ask());

  const accept = async () => {
    const i = incoming;
    if (!i) return;
    setIncoming(null);
    const direct = i.title === i.fromName;
    if (!direct) return setWanted({ title: i.title, media: i.media, callId: i.callId });
    await enter(i.callId, i.title, { direct, mic: true, cam: i.media === "video" });
  };
  const decline = async () => {
    const i = incoming;
    setIncoming(null);
    if (i) await api(`/calls/${i.callId}/decline`, { method: "POST" }).catch(() => {});
  };

  return (
    <Ctx.Provider value={{ active: active ? { callId: active.callId, conversationId: active.conversationId } : null, request, join }}>
      {children}
      {incoming && !active && <IncomingCard call={incoming} onAccept={accept} onDecline={decline} busy={connecting} />}
      {active && (
        <CallScreen
          key={`${active.callId}:${active.roomNo}`}
          call={active}
          rooms={{
            state: rooms,
            here: active.roomNo,
            moving: moving !== null,
            enter: (n) => void goTo(n),
            start: (n, people) => lead("", { rooms: n, people }, "Could not open the rooms just now. Try again."),
            move: (personId, room) => void lead("/move", { personId, room }, "Could not move them just now. Try again."),
            close: () => lead("/close", {}, "Could not close the rooms just now. Try again."),
          }}
          min={min}
          setMin={setMin}
          onLeave={leave}
        />
      )}
      {active && moving !== null && (
        <Toast>
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> {moving ? `Moving to Room ${moving}…` : "Going back to the main call…"}
        </Toast>
      )}
      {active && moving === null && moved && !error && <Toast>{moved}</Toast>}
      {wanted && !active && (
        <PreJoin
          w={wanted}
          busy={connecting}
          onClose={() => setWanted(null)}
          onJoin={async (mic, cam) => {
            const w = wanted;
            const o = { direct: false, mic, cam };
            await (w.callId ? enter(w.callId, w.title, o) : start(w.conversationId!, cam ? "video" : w.media, w.title, o));
            setWanted(null);
          }}
        />
      )}
      {waiting && !active && <WaitingPanel title={waiting.title} onClose={() => setWaiting(null)} />}
      {over && !active && <EndedPanel e={over} onClose={() => setOver(null)} />}
      {connecting && !active && !wanted && !waiting && (
        <Toast>
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> Connecting the call…
        </Toast>
      )}
      {error && (
        <Toast onClose={() => setError(null)} tone="danger">
          {error}
        </Toast>
      )}
      {ended && !active && <Toast onClose={() => setEnded(null)}>{ended}</Toast>}
    </Ctx.Provider>
  );
}

function Toast({ children, onClose, tone = "dark" }: { children: ReactNode; onClose?: () => void; tone?: "dark" | "danger" }) {
  return (
    <div role="status" className={`fixed bottom-24 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-3 text-[14px] font-semibold text-on-brand shadow-lg ${tone === "danger" ? "bg-danger" : "bg-[#1B2438] ring-1 ring-white/15"}`}>
      {children}
      {onClose && (
        <button onClick={onClose} aria-label="Dismiss" className="ml-1 rounded-full px-1 text-white/80 hover:text-white">
          ✕
        </button>
      )}
    </div>
  );
}

function IncomingCard({ call, onAccept, onDecline, busy }: { call: Incoming; onAccept: () => void; onDecline: () => void; busy: boolean }) {
  const group = call.title !== call.fromName;
  const kind = call.media === "video" ? "video" : "voice";
  return (
    <div className="sp sp-host" style={{ zIndex: 85 }}>
      <div className="sp-call-v sp-inc" role="alertdialog" aria-label={`Incoming ${kind} call from ${call.fromName}`}>
        <div className="hd">
          <div style={{ flex: 1 }}>
            <b>Incoming {kind} call</b>
            <small>{group ? call.title : "DaveUp"}</small>
          </div>
        </div>
        <div className="sp-tiles" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, textAlign: "center" }}>
          <Av id={call.fromId} name={call.fromName} s={120} dot={false} />
          <h2 style={{ margin: "6px 0 0", fontSize: 26, color: "#fff" }}>{call.fromName}</h2>
          <small style={{ color: "#9AA6C0", fontSize: 15 }}>{group ? `started a ${kind} call in ${call.title}` : "is calling you…"}</small>
        </div>
        <div className="sp-ctl" style={{ gap: 56, alignItems: "flex-start" }}>
          {([["end", "Decline", onDecline], ["acc", group ? "Join" : "Accept", onAccept]] as const).map(([cls, label, fn]) => (
            <div key={cls} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <button type="button" className={cls} aria-label={label} disabled={busy} autoFocus={cls === "acc"} onClick={fn}>
                <Ic n={cls === "acc" && call.media === "video" ? "video" : "phone"} s={26} />
              </button>
              <small style={{ color: "#fff", fontSize: 13 }}>{label}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
