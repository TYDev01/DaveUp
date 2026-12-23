// Your data: a copy of everything, and deleting the account.
//
// Someone who asks to delete their account has 14 days to change their mind,
// and the account works as usual until then. When the day comes the clock
// erases it: what is private to them is deleted, they leave every
// organization, and what belongs to an organization or to other people (group
// messages, payments, attendance) stays without their name. The person row is
// kept, emptied, because those records point at it.
import type { FastifyInstance } from "fastify";
import { sql, type Kysely } from "kysely";
import { CAPACITY_STATUSES, DELETED_NAME, DELETION_WAIT_DAYS, DeleteAccountSchema, EXPORTS_PER_HOUR, type DeletionBlockerDto, type MyDataDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, type Tx } from "../db/pool";
import type { DB } from "../db/types";
import { audit } from "../lib/audit";
import { consumeCode, issueCode, type Destination } from "../lib/codes";
import { requireAuth, staffAccess } from "../lib/context";
import { newJoinCode } from "../lib/crypto";
import { getEmailSender, renderEmail } from "../lib/email";
import { badRequest, conflict, notFound, parse, tooMany } from "../lib/errors";
import { notify } from "../lib/notify";
import { getOtpSender } from "../lib/otp-sender";
import { contentDisposition, getStorage } from "../lib/storage";
import { promoteWaiting } from "./academy";
import { exportStream, ownFiles } from "./account-export";
import { sendEmailCode } from "./auth";

const DAY = 86_400_000;
const REMIND_DAYS = 3;
/** Something still stands in the way on the day: try again after this. */
const POSTPONE_DAYS = 7;

/** What stops the account being deleted, and the organizations that would close with it. */
async function standing(db: Kysely<DB>, personId: string): Promise<{ blockers: DeletionBlockerDto[]; closes: { id: string; name: string }[] }> {
  const blockers: DeletionBlockerDto[] = [];
  const closes: { id: string; name: string }[] = [];
  if (await staffAccess(personId)) blockers.push({ kind: "staff", churchId: null, churchName: null });
  const mine = await sql<{ id: string; name: string; admins: number; others: number; network: boolean }>`
    select c.id, c.name,
      (select count(*)::int from membership o where o.church_id = c.id and o.status = 'approved' and o.is_admin and o.person_id <> ${personId}) as admins,
      (select count(*)::int from membership o where o.church_id = c.id and o.status = 'approved' and o.person_id <> ${personId}) as others,
      exists (select 1 from network_member n where n.network_id = c.id and n.church_id <> c.id) as network
    from membership m join church c on c.id = m.church_id
    where m.person_id = ${personId} and m.status = 'approved' and m.is_admin
    order by c.name`.execute(db);
  for (const c of mine.rows) {
    if (c.admins > 0) continue;
    if (c.others > 0) blockers.push({ kind: "last_admin", churchId: c.id, churchName: c.name });
    else if (c.network) blockers.push({ kind: "network", churchId: c.id, churchName: c.name });
    else closes.push({ id: c.id, name: c.name });
  }
  return { blockers, closes };
}

/** Where a code to confirm goes. Null: no verified email, and phone codes are switched off. */
async function codeDestination(personId: string): Promise<Destination | null> {
  const p = await ownerDb.selectFrom("person").select(["email", "email_verified_at", "phone"]).where("id", "=", personId).executeTakeFirstOrThrow();
  if (p.email && p.email_verified_at) return { email: p.email };
  if (p.phone && getOtpSender()) return { phone: p.phone };
  return null;
}

async function exportsLeft(db: Kysely<DB>, personId: string): Promise<number> {
  const r = await sql<{ n: number }>`select count(*)::int as n from audit_log where actor_id = ${personId} and action = 'account.exported' and created_at > now() - interval '1 hour'`.execute(db);
  return Math.max(0, EXPORTS_PER_HOUR - r.rows[0]!.n);
}

async function myData(personId: string): Promise<MyDataDto> {
  const d = await ownerDb.selectFrom("account_deletion").select(["requested_at", "due_at"]).where("person_id", "=", personId).executeTakeFirst();
  const { blockers, closes } = await standing(ownerDb, personId);
  const to = await codeDestination(personId);
  const files = await ownFiles(personId);
  return {
    deletion: d ? { requestedAt: d.requested_at.toISOString(), dueAt: d.due_at.toISOString() } : null,
    blockers,
    closes: closes.map((c) => c.name),
    codeTo: to ? ("email" in to ? { by: "email", to: to.email } : { by: "phone", to: to.phone }) : null,
    files: { count: files.length, bytes: files.reduce((n, f) => n + Number(f.size_bytes), 0) },
    exportsLeft: await exportsLeft(ownerDb, personId),
  };
}

