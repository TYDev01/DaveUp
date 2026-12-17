"use client";
// Journal lock (V3 "App lock"): a PIN on this device that hides the journal
// after a quiet spell. The PIN is never sent anywhere; only a salted hash is
// kept in this browser. It hides the journal from someone picking up the
// device: it is not end-to-end encryption.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { clearDrafts } from "./drafts";

const KEY = "daveup.journal.lock";
const SEEN = "daveup.journal.lastSeen";
/** Unlocked in this tab (a new tab asks again). */
const OPEN = "daveup.journal.unlocked";

export interface LockSettings {
  on: boolean;
  salt: string;
  hash: string;
  /** Minutes of quiet before it locks again (0: every time you leave the journal). */
  after: number;
}

export const LOCK_AFTER: [number, string][] = [
  [0, "Immediately"],
  [1, "1 minute"],
  [5, "5 minutes"],
  [15, "15 minutes"],
  [60, "1 hour"],
];

export function readLock(): LockSettings | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v && v.on && v.hash ? (v as LockSettings) : null;
  } catch {
    return null;
  }
}

async function digest(salt: string, pin: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${pin}`));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function setPin(pin: string, after: number) {
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(KEY, JSON.stringify({ on: true, salt, hash: await digest(salt, pin), after } satisfies LockSettings));
  markOpen();
}

export function setAfter(after: number) {
  const s = readLock();
  if (s) localStorage.setItem(KEY, JSON.stringify({ ...s, after }));
}

export async function checkPin(pin: string): Promise<boolean> {
  const s = readLock();
  return !!s && (await digest(s.salt, pin)) === s.hash;
}

export function turnOff() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(SEEN);
  sessionStorage.removeItem(OPEN);
}

function markOpen() {
  sessionStorage.setItem(OPEN, "1");
  localStorage.setItem(SEEN, String(Date.now()));
}

function isLocked(): boolean {
  const s = readLock();
  if (!s) return false;
  if (sessionStorage.getItem(OPEN) !== "1") return true;
  const seen = Number(localStorage.getItem(SEEN) ?? 0);
  return Date.now() - seen > Math.max(s.after, 0) * 60_000 + (s.after === 0 ? 5_000 : 0);
}

/** Wraps journal pages: shows the PIN pad while locked, and notes activity while open. */
export function JournalLockGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "locked" | "open">("checking");
  const timer = useRef<number | null>(null);

  const check = useCallback(() => setState(isLocked() ? "locked" : "open"), []);
  useEffect(() => {
    check();
    const onVis = () => {
      if (document.visibilityState === "visible") check();
      else if (readLock()) localStorage.setItem(SEEN, String(Date.now()));
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [check]);

  // While open, keep "last seen" fresh, and lock when the quiet time passes.
  useEffect(() => {
    if (state !== "open" || !readLock()) return;
    const touch = () => localStorage.setItem(SEEN, String(Date.now()));
    touch();
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    // "Immediately" means when you leave, not while you read.
    timer.current = window.setInterval(() => (readLock()?.after ?? 0) > 0 && isLocked() && setState("locked"), 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      if (timer.current) window.clearInterval(timer.current);
      // Leaving the journal counts as the start of the quiet time.
      touch();
    };
  }, [state]);

  if (state === "checking") return null;
  if (state === "locked") return <LockScreen onOpen={() => (markOpen(), setState("open"))} />;
  return <>{children}</>;
}

function LockScreen({ onOpen }: { onOpen: () => void }) {
  const [pin, setPinText] = useState("");
  const [wrong, setWrong] = useState(0);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [cool, setCool] = useState(0);
  useEffect(() => {
    if (!cool) return;
    const t = window.setTimeout(() => setCool((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cool]);

  const tryPin = async (p: string) => {
    setBusy(true);
    const ok = await checkPin(p);
    setBusy(false);
    if (ok) return onOpen();
    const n = wrong + 1;
    setWrong(n);
    setPinText("");
    if (n >= 5) setCool(Math.min(60, (n - 4) * 10));
  };
  // PINs are 4 to 6 digits: it opens as soon as the digits typed match.
  const press = (d: string) => {
    if (busy || cool) return;
    const next = (pin + d).slice(0, 6);
    setPinText(next);
    if (next.length >= 4) void checkPin(next).then((ok) => (ok ? onOpen() : next.length === 6 ? void tryPin(next) : undefined));
  };
  const signOut = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    clearDrafts();
    turnOff();
    window.location.href = "/signin";
  };

  return (
    <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[#07090F] px-8 text-center text-white">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </span>
      <h1 className="mt-5 font-display text-[24px] font-bold">Journal locked</h1>
      <p className="mt-1 text-[15px] text-white/70">{cool ? `Too many tries. Wait ${cool}s.` : wrong ? "That PIN did not match. Try again." : "Enter your PIN"}</p>
      <div className="mt-6 flex gap-3" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <i key={i} className={`h-3.5 w-3.5 rounded-full ${i < pin.length ? "bg-white" : "border-2 border-white/40"}`} />
        ))}
      </div>
      <div className="mt-8 grid w-full max-w-[280px] grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => press(d)} disabled={!!cool} className="aspect-square rounded-full bg-white/10 text-[26px] font-semibold hover:bg-white/15 disabled:opacity-40">
            {d}
          </button>
        ))}
        <button type="button" onClick={() => pin.length >= 4 && void tryPin(pin)} disabled={pin.length < 4 || !!cool} className="aspect-square rounded-full text-[15px] font-semibold text-white/80 disabled:opacity-30">
          OK
        </button>
        <button type="button" onClick={() => press("0")} disabled={!!cool} className="aspect-square rounded-full bg-white/10 text-[26px] font-semibold hover:bg-white/15 disabled:opacity-40">
          0
        </button>
        <button type="button" aria-label="Delete digit" onClick={() => setPinText(pin.slice(0, -1))} className="aspect-square rounded-full text-[15px] font-semibold text-white/80">
          ⌫
        </button>
      </div>
      {forgot ? (
        <div className="mt-8 max-w-xs">
          <p className="text-[14px] text-white/70">Sign out and sign in again to remove the lock on this device. Your journal is kept safe.</p>
          <div className="mt-3 flex justify-center gap-4">
            <button type="button" onClick={() => void signOut()} className="text-[15px] font-bold text-white">
              Sign out
            </button>
            <button type="button" onClick={() => setForgot(false)} className="text-[15px] font-semibold text-white/60">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setForgot(true)} className="mt-8 text-[14px] font-semibold text-white/60 hover:text-white">
          Forgot your PIN?
        </button>
      )}
    </div>
  );
}
