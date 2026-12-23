// Plans and Paystack payments, end to end through the HTTP API against the
// daveup_test database. Paystack itself is replaced by a recorder that plays
// its part (payment page, verify, card charges); everything else is real.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { deliverPending } from "../src/lib/notify";
import { setPaystack, type Paystack, type PaystackTxn } from "../src/lib/paystack";
import { runBilling } from "../src/modules/billing";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
const emails: EmailMessage[] = [];
let phoneSeq = 500;

const SECRET = "sk_test_billing_suite";

// ---------- Paystack stand-in ----------
const txns = new Map<string, PaystackTxn>();
const initialized: Parameters<Paystack["initialize"]>[0][] = [];
const charges: Parameters<Paystack["chargeAuthorization"]>[0][] = [];
let declineCharges = false;

function txn(reference: string, amountKobo: number, status: string, channel = "card"): PaystackTxn {
  return {
    id: Math.floor(Math.random() * 1e9),
    status,
    reference,
    amountKobo,
    currency: "NGN",
    paidAt: status === "success" ? new Date().toISOString() : null,
    channel,
    gatewayResponse: status === "success" ? "Approved" : "Declined",
    customerCode: "CUS_test",
    authorization: channel === "card" ? { code: "AUTH_test", reusable: true, label: "Visa ending 4081" } : null,
  };
}

const paystack: Paystack = {
  initialize: async (p) => {
    initialized.push(p);
    return { authorizationUrl: `https://checkout.paystack.com/${p.reference}` };
  },
  verify: async (reference) => txns.get(reference) ?? null,
  chargeAuthorization: async (p) => {
    charges.push(p);
    const t = txn(p.reference, p.amountKobo, declineCharges ? "failed" : "success");
    txns.set(p.reference, t);
    return t;
  },
  banks: async () => [],
  resolveAccount: async () => null,
  createSubaccount: async () => ({ code: "ACCT_unused" }),
};

/** The person pays on Paystack's page. */
function payOnPaystack(reference: string, opts: { amountKobo?: number; channel?: string } = {}) {
  const init = initialized.find((i) => i.reference === reference)!;
  txns.set(reference, txn(reference, opts.amountKobo ?? init.amountKobo, "success", opts.channel));
}

// ---------- HTTP helpers ----------
type Res = { status: number; body: any };
type Person = { token: string; personId: string };

async function call(token: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const res = await app.inject({ method: method as "GET", url, payload: payload as any, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  let body: any = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch {
    body = res.body;
  }
  return { status: res.statusCode, body };
}

async function signIn(name: string): Promise<Person> {
  const phone = `0806${String(++phoneSeq).padStart(7, "0")}`;
  await call(null, "POST", "/auth/otp/request", { phone });
  const v = await call(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  expect(v.status).toBe(200);
  await call(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}

async function church(name: string, memberNames: string[]) {
  const admin = await signIn(`${name} Admin`);
  // Billing emails go to administrators' verified email addresses.
  await ownerDb.updateTable("person").set({ email: `admin-${phoneSeq}@church.example`, email_verified_at: new Date() }).where("id", "=", admin.personId).execute();
  const c = await call(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  const members: Person[] = [];
  for (const n of memberNames) {
    const p = await signIn(n);
    expect((await call(p.token, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "grow" })).status).toBe(201);
    members.push(p);
  }
  for (const m of (await call(admin.token, "GET", "/admin/approvals")).body.members) {
    expect((await call(admin.token, "POST", `/admin/members/${m.membershipId}/approve`, {})).status).toBe(200);
  }
  return { admin, members, churchId: c.body.church.id as string };
}

async function deliveredTo(subjectPart: string): Promise<EmailMessage[]> {
  await deliverPending(100);
  return emails.filter((e) => e.subject.includes(subjectPart));
}

const setBilling = (churchId: string, values: Record<string, unknown>) => ownerDb.updateTable("church_billing").set(values as any).where("church_id", "=", churchId).execute();

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void sentCodes.set(phone, code) });
  setEmailSender({ send: async (m) => void emails.push(m) });
  (config.paystack as { secretKey: string }).secretKey = SECRET;
  setPaystack(paystack);
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  setPaystack(null);
  await app?.close();
  await closeDbs();
});

