"use client";
// The unread count for Activity (the bell on Home). Refreshed when the app
// comes back into view, on realtime events, and when something is read.
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useRealtime } from "./realtime";

const EVENT = "daveup:activity-seen";

/** Something was read: count again. */
export function activityChanged() {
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
    const onSeen = load;
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener(EVENT, onSeen);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(EVENT, onSeen);
    };
  }, [load, epoch]);
  return n;
}
