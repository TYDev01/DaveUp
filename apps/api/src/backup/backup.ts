// One backup, from start to finish: copy the database, restore that copy into a
// throwaway Postgres and compare it row for row, encrypt it, store it, and
// clear out old ones.
//
// The job holds only the public half of the key. Reading a backup needs the
// private half, which is kept away from every server.
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { Encrypter } from "age-encryption";
import type { Bucket } from "./bucket";
import { countRows, dump, load, throwaway, withClient, type Counts, type Dumped } from "./postgres";

const DAY = 86_400_000;
/** Every backup of the last two weeks, then one a week. Nothing is older than this: the privacy page says so. */
export const KEEP_ALL_DAYS = 14;
export const KEEP_DAYS = 35;

const NAME = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)(\d\d)(\d\d)Z(-unchecked)?\.dump\.age$/;
export const nameFor = (at: Date, checked: boolean) => `${at.toISOString().slice(0, 19).replace(/:/g, "")}Z${checked ? "" : "-unchecked"}.dump.age`;
/** When a backup was made, or null for a file that is not one of ours. */
export function madeAt(name: string): Date | null {
  const m = NAME.exec(name);
  return m && new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
}
export const isChecked = (name: string) => !name.includes("-unchecked");
/** Newest first, those that passed the check before those that did not. */
export const newest = (names: string[]) =>
  names.filter(madeAt).sort((a, b) => Number(isChecked(b)) - Number(isChecked(a)) || b.localeCompare(a))[0] ?? null;

/** Which backups to delete. Files that are not backups are never listed. */
export function expired(names: string[], now: Date): string[] {
  const all = names.flatMap((name) => {
    const at = madeAt(name);
    return at ? [{ name, age: (now.getTime() - at.getTime()) / DAY, week: Math.floor((at.getTime() / DAY + 3) / 7) }] : [];
  });
  // The first of each week, starting on Monday, that passed the check.
  const weekly = new Map<number, string>();
  for (const b of all.filter((b) => isChecked(b.name)).sort((a, b) => a.name.localeCompare(b.name))) if (!weekly.has(b.week)) weekly.set(b.week, b.name);
  return all.filter((b) => b.age > KEEP_DAYS || (b.age > KEEP_ALL_DAYS && weekly.get(b.week) !== b.name)).map((b) => b.name);
}

export function compare(was: Counts, now: Counts): string[] {
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((t) => was[t] !== now[t]).map((t) => `${t}: ${was[t] ?? "no table"} in the database, ${now[t] ?? "no table"} in the copy`);
}

/** Restore the copy for real, and compare it with what the database held. */
async function check(dir: string, file: string, d: Dumped): Promise<string | null> {
  try {
    return await throwaway(dir, d.roles, async (url) => {
      const problems = await load(url, file);
      if (problems.length) return `The test restore had ${problems.length} errors. First: ${problems[0]}`;
      const wrong = compare(d.counts, await withClient(url, countRows));
      return wrong.length ? `The test restore did not match. ${wrong.slice(0, 3).join("; ")}` : null;
    });
  } catch (err) {
    return `The test restore could not run: ${err instanceof Error ? err.message : err}`;
  }
}

export interface Result {
  name: string;
  bytes: number;
  tables: number;
  rows: number;
  /** What the test restore found. The copy is stored all the same: a doubtful one beats none. */
  problem: string | null;
  removed: string[];
}

export async function backUp(o: { databaseUrl: string; recipient: string; bucket: Bucket; now?: Date; log?: (s: string) => void }): Promise<Result> {
  const log = o.log ?? (() => {});
  const now = o.now ?? new Date();
  const enc = new Encrypter();
  // Refuses a mistyped key before any work is done.
  enc.addRecipient(o.recipient);
  const dir = await mkdtemp(join(tmpdir(), "dvbk-"));
  try {
    const plain = join(dir, "db.dump");
    const d = await dump(o.databaseUrl, plain);
    const tables = Object.keys(d.counts).length;
    const rows = Object.values(d.counts).reduce((a, b) => a + b, 0);
    if (!tables) throw new Error("The database has no tables");
    log(`copied ${tables} tables, ${rows} rows`);

    const problem = await check(dir, plain, d);
    log(problem ?? "test restore matched");

    const secret = join(dir, "db.age");
    const sealed = await enc.encrypt(Readable.toWeb(createReadStream(plain)) as unknown as ReadableStream<Uint8Array>);
    await pipeline(Readable.fromWeb(sealed as unknown as WebStream), createWriteStream(secret, { mode: 0o600 }));

    const name = nameFor(now, !problem);
    const bytes = (await stat(secret)).size;
    await o.bucket.put(name, secret);
    const stored = await o.bucket.size(name);
    if (stored !== bytes) throw new Error(`The stored backup is ${stored ?? "missing"}${stored === null ? "" : " bytes"} instead of ${bytes} bytes`);
    log(`stored ${name} (${bytes} bytes)`);

    // Old ones go only after a good new one is safely stored.
    const removed = problem ? [] : expired(await o.bucket.list(), now);
    for (const r of removed) await o.bucket.remove(r);
    if (removed.length) log(`removed ${removed.length} old`);
    return { name, bytes, tables, rows, problem, removed };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
