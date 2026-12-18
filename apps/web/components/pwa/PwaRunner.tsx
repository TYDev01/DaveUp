"use client";
// Runs on every page: registers the service worker, and for a signed-in
// person tells the server again about this device's notifications (when they
// turned them on here themselves; see resyncPush).
import { useEffect } from "react";
import { useSession } from "@/lib/session";
import { registerServiceWorker, resyncPush } from "@/lib/pwa";

export function PwaRunner() {
  const { me } = useSession();
  const personId = me?.person.id ?? null;
  useEffect(() => registerServiceWorker(), []);
  useEffect(() => {
    if (personId) void resyncPush(personId);
  }, [personId]);
  return null;
}
