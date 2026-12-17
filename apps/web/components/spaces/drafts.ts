"use client";
// Messages you have started, kept on this device. The list and the open
// conversation follow each other through a window event.
import { useEffect, useState } from "react";

const EVENT = "daveup-drafts";
const PREFIX = "daveup.draft.";

export function readDraft(conversationId: string): string {
  try {
    return localStorage.getItem(PREFIX + conversationId) ?? "";
  } catch {
    return "";
  }
}

export function writeDraft(conversationId: string, text: string) {
  try {
    const had = !!localStorage.getItem(PREFIX + conversationId);
    if (text.trim()) localStorage.setItem(PREFIX + conversationId, text);
    else localStorage.removeItem(PREFIX + conversationId);
    // Only tell the list when a draft starts or ends, not on every key.
    if (had !== !!text.trim()) window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode */
  }
}

/** Drafts for these conversations. */
export function useDrafts(ids: string[]): Record<string, string> {
  const [out, setOut] = useState<Record<string, string>>({});
  const key = ids.join();
  useEffect(() => {
    const read = () => {
      const next: Record<string, string> = {};
      for (const id of key ? key.split(",") : []) {
        const t = readDraft(id).trim();
        if (t) next[id] = t;
      }
      setOut(next);
    };
    read();
    window.addEventListener(EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, [key]);
  return out;
}
