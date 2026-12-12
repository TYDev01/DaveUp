// Test people for one organization in a development database.
//
//   npx tsx scripts/test-people.ts add [--org "Tee Flow"] [--owner you@example.com]
//   npx tsx scripts/test-people.ts assess [--org "Tee Flow"]
//   npx tsx scripts/test-people.ts remove [--org "Tee Flow"] [--dry-run]
//
// `add` puts the organization on the unlimited Network plan, makes the owner
// an approved discipler, and adds a three-generation line around them with a
// discipler above, members waiting for approval, a cell and a few chats. The
// people's emails are on the reserved .example domain and never verified, so
// nothing is ever emailed to them. `remove` deletes every test person and
// everything that points at them, and puts the plan back as it was. `assess`
// completes the baseline assessments of every active relationship with a test
// disciple (run by `add` too), so their scores show.
//
// The chats are written through the running API (so they look real), which
// must be up on API_URL (default http://localhost:4000). Refused in production.
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { AREAS, CYCLE_OPENS_DAYS_BEFORE, MAX_ITEM_SCORE, cycleCheckRound, cycleDueOn, cycleKind, isoDay, itemsFor, scoreDomains } from "@daveup/shared";
import { config } from "../src/config";
import { closeDbs, ownerDb } from "../src/db/pool";
import { hmac, newSessionToken } from "../src/lib/crypto";

const DOMAIN = "test.daveup.example";
const STATE = join(dirname(fileURLToPath(import.meta.url)), ".test-people-state.json");
const API = process.env.API_URL ?? "http://localhost:4000";

interface State {
  churchId: string;
  plan: string;
  seats: number;
  memberPacks: number;
  ownerId: string;
  ownerHadDisciplerStatus: boolean;
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
};

// Who is who. `by` is their discipler; `status` the relationship with them.
type Rel = "active" | "accepted_baseline_pending" | "requested";
const PEOPLE: { name: string; by?: string; status?: Rel; discipler?: boolean; membership?: "approved" | "pending" }[] = [
  { name: "Grace Adeyemi", discipler: true }, // the owner's own discipler
  { name: "Samuel Okon", by: "OWNER", status: "active", discipler: true },
  { name: "Priya Nair", by: "OWNER", status: "active", discipler: true },
  { name: "Lucia Mendes", by: "OWNER", status: "active" },
  { name: "Tomas Silva", by: "OWNER", status: "active" },
  { name: "Kwame Mensah", by: "OWNER", status: "active" },
  { name: "Chloe Park", by: "OWNER", status: "accepted_baseline_pending" },
  { name: "Ethan Cole", by: "OWNER", status: "requested" }, // asked the owner to disciple him
  { name: "Ruth Bello", by: "Priya Nair", status: "active", discipler: true },
  { name: "Ines Duarte", by: "Priya Nair", status: "active" },
  { name: "Oliver King", by: "Priya Nair", status: "active" },
  { name: "Aisha Bello", by: "Samuel Okon", status: "active" },
  { name: "Daniel Etim", by: "Ruth Bello", status: "active" },
  { name: "Joy Udoh" }, // a member who is not in a line yet
  { name: "Hannah Lee", membership: "pending" }, // waiting for an administrator
  { name: "Femi Bassey", membership: "pending" },
];

const emailOf = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@${DOMAIN}`;

async function api(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = (await r.json().catch(() => null)) as any;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j)}`);
  return j;
}

async function findChurch() {
  const name = arg("--org") ?? "Tee Flow";
  const c = await ownerDb.selectFrom("church").select(["id", "name", "plan", "seats", "member_packs", "created_by"]).where("name", "=", name).executeTakeFirst();
  if (!c) throw new Error(`No organization called "${name}". Pass --org "Name".`);
  return c;
}

