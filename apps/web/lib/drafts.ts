// Words being written are kept on this device until they are saved, so a
// closed tab or a lost connection loses nothing. Signing out removes them.
const PREFIX = ["daveup.draft.", "daveup.note.", "daveup.lookback.", "daveup.support.draft"];
const OWNER = "daveup.owner";

export function saveDraft(key: string, value: unknown | null) {
  try {
    if (value === null) localStorage.removeItem(`daveup.draft.${key}`);
    else localStorage.setItem(`daveup.draft.${key}`, JSON.stringify(value));
  } catch {
    // A full or blocked store: the form itself still holds the words.
  }
}
export function loadDraft<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(`daveup.draft.${key}`) ?? "null") as T | null;
  } catch {
    return null;
  }
}
export function clearDrafts() {
  try {
    for (const k of Object.keys(localStorage)) if (PREFIX.some((p) => k.startsWith(p))) localStorage.removeItem(k);
  } catch {
    // Nothing to clear.
  }
}

/** Someone else is signed in on this device now (an expired session, say): what the last person was writing goes. */
export function draftsBelongTo(personId: string) {
  try {
    const had = localStorage.getItem(OWNER);
    if (had === personId) return;
    if (had) clearDrafts();
    localStorage.setItem(OWNER, personId);
  } catch {
    // Nothing is kept here.
  }
}
