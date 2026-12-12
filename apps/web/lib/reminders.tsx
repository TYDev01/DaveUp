"use client";
// Reminders (V3 "rem"): alarms and quiet reminders kept on this device.
// They ring while DaveUp is open in a tab: an alarm takes the full screen
// with a tone until dismissed or snoozed; a notification uses the system
// notification when allowed, or a small banner otherwise.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";

export type Repeat = "once" | "daily" | "weekdays" | "weekends";
export type ReminderType = "alarm" | "notification";
export type ReminderLink = "none" | "plan" | "journal" | "assessment";

export interface Reminder {
  id: string;
  title: string;
  /** "HH:MM", local time. */
  time: string;
  repeat: Repeat;
  type: ReminderType;
  snoozeMinutes: number;
  sound: boolean;
  link: ReminderLink;
  on: boolean;
  /** For "once": the day it is for (YYYY-MM-DD). */
  date?: string;
  /** The last local minute it rang ("YYYY-MM-DDTHH:MM"), so it rings once. */
  lastFired?: string;
  /** When a snooze is due (ms since epoch). */
  snoozeUntil?: number;
}

const KEY = "daveup.reminders";
const CHANGED = "daveup:reminders";

export const REPEAT_LABEL: Record<Repeat, string> = { once: "Once", daily: "Every day", weekdays: "Weekdays", weekends: "Weekends" };
export const LINK_LABEL: Record<ReminderLink, string> = { none: "Nothing", plan: "Growth plan", journal: "Journal", assessment: "Assessment" };
export const LINK_HREF: Record<ReminderLink, string | null> = { none: null, plan: "/tools", journal: "/journal", assessment: "/assessments" };

export function loadReminders(): Reminder[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function saveReminders(list: Reminder[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(CHANGED));
}

export function useReminders(): [Reminder[], (list: Reminder[]) => void] {
  const [list, setList] = useState<Reminder[]>([]);
  useEffect(() => {
    const load = () => setList(loadReminders());
    load();
    window.addEventListener(CHANGED, load);
    window.addEventListener("storage", load);
    return () => {
      window.removeEventListener(CHANGED, load);
      window.removeEventListener("storage", load);
    };
  }, []);
  return [list, saveReminders];
}

const pad = (n: number) => String(n).padStart(2, "0");
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const minuteKey = (d: Date) => `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function runsOn(r: Reminder, d: Date): boolean {
  const wd = d.getDay();
  if (r.repeat === "once") return r.date === localDay(d);
  if (r.repeat === "weekdays") return wd >= 1 && wd <= 5;
  if (r.repeat === "weekends") return wd === 0 || wd === 6;
  return true;
}

/** When it next rings, for the list ("Today 07:00", "Tomorrow 07:00", "Mon 07:00"). */
export function nextRing(r: Reminder, now = new Date()): Date | null {
  if (!r.on) return null;
  if (r.snoozeUntil && r.snoozeUntil > now.getTime()) return new Date(r.snoozeUntil);
  const [h, m] = r.time.split(":").map(Number) as [number, number];
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m);
    if (d.getTime() <= now.getTime() - 59_000) continue;
    if (runsOn(r, d) && r.lastFired !== minuteKey(d)) return d;
  }
  return null;
}

export function ringLabel(d: Date | null, now = new Date()): string {
  if (!d) return "Off";
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (localDay(d) === localDay(now)) return `Today ${t}`;
  const tm = new Date(now);
  tm.setDate(tm.getDate() + 1);
  if (localDay(d) === localDay(tm)) return `Tomorrow ${t}`;
  return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${t}`;
}

/** A soft two-note chime, repeated while an alarm rings. */
function chime(): () => void {
  let stopped = false;
  let ctx: AudioContext | null = null;
  try {
    ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  } catch {
    return () => {};
  }
  const play = () => {
    if (stopped || !ctx) return;
    const t = ctx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.28);
      g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.28 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.28 + 0.5);
      o.connect(g).connect(ctx!.destination);
      o.start(t + i * 0.28);
      o.stop(t + i * 0.28 + 0.55);
    });
  };
  play();
  const iv = window.setInterval(play, 1600);
  return () => {
    stopped = true;
    window.clearInterval(iv);
    void ctx?.close();
  };
}

const Ring = createContext<{ test: (r: Reminder) => void }>({ test: () => {} });
export const useRing = () => useContext(Ring);

