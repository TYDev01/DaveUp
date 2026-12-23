// Codes from authenticator apps (RFC 6238: SHA-1, 6 digits, 30 seconds, as
// every common app expects), and keeping their keys encrypted.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config";

const STEP_SECONDS = 30;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 160 bits, the length the standard recommends. */
export const newSecret = (): Buffer => randomBytes(20);

export function base32(b: Buffer): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const x of b) {
    value = (value << 8) | x;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", secret).update(counter).digest();
  const at = h[19]! & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The step a code belongs to, allowing for a phone clock 30 seconds out either way. Null: wrong. */
export function matchStep(secret: Buffer, code: string, now = Date.now()): number | null {
  const step = stepAt(now);
  let found: number | null = null;
  for (const s of [step - 1, step, step + 1]) if (timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) found = s;
  return found;
}

/** What an authenticator app reads from the QR code. */
export function otpauthUri(secret: Buffer, account: string): string {
  return `otpauth://totp/${encodeURIComponent("DaveUp")}:${encodeURIComponent(account)}?secret=${base32(secret)}&issuer=DaveUp&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

const key = () => Buffer.from(hkdfSync("sha256", config.authSecret, "", "daveup two-factor secrets", 32));

/** Encrypted for one person: copied to someone else's row, it does not open. */
export function seal(secret: Buffer, personId: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(personId));
  const body = Buffer.concat([c.update(secret), c.final()]);
  return [iv, c.getAuthTag(), body].map((x) => x.toString("base64url")).join(".");
}

export function open(sealed: string, personId: string): Buffer {
  const [iv, tag, body] = sealed.split(".").map((x) => Buffer.from(x, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv!, { authTagLength: 16 }).setAAD(Buffer.from(personId)).setAuthTag(tag!);
  return Buffer.concat([d.update(body!), d.final()]);
}
