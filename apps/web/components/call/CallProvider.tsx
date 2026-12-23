"use client";
// Audio and video calls. Holds the one live call of this tab, shows the
// incoming-call card when someone rings, and the in-call screen. Media goes
// through LiveKit; the API decides who may join and signs the token.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { Room } from "livekit-client";
import { CALL_RING_SECONDS, CALL_WAIT_SECONDS, type CallJoinDto, type CallMedia, type CallWaitDto } from "@daveup/shared";
import { api, ApiError } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { connectedSound, endedSound, startRing, stopRing } from "@/lib/sounds";
import { Av, Ic } from "../spaces/kit";
import type { ActiveCall } from "./CallScreen";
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
        room.on(lk.RoomEvent.Disconnected, () => {
          if (activeRef.current?.room === room) finish("Call ended");
        });
        const a: Active = { callId: j.call.id, conversationId: j.call.conversationId, title, media: j.call.media, room, startedAt: Date.now(), canModerate: j.canModerate, direct: o.direct, met: new Set() };
        const arrived = (id: string) => {
          if (o.direct && !a.met.size) a.startedAt = Date.now();
          a.met.add(id);
          stopRing();
          connectedSound();
        };
        room.on(lk.RoomEvent.ParticipantConnected, (p) => arrived(p.identity));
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
      } catch (err) {
        void room?.disconnect();
        setError(err instanceof ApiError ? err.message : "Could not connect the call. Check your connection and try again.");
      } finally {
        setConnecting(false);
      }
    },
    [connecting, finish],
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
      {active && <CallScreen call={active} min={min} setMin={setMin} onLeave={leave} />}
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
    <div role="status" className={`fixed bottom-24 left-1/2 z-[70] flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-3 text-[14px] font-semibold text-on-brand shadow-lg md:bottom-8 ${tone === "danger" ? "bg-danger" : "bg-ink"}`}>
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
