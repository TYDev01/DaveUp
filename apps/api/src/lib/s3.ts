// Signed links to S3-compatible storage (AWS Signature Version 4, query-string
// signing). Knows nothing of the API's settings, so the backup job uses it too.
import { createHash, createHmac } from "node:crypto";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const hmacRaw = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s, "utf8").digest();
/** RFC 3986 encoding, as SigV4 requires. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export interface S3Options {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Bucket in the host name (bucket.s3.amazonaws.com) instead of the path. */
  virtualHosted?: boolean;
}

/**
 * Presign a request to an S3-compatible service. Exported for tests against
 * the AWS documentation example.
 */
export function presignS3(
  o: S3Options,
  method: "GET" | "PUT" | "HEAD" | "DELETE",
  key: string,
  expiresSeconds: number,
  extraQuery: Record<string, string> = {},
  now = new Date(),
): string {
  const base = new URL(o.endpoint);
  const host = o.virtualHosted ? `${o.bucket}.${base.host}` : base.host;
  const encodedKey = key.split("/").map(enc).join("/");
  const path = o.virtualHosted ? `/${encodedKey}` : `/${enc(o.bucket)}/${encodedKey}`;
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${o.region}/s3/aws4_request`;
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${o.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expiresSeconds),
    "X-Amz-SignedHeaders": "host",
    ...extraQuery,
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${enc(k)}=${enc(query[k]!)}`)
    .join("&");
  const canonicalRequest = [method, path, canonicalQuery, `host:${host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const kDate = hmacRaw("AWS4" + o.secretAccessKey, day);
  const kRegion = hmacRaw(kDate, o.region);
  const kService = hmacRaw(kRegion, "s3");
  const kSigning = hmacRaw(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  return `${base.protocol}//${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
