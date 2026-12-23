// Two-factor sign-in: setting it up, the second step of signing in, and
// organizations requiring it of their administrators. What it unlocks is
// decided in lib/context.ts.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { AdminTwoFactorSchema, RECOVERY_CODES, TwoFactorCodeSchema, type AdminTwoFactorDto, type RecoveryCodesDto, type SignedInDto, type TwoFactorDto, type TwoFactorSetupDto } from "@daveup/shared";
import { config } from "../config";
import { ownerDb, type Tx } from "../db/pool";
import { audit } from "../lib/audit";
import { hasTwoFactor, requireAdmin, requireAuth, setSessionCookie, staffAccess } from "../lib/context";
import { hmac, newJoinCode, newSessionToken } from "../lib/crypto";
import { AppError, badRequest, conflict, parse, tooMany, unauthorized } from "../lib/errors";
import { notify } from "../lib/notify";
import { matchStep, newSecret, base32, open, otpauthUri, seal } from "../lib/totp";

/** Wrong codes allowed in a window, across every device. */
const MAX_WRONG = 10;
const WINDOW_MS = 15 * 60_000;

const recoveryHash = (personId: string, code: string) => hmac(`recovery:${personId}:${code}`);
/** Shown as ABCDE-23456. */
const spaced = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;

async function newRecoveryCodes(tx: Tx, personId: string): Promise<string[]> {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODES) codes.add(newJoinCode(10));
  await tx.deleteFrom("two_factor_recovery").where("person_id", "=", personId).execute();
  await tx.insertInto("two_factor_recovery").values([...codes].map((c) => ({ person_id: personId, code_hash: recoveryHash(personId, c) }))).execute();
  return [...codes].map(spaced);
}

/**
 * Check a code and run `then` with it, all in one transaction. A wrong code is
 * counted (and saved), so guesses run out. Recovery codes are too long to
 * guess and still work after that, so nobody can lock someone out for good.
 */
async function withCode<T>(personId: string, code: string, on: boolean, then: (tx: Tx) => Promise<T>): Promise<T> {
  const r = await ownerDb.transaction().execute(async (tx): Promise<{ done: T } | { error: AppError }> => {
    const t = await tx.selectFrom("two_factor").selectAll().where("person_id", "=", personId).forUpdate().executeTakeFirst();
    if (!t || !!t.enabled_at !== on) return { error: on ? conflict("NOT_ON", "Two-factor sign-in is not on") : badRequest("SETUP_FIRST", "Start again: scan the code with your app first") };
    if (code.length > 6) {
      const used = on && (await tx.updateTable("two_factor_recovery").set({ used_at: new Date() }).where("person_id", "=", personId).where("code_hash", "=", recoveryHash(personId, code)).where("used_at", "is", null).returning("code_hash").executeTakeFirst());
      if (!used) return { error: badRequest("CODE_WRONG", "That recovery code is not right, or was used before.") };
      const left = await recoveryLeft(tx, personId);
      await notify(tx, null, [personId], "account.recovery_used", { left });
      return { done: await then(tx) };
    }
    const fresh = !t.failed_from || t.failed_from.getTime() < Date.now() - WINDOW_MS;
    const failed = fresh ? 0 : t.failed;
    if (failed >= MAX_WRONG) return { error: tooMany("Too many wrong codes. Wait 15 minutes, or use a recovery code.") };
    const step = matchStep(open(t.secret, personId), code);
    if (step === null || step <= Number(t.last_step)) {
      await tx.updateTable("two_factor").set({ failed: failed + 1, ...(fresh ? { failed_from: new Date() } : {}) }).where("person_id", "=", personId).execute();
      if (failed + 1 === MAX_WRONG && on) await notify(tx, null, [personId], "account.two_factor_guessed", {});
      return { error: badRequest("CODE_WRONG", step === null ? "That code is not right. Check the time on your phone, and try the next code." : "That code was already used. Wait for the next one.") };
    }
    await tx.updateTable("two_factor").set({ last_step: String(step), failed: 0, failed_from: null }).where("person_id", "=", personId).execute();
    return { done: await then(tx) };
  });
  if ("error" in r) throw r.error;
  return r.done;
}