/** Mounted once in the app layout: checks every 15 seconds and rings what is due. */
export function ReminderRunner({ children }: { children: ReactNode }) {
  const [ringing, setRinging] = useState<Reminder | null>(null);
  const [banner, setBanner] = useState<Reminder | null>(null);
  const stopSound = useRef<() => void>(() => {});

  const ring = useCallback((r: Reminder) => {
    if (r.type === "alarm") {
      setRinging(r);
      stopSound.current();
      if (r.sound) stopSound.current = chime();
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
      try {
        new Notification(r.title, { body: "DaveUp reminder", tag: r.id });
        return;
      } catch {
        // Some browsers only allow notifications from a service worker; fall through to the banner.
      }
    }
    setBanner(r);
    if (r.sound) {
      const stop = chime();
      window.setTimeout(stop, 1500);
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const list = loadReminders();
      let changed = false;
      for (const r of list) {
        if (!r.on) continue;
        if (r.snoozeUntil) {
          if (r.snoozeUntil <= now.getTime()) {
            r.snoozeUntil = undefined;
            changed = true;
            ring(r);
          }
          continue;
        }
        const [h, m] = r.time.split(":").map(Number) as [number, number];
        const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
        // Ring within two minutes of the time (a sleeping tab may wake late), once.
        const late = now.getTime() - due.getTime();
        if (late >= 0 && late < 120_000 && runsOn(r, due) && r.lastFired !== minuteKey(due)) {
          r.lastFired = minuteKey(due);
          if (r.repeat === "once") r.on = false;
          changed = true;
          ring(r);
        }
      }
      if (changed) saveReminders(list);
    };
    tick();
    const iv = window.setInterval(tick, 15_000);
    return () => window.clearInterval(iv);
  }, [ring]);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), 8000);
    return () => window.clearTimeout(t);
  }, [banner]);

  const stop = () => {
    stopSound.current();
    stopSound.current = () => {};
    setRinging(null);
  };
  const snooze = (r: Reminder) => {
    const list = loadReminders().map((x) => (x.id === r.id ? { ...x, on: true, snoozeUntil: Date.now() + r.snoozeMinutes * 60_000 } : x));
    saveReminders(list);
    stop();
  };
  const href = ringing ? LINK_HREF[ringing.link] : null;

  return (
    <Ring.Provider value={{ test: ring }}>
      {children}
      {ringing && (
        <div role="alertdialog" aria-modal aria-label={`Reminder: ${ringing.title}`} className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-[#07090F]/95 px-8 text-center backdrop-blur-md">
          <span className="flex h-24 w-24 items-center justify-center rounded-full bg-[#5B8CFF]/20 text-[#8FB0FF] motion-safe:animate-pulse">
            <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2 2M5 3L2 6M22 6l-3-3" />
            </svg>
          </span>
          <p className="mt-6 font-display text-[54px] font-extrabold leading-none tabular-nums text-white">{ringing.time}</p>
          <p className="mt-3 max-w-sm font-display text-[24px] font-bold text-white">{ringing.title}</p>
          <div className="mt-10 flex w-full max-w-xs flex-col gap-3">
            {href ? (
              <Link href={href} onClick={stop} className="rounded-full bg-white py-4 text-[17px] font-bold text-[#07090F]">
                Open {LINK_LABEL[ringing.link]}
              </Link>
            ) : null}
            <button onClick={stop} className={`rounded-full py-4 text-[17px] font-bold ${href ? "border border-white/30 text-white" : "bg-white text-[#07090F]"}`}>
              Dismiss
            </button>
            <button onClick={() => snooze(ringing)} className="rounded-full py-3 text-[16px] font-semibold text-white/70 hover:text-white">
              Snooze {ringing.snoozeMinutes} min
            </button>
          </div>
        </div>
      )}
      {banner && (
        <div role="status" className="fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-[80] flex w-[min(92vw,420px)] -translate-x-1/2 items-center gap-3 rounded-2xl border border-[var(--glass-line)] bg-[var(--nav-bg)] px-4 py-3 shadow-2xl backdrop-blur-xl">
          <span className="text-[20px]" aria-hidden>
            ⏰
          </span>
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[15px] text-ink">{banner.title}</b>
            <span className="text-[13px] text-ink-muted">Reminder · {banner.time}</span>
          </span>
          <button onClick={() => setBanner(null)} className="text-[14px] font-semibold text-ink-muted hover:text-ink">
            Close
          </button>
        </div>
      )}
    </Ring.Provider>
  );
}
