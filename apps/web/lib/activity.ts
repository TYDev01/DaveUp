"use client";
// The unread count for Activity (the bell on Home). Refreshed when the app
// comes back into view, on realtime events, and when Activity is opened.
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useRealtime } from "./realtime";

const EVENT = "daveup:activity-seen";

export function markActivitySeen() {
  window.dispatchEvent(new Event(EVENT));
}

export function useActivityUnread(enabled = true): number {
  const [n, setN] = useState(0);
  const { epoch } = useRealtime();
  const load = useCallback(() => {
    if (!enabled) return;
    api<{ unread: number }>("/activity/unread")
      .then((r) => setN(r.unread))
      .catch(() => {});
  }, [enabled]);
  useEffect(() => {
    load();
    const onVis = () => document.visibilityState === "visible" && load();
    const onSeen = () => setN(0);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener(EVENT, onSeen);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(EVENT, onSeen);
    };
  }, [load, epoch]);
  return n;
}