let grace: Awaited<ReturnType<typeof church>>;

/** Ask for discipler status and have the administrator approve it (uses a leader seat). */
async function makeLeader(p: Person) {
  await call(p.token, "POST", "/discipler-status/request");
  const reqs = (await call(grace.admin.token, "GET", "/admin/approvals")).body.disciplerRequests;
  const r = reqs.find((x: any) => x.personId === p.personId) ?? reqs[0];
  return call(grace.admin.token, "POST", `/admin/discipler-status/${r.id}/approve`, {});
}

const PRO5 = { plan: "pro", interval: "month", seats: 5, memberPacks: 0 };

describe("Basic plan", () => {
  it("starts every organization free on Basic: 1 leader, 3 members, unlimited cells", async () => {
    grace = await church("Grace Billing", ["Ada Pay", "Ben Pay", "Cy Pay"]);
    const b = await call(grace.admin.token, "GET", "/billing");
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ plan: "basic", status: "free", seats: 1, memberPacks: 0, onlinePayments: true, limits: { disciplers: 1, disciples: 3, cells: null } });
    for (const n of [1, 2, 3, 4]) {
      expect((await call(grace.admin.token, "POST", "/cells", { name: `Cell ${n}` })).status).toBe(201);
    }
  });

  it("is only for administrators", async () => {
    expect((await call(grace.members[0]!.token, "GET", "/billing")).status).toBe(403);
    expect((await call(grace.members[0]!.token, "POST", "/billing/checkout", PRO5)).status).toBe(403);
  });

  it("stops a second leader, with a clear reason", async () => {
    expect((await makeLeader(grace.members[0]!)).status).toBe(200);
    const r = await makeLeader(grace.members[1]!);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("PLAN_LIMIT");
    expect(r.body.error.message).toContain("Basic plan allows 1 leaders");
  });
});

