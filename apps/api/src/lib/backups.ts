// Watching the nightly backup from the API: the staff console shows the last
// one, and staff are told when there has been no good one for too long. The
// backup itself runs as a service of its own (src/backup).
import { sql } from "kysely";
import type { StaffBackupDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { staffIdsWith } from "./context";
import { notify } from "./notify";

/** One missed night. */
export const LATE_HOURS = 36;

export async function lastBackup(now = new Date()): Promise<StaffBackupDto> {
  const good = await ownerDb.selectFrom("backup_run").select("finished_at").where("ok", "=", true).orderBy("started_at", "desc").limit(1).executeTakeFirst();
  const first = await ownerDb.selectFrom("backup_run").select("started_at").orderBy("started_at").limit(1).executeTakeFirst();
  const since = good?.finished_at ?? first?.started_at;
  return { at: good?.finished_at?.toISOString() ?? null, late: !!since && now.getTime() - since.getTime() > LATE_HOURS * 3_600_000, started: !!first };
}

/** Tell staff once a day while backups are late. Quiet until the first one has ever run. */
export async function watchBackups(now = new Date()): Promise<number> {
  const b = await lastBackup(now);
  if (!b.late) return 0;
  // Claimed on one row, so only one server sends it.
  const claimed = await sql`
    update backup_run set alerted_at = ${now} where id = coalesce(
      (select id from backup_run where ok order by started_at desc limit 1), (select id from backup_run order by started_at limit 1))
      and (alerted_at is null or alerted_at < ${new Date(now.getTime() - 23 * 3_600_000)}) returning id`.execute(ownerDb);
  if (!claimed.rows.length) return 0;
  const last = await ownerDb.selectFrom("backup_run").select("error").where("ok", "=", false).orderBy("started_at", "desc").limit(1).executeTakeFirst();
  const staff = await staffIdsWith(ownerDb, "roles");
  await notify(ownerDb, null, staff, "staff.backup_late", { at: b.at, error: last?.error ?? null });
  return staff.length;
}
