"use client";
// Installing DaveUp on a phone (PWA) and push notifications.
//
// - The service worker (public/sw.js) is registered in production builds, or
//   in development with NEXT_PUBLIC_SW=on.
// - Chrome and Edge fire "beforeinstallprompt" when the app can be installed;
//   an inline script in app/layout.tsx keeps that event (window.__daveupInstall)
//   so the app can show its own Install button later.
// - iPhones have no install event: people add it from Safari's Share menu.
import { useCallback, useEffect, useState } from "react";
import type { PushConfigDto } from "@daveup/shared";
import { api } from "./api";

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global {
  interface Window {
    __daveupInstall?: InstallEvent | null;
  }
}

/** Fired on window whenever install or push state may have changed. */
const CHANGED = "daveup:pwa";
const changed = () => window.dispatchEvent(new Event(CHANGED));

export const swAllowed = () => process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_SW === "on";
/** In development the worker caches nothing (build files change on every save). */
const SW_URL = process.env.NODE_ENV === "production" ? "/sw.js" : "/sw.js?dev=1";

/** Register the service worker once the page has loaded. */
export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !swAllowed()) return;
  const go = () => navigator.serviceWorker.register(SW_URL, { scope: "/" }).catch(() => {});
  if (document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

// ---- Which device and browser ----

export interface Platform {
  ios: boolean;
  android: boolean;
  /** A phone or tablet (touch first). */
  mobile: boolean;
  /** Opened as the installed app. */
  standalone: boolean;
  /** Inside another app's browser (Instagram, Facebook…), where installing is not possible. */
  inApp: boolean;
}

export function platform(): Platform {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|LinkedInApp|Snapchat|musical_ly|TikTok|Twitter|; wv\)/i.test(ua);
  const mobile = ios || android || window.matchMedia("(pointer: coarse)").matches;
  return { ios, android, mobile, standalone, inApp };
}

// ---- Installing ----

export type InstallState =
  /** Already running as the installed app. */
  | "installed"
  /** The browser can install it with one tap (Chrome, Edge, Samsung Internet). */
  | "prompt"
  /** iPhone or iPad: Share, then Add to Home Screen. */
  | "ios"
  /** Inside another app's browser: open in Safari or Chrome first. */
  | "in-app"
  /** Android without the install event (Firefox, or Chrome before it decides): use the browser menu. */
  | "android-menu"
  /** A computer browser that cannot install it. */
  | "none";

function installState(): InstallState {
  const p = platform();
  if (p.standalone) return "installed";
  if (window.__daveupInstall) return "prompt";
  if (p.inApp) return "in-app";
  if (p.ios) return "ios";
  if (p.android) return "android-menu";
  return "none";
}

export function useInstall() {
  const [state, setState] = useState<InstallState | null>(null);
  useEffect(() => {
    const update = () => setState(installState());
    update();
    window.addEventListener(CHANGED, update);
    window.addEventListener("appinstalled", update);
    return () => {
      window.removeEventListener(CHANGED, update);
      window.removeEventListener("appinstalled", update);
    };
  }, []);
  /** Show the browser's own install dialog. True when the person installed it. */
  const install = useCallback(async () => {
    const e = window.__daveupInstall;
    if (!e) return false;
    await e.prompt();
    const { outcome } = await e.userChoice;
    // The event can be used once; the browser fires a new one if it may ask again.
    window.__daveupInstall = null;
    changed();
    return outcome === "accepted";
  }, []);
  return { state, install };
}

// ---- Push notifications ----

export type PushState =
  /** This browser cannot receive push. */
  | "unsupported"
  /** iPhone: notifications work once DaveUp is added to the Home Screen. */
  | "needs-install"
  /** The server has no push keys yet. */
  | "server-off"
  /** The person said no in the browser; only the browser's settings can undo it. */
  | "blocked"
  | "off"
  | "on";

const PERSON_KEY = "daveup.push.person";
let serverConfig: Promise<PushConfigDto> | null = null;
const getConfig = () => (serverConfig ??= api<PushConfigDto>("/push/config").catch((e) => ((serverConfig = null), Promise.reject(e))));

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator) || !swAllowed()) return null;
  return (await navigator.serviceWorker.getRegistration("/")) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (typeof window === "undefined") return "unsupported";
  const p = platform();
  const capable = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && swAllowed();
  if (!capable) return p.ios && !p.standalone ? "needs-install" : "unsupported";
  const cfg = await getConfig().catch(() => null);
  if (!cfg?.enabled) return "server-off";
  if (Notification.permission === "denied") return "blocked";
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

function keyBytes(base64url: string): Uint8Array {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Ask for permission (must follow a tap) and turn notifications on for this device. */
export async function enablePush(personId: string): Promise<PushState> {
  const cfg = await getConfig();
  if (!cfg.enabled || !cfg.publicKey) return "server-off";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const reg = (await registration()) ?? (await navigator.serviceWorker.register(SW_URL, { scope: "/" }));
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.publicKey) });
  await api("/push/subscriptions", { method: "POST", body: sub.toJSON() });
  try {
    localStorage.setItem(PERSON_KEY, personId);
  } catch {}
  changed();
  return "on";
}

/** Turn them off for this device. */
export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await api("/push/subscriptions", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe().catch(() => false);
  }
  try {
    localStorage.removeItem(PERSON_KEY);
  } catch {}
  changed();
  return "off";
}

/**
 * After signing in again on this device, tell the server about the existing
 * subscription, but only for the person who turned it on here: someone else
 * signing in on a shared phone must turn it on themselves.
 */
export async function resyncPush(personId: string) {
  try {
    if (localStorage.getItem(PERSON_KEY) !== personId || Notification.permission !== "granted") return;
    const sub = await (await registration())?.pushManager.getSubscription();
    if (sub) await api("/push/subscriptions", { method: "POST", body: sub.toJSON() });
  } catch {
    // Offline or not supported: try again next time.
  }
}

export function usePush(personId: string | null) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const update = () => void pushState().then((s) => live && setState(s));
    update();
    window.addEventListener(CHANGED, update);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, update);
    };
  }, []);
  const act = useCallback(async (fn: () => Promise<PushState>) => {
    setBusy(true);
    setError(null);
    try {
      setState(await fn());
    } catch {
      setError("Could not change notifications on this device. Try again.");
    } finally {
      setBusy(false);
    }
  }, []);
  return {
    state,
    busy,
    error,
    enable: () => (personId ? act(() => enablePush(personId)) : Promise.resolve()),
    disable: () => act(disablePush),
  };
}