describe("paying for Pro", () => {
  let reference: string;

  it("quotes per leader, with member packs, and yearly prices", async () => {
    const m = await call(grace.admin.token, "POST", "/billing/quote", PRO5);
    expect(m.body).toMatchObject({ mode: "pay", amountKobo: 25_000_00 });
    const y = await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, interval: "year", memberPacks: 1 });
    expect(y.body.amountKobo).toBe(250_000_00 + 18_000_00);
    expect((await call(grace.admin.token, "POST", "/billing/quote", { plan: "basic", interval: "month", seats: 1, memberPacks: 0 })).body.mode).toBe("none");
    expect((await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, seats: 10 })).body.error.code).toBe("START_MAX");
    // Pro starts at 5 leaders and comes in groups of 5; Standard is no longer sold.
    expect((await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, seats: 3 })).status).toBe(400);
    expect((await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, seats: 7 })).status).toBe(400);
    expect((await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, plan: "standard" })).status).toBe(400);
  });

  it("needs a billing email for the receipt", async () => {
    await ownerDb.updateTable("person").set({ email: null, email_verified_at: null }).where("id", "=", grace.admin.personId).execute();
    await setBilling(grace.churchId, { billing_email: null });
    const r = await call(grace.admin.token, "POST", "/billing/checkout", PRO5);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("NO_BILLING_EMAIL");
    expect((await call(grace.admin.token, "PUT", "/billing/contact", { email: "Accounts@Grace.example" })).body.billingEmail).toBe("accounts@grace.example");
    await ownerDb.updateTable("person").set({ email: "admin@grace.example", email_verified_at: new Date() }).where("id", "=", grace.admin.personId).execute();
  });

  it("sends the administrator to Paystack with the right amount", async () => {
    const r = await call(grace.admin.token, "POST", "/billing/checkout", PRO5);
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("pay");
    reference = r.body.reference;
    expect(r.body.authorizationUrl).toBe(`https://checkout.paystack.com/${reference}`);
    const init = initialized.at(-1)!;
    expect(init).toMatchObject({ email: "accounts@grace.example", amountKobo: 25_000_00, reference });
    expect(init.callbackUrl).toMatch(/\/admin\/billing\/return$/);
    // Nothing changes until Paystack confirms.
    expect((await call(grace.admin.token, "GET", "/billing")).body.plan).toBe("basic");
  });

  it("does not activate a payment Paystack has not confirmed", async () => {
    const v = await call(grace.admin.token, "POST", "/billing/verify", { reference });
    expect(v.body.status).toBe("pending");
    expect((await call(grace.admin.token, "GET", "/billing")).body.plan).toBe("basic");
  });

  it("activates Pro once paid, and emails a receipt", async () => {
    payOnPaystack(reference);
    const v = await call(grace.admin.token, "POST", "/billing/verify", { reference });
    expect(v.body).toMatchObject({ status: "success", plan: "pro" });
    const b = (await call(grace.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ plan: "pro", seats: 5, status: "active", interval: "month", card: "Visa ending 4081", periodPriceKobo: 25_000_00, limits: { disciplers: 5, disciples: 60, cells: null } });
    expect(b.payments[0]).toMatchObject({ reference, status: "success", amountKobo: 25_000_00, seats: 5 });
    expect((await makeLeader(grace.members[1]!)).status).toBe(200);
    const receipts = await deliveredTo("Receipt: ₦25,000");
    expect(receipts).toHaveLength(1);
    expect(receipts[0]!.text).toContain(reference);
  });

  it("applies a payment once, however often it is confirmed", async () => {
    expect((await call(grace.admin.token, "POST", "/billing/verify", { reference })).body.status).toBe("success");
    const body = Buffer.from(JSON.stringify({ event: "charge.success", data: { reference } }));
    const sig = createHmac("sha512", SECRET).update(body).digest("hex");
    const w = await call(null, "POST", "/billing/paystack/webhook", body, { "content-type": "application/json", "x-paystack-signature": sig });
    expect(w.status).toBe(200);
    expect(await deliveredTo("Receipt: ₦25,000")).toHaveLength(1);
    const paid = await ownerDb.selectFrom("billing_payment").select("id").where("church_id", "=", grace.churchId).where("status", "=", "success").execute();
    expect(paid).toHaveLength(1);
  });

  it("rejects webhooks without Paystack's signature", async () => {
    const body = Buffer.from(JSON.stringify({ event: "charge.success", data: { reference } }));
    const w = await call(null, "POST", "/billing/paystack/webhook", body, { "content-type": "application/json", "x-paystack-signature": "00".repeat(64) });
    expect(w.status).toBe(401);
  });

  it("will not see another organization's payment", async () => {
    const other = await church("Other Billing", []);
    expect((await call(other.admin.token, "POST", "/billing/verify", { reference })).status).toBe(404);
  });
});

describe("changing plan", () => {
  it("charges only the difference when adding leaders mid-period", async () => {
    const q = (await call(grace.admin.token, "POST", "/billing/quote", { ...PRO5, seats: 10 })).body;
    expect(q.mode).toBe("pay");
    expect(q.periodPriceKobo).toBe(50_000_00);
    expect(q.creditKobo).toBeGreaterThan(24_000_00);
    expect(q.amountKobo).toBe(50_000_00 - q.creditKobo);
  });

  it("schedules a smaller plan for the end of the paid period, and can undo it", async () => {
    const r = await call(grace.admin.token, "POST", "/billing/checkout", { plan: "basic", interval: "month", seats: 1, memberPacks: 0 });
    expect(r.body.mode).toBe("schedule");
    let b = (await call(grace.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ status: "canceling", plan: "pro" });
    b = (await call(grace.admin.token, "POST", "/billing/resume")).body;
    expect(b.status).toBe("active");
  });

  it("refuses a payment for the wrong amount", async () => {
    const r = await call(grace.admin.token, "POST", "/billing/checkout", { ...PRO5, memberPacks: 2 });
    payOnPaystack(r.body.reference, { amountKobo: 100_00 });
    expect((await call(grace.admin.token, "POST", "/billing/verify", { reference: r.body.reference })).body.status).toBe("failed");
    expect((await call(grace.admin.token, "GET", "/billing")).body.memberPacks).toBe(0);
  });
});

