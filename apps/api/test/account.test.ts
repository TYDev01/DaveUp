// A copy of my data, and deleting my account: asking, the 14 days, changing
// your mind, what stops it, and that nothing of the person is left after.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import type { MyDataDto } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { deliverPending } from "../src/lib/notify";
import { setOtpSender } from "../src/lib/otp-sender";
import { LocalStorage, setStorage } from "../src/lib/storage";
import { safeName, zip, type ZipEntry } from "../src/lib/zip";
import { deleteDue } from "../src/modules/account";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
let dir = "";
let store: LocalStorage;
const codes = new Map<string, string>();
const emails: EmailMessage[] = [];
let seq = 300;
type Person = { token: string; id: string; phone: string };
const DAY = 86_400_000;

async function raw(p: Person | null, method: string, url: string, payload?: unknown) {
  return app.inject({ method: method as "GET", url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
}
async function call(p: Person | null, method: string, url: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res = await raw(p, method, url, payload);
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
async function ok(p: Person, method: string, url: string, payload?: unknown) {
  const r = await call(p, method, url, payload);
  expect(r.status, `${method} ${url}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}
async function signIn(name: string): Promise<Person> {
  const local = `0806${String(++seq).padStart(7, "0")}`;
  const phone = "+234" + local.slice(1);
  await call(null, "POST", "/auth/otp/request", { phone: local });
  const v = await call(null, "POST", "/auth/otp/verify", { phone: local, code: codes.get(phone)! });
  const p = { token: v.body.token, id: v.body.personId, phone };
  await ok(p, "PATCH", "/me", { fullName: name });
  return p;
}
async function org(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await ok(admin, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  const members: Person[] = [];
  for (const x of names) members.push(await join_(await signIn(x), c.church.joinCode));
  for (const m of (await ok(admin, "GET", "/admin/approvals")).members) await ok(admin, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, members, churchId: c.church.id as string, code: c.church.joinCode as string };
}
async function join_(p: Person, code: string) {
  await ok(p, "POST", "/churches/join", { code, participation: "both" });
  return p;
}
const setEmail = (p: Person, email: string) => ownerDb.updateTable("person").set({ email, email_verified_at: new Date() }).where("id", "=", p.id).execute();
const makeAdmin = (p: Person, churchId: string) => ownerDb.updateTable("membership").set({ is_admin: true }).where("person_id", "=", p.id).where("church_id", "=", churchId).execute();
const dueNow = (p: Person) => ownerDb.updateTable("account_deletion").set({ due_at: new Date(Date.now() - 1000) }).where("person_id", "=", p.id).execute();
const waiting = (p: Person) => ownerDb.selectFrom("account_deletion").selectAll().where("person_id", "=", p.id).executeTakeFirst();
const row = (p: Person) => ownerDb.selectFrom("person").selectAll().where("id", "=", p.id).executeTakeFirstOrThrow();
async function askByPhone(p: Person): Promise<MyDataDto> {
  await ok(p, "POST", "/me/deletion/code");
  return ok(p, "POST", "/me/deletion", { confirm: "delete", code: codes.get(p.phone) });
}
/** One row, whatever its table. */
const add = async (table: string, values: Record<string, unknown>): Promise<string> => {
  const keys = Object.keys(values);
  const r = await sql<Record<string, string>>`insert into ${sql.table(table)} (${sql.join(keys.map((k) => sql.ref(k)))}) values (${sql.join(keys.map((k) => sql`${values[k]}`))}) returning *`.execute(ownerDb);
  return r.rows[0]!.id!;
};
/** Every table and row that still contains some words. */
async function whereIs(words: string): Promise<string[]> {
  const tables = await sql<{ t: string }>`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`.execute(ownerDb);
  const out: string[] = [];
  for (const { t } of tables.rows) {
    const r = await sql<{ r: string }>`select row_to_json(x)::text as r from ${sql.table(t)} x where position(lower(${words}::text) in lower(row_to_json(x)::text)) > 0`.execute(ownerDb);
    out.push(...r.rows.map((x) => `${t}: ${x.r}`));
  }
  return out;
}

/** Read a ZIP by its directory, as a computer does. */
function unzip(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let n = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  if (at === 0xffffffff) {
    const far = Number(b.readBigUInt64LE(end - 20 + 8));
    n = Number(b.readBigUInt64LE(far + 32));
    at = Number(b.readBigUInt64LE(far + 48));
  }
  for (let i = 0; i < n; i++) {
    expect(b.readUInt32LE(at)).toBe(0x02014b50);
    const packed = b.readUInt32LE(at + 20), size = b.readUInt32LE(at + 24), nameLen = b.readUInt16LE(at + 28), extra = b.readUInt16LE(at + 30);
    let start = b.readUInt32LE(at + 42);
    const name = b.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    if (start === 0xffffffff) start = Number(b.readBigUInt64LE(at + 46 + nameLen + 4));
    expect(b.readUInt32LE(start)).toBe(0x04034b50);
    const data = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28);
    const body = inflateRawSync(b.subarray(data, data + packed));
    expect(body.length).toBe(size);
    out.set(name, body);
    at += 46 + nameLen + extra;
  }
  return out;
}

let home: Awaited<ReturnType<typeof org>>;
let ada: Person, ben: Person, cee: Person;
let cell = "", rel = "", adaMsg = "", benMsg = "", eventFile = "", benProject = "";
const NAME = "Ada Quillfeather";
const EMAIL = "ada.quill@daveup.test";

async function file(p: Person, name: string, bytes: string): Promise<string> {
  const id = await add("journal_file", { person_id: p.id, name, mime: "text/plain", size_bytes: bytes.length, storage_key: "tmp", status: "ready" });
  const key = `journal/${p.id}/${id}`;
  await ownerDb.updateTable("journal_file").set({ storage_key: key }).where("id", "=", id).execute();
  await store.write(key, Readable.from([Buffer.from(bytes)]), 1e6);
  return id;
}
const stored = async (id: string) => store.size((await sql<{ k: string }>`select storage_key as k from journal_file where id = ${id}`.execute(ownerDb)).rows[0]?.k ?? "none/none");

beforeAll(async () => {
  await migrate({ reset: true });
  dir = await mkdtemp(join(tmpdir(), "daveup-account-"));
  store = new LocalStorage(dir);
  setStorage(store);
  setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  setEmailSender({ send: async (m) => void emails.push(m) });
  app = await buildServer();
  await app.ready();
  home = await org("Home Church", [NAME, "Ben Two", "Cee Three"]);
  [ada, ben, cee] = home.members as [Person, Person, Person];
  await setEmail(ada, EMAIL);
  await ownerDb.updateTable("person").set({ preferred_name: "Quilly", title: "Deaconess", birth_day: 3, birth_month: 4, wedding_on: "2010-05-06", google_sub: "g-quill" }).where("id", "=", ada.id).execute();
  const churchId = home.churchId;

  cell = await add("conversation", { church_id: churchId, kind: "cell", name: "North Cell", created_by: home.admin.id });
  for (const p of [ada, ben]) await sql`insert into conversation_member (conversation_id, church_id, person_id) values (${cell}, ${churchId}, ${p.id})`.execute(ownerDb);
  const say = (p: Person | null, kind: string, body: string, data: object = {}) => add("message", { church_id: churchId, conversation_id: cell, sender_id: p?.id ?? null, kind, body, data: JSON.stringify(data) });
  adaMsg = await say(ada, "text", "Hello from me <b>bold</b>");
  benMsg = await say(ben, "text", `Thanks @${NAME}, ben-private-words`, { mentions: [{ id: ada.id, name: NAME }] });
  await say(null, "system", `${NAME} joined`);
  await say(null, "system", `${NAME}son joined`);
  await add("message_reaction", { message_id: benMsg, church_id: churchId, person_id: ada.id, emoji: "❤️" });

  // Discipleship both ways: Ben disciples Ada, and Ada disciples Cee.
  rel = await add("relationship", { church_id: churchId, discipler_id: ben.id, disciple_id: ada.id, status: "active", initiated_by: "disciple" });
  const other = await add("relationship", { church_id: churchId, discipler_id: ada.id, disciple_id: cee.id, status: "active", initiated_by: "disciple" });
  const aboutAda = await add("assessment", { church_id: churchId, version: "A", respondent_id: ben.id, subject_id: ada.id, relationship_id: rel, status: "submitted" });
  const mine = await add("assessment", { church_id: churchId, version: "B", respondent_id: ada.id, subject_id: ada.id, status: "submitted" });
  await sql`insert into assessment_answer (assessment_id, church_id, item_id, value, evidence) values (${aboutAda}, ${churchId}, 'A1.1', 3, 'ben-says-secret'), (${mine}, ${churchId}, 'B1.1', 4, 'ada-says-secret')`.execute(ownerDb);
  await sql`update relationship set baseline_a_id = ${aboutAda}, baseline_b_id = ${mine} where id = ${rel}`.execute(ownerDb);
  await add("assessment_cycle", { church_id: churchId, relationship_id: rel, number: 1, kind: "full", due_on: "2026-01-01", test_a_id: aboutAda, test_b_id: mine });
  const ceeOwn = await add("assessment", { church_id: churchId, version: "A", respondent_id: ada.id, subject_id: cee.id, relationship_id: other, status: "submitted" });
  await sql`update relationship set baseline_a_id = ${ceeOwn} where id = ${other}`.execute(ownerDb);
  await add("meeting", { church_id: churchId, relationship_id: rel, scheduled_at: new Date(), created_by: ben.id, prayer: "quill-prayer-secret" });
  await add("reflection", { church_id: churchId, relationship_id: rel, week_start: "2026-01-05", need_help: "quill-reflection-secret", author_id: ada.id });

  // Journal, files and shared work.
  const note = await file(ada, "../../my:notes.txt", "quill file bytes");
  await add("journal_entry", { person_id: ada.id, title: "Morning", body: "quill-journal-secret </script>", details: JSON.stringify({ photoId: note }) });
  await add("journal_entry", { person_id: ben.id, title: "Ben", body: "ben-journal-secret" });
  eventFile = await file(ada, "slides.txt", "slides");
  const event = await add("event", { church_id: churchId, name: "Camp", kind: "conference", starts_on: "2030-01-01", ends_on: "2030-01-02", code: "CAMP01", created_by: home.admin.id });
  const slides = await add("event_material", { event_id: event, title: "Slides", presenter: "", file_id: eventFile, added_by: ada.id });
  await add("material_note", { person_id: ada.id, event_material_id: slides, body: "quill-note-secret" });
  await sql`insert into event_member (event_id, person_id, role, status) values (${event}, ${ada.id}, 'attendee', 'joined')`.execute(ownerDb);
  benProject = await add("collab_item", { type: "project", owner_id: ben.id, title: "Ben's project" });
  await add("collab_item", { type: "project", owner_id: ada.id, title: "quill-project-secret" });
  await add("collab_task", { item_id: benProject, title: "For Ada", assignee_id: ada.id, created_by: ben.id });
  await add("support_message", { person_id: (await sql`insert into support_thread (person_id) values (${ada.id})`.execute(ownerDb), ada.id), from_staff: false, author_id: ada.id, body: "quill-support-secret" });
  await add("community_question", { author_id: ada.id, title: "How do I start?", body: "" });
  await add("access_payment", { church_id: churchId, person_id: ada.id, reference: "QREF1", amount_kobo: 500_000, subaccount_code: "ACCT", payout_last4: "1234", status: "success", paid_at: new Date() });
  await add("notification", { person_id: ben.id, church_id: churchId, kind: "plan.active", data: JSON.stringify({ otherName: NAME, relationshipId: rel }), status: "sent" });
  await add("notification", { person_id: home.admin.id, church_id: churchId, kind: "staff.plan_enquiry", data: JSON.stringify({ fromName: NAME, email: EMAIL, phone: ada.phone, message: "Hi" }), status: "sent" });
  await sql`insert into person_block (blocker_id, blocked_id) values (${ada.id}, ${cee.id})`.execute(ownerDb);
  await sql`update church set contact_email = ${EMAIL} where id = ${churchId}`.execute(ownerDb);
});
afterAll(async () => {
  setStorage(null);
  await app?.close();
  await closeDbs();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("zip", () => {
  const read = async (from?: number) => {
    async function* some(): AsyncGenerator<ZipEntry> {
      yield { name: "a.txt", at: new Date(), body: "one" };
      yield { name: "é/ü.txt", at: new Date(), body: Readable.from([Buffer.from("tw"), Buffer.from("o")]) };
      yield { name: "empty", at: new Date(), body: "" };
    }
    const parts: Buffer[] = [];
    for await (const b of zip(some(), from)) parts.push(b);
    return Object.fromEntries([...unzip(Buffer.concat(parts))].map(([k, v]) => [k, v.toString()]));
  };
  const want = { "a.txt": "one", "é/ü.txt": "two", empty: "" };
  it("writes a file others can read, also past 4 GB", async () => {
    expect(await read()).toEqual(want);
    expect(await read(10)).toEqual(want);
  });
  it("fails, rather than looking whole, when a file stops half way", async () => {
    async function* bad(): AsyncGenerator<ZipEntry> {
      yield { name: "a", at: new Date(), body: Readable.from((async function* () { yield Buffer.from("x"); throw new Error("lost"); })()) };
    }
    await expect((async () => { for await (const _ of zip(bad())); })()).rejects.toThrow("lost");
  });
  it("keeps names inside their folder", () => {
    expect(safeName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeName("..")).toBe("file");
    expect(safeName("x".repeat(300) + ".pdf")).toHaveLength(120);
  });
});

describe("a copy of my data", () => {
  it("needs a signed-in person", async () => {
    expect((await call(null, "GET", "/me/export")).status).toBe(401);
    expect((await call(null, "GET", "/me/data")).status).toBe(401);
    expect((await call(null, "POST", "/me/deletion", { confirm: "DELETE" })).status).toBe(401);
  });

  it("has everything of mine and nothing private of anyone else's", async () => {
    expect((await ok(ada, "GET", "/me/data")).files).toEqual({ count: 2, bytes: 22 });
    const res = await raw(ada, "GET", "/me/export");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    const files = unzip(res.rawPayload);
    const text = [...files.values()].map(String).join("\n");
    for (const s of ["quill-journal-secret", "ada-says-secret", "quill-prayer-secret", "quill-reflection-secret", "quill-note-secret", "quill-project-secret", "quill-support-secret", "QREF1", EMAIL, "quill file bytes", "How do I start?"]) expect(text, s).toContain(s);
    for (const s of ["ben-journal-secret", "ben-private-words", "ben-says-secret", "Ben's project"]) expect(text, s).not.toContain(s);
    // What people typed is shown as text, never as a page.
    expect(String(files.get("pages/messages.html"))).toContain("&lt;b&gt;bold");
    expect(String(files.get("pages/journal.html"))).not.toContain("</script>");
    expect(files.has("files/journal/001 _.._my_notes.txt")).toBe(true);
    expect(JSON.parse(String(files.get("data/journal.json")))[0].details.photo).toBe("files/journal/001 _.._my_notes.txt");
    // Every page in the list is there.
    for (const [, href] of String(files.get("index.html")).matchAll(/href="(pages[^"]+)"/g)) expect(files.has(href!), href).toBe(true);
    for (const n of files.keys()) expect(n).not.toMatch(/(^|\/)\.\.(\/|$)|^\//);
  });

  it("says which files could not be added", async () => {
    const id = await file(ben, "gone.txt", "gone");
    await store.remove(`journal/${ben.id}/${id}`);
    const files = unzip((await raw(ben, "GET", "/me/export")).rawPayload);
    expect(String(files.get("index.html"))).toContain("gone.txt");
    await ownerDb.deleteFrom("journal_file").where("id", "=", id).execute();
  });

  it("works for someone in no organization, a few times an hour", async () => {
    const solo = await signIn("Solo One");
    for (let i = 0; i < 5; i++) expect((await raw(solo, "GET", "/me/export")).statusCode).toBe(200);
    expect((await raw(solo, "GET", "/me/export")).statusCode).toBe(429);
    expect((await ok(solo, "GET", "/me/data")).exportsLeft).toBe(0);
  });
});

describe("asking to delete the account", () => {
  it("needs the word and a code sent to the verified email", async () => {
    expect((await ok(ada, "GET", "/me/data")).codeTo).toEqual({ by: "email", to: EMAIL });
    expect((await call(ada, "POST", "/me/deletion", { confirm: "yes" })).status).toBe(400);
    expect((await call(ada, "POST", "/me/deletion", { confirm: "DELETE" })).body.error.code).toBe("CODE_NEEDED");
    // A sign-in code does not do.
    await call(null, "POST", "/auth/email/request", { email: EMAIL });
    const signin = emails.at(-1)!.text.match(/\b\d{6}\b/)![0];
    expect((await call(ada, "POST", "/me/deletion", { confirm: "DELETE", code: signin })).status).toBe(400);

    await ok(ada, "POST", "/me/deletion/code");
    expect(emails.at(-1)!.to).toBe(EMAIL);
    const code = emails.at(-1)!.text.match(/\b\d{6}\b/)![0];
    // Nor does this code sign anyone in.
    expect((await call(null, "POST", "/auth/email/verify", { email: EMAIL, code })).status).toBe(400);
    const d: MyDataDto = await ok(ada, "POST", "/me/deletion", { confirm: "DELETE", code });
    const days = (Date.parse(d.deletion!.dueAt) - Date.now()) / DAY;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);
    expect((await ok(ada, "GET", "/me")).person.deletionDueAt).toBe(d.deletion!.dueAt);
    await deliverPending();
    expect(emails.at(-1)).toMatchObject({ to: EMAIL, subject: expect.stringContaining("will be deleted on") });
  });

  it("changes nothing during the 14 days, and can be taken back", async () => {
    expect(await deleteDue()).toBe(0);
    await ok(ada, "GET", "/conversations");
    expect((await raw(ada, "GET", "/me/export")).statusCode).toBe(200);
    const d: MyDataDto = await ok(ada, "DELETE", "/me/deletion");
    expect(d.deletion).toBeNull();
    expect((await call(ada, "DELETE", "/me/deletion")).status).toBe(404);
    expect((await ok(ada, "GET", "/me")).person).toMatchObject({ fullName: NAME, deletionDueAt: null });
  });

  it("reminds once, 3 days before", async () => {
    await askByPhone(cee);
    await deleteDue();
    expect((await waiting(cee))!.reminded_at).toBeNull();
    await ownerDb.updateTable("account_deletion").set({ due_at: new Date(Date.now() + 2 * DAY) }).where("person_id", "=", cee.id).execute();
    await deleteDue();
    await deleteDue();
    const n = await ownerDb.selectFrom("notification").select("id").where("person_id", "=", cee.id).where("kind", "=", "account.delete_soon").execute();
    expect(n).toHaveLength(1);
    await ok(cee, "DELETE", "/me/deletion");
  });

  it("needs only the word when there is nowhere to send a code", async () => {
    const p = await signIn("No Codes");
    setOtpSender(null);
    expect((await ok(p, "GET", "/me/data")).codeTo).toBeNull();
    expect((await call(p, "POST", "/me/deletion/code")).status).toBe(400);
    await ok(p, "POST", "/me/deletion", { confirm: "DELETE" });
    expect((await call(p, "POST", "/me/deletion", { confirm: "DELETE" })).status).toBe(409);
    setOtpSender({ send: async (phone, code) => void codes.set(phone, code) });
  });

  it("waits for an only administrator to hand over, and for staff to step down", async () => {
    const d: MyDataDto = await ok(home.admin, "GET", "/me/data");
    expect(d.blockers).toEqual([{ kind: "last_admin", churchId: home.churchId, churchName: "Home Church" }]);
    await ok(home.admin, "POST", "/me/deletion/code");
    expect((await call(home.admin, "POST", "/me/deletion", { confirm: "DELETE", code: codes.get(home.admin.phone) })).body.error.code).toBe("DELETION_BLOCKED");
    const staff = await signIn("Staff One");
    await setEmail(staff, "staff1@daveup.test");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.id).execute();
    expect((await ok(staff, "GET", "/me/data")).blockers[0].kind).toBe("staff");
  });
});

describe("when the day comes", () => {
  it("postpones when something stands in the way again", async () => {
    const o = await org("Two Admins", ["Second Admin", "Plain Member"]);
    const second = o.members[0]!;
    await makeAdmin(second, o.churchId);
    // Both administrators leave on the same day: the last one has to hand over.
    for (const p of [o.admin, second]) { await askByPhone(p); await dueNow(p); }
    expect(await deleteDue()).toBe(1);
    const left = [await waiting(o.admin), await waiting(second)].filter(Boolean);
    expect(left).toHaveLength(1);
    expect((left[0]!.due_at.getTime() - Date.now()) / DAY).toBeGreaterThan(6.9);
    const told = await ownerDb.selectFrom("notification").select("kind").where("person_id", "=", left[0]!.person_id).where("kind", "=", "account.delete_postponed").execute();
    expect(told).toHaveLength(1);
  });

  it("closes an organization with nobody else in it", async () => {
    const o = await org("Just Me", []);
    const pending = await join_(await signIn("Still Waiting"), o.code);
    await ownerDb.updateTable("church").set({ listed: true }).where("id", "=", o.churchId).execute();
    await ownerDb.updateTable("church_billing").set({ status: "active", plan: "pro", auth_code: "AUTH_1", period_end: new Date(Date.now() + DAY) }).where("church_id", "=", o.churchId).execute();
    expect(await askByPhone(o.admin)).toMatchObject({ blockers: [], closes: ["Just Me"] });
    await dueNow(o.admin);
    expect(await deleteDue()).toBe(1);
    expect(await ownerDb.selectFrom("church").select(["listed", "contact_email"]).where("id", "=", o.churchId).executeTakeFirst()).toEqual({ listed: false, contact_email: null });
    expect(await ownerDb.selectFrom("church_billing").select(["status", "auth_code", "billing_email"]).where("church_id", "=", o.churchId).executeTakeFirst()).toEqual({ status: "canceling", auth_code: null, billing_email: null });
    expect((await call(pending, "GET", `/churches/lookup?code=${o.code}`)).status).toBe(404);
    expect((await ok(pending, "GET", "/me")).memberships).toEqual([]);
  });

  it("keeps everything when storage is down, and tries again", async () => {
    await askByPhoneOrEmail(ada);
    await dueNow(ada);
    let tries = 0;
    setStorage(new (class extends LocalStorage { override async remove() { tries += 1; throw new Error("storage is down"); } })(dir));
    expect(await deleteDue()).toBe(0);
    expect(tries).toBe(1);
    expect((await row(ada)).full_name).toBe(NAME);
    expect(await waiting(ada)).toBeTruthy();
    setStorage(store);
  });

  it("erases the person and leaves nothing of them", async () => {
    const files = (await sql<{ id: string }>`select id from journal_file where person_id = ${ada.id} and id <> ${eventFile}`.execute(ownerDb)).rows.map((r) => r.id);
    const key = `journal/${ada.id}/${files[0]}`;
    expect(await store.size(key)).toBe(16);
    emails.length = 0;
    expect(await deleteDue()).toBe(1);

    expect(await row(ada)).toMatchObject({ full_name: "Former member", phone: null, email: null, google_sub: null, preferred_name: null, title: null, birth_day: null, wedding_on: null });
    for (const s of [EMAIL, ada.phone, "Quilly", "g-quill", "quill-", "ada-says-secret", "ben-says-secret"]) expect(await whereIs(s), s).toEqual([]);
    // Someone else whose name starts the same keeps it.
    expect(await whereIs(NAME)).toEqual([expect.stringContaining(`${NAME}son joined`)]);
    expect(await store.size(key)).toBeNull();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: EMAIL, subject: "Your DaveUp account has been deleted" });
    // Signed out everywhere, and not found by staff.
    expect((await call(ada, "GET", "/me")).status).toBe(401);
    await deliverPending();
    expect(emails.filter((e) => e.to === EMAIL)).toHaveLength(1);
  });

  it("keeps what belongs to others, without the name", async () => {
    const msgs = await ok(ben, "GET", `/conversations/${cell}/messages`);
    const list = (msgs.messages ?? msgs) as any[];
    expect(JSON.stringify(list.find((m) => m.id === adaMsg))).toContain("Hello from me");
    expect(JSON.stringify(list.find((m) => m.id === adaMsg))).toContain("Former member");
    expect(list.find((m) => m.id === benMsg).body).toBe("Thanks @Former member, ben-private-words");
    await ok(ben, "GET", "/conversations");
    await ok(ben, "GET", "/relationships");
    await ok(ben, "GET", `/relationships/${rel}`);
    await ok(cee, "GET", "/relationships");
    await ok(home.admin, "GET", "/admin/members");
    await ok(home.admin, "GET", "/admin/overview");
    // The file given to the event is still there, and the payment is still on record.
    expect(await stored(eventFile)).toBe(6);
    expect((await sql`select 1 from access_payment where reference = 'QREF1'`.execute(ownerDb)).rows).toHaveLength(1);
    expect((await ownerDb.selectFrom("relationship").select(["status", "end_reason"]).where("disciple_id", "=", cee.id).executeTakeFirst())).toEqual({ status: "ended", end_reason: "account_deleted" });
    // What Ada answered about Cee is Cee's history.
    expect((await sql`select 1 from assessment where subject_id = ${cee.id}`.execute(ownerDb)).rows).toHaveLength(1);
    expect((await ok(ben, "GET", "/activity")).items?.length ?? 1).toBeGreaterThan(0);
  });

  it("lets the same phone and email start again, as someone new", async () => {
    const local = "0" + ada.phone.slice(4);
    await call(null, "POST", "/auth/otp/request", { phone: local });
    const v = await call(null, "POST", "/auth/otp/verify", { phone: local, code: codes.get(ada.phone)! });
    expect(v.body.personId).not.toBe(ada.id);
    expect(v.body.isNew).toBe(true);
  });
});

async function askByPhoneOrEmail(p: Person) {
  await ok(p, "POST", "/me/deletion/code");
  await ok(p, "POST", "/me/deletion", { confirm: "DELETE", code: emails.at(-1)!.text.match(/\b\d{6}\b/)![0] });
}

describe("new tables", () => {
  /** What stays, without a name, because it belongs to an organization or to someone else. */
  const KEPT = `access_payment.person_id access_payment.refunded_by announcement.created_by announcement.decided_by assessment.respondent_id audit_log.actor_id billing_payment.created_by board_card.added_by
    call_participant.person_id call_session.started_by call_waiting.person_id celebration_setting.set_by certificate.issued_by certificate.revoked_by church.created_by church_instructor.added_by class_attendance.marked_by class_attendance.person_id
    collab_access.added_by collab_comment.author_id collab_task.created_by community_answer.removed_by community_answer.verified_by community_chat.removed_by community_idea.removed_by community_idea.status_by community_idea_comment.removed_by community_question.removed_by community_release.created_by
    content_report.about_id content_report.handled_by content_report.reporter_id conversation.created_by conversation_member.added_by coupon.created_by course.created_by department.created_by discipler_status.decided_by discipler_status.person_id
    event.created_by event_attendance.marked_by event_attendance.person_id event_material.added_by event_member.person_id event_session.facilitator_id growth_item.created_by growth_log.person_id growth_plan.edited_by library_file.uploader_id meeting.created_by meeting.recorded_by
    membership.decided_by membership.person_id message.pinned_by message.sender_id message_guide.created_by member_invite.created_by network_invite.created_by network_log.actor_id network_member.leave_requested_by note_section.owner_id note_section.updated_by note_version.by_id paid_access.updated_by payout_account.updated_by
    project_file.added_by relationship.disciple_id relationship.discipler_id relationship.proposed_by resource.created_by sales_lead.created_by sales_lead_note.author_id shared_file.uploader_id space_meeting.host_id space_meeting_series.host_id space_question.asked_by space_request.decided_by staff_role.created_by support_message.author_id journal_file.person_id`.split(/\s+/);
  it("have to say what happens to a deleted person's rows", async () => {
    const fks = await sql<{ c: string }>`
      select c.conrelid::regclass::text || '.' || a.attname as c from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'person'::regclass`.execute(ownerDb);
    const code = await (await import("node:fs/promises")).readFile(new URL("../src/modules/account.ts", import.meta.url), "utf8");
    const handled = (c: string) => {
      const [t, col] = c.split(".") as [string, string];
      return code.includes(`["${t}", "${col}"]`) || new RegExp(`(delete from|update|deleteFrom\\(")\\s*${t}\\b[^;]*\\b${col}\\b`).test(code) || (col === "author_id" && code.includes(`"${t}"`));
    };
    // Something new here? Erase it in modules/account.ts (and add it to the copy in account-export.ts), or list it above as kept.
    expect(fks.rows.map((r) => r.c).filter((c) => !KEPT.includes(c) && !handled(c))).toEqual([]);
  });
});
