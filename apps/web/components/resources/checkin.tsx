"use client";
// Check-in with a QR code and six digits, for Academy classes and official
// events: the host's screen, and the camera that reads it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import qrcode from "qrcode-generator";
import { api } from "@/lib/api";
import { Box, Btn, Input, Pending, useMsg } from "./kit";

interface Code { code: string | null; secondsLeft: number; checkedIn: number }

/** `read` gives the code now, `write` opens or closes check-in, `page` is where the QR code leads. */
export function HostCodeView({ read, write, page }: { read: string; write: string; page: string }) {
  const [c, setC] = useState<Code | null>(null);
  const m = useMsg();
  const load = useCallback(() => api<Code>(read).then(setC).catch(() => {}), [read]);
  useEffect(() => {
    void load();
  }, [load]);
  const open = !!c?.code;
  // A new code as the old one ends, and the count every few seconds between.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void load(), Math.min(5, c!.secondsLeft) * 1000 + 150);
    return () => clearTimeout(t);
  }, [c, open, load]);
  const set = (on: boolean) => void m.run(async () => setC(await api<Code>(write, { method: "POST", body: { open: on } })));
  let svg = "";
  if (c?.code) {
    const qr = qrcode(0, "M");
    qr.addData(`${window.location.origin}${page}?code=${c.code}`);
    qr.make();
    svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  return (
    <>
      {!c ? (
        <Pending error={null} retry={load} />
      ) : !open ? (
        <>
          <Box>
            <div className="rs-lead">Check-in is closed</div>
            <div className="rs-mut">Open it when people arrive. It closes automatically 30 minutes after the start. You can close it sooner.</div>
            {c.checkedIn > 0 && <div>{c.checkedIn} checked in</div>}
          </Box>
          <Btn disabled={m.busy} onClick={() => set(true)}>Open check-in</Btn>
        </>
      ) : (
        <>
          <div className="rs-qr" role="img" aria-label="QR code for check-in" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="rs-mut" style={{ textAlign: "center" }}>Or type this code</div>
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: 4, textAlign: "center" }}>{c.code!.slice(0, 3)} {c.code!.slice(3)}</div>
          <div className="rs-sm" style={{ textAlign: "center" }}>QR and code change every 30 seconds.</div>
          <div aria-live="polite" style={{ fontSize: 15, fontWeight: 800, textAlign: "center" }}>{c.checkedIn} checked in</div>
          <Btn kind="line" disabled={m.busy} onClick={() => set(false)}>Close check-in</Btn>
        </>
      )}
      {m.view}
    </>
  );
}

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Scan the host's code, or type it. A link with ?code= checks in straight away. */
export function CheckInView<T>({ sessionId, url, who, onDone }: { sessionId: string; url: string; who: string; onDone: (d: T) => void }) {
  const params = useSearchParams();
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState<"idle" | "on" | "blocked" | "none">("idle");
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<() => void>(() => {});
  const m = useMsg();
  const go = (c: string) => {
    const v = c.replace(/\s/g, "");
    if (!/^\d{6}$/.test(v)) return m.say("Enter all 6 digits.", true);
    void m.run(async () => {
      const d = await api<T>(url, { method: "POST", body: { code: v } });
      stop.current();
      onDone(d);
    });
  };
  useEffect(() => {
    // Opened from the host's QR code with the phone's own camera.
    const c = params.get("code");
    if (c) go(c);
    return () => stop.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);

  const scan = async () => {
    const BD = (window as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) return setCamera("none");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const detector = new BD({ formats: ["qr_code"] });
      setCamera("on");
      let live = true;
      stop.current = () => {
        live = false;
        stream.getTracks().forEach((t) => t.stop());
        setCamera("idle");
      };
      await new Promise(requestAnimationFrame);
      if (!video.current) return stop.current();
      video.current.srcObject = stream;
      await video.current.play();
      while (live) {
        const found = await detector.detect(video.current).catch(() => []);
        const hit = found.map((f) => /check-in\/([\w-]+)\?code=(\d{6})/.exec(f.rawValue)).find(Boolean);
        if (hit) {
          stop.current();
          if (hit[1] !== sessionId) return m.say("That code is for another session.", true);
          return go(hit[2]!);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      setCamera("blocked");
    }
  };
  return (
    <>
      <div className="rs-camera">
        {camera === "on" ? (
          <video ref={video} playsInline muted aria-label="Camera view" />
        ) : (
          <button type="button" className="rs-link" style={{ padding: 24 }} onClick={() => void scan()}>
            {camera === "blocked" ? `Camera is off. Allow it in your browser settings, type the code, or ask the ${who} to mark you.` : camera === "none" ? "This browser cannot scan here. Use your phone's camera app on the code, or type it below." : "Turn on the camera and point it at the code"}
          </button>
        )}
      </div>
      <div className="rs-sm">When you check in, DaveUp records your name, this session, the time and the method. It does not record your location.</div>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          go(code);
        }}
      >
        <Input label="Or type the 6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000 000" value={code} onChange={(e) => (setCode(e.target.value), m.say(""))} />
        <Btn type="submit" disabled={m.busy}>Check in with code</Btn>
      </form>
      {m.view}
    </>
  );
}