describe("leader seats in use", () => {
  it("never sells fewer paid seats than the leaders an organization has", async () => {
    const big = await church("Many Leaders Billing", ["L1 Pay", "L2 Pay", "L3 Pay", "L4 Pay", "L5 Pay", "L6 Pay"]);
    // Six approved leaders (as if a staff grant had allowed them).
    await ownerDb
      .insertInto("discipler_status")
      .values(big.members.map((m) => ({ church_id: big.churchId, person_id: m.personId, status: "approved" as const, note: null, requested_at: new Date(), decided_at: new Date(), decided_by: null })))
      .execute();
    const r = await call(big.admin.token, "POST", "/billing/quote", PRO5);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("SEATS_IN_USE");
    expect(r.body.error.message).toContain("6 leaders");
    expect((await call(big.admin.token, "POST", "/billing/checkout", PRO5)).body.error.code).toBe("SEATS_IN_USE");
    // Basic is still allowed: its limits stop new leaders, nobody is removed.
    expect((await call(big.admin.token, "POST", "/billing/quote", { plan: "basic", interval: "month", seats: 1, memberPacks: 0 })).status).toBe(200);
  });
});

describe("renewals, grace and Basic", () => {
  it("charges the saved card when the period ends", async () => {
    await setBilling(grace.churchId, { period_end: new Date(Date.now() - 60_000) });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ authorizationCode: "AUTH_test", email: "accounts@grace.example", amountKobo: 25_000_00 });
    const b = (await call(grace.admin.token, "GET", "/billing")).body;
    expect(b.status).toBe("active");
    expect(new Date(b.periodEnd).getTime()).toBeGreaterThan(Date.now() + 20 * 86_400_000);
    expect(b.payments[0]).toMatchObject({ kind: "renewal", status: "success" });
  });

  it("renews with a scheduled smaller number of leaders", async () => {
    // Ten leaders now (adding to an active plan is allowed), five from the next period.
    const up = await call(grace.admin.token, "POST", "/billing/checkout", { ...PRO5, seats: 10 });
    payOnPaystack(up.body.reference);
    await call(grace.admin.token, "POST", "/billing/verify", { reference: up.body.reference });
    expect((await call(grace.admin.token, "POST", "/billing/checkout", PRO5)).body.mode).toBe("schedule");
    expect((await call(grace.admin.token, "GET", "/billing")).body.nextChange).toMatchObject({ plan: "pro", seats: 5 });
    await setBilling(grace.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)!.amountKobo).toBe(25_000_00);
    expect((await call(grace.admin.token, "GET", "/billing")).body).toMatchObject({ seats: 5, nextChange: null });
  });

  it("gives 14 days of grace when the card is declined", async () => {
    declineCharges = true;
    await setBilling(grace.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    const b = (await call(grace.admin.token, "GET", "/billing")).body;
    expect(b.status).toBe("grace");
    expect(b.plan).toBe("pro");
    const days = (new Date(b.graceUntil).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13);
    expect(days).toBeLessThanOrEqual(14);
    expect(await deliveredTo("Payment failed")).toHaveLength(1);
    // Retried once a day, not on every run.
    const before = charges.length;
    await runBilling();
    expect(charges.length).toBe(before);
  });

  it("returns the organization to Basic after grace, keeping everyone it has", async () => {
    await setBilling(grace.churchId, { grace_until: new Date(Date.now() - 60_000) });
    await runBilling();
    const b = (await call(grace.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ status: "free", plan: "basic", limits: { disciplers: 1 } });
    expect(b.usage.disciplers).toBe(2);
    expect((await makeLeader(grace.members[2]!)).status).toBe(409);
    expect(await deliveredTo("is now on DaveUp Basic")).toHaveLength(1);
  });

  it("reminds organizations without a saved card before the period ends", async () => {
    declineCharges = false;
    const r = await call(grace.admin.token, "POST", "/billing/checkout", PRO5);
    payOnPaystack(r.body.reference, { channel: "bank_transfer" });
    expect((await call(grace.admin.token, "POST", "/billing/verify", { reference: r.body.reference })).body.status).toBe("success");
    await call(grace.admin.token, "POST", "/billing/remove-card");
    await setBilling(grace.churchId, { period_end: new Date(Date.now() + 2 * 86_400_000) });
    await runBilling();
    await runBilling();
    expect(await deliveredTo("renews on")).toHaveLength(1);
  });
});

