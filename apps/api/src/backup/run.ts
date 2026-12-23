// npm run backup: one backup, then stop. Railway starts it every night
// (infra/backup/railway.json). What happened is written to backup_run, which
// the staff console shows and the API watches (lib/backups.ts).
import { backUp } from "./backup";
import { withClient } from "./postgres";
import { bucketFromEnv, loadEnv, need } from "./settings";

const MAX_MINUTES = 60;
const log = (s: string) => console.log(`[backup] ${s}`);

async function main() {
  loadEnv();
  const databaseUrl = need("OWNER_DATABASE_URL", "the database to back up, as its owner");
  const { id } = await withClient(databaseUrl, async (c) => (await c.query<{ id: string }>("insert into backup_run default values returning id")).rows[0]!);
  const finish = (ok: boolean, name: string | null, bytes: number | null, error: string | null) =>
    withClient(databaseUrl, (c) => c.query("update backup_run set finished_at = now(), ok = $2, name = $3, bytes = $4, error = $5 where id = $1", [id, ok, name, bytes, error?.slice(0, 500) ?? null]));
  try {
    const r = await backUp({ databaseUrl, recipient: need("BACKUP_PUBLIC_KEY", "make a pair with npm run backup:key"), bucket: bucketFromEnv(), log });
    await finish(!r.problem, r.name, r.bytes, r.problem);
    if (r.problem) process.exitCode = 1;
  } catch (err) {
    await finish(false, null, null, err instanceof Error ? err.message : String(err)).catch(() => {});
    throw err;
  }
}

setTimeout(() => {
  console.error(`[backup] gave up after ${MAX_MINUTES} minutes`);
  process.exit(1);
}, MAX_MINUTES * 60_000).unref();

main().catch((err) => {
  console.error("[backup] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
