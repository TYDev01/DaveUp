// Settings of the backup job. Kept apart from ../config, so the job does not
// need the API's own secrets.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { folder, s3Bucket, type Bucket } from "./bucket";

const ENV_FILE = fileURLToPath(new URL("../../.env", import.meta.url));

export function loadEnv() {
  if (process.env.NODE_ENV !== "test" && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
}

export function need(name: string, why: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Set ${name}: ${why}`);
  return v;
}

/** Where backups are kept: a bucket, or a folder (BACKUP_DIR) for trying things out. */
export function bucketFromEnv(): Bucket {
  const env = process.env;
  if (env.BACKUP_DIR) return folder(env.BACKUP_DIR);
  const bucket = need("BACKUP_S3_BUCKET", "the private bucket for backups");
  const endpoint = need("BACKUP_S3_ENDPOINT", "the address of the storage service").replace(/\/+$/, "");
  if (bucket === env.S3_BUCKET && endpoint === (env.S3_ENDPOINT ?? "").replace(/\/+$/, "")) {
    throw new Error("Keep backups in a bucket of their own, not the one for shared files");
  }
  return s3Bucket({
    endpoint,
    region: env.BACKUP_S3_REGION || "auto",
    bucket,
    accessKeyId: need("BACKUP_S3_ACCESS_KEY_ID", "the access key for the backup bucket"),
    secretAccessKey: need("BACKUP_S3_SECRET_ACCESS_KEY", "the secret for the backup bucket"),
  });
}
