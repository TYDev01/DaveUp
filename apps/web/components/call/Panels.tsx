"use client";
// Before and after a call: "Ready to join?" with your own camera, and
// "Call ended" with room for notes that go to your Journal.
import { useEffect, useRef, useState } from "react";
import type { CallMedia } from "@daveup/shared";
import { api, useAction } from "@/lib/api";
import { useSession } from "@/lib/session";
import { duration } from "../chat/kit";
import { Av, Btn, Err, Ic, Lbl, Li, Panel, Set, Toggle } from "../spaces/kit";
import { BlurFailed, canBlur, keepBlur, openCamera, wantsBlur } from "./blur";

export interface Wanted {
  title: string;
  media: CallMedia;
  /** Start one here, or join the one that is running. */
  conversationId?: string;
  callId?: string;
}
export interface Ended {
  title: string;
  direct: boolean;
  people: number;
  seconds: number;
}

export function PreJoin({ w, busy, onJoin, onClose }: { w: Wanted; busy: boolean; onJoin: (mic: boolean, cam: boolean) => Promise<void>; onClose: () => void }) {
  const { me } = useSession();
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(w.media === "video" && !w.callId);
  const [blocked, setBlocked] = useState<"camera" | "blur" | null>(null);
  const [blur, setBlur] = useState(wantsBlur);
  const [ready, setReady] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!cam) return;
    let gone = false;
    let track: Awaited<ReturnType<typeof openCamera>> | null = null;
    setBlocked(null);
    setReady(false);
    openCamera(blur)
      .then((t) => {
        track = t;
        if (gone) return t.stop();
        if (video.current) t.attach(video.current);
        setReady(true);
      })
      .catch((e) => !gone && setBlocked(e instanceof BlurFailed ? "blur" : "camera"));
    return () => {
      gone = true;
      track?.detach();
      track?.stop();
    };
  }, [cam, blur]);
  const off = { background: "var(--s2)", color: "var(--tx)" };
  return (
    <div className="sp sp-host" style={{ zIndex: 70 }}>
      <Panel title="Ready to join?" onClose={onClose}>
        <div style={{ padding: "12px 16px 28px" }}>
          <h2 style={{ margin: "4px 4px 2px", fontSize: 22 }}>{w.title}</h2>
          <p style={{ margin: "0 4px 14px", color: "var(--t2)", fontSize: 14 }}>{w.callId ? "The call is under way" : "You are the first one here. Everyone else is told when you start"}</p>
          <div className="sp-tile" style={{ aspectRatio: "4/5", maxHeight: 360, margin: "0 auto", width: "100%", overflow: "hidden", color: "#fff", background: cam ? "linear-gradient(135deg,#1B3A8C,#0A1A45)" : "#0E1424" }}>
            {cam && !blocked ? (
              <video ref={video} autoPlay playsInline muted aria-label="Camera preview" style={{ width: "100%", height: "100%", objectFit: "cover", transform: "scaleX(-1)" }} />
            ) : blocked && cam ? (
              <p style={{ margin: 0, padding: 24, textAlign: "center", fontSize: 14, color: "#9FB6F5" }}>{blocked === "blur" ? "Blur could not start, so your camera is off. Try again, or turn blur off." : "The camera is off. Allow it in your browser's settings to be seen."}</p>
            ) : (
              <Av id={me?.person.id} name={me?.person.fullName ?? "You"} s={96} dot={false} />
            )}
            <span className="nm">
              <Ic n={mic ? "mic" : "micOff"} s={14} />
              You
            </span>
          </div>
          <div className="sp-ctl" style={{ paddingBottom: 14 }}>
            <button type="button" className={mic ? "on" : ""} aria-pressed={mic} aria-label="Microphone" style={mic ? undefined : off} onClick={() => setMic(!mic)}>
              <Ic n={mic ? "mic" : "micOff"} s={24} />
            </button>
            <button type="button" className={cam ? "on" : ""} aria-pressed={cam} aria-label="Camera" style={cam ? undefined : off} onClick={() => setCam(!cam)}>
              <Ic n={cam ? "video" : "videoOff"} s={24} />
            </button>
          </div>
          {cam && canBlur() && (
            <Set style={{ margin: "0 0 14px" }}>
              <Toggle
                title="Blur my background"
                sub={blur && !ready && !blocked ? "Getting ready…" : "Done on this device. The first time downloads about 3 MB"}
                on={blur}
                onChange={(v) => {
                  keepBlur(v);
                  setBlur(v);
                }}
              />
            </Set>
          )}
          <Btn disabled={busy} onClick={() => void onJoin(mic, cam && !blocked)}>{busy ? "Connecting…" : "Join now"}</Btn>
        </div>
      </Panel>
    </div>
  );
}

