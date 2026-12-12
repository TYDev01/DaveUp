"use client";
// Spaces preferences kept on this device: favourite conversations (per
// organization) and unsent drafts (per conversation). A window event keeps the
// list and the open thread in step.
import { useCallback, useEffect, useState } from "react";

const EVENT = "daveup-spaces";
const favKey = (churchId: string) => `daveup.spaces.fav.${churchId}`;
export const draftKey = (conversationId: string) => `daveup.draft.${conversationId}`;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const ping = () => window.dispatchEvent(new Event(EVENT));

/** Re-render when another part of Spaces (or another tab) changes a preference. */
function useSpacesTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener("storage", on);
    };
  }, []);
  return tick;
}

export function useFavoriteChats(churchId: string | null | undefined) {
  const tick = useSpacesTick();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!churchId) return;
    const v = read<unknown>(favKey(churchId), []);
    setIds(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  }, [churchId, tick]);

  const toggle = useCallback(
    (id: string) => {
      if (!churchId) return;
      const now = read<string[]>(favKey(churchId), []);
      const next = now.includes(id) ? now.filter((x) => x !== id) : [id, ...now];
      try {
        localStorage.setItem(favKey(churchId), JSON.stringify(next));
      } catch {}
      setIds(next);
      ping();
    },
    [churchId],
  );
  return { ids, has: (id: string) => ids.includes(id), toggle };
}

/** Drafts for these conversations, read from this device. */
export function useDrafts(conversationIds: string[]) {
  const tick = useSpacesTick();
  const key = conversationIds.join(",");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => {
    const out: Record<string, string> = {};
    for (const id of conversationIds) {
      try {
        const t = localStorage.getItem(draftKey(id))?.trim();
        if (t) out[id] = t;
      } catch {}
    }
    setDrafts(out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  return drafts;
}

export function readDraft(conversationId: string): string {
  try {
    return localStorage.getItem(draftKey(conversationId)) ?? sessionStorage.getItem(draftKey(conversationId)) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(conversationId: string, text: string) {
  try {
    const had = !!localStorage.getItem(draftKey(conversationId))?.trim();
    if (text.trim()) localStorage.setItem(draftKey(conversationId), text);
    else localStorage.removeItem(draftKey(conversationId));
    sessionStorage.removeItem(draftKey(conversationId));
    // Only tell the list when a draft starts or ends, not on every key.
    if (had !== !!text.trim()) ping();
  } catch {}
}