describe("DaveUp staff", () => {
  it("can grant a plan until a date, and it ends by itself", async () => {
    const staff = await signIn("Staff Person");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.personId).execute();
    expect((await call(grace.admin.token, "POST", `/staff/churches/${grace.churchId}/plan`, { plan: "campus" })).status).toBe(403);
    const until = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
    await ownerDb.updateTable("church").set({ status: "verified" }).where("id", "=", grace.churchId).execute();
    const r = await call(staff.token, "POST", `/staff/churches/${grace.churchId}/plan`, { plan: "campus", seats: 10, memberPacks: 2, until, note: "Pilot" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "granted", plan: "campus", grantedNote: "Pilot", limits: { disciplers: 10, disciples: 144 } });
    const net = await call(staff.token, "POST", `/staff/churches/${grace.churchId}/plan`, { plan: "network", seats: 0 });
    expect(net.body.limits).toEqual({ disciplers: null, disciples: null, cells: null });
    await call(staff.token, "POST", `/staff/churches/${grace.churchId}/plan`, { plan: "campus", seats: 10, until });
    await setBilling(grace.churchId, { granted_until: new Date(Date.now() - 1000) });
    await runBilling();
    expect((await call(grace.admin.token, "GET", "/billing")).body).toMatchObject({ status: "free", plan: "basic" });
  });

  it("receives Campus and Network enquiries by email", async () => {
    const staffEmail = "staff@daveup.example";
    const s = await ownerDb.selectFrom("person").select("id").where("staff_role_id", "is not", null).executeTakeFirstOrThrow();
    await ownerDb.updateTable("person").set({ email: staffEmail, email_verified_at: new Date() }).where("id", "=", s.id).execute();
    const r = await call(grace.admin.token, "POST", "/billing/enquiry", { plan: "network", message: "We are a network of 14 churches in Akwa Ibom." });
    expect(r.status).toBe(200);
    const mail = (await deliveredTo("Network enquiry")).find((m) => m.to === staffEmail);
    expect(mail?.text).toContain("14 churches in Akwa Ibom");
    expect((await call(grace.admin.token, "POST", "/billing/enquiry", { plan: "campus", message: "Second message straight away" })).status).toBe(429);
  });
});

