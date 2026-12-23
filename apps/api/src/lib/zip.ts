// A ZIP file written as it is sent, so a large one never sits in memory.
// Entries are compressed one at a time. Files past 4 GB use ZIP64.
import { createDeflateRaw } from "node:zlib";
import { Readable } from "node:stream";

export interface ZipEntry {
  /** Path inside the ZIP, with forward slashes. */
  name: string;
  at: Date;
  /** Text, or the bytes of a file. */
  body: string | Readable;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array, seed: number): number {
  let c = ~seed;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

const MAX32 = 0xffffffff;
/** Sizes follow the data, and names are UTF-8. */
const FLAGS = 0x0808;
const DEFLATE = 8;

function dosTime(d: Date): [time: number, date: number] {
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return [(d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()];
}

/** Numbers of 2, 4 or 8 bytes in a row, little-endian. */
function pack(...parts: [bytes: 2 | 4 | 8, value: number][]): Buffer {
  const b = Buffer.alloc(parts.reduce((n, [size]) => n + size, 0));
  let at = 0;
  for (const [size, v] of parts) {
    if (size === 2) b.writeUInt16LE(v, at);
    else if (size === 4) b.writeUInt32LE(v >>> 0, at);
    else b.writeBigUInt64LE(BigInt(v), at);
    at += size;
  }
  return b;
}

/** Each entry must be under 4 GB (uploads are far smaller). `zip64From` is lowered by tests only. */
export async function* zip(entries: AsyncIterable<ZipEntry>, zip64From = MAX32): AsyncGenerator<Buffer> {
  let offset = 0;
  let count = 0;
  const directory: Buffer[] = [];
  for await (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const [time, date] = dosTime(e.at);
    const start = offset;
    const head = Buffer.concat([pack([4, 0x04034b50], [2, 20], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, 0], [4, 0], [4, 0], [2, name.length], [2, 0]), name]);
    offset += head.length;
    yield head;

    let crc = 0;
    let size = 0;
    let packed = 0;
    const source = typeof e.body === "string" ? Readable.from([Buffer.from(e.body, "utf8")]) : e.body;
    const deflate = createDeflateRaw({ level: 5 });
    const counted = Readable.from(
      (async function* () {
        for await (const chunk of source) {
          const b = chunk as Buffer;
          crc = crc32(b, crc);
          size += b.length;
          yield b;
        }
      })(),
    );
    // A file that stops half way ends the download with an error, never as if it were whole.
    counted.on("error", (err) => deflate.destroy(err));
    try {
      for await (const chunk of counted.pipe(deflate)) {
        packed += (chunk as Buffer).length;
        yield chunk as Buffer;
      }
    } finally {
      counted.destroy();
      source.destroy();
      deflate.destroy();
    }
    const tail = pack([4, 0x08074b50], [4, crc], [4, packed], [4, size]);
    offset += packed + tail.length;
    yield tail;

    const far = start >= zip64From;
    const extra = far ? pack([2, 1], [2, 8], [8, start]) : Buffer.alloc(0);
    directory.push(
      Buffer.concat([
        pack([4, 0x02014b50], [2, far ? 45 : 20], [2, far ? 45 : 20], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, crc], [4, packed], [4, size], [2, name.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? MAX32 : start]),
        name,
        extra,
      ]),
    );
    count += 1;
  }

  const dir = Buffer.concat(directory);
  const dirAt = offset;
  yield dir;
  offset += dir.length;
  const big = dirAt >= zip64From || count >= 0xffff;
  if (big) {
    yield pack([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, dir.length], [8, dirAt]);
    yield pack([4, 0x07064b50], [4, 0], [8, offset], [4, 1]);
  }
  const n = big ? 0xffff : count;
  yield pack([4, 0x06054b50], [2, 0], [2, 0], [2, n], [2, n], [4, big ? MAX32 : dir.length], [4, big ? MAX32 : dirAt], [2, 0]);
}

/** A name that is safe in every system's file manager and can't leave its folder. */
export function safeName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  if (clean.length <= 120) return clean || "file";
  const dot = clean.lastIndexOf(".");
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  return clean.slice(0, 120 - ext.length) + ext;
}
