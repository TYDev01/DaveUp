// The King James Version (public domain) and the verse of the day. The text
// itself is static JSON served by the web app (/bible/kjv/<slug>.json: chapters
// of verses), so reading needs no API call and works once cached.
import { z } from "zod";

export interface BibleBook {
  name: string;
  slug: string;
  chapters: number;
}

const book = (entry: string): BibleBook => {
  const [name, n] = entry.split("|") as [string, string];
  return { name, slug: name.toLowerCase().replace(/ /g, "-"), chapters: Number(n) };
};

export const OLD_TESTAMENT: BibleBook[] = (
  "Genesis|50,Exodus|40,Leviticus|27,Numbers|36,Deuteronomy|34,Joshua|24,Judges|21,Ruth|4,1 Samuel|31,2 Samuel|24,1 Kings|22,2 Kings|25,1 Chronicles|29,2 Chronicles|36,Ezra|10,Nehemiah|13,Esther|10,Job|42,Psalms|150,Proverbs|31,Ecclesiastes|12,Song of Solomon|8,Isaiah|66,Jeremiah|52,Lamentations|5,Ezekiel|48,Daniel|12,Hosea|14,Joel|3,Amos|9,Obadiah|1,Jonah|4,Micah|7,Nahum|3,Habakkuk|3,Zephaniah|3,Haggai|2,Zechariah|14,Malachi|4"
).split(",").map(book);
export const NEW_TESTAMENT: BibleBook[] = (
  "Matthew|28,Mark|16,Luke|24,John|21,Acts|28,Romans|16,1 Corinthians|16,2 Corinthians|13,Galatians|6,Ephesians|6,Philippians|4,Colossians|4,1 Thessalonians|5,2 Thessalonians|3,1 Timothy|6,2 Timothy|4,Titus|3,Philemon|1,Hebrews|13,James|5,1 Peter|5,2 Peter|3,1 John|5,2 John|1,3 John|1,Jude|1,Revelation|22"
).split(",").map(book);
export const BIBLE_BOOKS: BibleBook[] = [...OLD_TESTAMENT, ...NEW_TESTAMENT];

export const bookBySlug = (slug: string): BibleBook | undefined => BIBLE_BOOKS.find((b) => b.slug === slug);

/** The chapter before or after, across books; null at either end of the Bible. */
export function stepChapter(slug: string, chapter: number, by: 1 | -1): { slug: string; chapter: number } | null {
  const i = BIBLE_BOOKS.findIndex((b) => b.slug === slug);
  if (i < 0) return null;
  const next = chapter + by;
  if (next >= 1 && next <= BIBLE_BOOKS[i]!.chapters) return { slug, chapter: next };
  const other = BIBLE_BOOKS[i + by];
  return other ? { slug: other.slug, chapter: by === 1 ? 1 : other.chapters } : null;
}

export const VERSE_TOPICS = ["Trust", "Peace", "Strength", "Wisdom", "Hope"] as const;
export type VerseTopic = (typeof VERSE_TOPICS)[number];

export interface DailyVerse {
  topic: VerseTopic;
  slug: string;
  chapter: number;
  verse: number;
  text: string;
}

const v = (topic: VerseTopic, slug: string, chapter: number, verse: number, text: string): DailyVerse => ({ topic, slug, chapter, verse, text });

/** Only verses that speak to the reader, so a name can come first without changing their meaning. */
export const DAILY_VERSES: DailyVerse[] = [
  v("Trust", "proverbs", 3, 5, "Trust in the LORD with all thine heart; and lean not unto thine own understanding."),
  v("Trust", "proverbs", 3, 6, "In all thy ways acknowledge him, and he shall direct thy paths."),
  v("Trust", "psalms", 37, 5, "Commit thy way unto the LORD; trust also in him; and he shall bring it to pass."),
  v("Trust", "psalms", 55, 22, "Cast thy burden upon the LORD, and he shall sustain thee: he shall never suffer the righteous to be moved."),
  v("Trust", "psalms", 62, 8, "Trust in him at all times; ye people, pour out your heart before him: God is a refuge for us. Selah."),
  v("Peace", "john", 14, 1, "Let not your heart be troubled: ye believe in God, believe also in me."),
  v("Peace", "philippians", 4, 6, "Be careful for nothing; but in every thing by prayer and supplication with thanksgiving let your requests be made known unto God."),
  v("Peace", "psalms", 34, 14, "Depart from evil, and do good; seek peace, and pursue it."),
  v("Peace", "psalms", 46, 10, "Be still, and know that I am God: I will be exalted among the heathen, I will be exalted in the earth."),
  v("Strength", "isaiah", 41, 10, "Fear thou not; for I am with thee: be not dismayed; for I am thy God: I will strengthen thee; yea, I will help thee; yea, I will uphold thee with the right hand of my righteousness."),
  v("Strength", "psalms", 27, 14, "Wait on the LORD: be of good courage, and he shall strengthen thine heart: wait, I say, on the LORD."),
  v("Strength", "deuteronomy", 31, 6, "Be strong and of a good courage, fear not, nor be afraid of them: for the LORD thy God, he it is that doth go with thee; he will not fail thee, nor forsake thee."),
  v("Strength", "1-corinthians", 16, 13, "Watch ye, stand fast in the faith, quit you like men, be strong."),
  v("Wisdom", "proverbs", 16, 3, "Commit thy works unto the LORD, and thy thoughts shall be established."),
  v("Wisdom", "proverbs", 3, 7, "Be not wise in thine own eyes: fear the LORD, and depart from evil."),
  v("Wisdom", "proverbs", 19, 20, "Hear counsel, and receive instruction, that thou mayest be wise in thy latter end."),
  v("Wisdom", "proverbs", 4, 23, "Keep thy heart with all diligence; for out of it are the issues of life."),
  v("Hope", "psalms", 31, 24, "Be of good courage, and he shall strengthen your heart, all ye that hope in the LORD."),
  v("Hope", "lamentations", 3, 26, "It is good that a man should both hope and quietly wait for the salvation of the LORD."),
  v("Hope", "hebrews", 10, 23, "Let us hold fast the profession of our faith without wavering; (for he is faithful that promised;)"),
  v("Wisdom", "proverbs", 4, 5, "Get wisdom, get understanding: forget it not; neither decline from the words of my mouth."),
];

/** The verse for a day (YYYY-MM-DD): the same all day, one after another through the chosen topics. */
export function verseFor(day: string, topics: readonly string[]): DailyVerse {
  const pool = DAILY_VERSES.filter((x) => topics.includes(x.topic));
  const list = pool.length ? pool : DAILY_VERSES;
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
  return list[((n % list.length) + list.length) % list.length]!;
}

export const verseRef = (x: DailyVerse): string => `${bookBySlug(x.slug)!.name} ${x.chapter}:${x.verse}`;

/** "John, trust in the LORD…": the name first, the wording unchanged. */
export function withName(text: string, name: string | null): string {
  if (!name) return text;
  return `${name}, ${text[0]!.toLowerCase()}${text.slice(1)}`;
}

export const VersePrefsSchema = z.object({
  named: z.boolean(),
  name: z.string().trim().max(40).nullable(),
  topics: z.array(z.enum(VERSE_TOPICS)).max(VERSE_TOPICS.length),
});
export interface VersePrefsDto {
  named: boolean;
  /** The name on the verse: the one they chose, or their first name. */
  name: string;
  topics: VerseTopic[];
  /** Their organization shows verses in the original wording only. */
  originalOnly: boolean;
}
