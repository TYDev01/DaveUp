// The nightly backup: what is copied, that it can be restored, which old ones
// go, and that staff hear about it when it stops working.
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backUp, compare, expired, madeAt, nameFor, newest } from "../src/backup/backup";
import { folder, s3Bucket } from "../src/backup/bucket";
import { withClient } from "../src/backup/postgres";
import { restore } from "../src/backup/restore";
import { bucketFromEnv } from "../src/backup/settings";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { closeDbs, ownerDb } from "../src/db/pool";
import { lastBackup, watchBackups } from "../src/lib/backups";

const DAY = 86_400_000;
let dir: string, privateKey: string, recipient: string;
const url = config.ownerDatabaseUrl;
const target = new URL(url);
target.pathname += "_restored";

beforeAll(async () => {
  await migrate({ reset: true });
  dir = await mkdtemp(join(tmpdir(), "dvbk-test-"));
  privateKey = await generateX25519Identity();
  recipient = await identityToRecipient(privateKey);
  await ownerDb.insertInto("person").values({ full_name: "Ada Ọbị", email: "ada@backup.test", email_verified_at: new Date() }).execute();
});
afterAll(async () => {
  await sql`drop database if exists ${sql.id(target.pathname.slice(1))}`.execute(ownerDb);
  await rm(dir, { recursive: true, force: true });
  await closeDbs();
});
const emptyTarget = async () => {
  await sql`drop database if exists ${sql.id(target.pathname.slice(1))}`.execute(ownerDb);
  await sql`create database ${sql.id(target.pathname.slice(1))}`.execute(ownerDb);
};