export async function accountRoutes(app: FastifyInstance) {
  app.get("/me/data", async (req): Promise<MyDataDto> => myData(requireAuth(req).personId));

  /** Everything about me, as a ZIP. */
  app.get("/me/export", async (req, reply) => {
    const { personId } = requireAuth(req);
    await ownerDb.transaction().execute(async (tx) => {
      // Two downloads started together count one after the other.
      await tx.selectFrom("person").select("id").where("id", "=", personId).forUpdate().executeTakeFirstOrThrow();
      if ((await exportsLeft(tx, personId)) <= 0) throw tooMany("You have downloaded your data several times already. Try again in an hour.");
      await audit(tx, { churchId: null, actorId: personId, action: "account.exported", targetType: "person", targetId: personId });
    });
    const body = await exportStream(personId);
    reply.header("content-type", "application/zip");
    reply.header("content-disposition", contentDisposition(`DaveUp data ${new Date().toISOString().slice(0, 10)}.zip`, false));
    reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    return reply.send(body);
  });

  app.post("/me/deletion/code", async (req) => {
    const { personId } = requireAuth(req);
    const to = await codeDestination(personId);
    if (!to) throw badRequest("NO_CODE", "No code is needed. Type the word to confirm.");
    const { code, ttlSeconds } = await issueCode(to, "delete_account", personId);
    if ("email" in to) await sendEmailCode(to.email, code, ttlSeconds, "delete_account");
    else await getOtpSender()!.send(to.phone, code);
    return { sent: true, expiresInSeconds: ttlSeconds };
  });

  /** Ask for the account to be deleted, 14 days from now. */
  app.post("/me/deletion", async (req): Promise<MyDataDto> => {
    const { personId } = requireAuth(req);
    const { code } = parse(DeleteAccountSchema, req.body);
    const { blockers } = await standing(ownerDb, personId);
    if (blockers.length) throw conflict("DELETION_BLOCKED", "Something has to be settled before your account can be deleted.");
    const to = await codeDestination(personId);
    if (to && !code) throw badRequest("CODE_NEEDED", "Enter the code we sent you");
    const dueAt = new Date(Date.now() + DELETION_WAIT_DAYS * DAY);
    await ownerDb.transaction().execute(async (tx) => {
      if (to) await consumeCode(tx, to, code!, "delete_account", personId);
      const added = await tx.insertInto("account_deletion").values({ person_id: personId, due_at: dueAt }).onConflict((oc) => oc.column("person_id").doNothing()).returning("person_id").executeTakeFirst();
      if (!added) throw conflict("ALREADY_ASKED", "Your account is already waiting to be deleted");
      await audit(tx, { churchId: null, actorId: personId, action: "account.deletion_requested", targetType: "person", targetId: personId, data: { dueAt: dueAt.toISOString() } });
      await notify(tx, null, [personId], "account.delete_requested", { dueAt: dueAt.toISOString() });
    });
    return myData(personId);
  });

  /** Changed my mind. */
  app.delete("/me/deletion", async (req): Promise<MyDataDto> => {
    const { personId } = requireAuth(req);
    await ownerDb.transaction().execute(async (tx) => {
      const gone = await tx.deleteFrom("account_deletion").where("person_id", "=", personId).returning("person_id").executeTakeFirst();
      if (!gone) throw notFound("Your account is not waiting to be deleted");
      await audit(tx, { churchId: null, actorId: personId, action: "account.deletion_cancelled", targetType: "person", targetId: personId });
      await notify(tx, null, [personId], "account.kept", {});
    });
    return myData(personId);
  });
}

// ---------- The clock ----------

