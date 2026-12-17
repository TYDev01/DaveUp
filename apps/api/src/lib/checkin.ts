// The 6-digit check-in codes shown on a host's screen. They change every 30
// seconds, and the one before still works, so nobody is caught mid-scan.
import { hmac } from "./crypto";
import { badRequest, tooMany } from "./errors";

const STEP = 30_000;
const now = () => Math.floor(Date.now() / STEP);
const codeAt = (id: string, window: number) => (parseInt(hmac(`checkin:${id}:${window}`).slice(0, 12), 16) % 1_000_000).toString().padStart(6, "0");

export const currentCode = (id: string) => ({ code: codeAt(id, now()), secondsLeft: Math.ceil((STEP - (Date.now() % STEP)) / 1000) });

/** Wrong codes per person, so nobody can guess their way in. */
const misses = new Map<string, { n: number; until: number }>();
export function checkCode(personId: string, id: string, code: string): void {
  const t = Date.now();
  const m = misses.get(personId);
  if (m && m.until > t && m.n >= 10) throw tooMany("Too many wrong codes. Wait a few minutes, or ask the organizer to mark you.");
  if (code === codeAt(id, now()) || code === codeAt(id, now() - 1)) return;
  if (misses.size > 5000) for (const [k, v] of misses) if (v.until < t) misses.delete(k);
  if (!m || m.until < t) misses.set(personId, { n: 1, until: t + 5 * 60_000 });
  else m.n++;
  throw badRequest("CODE_WRONG", "That code has expired or is not for this session. Use the code showing now.");
}