describe("a backup", () => {
  it("is encrypted, checked by restoring it, and restores into an empty database only", async () => {
    const bucket = folder(join(dir, "a"));
    const said: string[] = [];
    const r = await backUp({ databaseUrl: url, recipient, bucket, log: (s) => said.push(s) });
    expect(r.problem).toBeNull();
    expect(said).toContain("test restore matched");
    expect(r.tables).toBeGreaterThan(100);
    const [name] = await bucket.list();
    expect(name).toBe(r.name);
    const bytes = await readFile(join(dir, "a", name!));
    expect(bytes.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
    expect(bytes.includes("PGDMP")).toBe(false);
    // Nothing readable is left behind.
    expect((await readdir(tmpdir())).filter((f) => f.startsWith("dvbk-") && !f.startsWith("dvbk-test-"))).toEqual([]);

    await emptyTarget();
    const go = (which: string, key = privateKey) => restore({ which, bucket: () => bucket, privateKey: key, url: target.href });
    await expect(go("latest", await generateX25519Identity())).rejects.toThrow("does not open that backup");
    await expect(go("../etc/passwd-not-here")).rejects.toThrow("not the name of a backup");
    expect(await go("latest")).toEqual({ problems: [], tables: r.tables, rows: r.rows });
    await withClient(target.href, async (c) => {
      expect((await c.query("select full_name from person")).rows).toEqual([{ full_name: "Ada Ọbị" }]);
      // The rules that keep organizations apart, and what the API may read, come back too.
      for (const q of [
        "select tablename, policyname, cmd, qual, with_check from pg_policies order by 1, 2",
        "select relname, relrowsecurity, relforcerowsecurity from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace order by 1",
        "select table_name, column_name, privilege_type from information_schema.column_privileges where grantee = 'daveup_app' order by 1, 2, 3",
        "select table_name, privilege_type from information_schema.table_privileges where grantee = 'daveup_app' order by 1, 2",
        "select indexdef from pg_indexes where schemaname = 'public' order by 1",
        "select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2",
      ]) {
        const was = (await sql.raw(q).execute(ownerDb)).rows;
        expect(was.length).toBeGreaterThan(30);
        expect((await c.query(q)).rows).toEqual(was);
      }
    });
    await expect(go("latest")).rejects.toThrow("not empty");
  });

  it("refuses a wrong key before touching the database, and the bucket for shared files", async () => {
    await expect(backUp({ databaseUrl: "postgres://nobody@127.0.0.1:1/x", recipient: "age1wrong", bucket: folder(dir) })).rejects.not.toThrow(/ECONNREFUSED/);
    const was = { ...process.env };
    Object.assign(process.env, { S3_BUCKET: "files", S3_ENDPOINT: "https://s3.test", BACKUP_S3_BUCKET: "files", BACKUP_S3_ENDPOINT: "https://s3.test/" });
    try {
      expect(() => bucketFromEnv()).toThrow("bucket of their own");
    } finally {
      process.env = was;
    }
  });

  it("notices a copy that does not match", () => {
    expect(compare({ a: 1, b: 2 }, { a: 1, b: 2 })).toEqual([]);
    expect(compare({ a: 1, b: 2 }, { a: 1 })).toEqual(["b: 2 in the database, no table in the copy"]);
    expect(compare({ a: 1 }, { a: 0 })).toEqual(["a: 1 in the database, 0 in the copy"]);
  });
});

describe("old backups", () => {
  it("are kept daily for two weeks, weekly to 35 days, and other files are left alone", () => {
    const now = new Date("2026-12-23T01:00:00Z");
    const names = Array.from({ length: 60 }, (_, i) => nameFor(new Date(now.getTime() - i * DAY), true));
    const gone = new Set(expired([...names, "notes.txt", "2020-01-01.dump"], now));
    const left = names.filter((n) => !gone.has(n)).map((n) => (now.getTime() - madeAt(n)!.getTime()) / DAY);
    expect(left).toEqual([...Array.from({ length: 15 }, (_, i) => i), 16, 23, 30]);
    // All of them Mondays.
    expect(left.slice(15).map((d) => new Date(now.getTime() - d * DAY).getUTCDay())).toEqual([1, 1, 1]);
    expect([...gone].every((n) => madeAt(n))).toBe(true);
    // Run after run, the same ones are kept.
    let kept: string[] = [];
    for (let i = 59; i >= 0; i--) {
      const at = new Date(now.getTime() - i * DAY);
      kept.push(nameFor(at, true));
      const old = new Set(expired(kept, at));
      kept = kept.filter((n) => !old.has(n));
    }
    expect(kept.sort()).toEqual(names.filter((n) => !gone.has(n)).sort());
  });

  it("prefers the newest one that passed its check", () => {
    const [a, b, c] = [nameFor(new Date("2026-12-01T01:00:00Z"), true), nameFor(new Date("2026-12-02T01:00:00Z"), true), nameFor(new Date("2026-12-03T01:00:00Z"), false)];
    expect(newest([a!, c!, b!, "x"])).toBe(b);
    expect(newest([c!])).toBe(c);
    expect(newest(["x"])).toBeNull();
  });
});

describe("storage", () => {
  let server: Server;
  const files = new Map<string, Buffer>();
  let fail = false;
  beforeAll(async () => {
    server = createServer((req, res) => {
      const u = new URL(req.url!, "http://x");
      const key = decodeURIComponent(u.pathname.slice("/backups/".length));
      if (fail || !u.searchParams.get("X-Amz-Signature")) return void res.writeHead(403).end("<Error><Code>AccessDenied</Code></Error>");
      if (req.method === "PUT") {
        const parts: Buffer[] = [];
        // S3 refuses an upload that does not say how long it is.
        if (!req.headers["content-length"]) return void res.writeHead(411).end();
        return void req.on("data", (d) => parts.push(d)).on("end", () => (files.set(key, Buffer.concat(parts)), res.end()));
      }
      if (u.searchParams.has("list-type")) {
        // Two to a page.
        const all = [...files.keys()].filter((k) => k.startsWith(u.searchParams.get("prefix")!)).sort();
        const from = Number(u.searchParams.get("continuation-token")?.replace("t&", "") ?? 0);
        return void res.end(`<ListBucketResult>${all.slice(from, from + 2).map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}${all.length > from + 2 ? `<NextContinuationToken>t&amp;${from + 2}</NextContinuationToken>` : ""}</ListBucketResult>`);
      }
      const f = files.get(key);
      if (req.method === "DELETE") return void (files.delete(key), res.writeHead(204).end());
      if (!f) return void res.writeHead(404).end();
      res.writeHead(200, { "content-length": f.length }).end(req.method === "HEAD" ? undefined : f);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it("stores, lists every page, fetches and removes", async () => {
    const b = s3Bucket({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, region: "auto", bucket: "backups", accessKeyId: "id", secretAccessKey: "secret" });
    const from = join(dir, "from"), to = join(dir, "to");
    await writeFile(from, Buffer.alloc(300_000, 7));
    for (const n of ["1", "2", "3", "4", "5"]) await b.put(n, from);
    files.set("other/6", Buffer.from("x"));
    expect(await b.list()).toEqual(["1", "2", "3", "4", "5"]);
    expect([await b.size("1"), await b.size("9")]).toEqual([300_000, null]);
    await b.get("3", to);
    const hash = async (f: string) => createHash("sha256").update(await readFile(f)).digest("hex");
    expect(await hash(to)).toBe(await hash(from));
    await expect(b.get("9", to)).rejects.toThrow("no backup called 9");
    await b.remove("3");
    expect(await b.list()).toEqual(["1", "2", "4", "5"]);
    fail = true;
    const err = await b.list().catch((e: Error) => e.message);
    expect(err).toBe("Backup storage GET failed: HTTP 403 AccessDenied");
  });
});

describe("staff", () => {
  it("are told once a day when there is no recent backup", async () => {
    const { id } = await ownerDb.insertInto("staff_role").values({ name: "Everything", permissions: ["roles"] } as never).returning("id").executeTakeFirstOrThrow();
    await ownerDb.updateTable("person").set({ staff_role_id: id }).where("email", "=", "ada@backup.test").execute();
    const told = async () => (await ownerDb.selectFrom("notification").select("data").where("kind", "=", "staff.backup_late").execute()).map((n) => n.data as any);
    const at = (h: number) => new Date(Date.now() + h * 3_600_000);

    // Not set up yet: shown in the console, but nobody is chased.
    expect(await lastBackup()).toEqual({ at: null, late: false, started: false });
    expect(await watchBackups(at(1000))).toBe(0);

    await ownerDb.insertInto("backup_run").values({ finished_at: new Date(), ok: true } as never).execute();
    expect(await lastBackup()).toMatchObject({ late: false, started: true });
    await ownerDb.insertInto("backup_run").values({ started_at: at(24), finished_at: at(24), ok: false, error: "Backup storage PUT failed: HTTP 403" } as never).execute();
    expect(await watchBackups(at(30))).toBe(0);
    expect(await watchBackups(at(37))).toBe(1);
    expect(await watchBackups(at(38))).toBe(0);
    expect(await watchBackups(at(61))).toBe(1);
    expect((await told())[0]).toMatchObject({ error: "Backup storage PUT failed: HTTP 403" });

    // A good one ends it.
    await ownerDb.insertInto("backup_run").values({ started_at: at(62), finished_at: at(62), ok: true } as never).execute();
    expect(await watchBackups(at(90))).toBe(0);
    expect(await told()).toHaveLength(2);
  });
});