/** Remind people a few days before, and erase the accounts whose day has come. */
export async function deleteDue(): Promise<number> {
  await ownerDb.transaction().execute(async (tx) => {
    const soon = await sql<{ person_id: string; due_at: Date }>`
      update account_deletion set reminded_at = now()
      where person_id in (
        select person_id from account_deletion
        where reminded_at is null and due_at > now() and due_at <= now() + make_interval(days => ${REMIND_DAYS})
        for update skip locked)
      returning person_id, due_at`.execute(tx);
    for (const s of soon.rows) await notify(tx, null, [s.person_id], "account.delete_soon", { dueAt: s.due_at.toISOString() });
  });

  let erased = 0;
  const tried: string[] = [];
  for (;;) {
    let id: string | null = null;
    try {
      const goodbye = await ownerDb.transaction().execute(async (tx) => {
        let q = tx.selectFrom("account_deletion").select("person_id").where("due_at", "<=", sql<Date>`now()`);
        if (tried.length) q = q.where("person_id", "not in", tried);
        const due = await q.orderBy("due_at").limit(1).forUpdate().skipLocked().executeTakeFirst();
        if (!due) return "none" as const;
        id = due.person_id;
        tried.push(id);
        return finish(tx, id);
      });
      if (goodbye === "none") break;
      if (goodbye === "postponed") continue;
      erased += 1;
      if (goodbye.email) await sayGoodbye(goodbye.email, goodbye.name);
    } catch (err) {
      // Nothing was saved: this account is tried again on the next run.
      console.error(`[account] could not delete ${id ?? "an account"}:`, err instanceof Error ? err.message : err);
      if (!id) break;
    }
  }
  return erased;
}

async function finish(tx: Tx, personId: string): Promise<"postponed" | { email: string | null; name: string | null }> {
  // Two administrators of one organization leaving at once: the second sees that the first has gone.
  await sql`select id from church where id in (select church_id from membership where person_id = ${personId} and status = 'approved' and is_admin) order by id for update`.execute(tx);
  const { blockers, closes } = await standing(tx, personId);
  if (blockers.length) {
    const dueAt = new Date(Date.now() + POSTPONE_DAYS * DAY);
    await tx.updateTable("account_deletion").set({ due_at: dueAt, reminded_at: new Date() }).where("person_id", "=", personId).execute();
    await notify(tx, null, [personId], "account.delete_postponed", { dueAt: dueAt.toISOString() });
    return "postponed";
  }
  for (const c of closes) await closeOrganization(tx, c.id);
  return erase(tx, personId);
}

/** The last person is leaving: nobody can find, join or be charged for it any more. */
async function closeOrganization(tx: Tx, churchId: string): Promise<void> {
  const now = new Date();
  await tx.updateTable("membership").set({ status: "rejected", decided_at: now }).where("church_id", "=", churchId).where("status", "=", "pending").execute();
  await tx.updateTable("church").set({ listed: false, contact_email: null, join_code: newJoinCode() }).where("id", "=", churchId).execute();
  await tx.updateTable("church_billing").set({ status: "canceling", next_plan: null, next_seats: null, next_packs: null, next_storage: null, next_interval: null, updated_at: now }).where("church_id", "=", churchId).where("status", "=", "active").execute();
  await tx.updateTable("church_billing").set({ auth_code: null, auth_label: null, paystack_customer: null, billing_email: null }).where("church_id", "=", churchId).execute();
  await tx.deleteFrom("paid_access").where("church_id", "=", churchId).execute();
  await tx.deleteFrom("payout_account").where("church_id", "=", churchId).execute();
  await audit(tx, { churchId, actorId: null, action: "church.closed", targetType: "church", targetId: churchId });
}