describe("coupons", () => {
  let staff: Person;
  let other: Awaited<ReturnType<typeof church>>;

  it("are made by DaveUp staff only", async () => {
    staff = await signIn("Coupon Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.personId).execute();
    expect((await call(grace.admin.token, "POST", "/staff/coupons", { code: "HALF", kind: "percent", value: 50 })).status).toBe(403);
    const c = await call(staff.token, "POST", "/staff/coupons", { code: "half", kind: "percent", value: 50, payments: 2, maxRedemptions: 5 });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ code: "HALF", kind: "percent", value: 50, payments: 2, redemptions: 0, active: true });
    expect((await call(staff.token, "POST", "/staff/coupons", { code: "HALF", kind: "percent", value: 10 })).status).toBe(409);
    expect((await call(staff.token, "POST", "/staff/coupons", { code: "FREE", kind: "amount", value: 25000 })).status).toBe(201);
  });

  it("takes the discount off the quote and the payment, and says why a code fails", async () => {
    other = await church("Coupon Church", []);
    const bad = (await call(other.admin.token, "POST", "/billing/quote", { ...PRO5, couponCode: "NOPE" })).body;
    expect(bad).toMatchObject({ amountKobo: 25_000_00, discountKobo: 0, coupon: null, couponError: "That code is not valid." });
    const q = (await call(other.admin.token, "POST", "/billing/quote", { ...PRO5, couponCode: "half" })).body;
    expect(q).toMatchObject({ amountKobo: 12_500_00, discountKobo: 12_500_00, coupon: { code: "HALF", label: "50% off 2 payments" } });
    expect((await call(other.admin.token, "POST", "/billing/checkout", { ...PRO5, couponCode: "NOPE" })).body.error.code).toBe("COUPON");
    const r = await call(other.admin.token, "POST", "/billing/checkout", { ...PRO5, couponCode: "HALF" });
    expect(initialized.at(-1)).toMatchObject({ amountKobo: 12_500_00, reference: r.body.reference });
    payOnPaystack(r.body.reference);
    expect((await call(other.admin.token, "POST", "/billing/verify", { reference: r.body.reference })).body.status).toBe("success");
    // Used once per organization, and the second payment is discounted too.
    expect((await call(other.admin.token, "POST", "/billing/quote", { ...PRO5, seats: 10, couponCode: "HALF" })).body.couponError).toBe("Your organization has already used that code.");
    await setBilling(other.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 12_500_00 });
    await setBilling(other.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 25_000_00 });
  });

  it("starts the plan without a payment page when a coupon covers it all", async () => {
    const free = await church("Free Coupon Church", []);
    const r = await call(free.admin.token, "POST", "/billing/checkout", { ...PRO5, couponCode: "FREE" });
    expect(r.body).toMatchObject({ mode: "none", authorizationUrl: null });
    const b = (await call(free.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ plan: "pro", seats: 5, status: "active" });
    expect(b.payments[0]).toMatchObject({ amountKobo: 0, status: "success", channel: "coupon" });
  });

  it("can be switched off", async () => {
    const list = (await call(staff.token, "GET", "/staff/coupons")).body;
    const half = list.find((c: any) => c.code === "HALF");
    expect(half.redemptions).toBe(1);
    expect((await call(staff.token, "PUT", `/staff/coupons/${half.id}`, { active: false })).body.active).toBe(false);
    const fresh = await church("Late Church", []);
    expect((await call(fresh.admin.token, "POST", "/billing/quote", { ...PRO5, couponCode: "HALF" })).body.couponError).toBe("That code is not valid.");
  });
});

describe("retiring Standard (migration 0031)", () => {
  it("moves Standard subscriptions to Pro at the same price, and keeps their seats", async () => {
    const old = await church("Old Standard Church", []);
    const end = new Date(Date.now() + 10 * 86_400_000);
    await setBilling(old.churchId, { status: "active", plan: "standard", seats: 3, interval: "month", period_start: new Date(), period_end: end, period_price_kobo: 15_000_00, next_plan: "standard", next_seats: 3, next_interval: "month" });
    await ownerDb.updateTable("church").set({ plan: "standard", seats: 3 }).where("id", "=", old.churchId).execute();
    const file = new URL("../src/db/migrations/0031_retire_standard.sql", import.meta.url);
    await sql.raw(readFileSync(file, "utf8")).execute(ownerDb);
    const b = (await call(old.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ plan: "pro", seats: 3, status: "active", nextChange: { plan: "pro", seats: 3 } });
    const c = await ownerDb.selectFrom("church").select(["plan", "seats"]).where("id", "=", old.churchId).executeTakeFirstOrThrow();
    expect(c).toEqual({ plan: "pro", seats: 3 });
    // It renews online at Pro's price, which is Standard's old price.
    await setBilling(old.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null, auth_code: "AUTH_test", auth_label: "Visa ending 4081", billing_email: "accounts@old.example" });
    declineCharges = false;
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 15_000_00 });
  });
});