/** The call is locked: wait here until a leader lets you in. */
export function WaitingPanel({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="sp sp-host" style={{ zIndex: 70 }}>
      <Panel title="Waiting to join" onClose={onClose}>
        <div style={{ padding: "40px 24px 30px", textAlign: "center" }} role="status">
          <span className="sp-av sp-pulse" style={{ width: 72, height: 72, margin: "0 auto", background: "var(--br)", color: "#fff" }}>
            <Ic n="lock" s={32} />
          </span>
          <h2 style={{ margin: "16px 0 6px", fontSize: 22 }}>{title}</h2>
          <p style={{ margin: "0 0 24px", color: "var(--t2)", fontSize: 15, lineHeight: 1.45 }}>This call is locked. A leader has been told you are here, and you will join as soon as they let you in.</p>
          <Btn alt onClick={onClose}>Stop waiting</Btn>
        </div>
      </Panel>
    </div>
  );
}

export function EndedPanel({ e, onClose }: { e: Ended; onClose: () => void }) {
  const { busy, error, run } = useAction();
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(false);
  const word = e.direct ? "Call" : "Meeting";
  return (
    <div className="sp sp-host" style={{ zIndex: 70 }}>
      <Panel title={`${word} ended`} onClose={onClose}>
        <div style={{ padding: "24px 20px 30px", textAlign: "center" }}>
          <span className="sp-av" style={{ width: 72, height: 72, margin: "0 auto", background: "var(--br)", color: "#fff" }}>
            <Ic n="check" s={34} />
          </span>
          <h2 style={{ margin: "14px 0 4px", fontSize: 24 }}>{word} ended</h2>
          <p style={{ margin: 0, color: "var(--t2)", fontSize: 15 }}>
            {e.title} · {duration(e.seconds)}
          </p>
          <div style={{ textAlign: "left" }}>
            <Set style={{ margin: "20px 0 0" }}>
              <Li icon="users" title={`${e.people} people joined`} sub="While you were in it" />
            </Set>
            <Lbl htmlFor="ce-n">Notes (optional)</Lbl>
            <textarea id="ce-n" rows={3} placeholder="What was said or decided?" value={notes} disabled={saved} onChange={(x) => setNotes(x.target.value)} style={{ borderRadius: 16 }} />
          </div>
          <div style={{ height: 16 }} />
          <Err>{error}</Err>
          {saved ? (
            <Btn alt disabled>
              <Ic n="check" s={18} />
              Saved to your Journal
            </Btn>
          ) : (
            <Btn
              disabled={busy || !notes.trim()}
              onClick={() =>
                void run(async () => {
                  await api("/journal", { method: "POST", body: { kind: "meeting", title: e.title.slice(0, 120), body: notes.trim() } });
                  setSaved(true);
                })
              }
            >
              {busy ? "Saving…" : "Save to Journal"}
            </Btn>
          )}
          <div style={{ height: 8 }} />
          <Btn alt onClick={onClose}>Done</Btn>
        </div>
      </Panel>
    </div>
  );
}