/** Erase one person. Returns where to send the last email. */
async function erase(tx: Tx, me: string): Promise<{ email: string | null; name: string | null }> {
  const p = await tx.selectFrom("person").select(["full_name", "email", "email_verified_at", "phone"]).where("id", "=", me).forUpdate().executeTakeFirstOrThrow();
  const now = new Date();
  const run = (q: ReturnType<typeof sql>) => q.execute(tx);

  // ---- Leave every organization ----
  const pairs = await sql<{ church_id: string; other: string }>`
    select church_id, case when discipler_id = ${me} then disciple_id else discipler_id end as other
    from relationship where (discipler_id = ${me} or disciple_id = ${me}) and status in (${sql.join(CAPACITY_STATUSES)})`.execute(tx);
  const either = (eb: any) => eb.or([eb("discipler_id", "=", me), eb("disciple_id", "=", me)]);
  await tx.updateTable("relationship").set({ status: "declined", ended_at: now }).where(either).where("status", "=", "requested").execute();
  await tx.updateTable("relationship").set({ status: "ended", ended_at: now, end_reason: "account_deleted" }).where(either).where("status", "in", CAPACITY_STATUSES).execute();
  for (const r of pairs.rows) await notify(tx, r.church_id, [r.other], "relationship.ended", { otherName: "a former member" });
  await run(sql`update discipler_status set status = case when status in ('approved', 'requested', 'suspended') then 'revoked' else status end, note = null where person_id = ${me}`);

  // Places in classes go to the next people waiting.
  const places = await sql<{ intake_id: string }>`delete from course_enrolment where person_id = ${me} returning case when status = 'enrolled' then intake_id end as intake_id`.execute(tx);
  for (const i of new Set(places.rows.map((x) => x.intake_id).filter(Boolean))) await promoteWaiting(tx, i);
  await run(sql`delete from event_member m using event e where e.id = m.event_id and m.person_id = ${me} and e.ends_on >= current_date`);

  // ---- Copies of their name and contact details in other people's records ----
  // Before leaving, while it is still known which organizations they were in.
  await scrubCopies(tx, me, p);

  await run(sql`
    update membership set status = case status when 'approved' then 'left' when 'pending' then 'rejected' else status end,
      is_admin = false, department = null, called_title = null, called_name = null, line_favorites = null, decided_at = ${now}
    where person_id = ${me}`);
  await run(sql`delete from conversation_member where person_id = ${me}`);

  // ---- Growth: what is about them goes. What they wrote about people they discipled is those people's record. ----
  const asDisciple = sql`(select id from relationship where disciple_id = ${me})`;
  await run(sql`delete from assessment_cycle where relationship_id in ${asDisciple}`);
  await run(sql`update relationship set baseline_a_id = null, baseline_b_id = null where disciple_id = ${me}`);
  await run(sql`delete from assessment where subject_id = ${me}`);
  await run(sql`delete from growth_plan where relationship_id in ${asDisciple}`);
  await run(sql`delete from meeting where relationship_id in ${asDisciple}`);
  await run(sql`delete from reflection where author_id = ${me}`);
  await run(sql`delete from growth_update where from_id = ${me} or to_id = ${me}`);
  await run(sql`delete from growth_item where person_id = ${me}`);

  // ---- Journal, files and shared work ----
  await run(sql`delete from collab_item where owner_id = ${me}`);
  await run(sql`update collab_task set assignee_id = null, accepted = 'none' where assignee_id = ${me}`);
  // A file they gave to an event, or to someone else's project, board or entry, stays there.
  const files = await sql<{ storage_key: string }>`
    delete from journal_file f where f.person_id = ${me}
      and not exists (select 1 from event_material x where x.file_id = f.id)
      and not exists (select 1 from event_material_version x where x.file_id = f.id)
      and not exists (select 1 from project_file x where x.file_id = f.id)
      and not exists (select 1 from board_card x where x.photo_id = f.id)
      and not exists (select 1 from journal_material x join journal_entry j on j.id = x.entry_id where x.file_id = f.id and j.person_id <> ${me})
    returning f.storage_key`.execute(tx);

  // ---- Everything that is only theirs ----
  for (const [table, column] of ONLY_THEIRS) await run(sql`delete from ${sql.table(table)} where ${sql.ref(column)} = ${me}`);
  await run(sql`delete from person_block where blocker_id = ${me} or blocked_id = ${me}`);
  await run(sql`delete from member_invite where email = ${p.email}`);
  await run(sql`delete from otp_challenge where person_id = ${me} or phone = ${p.phone} or email = ${p.email}`);
  await run(sql`update sales_lead_note set phone = null where author_id = ${me}`);
  // Community posts stay as "removed author" ones do.
  for (const table of ["community_answer", "community_chat", "community_idea", "community_idea_comment", "community_question"]) await run(sql`update ${sql.table(table)} set author_id = null where author_id = ${me}`);

  // ---- The person ----
  await tx
    .updateTable("person")
    .set({
      deleted_at: now, updated_at: now, full_name: DELETED_NAME, phone: null, email: null, email_verified_at: null, notify_email: false, google_sub: null, staff_role_id: null,
      birth_month: null, birth_day: null, birthday_visible: false, wedding_on: null, preferred_name: null, title: null, activity_seen_at: null,
      chat_prefs: "{}", journal_week_goal: 0, verse_named: false, verse_name: null, verse_topics: [],
    })
    .where("id", "=", me)
    .execute();
  await tx.deleteFrom("account_deletion").where("person_id", "=", me).execute();
  await audit(tx, { churchId: null, actorId: me, action: "account.deleted", targetType: "person", targetId: me });

  // Last, before this is saved: if storage is down, nothing is saved and it is tried again.
  const storage = getStorage();
  if (storage) for (const f of files.rows) await storage.remove(f.storage_key);
  return { email: p.email_verified_at ? p.email : null, name: p.full_name };
}