async function add() {
  if (existsSync(STATE)) throw new Error(`Test people are already added (${STATE}). Run "remove" first.`);
  const church = await findChurch();
  const ownerEmail = arg("--owner");
  const owner = ownerEmail
    ? await ownerDb.selectFrom("person").select(["id", "full_name", "notify_email"]).where(sql<string>`lower(email)`, "=", ownerEmail.toLowerCase()).executeTakeFirstOrThrow()
    : await ownerDb.selectFrom("person").select(["id", "full_name", "notify_email"]).where("id", "=", church.created_by).executeTakeFirstOrThrow();
  const hadStatus = !!(await ownerDb.selectFrom("discipler_status").select("person_id").where("church_id", "=", church.id).where("person_id", "=", owner.id).executeTakeFirst());

  const state: State = { churchId: church.id, plan: church.plan, seats: church.seats, memberPacks: church.member_packs, ownerId: owner.id, ownerHadDisciplerStatus: hadStatus };
  writeFileSync(STATE, JSON.stringify(state, null, 2));

  const ids: Record<string, string> = { OWNER: owner.id };
  const tokens: Record<string, string> = {};
  const started = new Date();
  // Chats below would email the owner "added to a cell": hold their non-essential emails while seeding.
  await ownerDb.updateTable("person").set({ notify_email: false }).where("id", "=", owner.id).execute();
  try {
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("church").set({ plan: "network", seats: 0, member_packs: 0 }).where("id", "=", church.id).execute();
      if (!hadStatus) await tx.insertInto("discipler_status").values({ church_id: church.id, person_id: owner.id, status: "approved" } as any).execute();
      for (const p of PEOPLE) {
        const row = await tx
          .insertInto("person")
          .values({ full_name: p.name, email: emailOf(p.name), terms_accepted_at: new Date() } as any)
          .returning("id")
          .executeTakeFirstOrThrow();
        ids[p.name] = row.id;
        await tx.insertInto("membership").values({ church_id: church.id, person_id: row.id, status: p.membership ?? "approved", participation: "both", is_admin: false } as any).execute();
        if (p.discipler) await tx.insertInto("discipler_status").values({ church_id: church.id, person_id: row.id, status: "approved" } as any).execute();
      }
      const link = (discipler: string, disciple: string, status: Rel) =>
        tx
          .insertInto("relationship")
          .values({
            church_id: church.id,
            discipler_id: discipler,
            disciple_id: disciple,
            status,
            initiated_by: status === "requested" ? "disciple" : "discipler",
            accepted_at: status === "requested" ? null : new Date(),
            activated_at: status === "active" ? new Date() : null,
          } as any)
          .execute();
      await link(ids["Grace Adeyemi"]!, owner.id, "active");
      for (const p of PEOPLE) if (p.by && p.status) await link(ids[p.by]!, ids[p.name]!, p.status);
      // Sessions for the people who write in the chats; removed again below.
      for (const n of ["Grace Adeyemi", "Samuel Okon", "Priya Nair", "Lucia Mendes", "Chloe Park"]) {
        tokens[n] = newSessionToken();
        await tx.insertInto("session").values({ person_id: ids[n]!, token_hash: hmac(tokens[n]!), expires_at: new Date(Date.now() + 3_600_000), active_church_id: church.id } as any).execute();
      }
      // Grace runs the cell, so she needs to be an administrator while it is made.
      await tx.updateTable("membership").set({ is_admin: true }).where("church_id", "=", church.id).where("person_id", "=", ids["Grace Adeyemi"]!).execute();
    });

    try {
      const say = (who: string, conv: string, body: string) => api(tokens[who]!, "POST", `/conversations/${conv}/messages`, { body, clientId: crypto.randomUUID() });
      const cell = await api(tokens["Grace Adeyemi"]!, "POST", "/cells", {
        name: "Tee Flow Youth",
        description: "Thursday evenings, 7pm",
        leaderIds: [owner.id, ids["Grace Adeyemi"]],
        memberIds: ["Samuel Okon", "Priya Nair", "Lucia Mendes", "Tomas Silva", "Chloe Park", "Kwame Mensah"].map((n) => ids[n]),
      });
      await say("Grace Adeyemi", cell.id, "Welcome to the Tee Flow Youth cell! We meet Thursdays at 7.");
      await say("Priya Nair", cell.id, "I'll bring the study notes for Romans 8.");
      await say("Samuel Okon", cell.id, "Can someone share the verse list from last week?");
      await say("Chloe Park", cell.id, "Running 10 minutes late tonight 🙏");
      const dm = async (who: string) => (await api(tokens[who]!, "POST", "/conversations/direct", { personId: owner.id })).id as string;
      const grace = await dm("Grace Adeyemi");
      await say("Grace Adeyemi", grace, "Proud of how your line is growing. Coffee next week?");
      const sam = await dm("Samuel Okon");
      await say("Samuel Okon", sam, "Finished this week's reading plan.");
      await say("Samuel Okon", sam, "Romans 8:28 carried me through a rough week. Can we meet Saturday instead?");
      const priya = await dm("Priya Nair");
      await say("Priya Nair", priya, "Ruth asked about baptism. Could you help me answer her?");
      const lucia = await dm("Lucia Mendes");
      await say("Lucia Mendes", lucia, "Thanks for praying with me yesterday.");
    } catch (e) {
      console.warn(`People and the line were added, but the chats were not (is the API running on ${API}?):`, e instanceof Error ? e.message : e);
    }
  } finally {
    await ownerDb.updateTable("membership").set({ is_admin: false }).where("church_id", "=", church.id).where("person_id", "in", Object.values(ids).filter((x) => x !== owner.id)).execute();
    await ownerDb.deleteFrom("session").where("person_id", "in", Object.values(ids).filter((x) => x !== owner.id)).execute();
    await ownerDb.updateTable("notification").set({ status: "skipped" }).where("person_id", "=", owner.id).where("status", "=", "pending").where("created_at", ">=", started).execute();
    await ownerDb.updateTable("person").set({ notify_email: owner.notify_email }).where("id", "=", owner.id).execute();
  }

  await assess();
  console.log(`Added ${PEOPLE.length} test people to ${church.name} (now on the Network plan).`);
  console.log(`${owner.full_name ?? "The owner"} is an approved discipler with 7 people in their line (one waiting for a reply, one baseline pending),`);
  console.log("discipled by Grace Adeyemi, three generations deep, with 2 members waiting for approval, a cell and 4 chats.");
  console.log('Remove them with: npx tsx scripts/test-people.ts remove');
}

