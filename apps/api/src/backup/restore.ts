// npm run backup:restore -- list | latest | <name> | <path to a .age file>
// Restores into RESTORE_DATABASE_URL, which must be an empty database: this
// never deletes or overwrites anything. See README, "Backups".
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { Decrypter } from "age-encryption";
import { madeAt, newest } from "./backup";
import type { Bucket } from "./bucket";
import { countRows, load, withClient } from "./postgres";
import { bucketFromEnv, loadEnv, need } from "./settings";

export async function restore(o: { which: string; bucket: () => Bucket; privateKey: string; url: string; appUrl?: string; log?: (s: string) => void }) {
  const log = o.log ?? (() => {});
  const dec = new Decrypter();
  dec.addIdentity(o.privateKey);
  await withClient(o.url, async (c) => {
    if (Object.keys(await countRows(c)).length) throw new Error("That database is not empty. Restore into a new, empty one.");
    if (!(await c.query("select 1 from pg_roles where rolname = 'daveup_app'")).rowCount) {
      const password = o.appUrl && decodeURIComponent(new URL(o.appUrl).password);
      if (!password) throw new Error("Set APP_DATABASE_URL too: the new server needs the daveup_app role, with the password from there");
      await c.query(`create role daveup_app login password ${c.escapeLiteral(password)} nosuperuser nobypassrls nocreatedb nocreaterole`);
    }
  });
  const dir = await mkdtemp(join(tmpdir(), "dvbk-"));
  try {
    let file = o.which;
    if (!existsSync(file)) {
      const bucket = o.bucket();
      const name = o.which === "latest" ? newest(await bucket.list()) : o.which;
      if (!name || !madeAt(name)) throw new Error(o.which === "latest" ? "There are no backups yet" : `${o.which} is not the name of a backup. See them with "list".`);
      log(`downloading ${name}`);
      file = join(dir, "db.age");
      await bucket.get(name, file);
    }
    const plain = join(dir, "db.dump");
    const opened = await dec.decrypt(Readable.toWeb(createReadStream(file)) as unknown as ReadableStream<Uint8Array>).catch((err: Error) => {
      throw new Error(`This key does not open that backup (${err.message})`);
    });
    await pipeline(Readable.fromWeb(opened as unknown as WebStream), createWriteStream(plain, { mode: 0o600 }));
    log("restoring");
    const problems = await load(o.url, plain);
    const counts = await withClient(o.url, countRows);
    return { problems, tables: Object.keys(counts).length, rows: Object.values(counts).reduce((a, b) => a + b, 0) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  loadEnv();
  const which = process.argv[2];
  if (which === "list") {
    const names = (await bucketFromEnv().list()).filter(madeAt).sort().reverse();
    return console.log(names.join("\n") || "There are no backups yet");
  }
  if (!which) throw new Error("Say which backup: list, latest, a name from the list, or a file");
  const r = await restore({
    which,
    bucket: bucketFromEnv,
    privateKey: need("BACKUP_PRIVATE_KEY", "the key that opens backups"),
    url: need("RESTORE_DATABASE_URL", "a new, empty database to restore into"),
    appUrl: process.env.APP_DATABASE_URL,
    log: (s) => console.log(s),
  });
  console.log(`${r.tables} tables, ${r.rows} rows restored`);
  if (r.problems.length) throw new Error(`${r.problems.length} errors:\n${r.problems.slice(0, 20).join("\n")}`);
}

if (process.argv[1]?.endsWith("restore.ts"))
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