async function recoveryLeft(db: Tx | typeof ownerDb, personId: string): Promise<number> {
  const r = await db.selectFrom("two_factor_recovery").select((e) => e.fn.countAll<string>().as("n")).where("person_id", "=", personId).where("used_at", "is", null).executeTakeFirstOrThrow();
  return Number(r.n);
}

/** Who requires it of this person. */
async function requiredBy(personId: string): Promise<string[]> {
  const orgs = await ownerDb
    .selectFrom("membership as m")
    .innerJoin("church as c", "c.id", "m.church_id")
    .select("c.name")
    .where("m.person_id", "=", personId)
    .where("m.status", "=", "approved")
    .where("m.is_admin", "=", true)
    .where("c.admin_two_factor", "=", true)
    .orderBy("c.name")
    .execute();
  const staff = config.staffTwoFactor && (await staffAccess(personId));
  return [...(staff ? ["DaveUp"] : []), ...orgs.map((o) => o.name)];
}

async function state(personId: string): Promise<TwoFactorDto> {
  const t = await ownerDb.selectFrom("two_factor").select("enabled_at").where("person_id", "=", personId).executeTakeFirst();
  return { enabledAt: t?.enabled_at?.toISOString() ?? null, recoveryLeft: t?.enabled_at ? await recoveryLeft(ownerDb, personId) : 0, requiredBy: await requiredBy(personId) };
}

/** Sign a person out, everywhere or everywhere but here. */
export async function signOutDevices(tx: Tx, personId: string, except: string | null = null): Promise<void> {
  let sessions = tx.updateTable("session").set({ revoked_at: new Date() }).where("person_id", "=", personId).where("revoked_at", "is", null);
  let pushes = tx.deleteFrom("push_subscription").where("person_id", "=", personId);
  if (except) {
    sessions = sessions.where("id", "!=", except);
    pushes = pushes.where("session_id", "!=", except);
  }
  await sessions.execute();
  await pushes.execute();
}