describe("coupons for chosen plans, saved codes, grants and sales leads (migration 0032)", () => {
  let staff: Person;
  const backdateEnquiries = (churchId: string) =>
    ownerDb.updateTable("audit_log").set({ created_at: new Date(Date.now() - 3_600_000) }).where("church_id", "=", churchId).where("action", "=", "billing.enquiry").execute();

  it("limits a coupon to the plans staff choose", async () => {
    staff = await signIn("Sales Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "=", staff.personId).execute();
    expect((await call(staff.token, "POST", "/staff/coupons", { code: "BADPLAN", kind: "percent", value: 10, plans: ["basic"] })).status).toBe(400);
    const c = await call(staff.token, "POST", "/staff/coupons", { code: "CAMPUS20", kind: "percent", value: 20, plans: ["campus", "network"] });
    expect(c.body).toMatchObject({ code: "CAMPUS20", plans: ["campus", "network"] });
    expect((await call(staff.token, "POST", "/staff/coupons", { code: "SAVE30", kind: "percent", value: 30, plans: ["pro"] })).body.plans).toEqual(["pro"]);
    expect((await call(staff.token, "POST", "/staff/coupons", { code: "RENEW10", kind: "percent", value: 10 })).body.plans).toEqual([]);
    const org = await church("Plan Coupon Church", []);
    const q = (await call(org.admin.token, "POST", "/billing/quote", { ...PRO5, couponCode: "CAMPUS20" })).body;
    expect(q).toMatchObject({ amountKobo: 25_000_00, coupon: null, couponError: "That code is for Campus and Network, not Pro." });
    expect((await call(org.admin.token, "POST", "/billing/checkout", { ...PRO5, couponCode: "CAMPUS20" })).body.error.code).toBe("COUPON");
  });

  it("uses a code saved in Plan and billing at the next checkout, then clears it", async () => {
    const org = await church("Saved Code Church", []);
    expect((await call(org.admin.token, "PUT", "/billing/coupon", { code: "NOPE" })).body.error.code).toBe("COUPON");
    const saved = await call(org.admin.token, "PUT", "/billing/coupon", { code: "save30" });
    expect(saved.body.savedCoupon).toEqual({ code: "SAVE30", label: "30% off the first payment · Pro only" });
    const q = (await call(org.admin.token, "POST", "/billing/quote", PRO5)).body;
    expect(q).toMatchObject({ amountKobo: 17_500_00, discountKobo: 7_500_00, coupon: { code: "SAVE30" } });
    const r = await call(org.admin.token, "POST", "/billing/checkout", PRO5);
    expect(initialized.at(-1)).toMatchObject({ amountKobo: 17_500_00, reference: r.body.reference });
    payOnPaystack(r.body.reference);
    expect((await call(org.admin.token, "POST", "/billing/verify", { reference: r.body.reference })).body.status).toBe("success");
    expect((await call(org.admin.token, "GET", "/billing")).body.savedCoupon).toBeNull();
    const save30 = (await call(staff.token, "GET", "/staff/coupons")).body.find((c: any) => c.code === "SAVE30");
    expect(save30.redemptions).toBe(1);
  });

  it("uses a saved code at the next renewal, once", async () => {
    const org = await church("Renewal Code Church", []);
    const r = await call(org.admin.token, "POST", "/billing/checkout", PRO5);
    payOnPaystack(r.body.reference);
    await call(org.admin.token, "POST", "/billing/verify", { reference: r.body.reference });
    await call(org.admin.token, "PUT", "/billing/coupon", { code: "RENEW10" });
    await setBilling(org.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 22_500_00 });
    const b = (await call(org.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ status: "active", savedCoupon: null });
    await setBilling(org.churchId, { period_end: new Date(Date.now() - 60_000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 25_000_00 });
  });

  it("does not let a saved code that no longer applies block a payment", async () => {
    const org = await church("Wrong Plan Code Church", []);
    await call(org.admin.token, "PUT", "/billing/coupon", { code: "CAMPUS20" });
    const q = (await call(org.admin.token, "POST", "/billing/quote", PRO5)).body;
    expect(q).toMatchObject({ amountKobo: 25_000_00, coupon: null, couponError: "Your saved code CAMPUS20 was not used: That code is for Campus and Network, not Pro." });
    expect((await call(org.admin.token, "POST", "/billing/checkout", PRO5)).body.mode).toBe("pay");
    expect((await call(org.admin.token, "PUT", "/billing/coupon", { code: null })).body.savedCoupon).toBeNull();
  });

  it("starts Campus only for a verified fellowship", async () => {
    const org = await church("New Fellowship", []);
    const set = (body: object) => call(staff.token, "POST", `/staff/churches/${org.churchId}/plan`, body);
    const status = (s: "unverified" | "verified") => ownerDb.updateTable("church").set({ status: s }).where("id", "=", org.churchId).execute();
    await status("unverified");
    const no = await set({ plan: "campus", seats: 10 });
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe("NEEDS_VERIFICATION");
    expect((await call(org.admin.token, "GET", "/billing")).body.plan).toBe("basic");
    // Other plans don't need it.
    expect((await set({ plan: "pro", seats: 5 })).status).toBe(200);
    await status("verified");
    expect((await set({ plan: "campus", seats: 10 })).body.plan).toBe("campus");
    // Already on Campus: seats can still be changed while it is checked again.
    await status("unverified");
    expect((await set({ plan: "campus", seats: 15 })).body.seats).toBe(15);
  });

  it("marks a staff grant Billed or Complimentary", async () => {
    const org = await church("Agreement Church", []);
    await ownerDb.updateTable("church").set({ status: "verified" }).where("id", "=", org.churchId).execute();
    const billed = await call(staff.token, "POST", `/staff/churches/${org.churchId}/plan`, { plan: "campus", seats: 10, billing: "billed", note: "Campus agreement" });
    expect(billed.body).toMatchObject({ status: "granted", plan: "campus", grantedBilled: true });
    const comp = await call(staff.token, "POST", `/staff/churches/${org.churchId}/plan`, { plan: "pro", seats: 5 });
    expect(comp.body).toMatchObject({ status: "granted", grantedBilled: false });
    expect((await call(staff.token, "POST", `/staff/churches/${org.churchId}/plan`, { plan: "basic", billing: "billed" })).body).toMatchObject({ status: "free", grantedBilled: false });
  });

  it("turns Talk to us requests into one open sales lead per organization", async () => {
    const org = await church("Lead Church", []);
    expect((await call(org.admin.token, "GET", "/staff/leads")).status).toBe(403);
    await call(org.admin.token, "POST", "/billing/enquiry", { plan: "campus", message: "We are a campus fellowship of 300.", phone: "08030000000" });
    let open = (await call(staff.token, "GET", "/staff/leads?status=open")).body.filter((l: any) => l.churchId === org.churchId);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ plan: "campus", status: "new", source: "in_app", requests: 1, contactPhone: "08030000000", churchName: "Lead Church" });
    expect(open[0].notes[0]).toMatchObject({ kind: "request", body: "We are a campus fellowship of 300." });

    // A second request adds to the same lead.
    await backdateEnquiries(org.churchId);
    await call(org.admin.token, "POST", "/billing/enquiry", { plan: "network", message: "Actually we have 6 branches too." });
    open = (await call(staff.token, "GET", "/staff/leads?status=open")).body.filter((l: any) => l.churchId === org.churchId);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ plan: "network", requests: 2 });
    const leadId = open[0].id;

    const noted = await call(staff.token, "POST", `/staff/leads/${leadId}/notes`, { body: "Called, sending a quote" });
    expect(noted.body.notes.at(-1)).toMatchObject({ kind: "note", body: "Called, sending a quote", author: "Sales Staff" });
    expect((await call(staff.token, "PUT", `/staff/leads/${leadId}/status`, { status: "won" })).body.status).toBe("won");
    expect((await call(staff.token, "GET", "/staff/leads?status=open")).body.some((l: any) => l.churchId === org.churchId)).toBe(false);

    // After a lead closes, a new request opens a new lead; the old one cannot reopen beside it.
    await backdateEnquiries(org.churchId);
    await call(org.admin.token, "POST", "/billing/enquiry", { plan: "pro", message: "We need 60 leaders on Pro now." });
    const again = (await call(staff.token, "GET", "/staff/leads?status=open")).body.filter((l: any) => l.churchId === org.churchId);
    expect(again).toHaveLength(1);
    expect(again[0].id).not.toBe(leadId);
    expect((await call(staff.token, "PUT", `/staff/leads/${leadId}/status`, { status: "contacted" })).body.error.code).toBe("LEAD_OPEN");
  });
});
