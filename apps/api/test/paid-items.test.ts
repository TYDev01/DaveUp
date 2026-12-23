// Paid courses and Library items, end to end: setting a price, what people see
// before and after buying, access that ends, refunds, and what a price must
// not take from anyone. Paystack is replaced by a recorder.
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join as path } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { paidPeople } from "../src/lib/access-fee";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { deliverPending } from "../src/lib/notify";
import { setPaystack, type Paystack, type PaystackTxn } from "../src/lib/paystack";
import { LocalStorage, setStorage } from "../src/lib/storage";

let app: FastifyInstance;
type P = { id: string; token: string; email: string };
type Res = { status: number; body: any };
let seq = 0;
const emails: EmailMessage[] = [];
const txns = new Map<string, PaystackTxn>();
const initialized: Parameters<Paystack["initialize"]>[0][] = [];
const nope = async (): Promise<never> => {
  throw new Error("not used here");
};
const paystack: Paystack = {
  initialize: async (p) => (initialized.push(p), { authorizationUrl: `https://checkout.paystack.com/${p.reference}` }),
  verify: async (reference) => txns.get(reference) ?? null,
  chargeAuthorization: nope,
  banks: async () => [],
  resolveAccount: nope,
  createSubaccount: nope,
};

async function person(name: string, email: string | null = `p${++seq}@paid.test`): Promise<P> {
  const { id } = await ownerDb.insertInto("person").values({ full_name: name, email, phone: email ? null : `+23480500${10000 + ++seq}`, email_verified_at: email ? new Date() : null }).returning("id").executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token, email: email ?? "" };
}
const addTo = (churchId: string, p: P, more: object = {}) => ownerDb.insertInto("membership").values({ church_id: churchId, person_id: p.id, status: "approved", participation: "grow", ...more } as any).execute();

/** A verified Pro organization with a payout account. */
async function org(name: string) {
  const admin = await person(`${name} Admin`);
  const { id } = await ownerDb.insertInto("church").values({ name, city: "Uyo", join_code: `P${++seq}XYZ`, created_by: admin.id, plan: "pro", status: "verified" } as any).returning("id").executeTakeFirstOrThrow();
  await addTo(id, admin, { is_admin: true, participation: "both" });
  await ownerDb.insertInto("payout_account").values({ church_id: id, bank_code: "058", bank_name: "Guaranty Trust Bank", account_name: "GRACE", last4: "6789", subaccount_code: `ACCT_${++seq}` } as any).execute();
  const member = async (n: string, email?: string | null) => {
    const p = await person(n, email);
    await addTo(id, p);
    return p;
  };
  return { id, admin, member };
}