export async function twoFactorRoutes(app: FastifyInstance) {
  // ---- The second step of signing in ----

  app.post("/auth/two-factor", async (req, reply): Promise<SignedInDto> => {
    const p = req.halfAuth;
    if (!p) throw unauthorized("Your sign-in ran out of time. Start again.");
    const { code } = parse(TwoFactorCodeSchema, req.body);
    // A new token: the one from the first step never becomes a full sign-in.
    const token = newSessionToken();
    const person = await withCode(p.personId, code, true, async (tx) => {
      const spent = await tx.updateTable("session").set({ revoked_at: new Date() }).where("id", "=", p.sessionId).where("revoked_at", "is", null).returning("id").executeTakeFirst();
      if (!spent) throw unauthorized("Your sign-in ran out of time. Start again.");
      await tx.insertInto("session").values({ person_id: p.personId, token_hash: hmac(token), expires_at: new Date(Date.now() + config.sessionDays * 86_400_000) }).execute();
      return tx.selectFrom("person").select("full_name").where("id", "=", p.personId).executeTakeFirstOrThrow();
    });
    setSessionCookie(reply, token);
    return { personId: p.personId, isNew: false, needsProfile: !person.full_name, token, twoFactor: false };
  });

  // ---- My settings ----

  app.get("/me/two-factor", async (req): Promise<TwoFactorDto> => state(requireAuth(req).personId));

  /** A new key for the app to scan. Nothing changes until a code from it is entered. */
  app.post("/me/two-factor/setup", async (req): Promise<TwoFactorSetupDto> => {
    const { personId } = requireAuth(req);
    const secret = newSecret();
    const saved = await sql`
      insert into two_factor (person_id, secret) values (${personId}, ${seal(secret, personId)})
      on conflict (person_id) do update set secret = excluded.secret, last_step = 0 where two_factor.enabled_at is null
      returning person_id`.execute(ownerDb);
    if (!saved.rows.length) throw conflict("ALREADY_ON", "Two-factor sign-in is already on");
    const p = await ownerDb.selectFrom("person").select(["email", "phone", "full_name"]).where("id", "=", personId).executeTakeFirstOrThrow();
    return { secret: base32(secret), uri: otpauthUri(secret, p.email ?? p.phone ?? p.full_name ?? "account") };
  });

  /** Turn it on. Other devices are signed out: they signed in without a second code. */
  app.post("/me/two-factor/enable", async (req): Promise<RecoveryCodesDto> => {
    const { personId, sessionId } = requireAuth(req);
    const { code } = parse(TwoFactorCodeSchema, req.body);
    const codes = await withCode(personId, code, false, async (tx) => {
      await tx.updateTable("two_factor").set({ enabled_at: new Date() }).where("person_id", "=", personId).execute();
      await signOutDevices(tx, personId, sessionId);
      await audit(tx, { churchId: null, actorId: personId, action: "account.two_factor_on", targetType: "person", targetId: personId });
      await notify(tx, null, [personId], "account.two_factor_on", {});
      return newRecoveryCodes(tx, personId);
    });
    return { codes };
  });

  /** New recovery codes. The old ones stop working. */
  app.post("/me/two-factor/recovery-codes", async (req): Promise<RecoveryCodesDto> => {
    const { personId } = requireAuth(req);
    const { code } = parse(TwoFactorCodeSchema, req.body);
    const codes = await withCode(personId, code, true, async (tx) => {
      await audit(tx, { churchId: null, actorId: personId, action: "account.recovery_codes_changed", targetType: "person", targetId: personId });
      return newRecoveryCodes(tx, personId);
    });
    return { codes };
  });

  app.post("/me/two-factor/disable", async (req): Promise<TwoFactorDto> => {
    const { personId } = requireAuth(req);
    const { code } = parse(TwoFactorCodeSchema, req.body);
    const by = await requiredBy(personId);
    if (by.length) throw conflict("TWO_FACTOR_REQUIRED", `${by.join(" and ")} requires two-factor sign-in, so it has to stay on.`);
    await withCode(personId, code, true, async (tx) => {
      await tx.deleteFrom("two_factor").where("person_id", "=", personId).execute();
      await audit(tx, { churchId: null, actorId: personId, action: "account.two_factor_off", targetType: "person", targetId: personId });
      await notify(tx, null, [personId], "account.two_factor_off", { byStaff: false });
    });
    return state(personId);
  });

  // ---- The organization's administrators ----

  const adminState = async (churchId: string): Promise<AdminTwoFactorDto> => {
    const c = await ownerDb.selectFrom("church").select("admin_two_factor").where("id", "=", churchId).executeTakeFirstOrThrow();
    const rows = await ownerDb
      .selectFrom("membership as m")
      .innerJoin("person as p", "p.id", "m.person_id")
      .leftJoin("two_factor as t", (j) => j.onRef("t.person_id", "=", "p.id").on("t.enabled_at", "is not", null))
      .select(["p.id", "p.full_name", "t.enabled_at"])
      .where("m.church_id", "=", churchId)
      .where("m.status", "=", "approved")
      .where("m.is_admin", "=", true)
      .orderBy("p.full_name")
      .execute();
    return { required: c.admin_two_factor, admins: rows.map((r) => ({ personId: r.id, fullName: r.full_name ?? "Member", on: !!r.enabled_at })) };
  };

  app.get("/admin/two-factor", async (req): Promise<AdminTwoFactorDto> => adminState((await requireAdmin(req)).membership.churchId));

  /** Require it of every administrator, or stop. Whoever turns it on must have it on: they would lock themselves out. */
  app.put("/admin/two-factor", async (req): Promise<AdminTwoFactorDto> => {
    const ctx = await requireAdmin(req);
    const { required } = parse(AdminTwoFactorSchema, req.body);
    const churchId = ctx.membership.churchId;
    if (required && !(await hasTwoFactor(ctx.personId))) throw conflict("SET_UP_FIRST", "Turn on two-factor sign-in for your own account first.");
    const before = await adminState(churchId);
    if (before.required !== required) {
      await ownerDb.transaction().execute(async (tx) => {
        const c = await tx.updateTable("church").set({ admin_two_factor: required }).where("id", "=", churchId).returning("name").executeTakeFirstOrThrow();
        await audit(tx, { churchId, actorId: ctx.personId, action: required ? "church.two_factor_required" : "church.two_factor_optional", targetType: "church", targetId: churchId });
        if (required) await notify(tx, churchId, before.admins.filter((a) => !a.on).map((a) => a.personId), "account.two_factor_needed", { churchName: c.name });
      });
    }
    return adminState(churchId);
  });
}
