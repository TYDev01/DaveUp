// Put two people's changes to the same words together when they touched
// different places. Returns null when the changes overlap and someone must choose.

interface Change { from: number; to: number; text: string[] }

/** The one stretch that differs between two lists of words. */
function change(base: string[], next: string[]): Change {
  let from = 0;
  while (from < base.length && from < next.length && base[from] === next[from]) from++;
  let end = 0;
  while (end < base.length - from && end < next.length - from && base[base.length - 1 - end] === next[next.length - 1 - end]) end++;
  return { from, to: base.length - end, text: next.slice(from, next.length - end) };
}
const words = (s: string) => s.match(/\s+|[^\s]+/g) ?? [];

export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = words(base);
  const [m, t] = [change(b, words(mine)), change(b, words(theirs))];
  const [first, second] = m.from <= t.from ? [m, t] : [t, m];
  // Touching the same spot counts as overlapping: the order would be a guess.
  if (first.to >= second.from) return null;
  return [...b.slice(0, first.from), ...first.text, ...b.slice(first.to, second.from), ...second.text, ...b.slice(second.to)].join("");
}
