// Plan limits (PRD 17.3, 17.9). They stop new additions only: nobody already
// in DaveUp loses access when a church is at or over its limit.
import { sql, type Kysely } from "kysely";
import { CAPACITY_STATUSES, PLAN_NAME, limitsFor, storageLimit, storageSize, type PlanLimits, type StorageUse } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { conflict } from "./errors";
import { notify } from "./notify";

type Kind = keyof PlanLimits;

/** Counts for a church. Inside a tenant transaction, or on the owner connection with church_id filters. */
export async function churchUsage(db: Kysely<DB>, churchId: string): Promise<Record<Kind, number>> {
  const r = await sql<{ disciplers: string; disciples: string; cells: string }>`
    select
      (select count(*) from discipler_status where church_id = ${churchId} and status = 'approved') as disciplers,
      (select count(distinct disciple_id) from relationship where church_id = ${churchId} and status in (${sql.join(CAPACITY_STATUSES)})) as disciples,
      (select count(*) from conversation where church_id = ${churchId} and kind = 'cell' and archived_at is null) as cells
  `.execute(db);
  const x = r.rows[0]!;
  return { disciplers: Number(x.disciplers), disciples: Number(x.disciples), cells: Number(x.cells) };
}

const NOUN: Record<Kind, string> = { disciplers: "leaders (approved disciplers)", disciples: "members in discipleship", cells: "cells" };

/**
 * Throw PLAN_LIMIT when adding `adding` more would pass the church's limit.
 * Takes a per-church lock for the rest of the transaction, so two approvals at
 * the same moment cannot both take the last place.
 */
export async function assertRoom(tx: Kysely<DB>, churchId: string, kind: Kind, adding = 1): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${"plan-limit:" + churchId}))`.execute(tx);
  const c = await tx.selectFrom("church").select(["plan", "seats", "member_packs"]).where("id", "=", churchId).executeTakeFirstOrThrow();
  const limit = limitsFor(c.plan, c.seats, c.member_packs)[kind];
  if (limit === null) return;
  const used = (await churchUsage(tx, churchId))[kind];
  if (used + adding > limit) {
    throw conflict(
      "PLAN_LIMIT",
      `Your organization's ${PLAN_NAME[c.plan]} plan allows ${limit} ${NOUN[kind]}, and all of them are in use. An administrator can add leaders or members under Plan and billing.`,
    );
  }
}

// ---------- Storage ----------
//
// What counts: files in the organization's chats and spaces, and its own
// Library and Academy files. Journal files belong to the person, who has their
// own limit. Being full stops new uploads only; nothing is ever removed.

/** An upload that was started holds its room this long. */
export const UPLOAD_HOLD_MS = 3_600_000;
/** Tell the administrators from this share of the limit, at most once in WARN_AGAIN_DAYS. */
const WARN_AT = 0.9;
const WARN_AGAIN_DAYS = 30;

/** A Library file in use. Removing a resource or a lesson frees its file's room; one just uploaded still has to be attached. */
export const libraryFileInUse = sql<boolean>`(f.created_at > now() - interval '1 day'
  or exists (select 1 from resource r where r.file_id = f.id)
  or exists (select 1 from lesson l where l.file_id = f.id)
  or exists (select 1 from event_material m where m.library_id = f.id)
  or exists (select 1 from event_material_version v where v.library_id = f.id))`;

/** On the owner connection: Library files are not in the tenant's reach. */
export async function storageUse(db: Kysely<DB>, churchId: string): Promise<StorageUse> {
  const held = new Date(Date.now() - UPLOAD_HOLD_MS);
  const { rows } = await sql<{ plan: "basic" | "standard" | "pro" | "campus" | "network"; seats: number; packs: number; used: string }>`
    select c.plan, c.seats, c.storage_packs as packs,
      (select coalesce(sum(size_bytes), 0) from shared_file where church_id = c.id and status <> 'deleted' and (status = 'ready' or created_at > ${held}))
      + (select coalesce(sum(f.size_bytes), 0) from library_file f where f.church_id = c.id
          and ((f.status = 'ready' and ${libraryFileInUse}) or (f.status = 'pending' and f.created_at > ${held}))) as used
    from church c where c.id = ${churchId}`.execute(db);
  const c = rows[0]!;
  return { usedBytes: Number(c.used), limitBytes: storageLimit(c.plan, c.seats, c.packs) };
}

/**
 * Throw STORAGE_FULL when `bytes` more do not fit. Takes a per-organization
 * lock for the rest of the transaction, so uploads started together cannot
 * share the last of the room. `read` is an owner connection.
 */
export async function assertStorage(tx: Kysely<DB>, churchId: string, bytes: number, read: Kysely<DB> = ownerDb): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${"storage:" + churchId}))`.execute(tx);
  const { usedBytes, limitBytes } = await storageUse(read, churchId);
  if (limitBytes === null || usedBytes + bytes <= limitBytes) return;
  throw conflict("STORAGE_FULL", `This file does not fit. Your organization has used ${storageSize(usedBytes)} of its ${storageSize(limitBytes)} of storage. An administrator can add more, or remove files, under Plan and billing.`);
}

/** After an upload: tell the administrators once when storage is almost full. */
export async function warnStorage(churchId: string): Promise<void> {
  const { usedBytes, limitBytes } = await storageUse(ownerDb, churchId);
  if (limitBytes === null || usedBytes < limitBytes * WARN_AT) return;
  await ownerDb.transaction().execute(async (tx) => {
    const c = await tx
      .updateTable("church")
      .set({ storage_warned_at: new Date() })
      .where("id", "=", churchId)
      .where((e) => e.or([e("storage_warned_at", "is", null), e("storage_warned_at", "<", new Date(Date.now() - WARN_AGAIN_DAYS * 86_400_000))]))
      .returning("name")
      .executeTakeFirst();
    if (!c) return;
    const admins = await tx.selectFrom("membership").select("person_id").where("church_id", "=", churchId).where("status", "=", "approved").where("is_admin", "=", true).execute();
    await notify(tx, churchId, admins.map((a) => a.person_id), "church.storage", { churchName: c.name, used: storageSize(usedBytes), limit: storageSize(limitBytes) });
  });
}