async function req(p: P, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const r = await app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${p.token}`, ...headers } });
  let body: any = r.body;
  try {
    body = JSON.parse(r.body);
  } catch {
    /* a file or CSV */
  }
  return { status: r.statusCode, body };
}

const TERMS = "Full refund within 7 days. Ask the office.";
const SALE = { amountNaira: 2500, accessMonths: 12, refundTerms: TERMS };
const PRICE = 250_000;

let o: Awaited<ReturnType<typeof org>>;
const setOrg = (v: Record<string, unknown>) => ownerDb.updateTable("church").set(v as any).where("id", "=", o.id).execute();

async function course(more: { sale?: object | null; settings?: object; title?: string; by?: P; places?: number } = {}) {
  const by = more.by ?? o.admin;
  const id = (await req(by, "POST", "/training", { title: more.title ?? `Course ${++seq}`, scope: "org" })).body.id as string;
  const put = await req(by, "PUT", `/training/${id}`, { ...(more.sale === null ? {} : { sale: more.sale ?? SALE }), ...more.settings });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
  const lessons: string[] = [];
  for (const l of [
    { title: "Welcome", body: "OPEN words", transcript: "OPEN transcript", preview: true },
    { title: "Deep", body: "SECRET words", transcript: "SECRET transcript", videoUrl: "https://youtu.be/SECRETvideo", kind: "video" },
    { title: "Quiz", kind: "quiz", quiz: { questions: [{ text: "SECRET question?", options: ["A", "B"], correct: 1 }], passMark: 1, tries: 2 }, preview: true },
  ]) {
    const r = await req(by, "POST", `/training/${id}/lessons`, l);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    lessons.push(r.body.lessons.at(-1).id);
  }
  let intakeId: string | null = null;
  if (more.places) {
    intakeId = (await ownerDb.insertInto("course_intake").values({ course_id: id, name: "Class A", venue: "Main hall", places: more.places, enrol_by: null }).returning("id").executeTakeFirstOrThrow()).id;
  }
  expect((await req(by, "POST", `/training/${id}/action`, { action: "publish" })).status).toBe(200);
  return { id, welcome: lessons[0]!, deep: lessons[1]!, quiz: lessons[2]!, intakeId };
}
async function item(more: object = {}, by = o.admin): Promise<string> {
  const r = await req(by, "POST", "/resources", { title: `Item ${++seq}`, category: "Bible study", kind: "link", url: "https://secret.example/guide", scope: "org", sale: SALE, ...more });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id;
}
const resource = async (p: P, id: string) => (await req(p, "GET", "/resources")).body.resources.find((r: any) => r.id === id);
const see = async (p: P, id: string) => (await req(p, "GET", `/training/${id}`)).body;
const start = (p: P, kind: "course" | "resource", id: string, more: object = {}) => req(p, "POST", "/purchases", { kind, id, amountKobo: PRICE, ...more });
/** The person pays on Paystack's page and comes back. */
async function finish(p: P, reference: string, amountKobo = PRICE) {
  txns.set(reference, { id: ++seq, status: "success", reference, amountKobo, currency: "NGN", paidAt: new Date().toISOString(), channel: "card", gatewayResponse: "Approved", customerCode: "CUS", authorization: null });
  return (await req(p, "POST", "/access/verify", { reference })).body;
}
async function buy(p: P, kind: "course" | "resource", id: string, more: object = {}): Promise<string> {
  const r = await start(p, kind, id, more);
  expect(r.body.mode, JSON.stringify(r.body)).toBe("pay");
  expect((await finish(p, r.body.reference)).status).toBe("success");
  return r.body.reference;
}
const sales = async () => (await req(o.admin, "GET", "/admin/access/sales")).body.sales;
const refund = async (reference: string) => {
  const s = (await sales()).find((x: any) => x.reference === reference);
  return req(o.admin, "POST", `/admin/access/sales/${s.id}/refunded`, { note: "Asked within 7 days" });
};
const endNow = (reference: string) => ownerDb.updateTable("access_payment").set({ access_until: new Date(Date.now() - 1000) }).where("reference", "=", reference).execute();
const mailTo = async (p: P, subject: string) => {
  await deliverPending(200);
  return emails.filter((e) => e.to === p.email && e.subject.includes(subject));
};
async function upload(by: P, text: string): Promise<string> {
  const bytes = Buffer.from(`%PDF-1.4\n${text}`);
  const t = await req(by, "POST", "/library/uploads", { name: "Guide.pdf", mime: "application/pdf", size: bytes.length, scope: "org" });
  expect((await req(by, "PUT", t.body.uploadUrl.replace("/api", ""), bytes, { "content-type": "application/pdf" })).status).toBe(200);
  expect((await req(by, "POST", `/library/${t.body.fileId}/complete`)).status).toBe(200);
  return t.body.fileId;
}

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async (m) => void emails.push(m) });
  (config.paystack as { secretKey: string }).secretKey = "sk_test_paid_items";
  setPaystack(paystack);
  setStorage(new LocalStorage(mkdtempSync(path(tmpdir(), "daveup-paid-"))));
  app = await buildServer();
  await app.ready();
  o = await org("Grace Chapel");
});
beforeEach(() => setOrg({ plan: "pro", status: "verified" }));
afterAll(async () => {
  setPaystack(null);
  await app?.close();
  await closeDbs();
});

describe("setting a price", () => {
  it("needs the plan, verification and a payout account, and says which is missing", async () => {
    const sell = async () => (await req(o.admin, "GET", "/teach/selling")).body;
    expect(await sell()).toMatchObject({ ok: true, reason: null, admin: true });
    const id = await item();
    const add = () => req(o.admin, "POST", "/resources", { title: "New", category: "Bible study", kind: "link", url: "https://a.example", scope: "org", sale: SALE });

    await setOrg({ plan: "basic" });
    expect((await sell()).reason).toBe("plan");
    expect((await add()).body.error.code).toBe("PLAN_NEEDED");
    // Editing something else about an item that already has this price still works.
    const same = await req(o.admin, "PUT", `/resources/${id}`, { title: "Renamed", category: "Bible study", kind: "link", url: "https://secret.example/guide", sale: SALE });
    expect(same.body).toMatchObject({ title: "Renamed", sale: { amountKobo: PRICE, onSale: false } });
    await setOrg({ plan: "pro", status: "unverified" });
    expect((await add()).body.error.code).toBe("NOT_VERIFIED");
    await setOrg({ status: "verified" });
    const other = await org("No Payout");
    await ownerDb.deleteFrom("payout_account").where("church_id", "=", other.id).execute();
    expect((await req(other.admin, "GET", "/teach/selling")).body.reason).toBe("payout");
    expect((await req(await o.member("Nosy"), "GET", "/teach/selling")).status).toBe(403);
  });

  it("needs a sensible price and refund terms", async () => {
    for (const bad of [{ amountNaira: 499 }, { amountNaira: 1_000_001 }, { amountNaira: 700.5 }, { accessMonths: 3 }, { refundTerms: "No" }])
      expect((await req(o.admin, "POST", "/resources", { title: "Bad", category: "Bible study", kind: "link", url: "https://a.example", scope: "org", sale: { ...SALE, ...bad } })).status, JSON.stringify(bad)).toBe(400);
  });

  it("lets an instructor price a draft, and only an administrator change it once published", async () => {
    const teacher = await o.member("Tunde Teacher");
    expect((await req(o.admin, "PUT", "/teach/instructors", { personId: teacher.id, on: true })).status).toBe(200);
    const id = (await req(teacher, "POST", "/training", { title: "By Tunde", scope: "org" })).body.id;
    expect((await req(teacher, "PUT", `/training/${id}`, { sale: SALE })).body.sale.amountKobo).toBe(PRICE);
    await req(teacher, "POST", `/training/${id}/lessons`, { title: "One", body: "Text" });
    await req(o.admin, "POST", `/training/${id}/action`, { action: "publish" });
    expect((await req(teacher, "PUT", `/training/${id}`, { sale: null })).status).toBe(403);
    expect((await req(o.admin, "PUT", `/training/${id}`, { sale: { ...SALE, amountNaira: 3000 } })).body.sale.amountKobo).toBe(300_000);
    const log = await ownerDb.selectFrom("audit_log").select("data").where("action", "=", "course.price_changed").where("target_id", "=", id).execute();
    expect(log.map((l) => l.data)).toEqual([{ from: null, to: PRICE }, { from: PRICE, to: 300_000 }]);
  });

  it("cannot be combined with approving each request", async () => {
    const c = await course();
    expect((await req(o.admin, "PUT", `/training/${c.id}`, { rules: { approve: true } })).body.error.code).toBe("PAID_APPROVAL");
  });
});

describe("a paid course", () => {
  it("shows the outline and free previews only, until it is bought", async () => {
    const c = await course();
    const p = await o.member("Zara Buyer");
    const before = await see(p, c.id);
    expect(before.sale).toEqual({ amountKobo: PRICE, accessMonths: 12, refundTerms: TERMS, onSale: true, access: "none", until: null });
    expect(before.sellerName).toBe("Grace Chapel");
    expect(before.lessons.map((l: any) => [l.title, l.preview])).toEqual([["Welcome", true], ["Deep", false], ["Quiz", false]]); // quizzes are never previews
    expect(JSON.stringify(before)).toContain("OPEN transcript");
    expect(JSON.stringify(before)).not.toContain("SECRET");
    expect(JSON.stringify((await req(p, "GET", "/training")).body)).not.toContain("SECRET");

    expect((await req(p, "POST", `/training/${c.id}/enrol`, {})).body.error.code).toBe("PAY_FIRST");
    expect((await req(p, "PUT", `/lessons/${c.welcome}/progress`, { done: true })).status).toBe(403);
    expect((await req(p, "POST", `/lessons/${c.quiz}/quiz`, { answers: [1] })).status).toBe(403);

    const r = await start(p, "course", c.id);
    expect(r.body).toMatchObject({ mode: "pay", authorizationUrl: expect.stringContaining("checkout.paystack.com") });
    expect(initialized.at(-1)).toMatchObject({ email: p.email, amountKobo: PRICE, payTo: { platformFeeKobo: 0 } });
    expect(initialized.at(-1)!.callbackUrl).toMatch(/\/purchases\/paid$/);
    expect((await start(p, "course", c.id)).body.reference).toBe(r.body.reference); // the page still open is used again
    expect((await see(p, c.id)).enrolment).toBeNull();

    expect(await finish(p, r.body.reference)).toMatchObject({ status: "success", kind: "course", itemId: c.id });
    const after = await see(p, c.id);
    expect(after.enrolment.status).toBe("enrolled");
    expect(after.sale.access).toBe("active");
    const months = (new Date(after.sale.until).getTime() - Date.now()) / 86_400_000;
    expect(months).toBeGreaterThan(363);
    expect(months).toBeLessThan(367);
    expect(JSON.stringify(after)).toContain("SECRET words");
    expect((await req(p, "PUT", `/lessons/${c.welcome}/progress`, { done: true })).status).toBe(200);
    expect((await start(p, "course", c.id)).body).toMatchObject({ mode: "paid", authorizationUrl: null });
    expect(await mailTo(p, "")).toEqual(expect.arrayContaining([expect.objectContaining({ to: p.email })]));
    expect(JSON.stringify(emails.filter((e) => e.to === p.email))).toContain(r.body.reference);
    // Someone else sees nothing new.
    expect(JSON.stringify(await see(await o.member("Else"), c.id))).not.toContain("SECRET");
  });

  it("does not open for the wrong amount, or a price that has changed", async () => {
    const c = await course();
    const p = await o.member("Short Payer");
    expect((await start(p, "course", c.id, { amountKobo: 50_000 })).body.error.code).toBe("PRICE_CHANGED");
    const r = await start(p, "course", c.id);
    expect((await finish(p, r.body.reference, 100)).status).not.toBe("success");
    expect((await see(p, c.id)).enrolment).toBeNull();
  });

  it("closes when the access period ends, and opens again where they were", async () => {
    const c = await course();
    const p = await o.member("Late Learner");
    const first = await buy(p, "course", c.id);
    await req(p, "PUT", `/lessons/${c.welcome}/progress`, { done: true });
    await endNow(first);
    const over = await see(p, c.id);
    expect(over.sale.access).toBe("ended");
    expect(JSON.stringify(over)).not.toContain("SECRET");
    expect((await req(p, "POST", `/lessons/${c.quiz}/quiz`, { answers: [1] })).status).toBe(403);
    await buy(p, "course", c.id);
    const back = await see(p, c.id);
    expect(back).toMatchObject({ sale: { access: "active" }, enrolment: { status: "enrolled" } });
    expect(back.lessons[0].completed).toBe(true);
    expect((await sales()).filter((s: any) => s.personId === p.id || s.fullName === "Late Learner").map((s: any) => s.paidTwice)).toEqual([false, false]);
  });

  it("closes at once when a refund is recorded", async () => {
    const c = await course();
    const p = await o.member("Refunded Learner");
    const ref = await buy(p, "course", c.id);
    expect((await refund(ref)).status).toBe(200);
    const after = await see(p, c.id);
    expect(after).toMatchObject({ enrolment: { status: "left" }, sale: { access: "ended" } });
    expect(JSON.stringify(after)).not.toContain("SECRET");
    expect((await req(p, "POST", `/training/${c.id}/enrol`, {})).body.error.code).toBe("PAY_FIRST");
    await buy(p, "course", c.id);
    expect((await see(p, c.id)).enrolment.status).toBe("enrolled");
  });

  it("keeps what they paid for if they leave and come back", async () => {
    const c = await course();
    const p = await o.member("Back Again");
    await buy(p, "course", c.id);
    expect((await req(p, "POST", `/training/${c.id}/leave`, {})).status).toBe(200);
    expect(JSON.stringify(await see(p, c.id))).not.toContain("SECRET");
    expect((await start(p, "course", c.id)).body.mode).toBe("paid"); // never charged twice
    expect((await req(p, "POST", `/training/${c.id}/enrol`, {})).body.enrolment.status).toBe("enrolled");
  });

  it("does not sell a full class, and lines people up if it fills while they pay", async () => {
    const c = await course({ settings: { format: "in_person" }, places: 1 });
    const [a, b, d] = [await o.member("First In"), await o.member("Mid Payment"), await o.member("Too Late")];
    expect((await start(a, "course", c.id)).body.error.code).toBe("NO_INTAKE");
    const slow = await start(b, "course", c.id, { intakeId: c.intakeId });
    const first = await buy(a, "course", c.id, { intakeId: c.intakeId });
    expect((await start(d, "course", c.id, { intakeId: c.intakeId })).body.error.code).toBe("FULL");
    expect((await finish(b, slow.body.reference)).status).toBe("success");
    expect(await see(b, c.id)).toMatchObject({ enrolment: { status: "waiting" }, sale: { access: "active" } });
    expect(JSON.stringify(await see(b, c.id))).not.toContain("SECRET");
    await refund(first);
    expect((await see(b, c.id)).enrolment.status).toBe("enrolled");
  });

  it("never locks out people who joined while it was free", async () => {
    const c = await course({ sale: null });
    const [early, late] = [await o.member("Early"), await o.member("Late")];
    await req(early, "POST", `/training/${c.id}/enrol`, {});
    await req(o.admin, "PUT", `/training/${c.id}`, { sale: SALE });
    expect(JSON.stringify(await see(early, c.id))).toContain("SECRET words");
    expect((await see(early, c.id)).sale.access).toBe("active");
    expect(JSON.stringify(await see(late, c.id))).not.toContain("SECRET");
  });

  it("cannot be removed or unpublished while buyers can open it", async () => {
    const c = await course();
    const p = await o.member("Holder");
    const ref = await buy(p, "course", c.id);
    for (const r of [
      await req(o.admin, "DELETE", `/training/${c.id}`),
      await req(o.admin, "PUT", `/training/${c.id}`, { published: false }),
      await req(o.admin, "POST", `/training/${c.id}/action`, { action: "unpublish" }),
    ])
      expect(r.body.error).toMatchObject({ code: "HAS_BUYERS", message: expect.stringContaining("1 person has") });
    expect((await req(o.admin, "POST", `/training/${c.id}/action`, { action: "archive" })).status).toBe(200);
    expect(JSON.stringify(await see(p, c.id))).toContain("SECRET words");
    await refund(ref);
    expect((await req(o.admin, "DELETE", `/training/${c.id}`)).status).toBe(200);
    expect((await sales()).find((s: any) => s.reference === ref)).toMatchObject({ kind: "course", removed: false }); // the record stays
  });
});

describe("a paid Library item", () => {
  it("hides the address and file until it is bought", async () => {
    const id = await item({ description: "About it" });
    const p = await o.member("Reader");
    expect(await resource(p, id)).toMatchObject({ locked: true, url: null, file: null, type: "Link", description: "About it", sale: { amountKobo: PRICE, access: "none", onSale: true } });
    expect(await resource(o.admin, id)).toMatchObject({ locked: false, url: "https://secret.example/guide" });
    await buy(p, "resource", id);
    expect(await resource(p, id)).toMatchObject({ locked: false, url: "https://secret.example/guide", sale: { access: "active" } });
  });

  it("refuses the file itself, and copies of it, to people who have not paid", async () => {
    const fileId = await upload(o.admin, "paid words");
    const id = await item({ kind: "file", url: undefined, fileId });
    const p = await o.member("File Reader");
    const get = () => req(p, "GET", `/library/${fileId}/download`);
    expect((await get()).status).toBe(403);
    expect((await req(o.admin, "GET", `/library/${fileId}/download`)).body).toContain("paid words");
    const ref = await buy(p, "resource", id);
    expect((await get()).body).toContain("paid words");
    await endNow(ref);
    expect((await get()).status).toBe(403);
    expect(await resource(p, id)).toMatchObject({ locked: true, sale: { access: "ended" } });
  });

  it("cannot be passed on through notes or an event", async () => {
    const fileId = await upload(o.admin, "shared words");
    const id = await item({ kind: "file", url: undefined, fileId, title: "Not for sharing" });
    const p = await o.member("Note Taker");
    const note = (await req(p, "POST", "/journal", { title: "Monday", body: "Read." })).body.id;
    const attach = () => req(p, "POST", `/journal/${note}/materials`, { kind: "file", title: "Guide", libraryId: fileId });
    const picker = async () => (await req(p, "GET", "/materials/library")).body.map((x: any) => x.title);
    expect((await attach()).body.error.code).toBe("PAID_ITEM");
    expect(await picker()).not.toContain("Not for sharing");
    await buy(p, "resource", id);
    expect((await attach()).status).toBe(201);
    expect(await picker()).toContain("Not for sharing");

    const e = await req(o.admin, "POST", "/events", { name: "Leaders", kind: "conference", venue: "Main hall", startsOn: "2030-05-01", endsOn: "2030-05-02" });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect((await req(o.admin, "POST", `/events/${e.body.id}/materials`, { title: "Guide", libraryId: fileId, release: "now" })).body.error.code).toBe("PAID_ITEM");
  });

  it("opens a paid course's files to its learners, and preview files to everyone", async () => {
    const [closed, open] = [await upload(o.admin, "lesson words"), await upload(o.admin, "preview words")];
    const c = await course();
    await req(o.admin, "POST", `/training/${c.id}/lessons`, { title: "Notes", fileId: closed });
    await req(o.admin, "POST", `/training/${c.id}/lessons`, { title: "Try it", fileId: open, preview: true });
    const p = await o.member("Lesson Reader");
    const get = async (f: string) => (await req(p, "GET", `/library/${f}/download`)).status;
    expect([await get(closed), await get(open)]).toEqual([403, 200]);
    const ref = await buy(p, "course", c.id);
    expect(await get(closed)).toBe(200);
    await refund(ref);
    expect(await get(closed)).toBe(403);
  });

  it("stays with buyers when it is taken off sale, and cannot be deleted from under them", async () => {
    const id = await item();
    const [p, q] = [await o.member("Keeper"), await o.member("Browser")];
    await buy(p, "resource", id);
    expect((await req(o.admin, "DELETE", `/resources/${id}`)).body.error.code).toBe("HAS_BUYERS");
    expect((await req(q, "PUT", `/resources/${id}/off-sale`, { off: true })).status).toBe(403);
    expect((await req(o.admin, "PUT", `/resources/${id}/off-sale`, { off: true })).body.offSale).toBe(true);
    expect(await resource(p, id)).toMatchObject({ locked: false });
    expect(await resource(q, id)).toBeUndefined();
    expect((await start(q, "resource", id)).status).toBe(404);
    await req(o.admin, "PUT", `/resources/${id}/off-sale`, { off: false });
    expect((await resource(q, id)).sale.onSale).toBe(true);
  });

  it("keeps working for buyers, and locked to others, when the plan lapses", async () => {
    const id = await item();
    const [p, q] = [await o.member("Paid Up"), await o.member("Not Yet")];
    await buy(p, "resource", id);
    await setOrg({ plan: "basic" });
    expect(await resource(p, id)).toMatchObject({ locked: false });
    expect(await resource(q, id)).toMatchObject({ locked: true, url: null, sale: { onSale: false } });
    expect((await start(q, "resource", id)).body.error.code).toBe("NOT_ON_SALE");
  });

  it("asks for an email when the account has none, and can have no end date", async () => {
    const id = await item({ sale: { ...SALE, accessMonths: null } });
    const p = await o.member("No Email", null);
    expect((await start(p, "resource", id)).body.error.code).toBe("EMAIL_NEEDED");
    await buy(p, "resource", id, { email: "receipt@paid.test" });
    expect(initialized.at(-1)!.email).toBe("receipt@paid.test");
    expect((await resource(p, id)).sale).toMatchObject({ access: "active", until: null });
  });
});

describe("the records", () => {
  it("lists each sale for administrators, and each receipt for its buyer", async () => {
    const id = await item({ title: "Prayer guide" });
    const p = await o.member("Receipt Holder");
    const ref = await buy(p, "resource", id);
    expect((await sales())[0]).toMatchObject({ fullName: "Receipt Holder", kind: "resource", item: "Prayer guide", amountKobo: PRICE, reference: ref, paidTwice: false, removed: false, declined: false });
    const csv = (await req(o.admin, "GET", "/admin/access/sales.csv")).body as string;
    expect(csv.split("\n")[0]).toContain("For");
    expect(csv.split("\n").find((l) => l.includes(ref))).toContain("Prayer guide");
    const mine = (await req(p, "GET", "/me/receipts")).body;
    expect(mine).toEqual([expect.objectContaining({ kind: "resource", itemId: id, item: "Prayer guide", churchName: "Grace Chapel", reference: ref })]);
    expect((await req(p, "GET", "/admin/access/sales")).status).toBe(403);
    await refund(ref);
    expect((await resource(p, id)).locked).toBe(true);
    expect((await req(p, "GET", "/me/receipts")).body[0].refundedAt).not.toBeNull();
  });

  it("keeps organizations apart", async () => {
    const [id, c] = [await item(), await course()];
    const other = await org("Hope House");
    expect((await start(other.admin, "resource", id)).status).toBe(404);
    expect((await start(other.admin, "course", c.id)).status).toBe(404);
    expect((await req(other.admin, "PUT", `/resources/${id}/off-sale`, { off: true })).status).toBe(404);
    expect((await req(other.admin, "GET", "/admin/access/sales")).body.sales).toEqual([]);
    const s = (await sales())[0];
    expect((await req(other.admin, "POST", `/admin/access/sales/${s.id}/refunded`, { note: "Not ours" })).status).toBe(404);
  });

  it("does not count buying something as paying to join", async () => {
    const id = await item();
    const p = await o.member("Moved Back");
    await buy(p, "resource", id);
    expect((await paidPeople(o.id, [p.id])).has(p.id)).toBe(false);
  });
});