/** A repeatable 0..1 sequence per name, so each person scores the same on every run. */
function seeded(key: string) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * Completed baselines for every active relationship with a test disciple: the
 * disciple's own Test B and their discipler's Test A, written straight to the
 * database (nobody is notified). The scores then show on Home and in the
 * relationship. Each person has their own level, stronger in some areas than
 * others, and disciplers see their disciples a little differently. Relationships
 * that already have a baseline are left alone.
 */
async function assess() {
  const state: State | null = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
  const churchId = state?.churchId ?? (await findChurch()).id;
  const rels = await ownerDb
    .selectFrom("relationship as r")
    .innerJoin("person as d", "d.id", "r.disciple_id")
    .innerJoin("person as m", "m.id", "r.discipler_id")
    .select(["r.id", "r.discipler_id", "r.disciple_id", "d.full_name as disciple", "m.full_name as discipler"])
    .where("r.church_id", "=", churchId)
    .where("r.status", "=", "active")
    .where("r.baseline_a_id", "is", null)
    .where("d.email", "like", `%@${DOMAIN}`)
    .execute();

  const DAY = 86_400_000;
  for (const r of rels) {
    const rnd = seeded(r.disciple ?? r.disciple_id);
    const level = 0.4 + rnd() * 0.45; // 40-85% overall
    const tilt = (rnd() - 0.5) * 0.3; // stronger in Faith or in Impact
    const areaShift = new Map(AREAS.map((a) => [a.number, (rnd() - 0.5) * 0.35]));
    const view = (rnd() - 0.6) * 0.25; // the discipler's view: usually a little lower
    const answers = (version: "A" | "B", bias: number) =>
      itemsFor(version).map((q) => {
        if (rnd() < 0.04) return { item_id: q.id, value: null, no_occasion: true };
        const share = level + bias + (q.domain === "priest" ? tilt : -tilt) / 2 + (areaShift.get(q.area) ?? 0) + (rnd() - 0.5) * 0.4;
        return { item_id: q.id, value: Math.max(0, Math.min(MAX_ITEM_SCORE, Math.round(share * MAX_ITEM_SCORE))), no_occasion: false };
      });

    await ownerDb.transaction().execute(async (tx) => {
      const write = async (version: "A" | "B", respondent: string, bias: number, daysAgo: number) => {
        const a = await tx
          .insertInto("assessment")
          .values({
            church_id: churchId,
            version,
            respondent_id: respondent,
            subject_id: r.disciple_id,
            relationship_id: version === "A" ? r.id : null,
            status: "submitted",
            kind: "full",
            started_at: new Date(Date.now() - (daysAgo + 1) * DAY),
            submitted_at: new Date(Date.now() - daysAgo * DAY),
          } as any)
          .returning("id")
          .executeTakeFirstOrThrow();
        const now = new Date();
        await tx
          .insertInto("assessment_answer")
          .values(answers(version, bias).map((x) => ({ ...x, assessment_id: a.id, church_id: churchId, evidence: null, updated_at: now })))
          .execute();
        return a.id;
      };
      const b = await write("B", r.disciple_id, 0, 3);
      const a = await write("A", r.discipler_id, view, 2);
      await tx.updateTable("relationship").set({ baseline_a_id: a, baseline_b_id: b }).where("id", "=", r.id).execute();
    });
    console.log(`  ${r.disciple}: baseline with ${r.discipler}`);
  }
  console.log(rels.length ? `Completed ${rels.length} baselines.` : "Every active relationship already has a baseline.");
  await checkIns(churchId);
}

