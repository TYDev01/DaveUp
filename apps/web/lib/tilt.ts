"use client";
// Tilt effects: moving with the phone's motion sensor (the Pitch game). Kept on
// this device. iPhones ask for permission, which only a tap can request.
const KEY = "daveup.tilt";

type PermissionApi = { requestPermission?: () => Promise<string> };

export type TiltState =
  /** No motion sensor here (most computers). */
  | "unavailable"
  /** The phone must be asked first (iPhone). */
  | "ask"
  | "on"
  | "off";

const sensor = () => (typeof window !== "undefined" ? (window.DeviceOrientationEvent as unknown as PermissionApi | undefined) : undefined);

export function tiltState(): TiltState {
  const s = sensor();
  if (!s || !window.matchMedia("(pointer: coarse)").matches) return "unavailable";
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {}
  if (saved === "off") return "off";
  if (s.requestPermission && saved !== "on") return "ask";
  return "on";
}

/** Whether games may use tilt (on unless switched off here). */
export function tiltAllowed(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/** Turn tilt on (asking the phone when it needs to) or off. Call from a tap. Returns the new state. */
export async function setTilt(on: boolean): Promise<TiltState | "blocked"> {
  const save = (v: "on" | "off") => {
    try {
      localStorage.setItem(KEY, v);
    } catch {}
  };
  if (!on) {
    save("off");
    return "off";
  }
  const s = sensor();
  if (s?.requestPermission) {
    try {
      if ((await s.requestPermission()) !== "granted") return "blocked";
    } catch {
      return "blocked";
    }
  }
  save("on");
  return tiltState();
}
