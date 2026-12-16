// Look up a King James verse by its reference, from the Bible kept with the app.
import { BIBLE_BOOKS } from "@daveup/shared";

/** "John 3:16", "1 cor 13:4-7", "Ps 23:1". Null when it is not a reference. */
export function parseRef(ref: string): { name: string; slug: string; chapter: number; from: number; to: number } | null {
  const m = /^\s*([1-3]?\s*[a-z][a-z ]*?)\.?\s+(\d{1,3})\s*[:.]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*$/i.exec(ref);
  if (!m) return null;
  const key = m[1]!.toLowerCase().replace(/\s+/g, "");
  const named = BIBLE_BOOKS.map((b) => ({ b, k: b.name.toLowerCase().replace(/\s+/g, "") }));
  const book = (named.find((x) => x.k === key) ?? (key.length > 1 ? named.find((x) => x.k.startsWith(key)) : undefined))?.b;
  if (!book) return null;
  const [chapter, from] = [Number(m[2]), Number(m[3])];
  const to = m[4] ? Number(m[4]) : from;
  if (chapter < 1 || chapter > book.chapters || from < 1 || to < from || to - from > 20) return null;
  return { name: book.name, slug: book.slug, chapter, from, to };
}

export async function verseText(ref: string): Promise<string> {
  const r = parseRef(ref);
  if (!r) throw new Error("Type a reference like John 3:16.");
  const res = await fetch(`/bible/kjv/${r.slug}.json`, { cache: "force-cache" }).catch(() => null);
  if (!res?.ok) throw new Error("The Bible could not load. Check your connection.");
  const verses = ((await res.json()) as string[][])[r.chapter - 1]?.slice(r.from - 1, r.to) ?? [];
  if (verses.length < r.to - r.from + 1) throw new Error(`${r.name} ${r.chapter} does not have that verse.`);
  return `“${verses.join(" ")}” ${r.name} ${r.chapter}:${r.from}${r.to > r.from ? `-${r.to}` : ""} (KJV)`;
}