/**
 * A completed first monthly check-in for every relationship with a test
 * disciple that has a baseline but no check-in yet, so growth (+8, -2) shows.
 * The relationship is moved back in time to make room for it: active since
 * about five weeks ago (when the baseline was done), check-in finished a few
 * days ago, and the next one opening in about two and a half weeks. Most
 * people grow by a few points; now and then someone slips a little.
 */
async function checkIns(churchId: string) {
  const DAY = 86_400_000;
  const rels = await ownerDb
    .selectFrom("relationship as r")
    .innerJoin("person as d", "d.id", "r.disciple_id")
    .select(["r.id", "r.discipler_id", "r.disciple_id", "r.baseline_a_id", "r.baseline_b_id", "d.full_name as disciple"])
    .where("r.church_id", "=", churchId)
    .where("r.status", "=", "active")
    .where("r.baseline_a_id", "is not", null)
    .where("r.baseline_b_id", "is not", null)
    .where("d.email", "like", `%@${DOMAIN}`)
    .where(({ not, exists, selectFrom }) => not(exists(selectFrom("assessment_cycle as c").select("c.id").whereRef("c.relationship_id", "=", "r.id"))))
    .execute();

  const activated = new Date(Date.now() - 36 * DAY);
  const number = 1;
  const set = { kind: cycleKind(number), itemIndex: null, round: cycleCheckRound(number) };
  const shares = async (assessmentId: string, version: "A" | "B") => {
    const rows = await ownerDb.selectFrom("assessment_answer").select(["item_id", "value", "no_occasion"]).where("assessment_id", "=", assessmentId).execute();
    const d = scoreDomains(version, rows.map((r) => ({ itemId: r.item_id, value: r.value, noOccasion: r.no_occasion })));
    return { priest: (d.priest.percent ?? 50) / 100, king: (d.king.percent ?? 50) / 100 };
  };

  for (const r of rels) {
    const rnd = seeded(`${r.disciple ?? r.disciple_id}:check-in`);
    const growth = () => (rnd() < 0.15 ? -0.02 - rnd() * 0.04 : 0.03 + rnd() * 0.11);
    const g = { priest: growth(), king: growth() };
    const base = { A: await shares(r.baseline_a_id!, "A"), B: await shares(r.baseline_b_id!, "B") };
    const answers = (version: "A" | "B") =>
      itemsFor(version, set).map((q) => {
        const share = base[version][q.domain] + g[q.domain] + (rnd() - 0.5) * 0.15;
        return { item_id: q.id, value: Math.max(0, Math.min(MAX_ITEM_SCORE, Math.round(share * MAX_ITEM_SCORE))), no_occasion: false };
      });

    await ownerDb.transaction().execute(async (tx) => {
      // Make room: the baseline was done when the relationship began, five weeks ago.
      await tx.updateTable("relationship").set({ accepted_at: new Date(activated.getTime() - 2 * DAY), activated_at: activated }).where("id", "=", r.id).execute();
      await tx.updateTable("assessment").set({ started_at: new Date(activated.getTime() - 2 * DAY), submitted_at: new Date(activated.getTime() - DAY) }).where("id", "=", r.baseline_b_id!).execute();
      await tx.updateTable("assessment").set({ started_at: new Date(activated.getTime() - DAY), submitted_at: activated }).where("id", "=", r.baseline_a_id!).execute();

      const dueOn = cycleDueOn(activated, number);
      const done = new Date(Date.now() - 3 * DAY);
      const cycle = await tx
        .insertInto("assessment_cycle")
        .values({ church_id: churchId, relationship_id: r.id, number, kind: set.kind, item_index: null, check_round: set.round, due_on: isoDay(dueOn), created_at: new Date(dueOn.getTime() - CYCLE_OPENS_DAYS_BEFORE * DAY), completed_at: done } as any)
        .returning("id")
        .executeTakeFirstOrThrow();
      const write = async (version: "A" | "B", respondent: string, hoursBefore: number) => {
        const at = new Date(done.getTime() - hoursBefore * 3_600_000);
        const a = await tx
          .insertInto("assessment")
          .values({ church_id: churchId, version, respondent_id: respondent, subject_id: r.disciple_id, relationship_id: r.id, status: "submitted", kind: set.kind, item_index: null, check_round: set.round, cycle_id: cycle.id, started_at: new Date(at.getTime() - 900_000), submitted_at: at } as any)
          .returning("id")
          .executeTakeFirstOrThrow();
        await tx.insertInto("assessment_answer").values(answers(version).map((x) => ({ ...x, assessment_id: a.id, church_id: churchId, evidence: null, updated_at: at }))).execute();
        return a.id;
      };
      const b = await write("B", r.disciple_id, 20);
      const a = await write("A", r.discipler_id, 0);
      await tx.updateTable("assessment_cycle").set({ test_a_id: a, test_b_id: b }).where("id", "=", cycle.id).execute();
    });
    console.log(`  ${r.disciple}: check-in done`);
  }
  console.log(rels.length ? `Completed ${rels.length} monthly check-ins.` : "Every relationship with a baseline already has a check-in.");
}