/** Tables where a person's rows are theirs alone (parts of a row's children go with it). */
const ONLY_THEIRS: [table: string, column: string][] = [
  ["journal_entry", "person_id"],
  ["journal_folder", "person_id"],
  ["journal_lookback", "person_id"],
  ["material_note", "person_id"],
  ["collab_access", "person_id"],
  ["collab_left", "person_id"],
  ["note_presence", "person_id"],
  ["lesson_progress", "person_id"],
  ["lesson_submission", "person_id"],
  ["quiz_attempt", "person_id"],
  ["certificate", "person_id"],
  ["church_instructor", "person_id"],
  ["celebration_greeting", "person_id"],
  ["leader_brief", "person_id"],
  ["message_reaction", "person_id"],
  ["message_saved", "person_id"],
  ["scheduled_message", "person_id"],
  ["space_answer", "person_id"],
  ["space_meeting_person", "person_id"],
  ["space_meeting_reminder", "person_id"],
  ["call_breakout", "person_id"],
  ["space_request", "person_id"],
  ["support_thread", "person_id"],
  ["community_hidden", "person_id"],
  ["community_idea_vote", "person_id"],
  ["community_member", "person_id"],
  ["announcement_seen", "person_id"],
  ["notification", "person_id"],
  ["push_outbox", "person_id"],
  ["push_subscription", "person_id"],
  ["session", "person_id"],
  ["two_factor", "person_id"],
  ["person_avatar", "person_id"],
  ["person_presence", "person_id"],
];

/**
 * Names are also written into other records when they happen: "Ada joined",
 * a mention, a line in someone's Activity. Whole names only, and only in the
 * organizations this person was in.
 */
async function scrubCopies(tx: Tx, me: string, p: { full_name: string | null; email: string | null; phone: string | null }): Promise<void> {
  const churches = (await tx.selectFrom("membership").select("church_id").distinct().where("person_id", "=", me).execute()).map((m) => m.church_id);
  const name = p.full_name?.trim();
  /** The value inside JSON text. Longer strings that only contain it are left alone. */
  const json = (v: string) => sql`to_jsonb(${v}::text)::text`;
  if (name && churches.length) {
    const here = sql`church_id = any(${churches}::uuid[])`;
    const whole = `(?<!\\w)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`;
    await sql`update message set body = left(regexp_replace(body, ${whole}, ${DELETED_NAME}, 'g'), 4000) where ${here} and kind = 'system' and position(${name}::text in body) > 0`.execute(tx);
    await sql`update message set body = left(replace(body, ${"@" + name}, ${"@" + DELETED_NAME}), 4000) where ${here} and body is not null and data->'mentions' @> ${JSON.stringify([{ id: me }])}::jsonb`.execute(tx);
    await sql`update message set data = replace(data::text, ${json(name)}, ${json(DELETED_NAME)})::jsonb where ${here} and position(${json(name)} in data::text) > 0`.execute(tx);
    await sql`update notification set data = replace(data::text, ${json(name)}, ${json(DELETED_NAME)})::jsonb where (${here} or data->>'personId' = ${me}) and position(${json(name)} in data::text) > 0`.execute(tx);
  }
  for (const v of [p.email, p.phone]) {
    if (!v) continue;
    await sql`update notification set data = replace(data::text, ${json(v)}, 'null')::jsonb where position(${json(v)} in data::text) > 0`.execute(tx);
  }
  if (p.email) {
    await sql`update church set contact_email = null where lower(contact_email) = lower(${p.email}) and id = any(${churches}::uuid[])`.execute(tx);
    await sql`update church_billing set billing_email = null where lower(billing_email) = lower(${p.email}) and church_id = any(${churches}::uuid[])`.execute(tx);
  }
}

/** Sent straight away: the address is no longer stored anywhere. */
async function sayGoodbye(email: string, name: string | null): Promise<void> {
  try {
    await getEmailSender().send({
      to: email,
      toName: name,
      ...renderEmail({
        subject: "Your DaveUp account has been deleted",
        title: "Your account has been deleted",
        lines: [
          `Hi ${name?.trim().split(/\s+/)[0] || "there"},`,
          "Your DaveUp account and personal data have been deleted, as you asked. Records we must keep by law, such as payments, no longer carry your name.",
          "This is the last email we will send you. You are welcome back at any time with a new account.",
        ],
        footer: `You get this email because you asked for your account at ${config.appUrl} to be deleted.`,
      }),
    });
  } catch (err) {
    console.error("[account] could not send the last email:", err instanceof Error ? err.message : err);
  }
}
