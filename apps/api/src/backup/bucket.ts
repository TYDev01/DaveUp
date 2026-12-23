// Where backups are kept: S3-compatible storage, or a folder.
import { createReadStream, createWriteStream, openAsBlob } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { presignS3, type S3Options } from "../lib/s3";

export interface Bucket {
  put(name: string, file: string): Promise<void>;
  size(name: string): Promise<number | null>;
  list(): Promise<string[]>;
  get(name: string, file: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const PREFIX = "daveup/";
/** The most one upload can hold on S3 and R2. */
const MAX_BYTES = 5 * 1024 ** 3;
const HOUR = 3600;
const text = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export function s3Bucket(o: S3Options): Bucket {
  const call = async (method: "GET" | "PUT" | "HEAD" | "DELETE", key: string, opts: { query?: Record<string, string>; body?: Blob; ms?: number } = {}) => {
    const res = await fetch(presignS3(o, method, key, HOUR, opts.query), { method, body: opts.body, signal: AbortSignal.timeout(opts.ms ?? 30_000) });
    if (res.ok || (res.status === 404 && method !== "PUT" && key)) return res;
    // The address holds the signature, so it is never part of the message.
    throw new Error(`Backup storage ${method} failed: HTTP ${res.status} ${/<Code>(\w+)<\/Code>/.exec(await res.text().catch(() => ""))?.[1] ?? ""}`.trim());
  };
  return {
    async put(name, file) {
      const body = await openAsBlob(file);
      if (body.size > MAX_BYTES) throw new Error("The backup is over 5 GB, the most one upload can hold");
      await call("PUT", PREFIX + name, { body, ms: HOUR * 1000 });
    },
    async size(name) {
      const res = await call("HEAD", PREFIX + name);
      return res.status === 404 ? null : Number(res.headers.get("content-length"));
    },
    async list() {
      const names: string[] = [];
      let next: string | undefined;
      do {
        const xml = await (await call("GET", "", { query: { "list-type": "2", prefix: PREFIX, ...(next ? { "continuation-token": next } : {}) } })).text();
        if (!xml.includes("<ListBucketResult")) throw new Error("Backup storage did not list its files");
        for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) names.push(text(m[1]!).slice(PREFIX.length));
        const token = /<NextContinuationToken>([^<]*)</.exec(xml)?.[1];
        next = token && text(token);
      } while (next);
      return names;
    },
    async get(name, file) {
      const res = await call("GET", PREFIX + name, { ms: HOUR * 1000 });
      if (res.status === 404 || !res.body) throw new Error(`There is no backup called ${name}`);
      await pipeline(Readable.fromWeb(res.body as ReadableStream), createWriteStream(file, { mode: 0o600 }));
    },
    async remove(name) {
      await call("DELETE", PREFIX + name);
    },
  };
}

export function folder(dir: string): Bucket {
  return {
    async put(name, file) {
      await mkdir(dir, { recursive: true });
      await copyFile(file, join(dir, `${name}.part`));
      await rename(join(dir, `${name}.part`), join(dir, name));
    },
    size: (name) => stat(join(dir, name)).then((s) => s.size, () => null),
    list: () => readdir(dir).catch(() => []),
    async get(name, file) {
      await pipeline(createReadStream(join(dir, name)), createWriteStream(file, { mode: 0o600 }));
    },
    remove: (name) => rm(join(dir, name), { force: true }),
  };
}