async function remove() {
  const state: State | null = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
  const people = await ownerDb.selectFrom("person").select("id").where("email", "like", `%@${DOMAIN}`).execute();
  const ids = people.map((p) => p.id);
  const counts: Record<string, number> = {};
  const dry = process.argv.includes("--dry-run");
  const ROLLBACK = new Error("dry run");
  await ownerDb.transaction().execute(async (tx) => {
    if (ids.length) {
      // Monthly check-ins point at the relationship, not at a person: clear them first.
      const rels = tx.selectFrom("relationship").select("id").where((eb) => eb.or([eb("discipler_id", "in", ids), eb("disciple_id", "in", ids)]));
      const cycles = tx.selectFrom("assessment_cycle").select("id").where("relationship_id", "in", rels);
      await tx.updateTable("assessment").set({ cycle_id: null }).where("cycle_id", "in", cycles).execute();
      const gone = await tx.deleteFrom("assessment_cycle").where("relationship_id", "in", rels).executeTakeFirst();
      if (gone.numDeletedRows) counts.assessment_cycle = Number(gone.numDeletedRows);
      // Relationships and their baselines point at each other: unhook the baselines, then
      // clear whatever else hangs off those relationships (plans, meetings...).
      const relIds = (await rels.execute()).map((r) => r.id);
      if (relIds.length) {
        await tx.updateTable("relationship").set({ baseline_a_id: null, baseline_b_id: null }).where("id", "in", relIds).execute();
        const { rows: relFks } = await sql<{ tbl: string; col: string }>`
          select cl.relname as tbl, a.attname as col
            from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_class rf on rf.oid = c.confrelid
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
           where c.contype = 'f' and rf.relname = 'relationship' and cl.relname <> 'relationship'`.execute(tx);
        for (let pass = 0; pass < 4; pass++)
          for (const f of relFks) {
            try {
              await sql`savepoint s`.execute(tx);
              const r = await sql`delete from ${sql.table(f.tbl)} where ${sql.ref(f.col)} = any(${relIds}::uuid[])`.execute(tx);
              await sql`release savepoint s`.execute(tx);
              const n = Number(r.numAffectedRows ?? 0);
              if (n) counts[f.tbl] = (counts[f.tbl] ?? 0) + n;
            } catch {
              await sql`rollback to savepoint s`.execute(tx);
            }
          }
      }
      // Everything that points at a test person (memberships, relationships, chats they started, messages...), found from the foreign keys.
      const { rows: fks } = await sql<{ tbl: string; col: string }>`
        select cl.relname as tbl, a.attname as col
          from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_class rf on rf.oid = c.confrelid
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
         where c.contype = 'f' and rf.relname = 'person' and cl.relname <> 'person'`.execute(tx);
      for (let pass = 0; pass < 4; pass++)
        for (const f of fks) {
          try {
            await sql`savepoint s`.execute(tx);
            const r = await sql`delete from ${sql.table(f.tbl)} where ${sql.ref(f.col)} = any(${ids}::uuid[])`.execute(tx);
            await sql`release savepoint s`.execute(tx);
            const n = Number(r.numAffectedRows ?? 0);
            if (n) counts[f.tbl] = (counts[f.tbl] ?? 0) + n;
          } catch {
            await sql`rollback to savepoint s`.execute(tx);
          }
        }
      await tx.deleteFrom("person").where("id", "in", ids).execute();
    }
    if (state) {
      await tx.updateTable("church").set({ plan: state.plan as any, seats: state.seats, member_packs: state.memberPacks }).where("id", "=", state.churchId).execute();
      if (!state.ownerHadDisciplerStatus) await tx.deleteFrom("discipler_status").where("church_id", "=", state.churchId).where("person_id", "=", state.ownerId).execute();
    }
    if (dry) throw ROLLBACK;
  }).catch((e) => {
    if (e !== ROLLBACK) throw e;
  });
  if (dry) {
    console.log(`Dry run: would remove ${ids.length} test people.`, JSON.stringify(counts), "Nothing was changed.");
    return;
  }
  if (state) unlinkSync(STATE);
  console.log(`Removed ${ids.length} test people.`, JSON.stringify(counts));
  console.log(state ? `Plan restored to ${state.plan}.` : "No saved plan to restore.");
}

async function main() {
  if (config.isProd) throw new Error("Refusing to touch a production database");
  const cmd = process.argv[2];
  if (cmd === "add") await add();
  else if (cmd === "assess") await assess();
  else if (cmd === "remove") await remove();
  else console.log('Usage: npx tsx scripts/test-people.ts add|assess|remove [--org "Tee Flow"] [--owner email]');
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closeDbs());
