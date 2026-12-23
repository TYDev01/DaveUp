// Paid access to join, end to end: the payout account, who can charge, paying,
// approving, refunds and what each side sees. Paystack is replaced by a
// recorder; the last test checks what the real client sends, against a local
// server.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb, withTenant } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender, type EmailMessage } from "../src/lib/email";
import { deliverPending } from "../src/lib/notify";
import { PaystackApi, setPaystack, type Paystack, type PaystackTxn } from "../src/lib/paystack";
import { runBilling } from "../src/modules/billing";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
const emails: EmailMessage[] = [];
let phoneSeq = 900;

const SECRET = "sk_test_access_suite";

// ---------- Paystack stand-in ----------
const txns = new Map<string, PaystackTxn>();
const initialized: Parameters<Paystack["initialize"]>[0][] = [];
const subaccounts: Parameters<Paystack["createSubaccount"]>[0][] = [];
const charges: Parameters<Paystack["chargeAuthorization"]>[0][] = [];
const declineCharges = false;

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
  banks: async () => [
    { code: "058", name: "Guaranty Trust Bank" },
    { code: "044", name: "Access Bank" },
  ],
  resolveAccount: async (p) => (p.accountNumber.startsWith("9") ? null : { accountName: `GRACE CHAPEL ${p.accountNumber.slice(-4)}` }),
  createSubaccount: async (p) => {
    subaccounts.push(p);
    return { code: `ACCT_${subaccounts.length}` };
  },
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
  const phone = `0805${String(++phoneSeq).padStart(7, "0")}`;
  await call(null, "POST", "/auth/otp/request", { phone });
  const v = await call(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  expect(v.status).toBe(200);
  await call(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}

async function church(name: string) {
  const admin = await signIn(`${name} Admin`);
  // Billing emails go to administrators' verified email addresses.
  await ownerDb.updateTable("person").set({ email: `admin-${phoneSeq}@church.example`, email_verified_at: new Date() }).where("id", "=", admin.personId).execute();
  const c = await call(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  return { admin, churchId: c.body.church.id as string, code: c.body.church.joinCode as string };
}

async function deliveredTo(subjectPart: string): Promise<EmailMessage[]> {
  await deliverPending(100);
  return emails.filter((e) => e.subject.includes(subjectPart));
}


type Org = Awaited<ReturnType<typeof church>>;
const ACCOUNT = { bankCode: "058", accountNumber: "0123456789" };
const TERMS = "Full refund within 7 days. Ask the church office.";
const setChurch = (o: Org, values: Record<string, unknown>) => ownerDb.updateTable("church").set(values as any).where("id", "=", o.churchId).execute();
const setFeePercent = (n: number) => void ((config.paystack as { memberFeePercent: number }).memberFeePercent = n);
const join = (p: Person, o: Org) => call(p.token, "POST", "/churches/join", { code: o.code, participation: "grow" });
const pay = (p: Person, body: object = { email: "payer@home.example" }) => call(p.token, "POST", "/access/pay", body);
const verify = (p: Person, reference: string) => call(p.token, "POST", "/access/verify", { reference });
const status = async (p: Person) => (await call(p.token, "GET", "/access/status")).body;
const waiting = async (o: Org, p: Person) => (await call(o.admin.token, "GET", "/admin/approvals")).body.members.find((m: any) => m.personId === p.personId);
const decide = (o: Org, membershipId: string, what: string) => call(o.admin.token, "POST", `/admin/members/${membershipId}/${what}`, {});
const sales = async (o: Org) => (await call(o.admin.token, "GET", "/admin/access/sales")).body;
const settings = (o: Org, more: object = {}) => call(o.admin.token, "PUT", "/admin/access", { enabled: true, amountNaira: 5000, refundTerms: TERMS, ...more });

/** A verified Pro organization charging ₦5,000 to join. */
async function charging(name: string): Promise<Org> {
  const o = await church(name);
  await setChurch(o, { plan: "pro", status: "verified" });
  const c = await call(o.admin.token, "POST", "/admin/access/payout/check", ACCOUNT);
  expect((await call(o.admin.token, "PUT", "/admin/access/payout", { ...ACCOUNT, accountName: c.body.accountName })).status).toBe(200);
  expect((await settings(o)).body.active).toBe(true);
  return o;
}
async function joinAndPay(o: Org, name: string) {
  const p = await signIn(name);
  expect((await join(p, o)).status).toBe(201);
  const r = await pay(p);
  expect(r.body.mode, JSON.stringify(r.body)).toBe("pay");
  payOnPaystack(r.body.reference);
  expect((await verify(p, r.body.reference)).body.status).toBe("success");
  return { p, reference: r.body.reference as string };
}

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

describe("setting it up", () => {
  let o: Org;
  beforeAll(async () => {
    o = await church("Grace Chapel");
  });

  it("needs a Pro or Network plan, then DaveUp's verification", async () => {
    expect((await call(o.admin.token, "GET", "/admin/access")).body).toMatchObject({ allowed: false, verified: false, payout: null, enabled: false, active: false });
    for (const plan of ["basic", "campus"]) {
      await setChurch(o, { plan });
      expect((await call(o.admin.token, "POST", "/admin/access/payout/check", ACCOUNT)).body.error.code).toBe("PLAN_NEEDED");
      expect((await settings(o)).body.error.code).toBe("PLAN_NEEDED");
    }
    await setChurch(o, { plan: "pro" });
    expect((await call(o.admin.token, "POST", "/admin/access/payout/check", ACCOUNT)).body.error.code).toBe("NOT_VERIFIED");
    await setChurch(o, { status: "verified" });
    expect((await settings(o)).body.error.code).toBe("PAYOUT_NEEDED");
  });

  it("confirms the name on the account, and keeps only the last 4 digits", async () => {
    expect((await call(o.admin.token, "GET", "/admin/access/banks")).body.map((b: any) => b.code)).toEqual(["058", "044"]);
    expect((await call(o.admin.token, "POST", "/admin/access/payout/check", { bankCode: "058", accountNumber: "9999999999" })).body.error.code).toBe("ACCOUNT_NOT_FOUND");
    expect((await call(o.admin.token, "POST", "/admin/access/payout/check", { bankCode: "058", accountNumber: "123" })).status).toBe(400);
    expect((await call(o.admin.token, "PUT", "/admin/access/payout", { ...ACCOUNT, accountName: "SOMEONE ELSE" })).body.error.code).toBe("ACCOUNT_CHANGED");
    const r = await call(o.admin.token, "PUT", "/admin/access/payout", { ...ACCOUNT, accountName: "GRACE CHAPEL 6789" });
    expect(r.body.payout).toMatchObject({ bankName: "Guaranty Trust Bank", accountName: "GRACE CHAPEL 6789", last4: "6789" });
    expect(subaccounts.at(-1)).toMatchObject({ businessName: "Grace Chapel", ...ACCOUNT, platformPercent: 0 });
    const kept = JSON.stringify([await ownerDb.selectFrom("payout_account").selectAll().execute(), await ownerDb.selectFrom("audit_log").selectAll().execute(), await ownerDb.selectFrom("notification").selectAll().execute()]);
    expect(kept).not.toContain(ACCOUNT.accountNumber);
    expect(await deliveredTo("Payout account added")).toHaveLength(1);
  });

  it("tells every administrator when the account changes", async () => {
    const second = await signIn("Second Admin");
    await ownerDb.updateTable("person").set({ email: "second@church.example", email_verified_at: new Date(), notify_email: false }).where("id", "=", second.personId).execute();
    await ownerDb.insertInto("membership").values({ church_id: o.churchId, person_id: second.personId, status: "approved", participation: "both", is_admin: true } as any).execute();
    await call(o.admin.token, "PUT", "/admin/access/payout", { bankCode: "044", accountNumber: "0000001111", accountName: "GRACE CHAPEL 1111" });
    const told = await deliveredTo("Payout account changed");
    expect(told).toHaveLength(2);
    expect(JSON.stringify(told)).toContain("ending 1111");
  });

  it("limits how many accounts can be looked up", async () => {
    let r: Res = { status: 0, body: null };
    for (let i = 0; i < 11 && r.status !== 429; i++) r = await call(o.admin.token, "POST", "/admin/access/payout/check", ACCOUNT);
    expect(r.status).toBe(429);
  });

  it("needs a sensible fee and refund terms, and only administrators can touch it", async () => {
    expect((await settings(o, { amountNaira: 100 })).status).toBe(400);
    expect((await settings(o, { amountNaira: 1500.5 })).status).toBe(400);
    expect((await settings(o, { refundTerms: "No" })).status).toBe(400);
    expect((await settings(o)).body).toMatchObject({ enabled: true, amountKobo: 500_000, active: true });
    const outsider = await signIn("Outsider");
    for (const [m, u] of [["GET", "/admin/access"], ["GET", "/admin/access/sales"], ["GET", "/admin/access/sales.csv"], ["PUT", "/admin/access/payout"], ["PUT", "/admin/access"]] as const) expect((await call(outsider.token, m, u, m === "PUT" ? {} : undefined)).status, u).toBe(403);
  });
});

describe("joining", () => {
  let o: Org;
  beforeAll(async () => {
    o = await charging("Harvest House");
    await setChurch(o, { listed: true });
  });

  it("shows the fee and refund terms before anyone asks to join", async () => {
    const p = await signIn("Looking");
    const fee = { amountKobo: 500_000, refundTerms: TERMS };
    expect((await call(p.token, "GET", `/churches/lookup?code=${o.code}`)).body.accessFee).toEqual(fee);
    expect((await call(p.token, "GET", "/organizations/search?q=Harvest")).body[0].accessFee).toEqual(fee);
  });

  it("asks for the fee, pays the organization's own account, and still needs approval", async () => {
    const p = await signIn("Ada Payer");
    await join(p, o);
    expect(await status(p)).toMatchObject({ state: "due", amountKobo: 500_000, churchName: "Harvest House", email: null });
    const m = await waiting(o, p);
    expect(m.fee).toEqual({ amountKobo: 500_000, paid: false });
    expect((await decide(o, m.membershipId, "approve")).body.error.code).toBe("FEE_NOT_PAID");
    expect(await deliveredTo("Ada Payer asked to join")).toHaveLength(0);

    expect((await pay(p, {})).body.error.code).toBe("EMAIL_NEEDED");
    const r = await pay(p);
    const code = (await ownerDb.selectFrom("payout_account").select("subaccount_code").where("church_id", "=", o.churchId).executeTakeFirstOrThrow()).subaccount_code;
    expect(initialized.at(-1)).toMatchObject({ amountKobo: 500_000, email: "payer@home.example", payTo: { subaccount: code, platformFeeKobo: 0 } });
    expect(r.body.reference).toMatch(/^[A-Za-z0-9.=-]+$/);

    expect((await verify(p, r.body.reference)).body.status).toBe("pending");
    expect((await decide(o, m.membershipId, "approve")).status).toBe(409);
    payOnPaystack(r.body.reference);
    expect((await verify(p, r.body.reference)).body.status).toBe("success");
    expect((await status(p)).state).toBe("paid");
    expect(await deliveredTo("Ada Payer paid ₦5,000 to join")).toHaveLength(1);
    expect((await call(p.token, "GET", "/me")).body.membership.status).toBe("pending");
    expect((await decide(o, m.membershipId, "approve")).status).toBe(200);
    expect((await call(p.token, "GET", "/me")).body.membership.status).toBe("approved");
    expect((await call(p.token, "GET", "/me/receipts")).body).toMatchObject([{ churchName: "Harvest House", amountKobo: 500_000, reference: r.body.reference, refundedAt: null }]);
  });

  it("returns to the same Paystack page when Pay is pressed twice", async () => {
    const p = await signIn("Twice Tapper");
    await join(p, o);
    const a = await pay(p), b = await pay(p);
    expect(b.body).toEqual(a.body);
  });

  it("notices an earlier payment instead of charging again", async () => {
    const p = await signIn("Closed Tab");
    await join(p, o);
    const a = await pay(p);
    payOnPaystack(a.body.reference);
    const n = initialized.length;
    expect((await pay(p)).body.mode).toBe("paid");
    expect(initialized).toHaveLength(n);
  });

  it("starts a new payment after a failed one, and refuses to guess when Paystack is silent", async () => {
    const p = await signIn("Card Declined");
    await join(p, o);
    const a = await pay(p);
    txns.set(a.body.reference, txn(a.body.reference, 500_000, "failed"));
    expect((await verify(p, a.body.reference)).body.status).toBe("failed");
    setPaystack({ ...paystack, verify: async () => Promise.reject(new Error("down")) });
    expect((await pay(p)).status).toBe(502);
    setPaystack(paystack);
    const b = await pay(p);
    expect(b.body.mode).toBe("pay");
    expect(b.body.reference).not.toBe(a.body.reference);
  });

  it("does not count a payment of the wrong amount or currency", async () => {
    const p = await signIn("Wrong Amount");
    await join(p, o);
    const a = await pay(p);
    payOnPaystack(a.body.reference, { amountKobo: 100 });
    expect((await verify(p, a.body.reference)).body.status).toBe("failed");
    expect((await status(p)).state).toBe("due");
    txns.set(a.body.reference, { ...txn(a.body.reference, 500_000, "success"), currency: "USD" });
    expect((await verify(p, a.body.reference)).body.status).toBe("failed");
  });

  it("does not show one person's payment to another", async () => {
    const p = await signIn("Private Payer"), other = await signIn("Nosy");
    await join(p, o);
    const a = await pay(p);
    expect((await verify(other, a.body.reference)).status).toBe(404);
    expect((await call(other.token, "GET", "/me/receipts")).body).toEqual([]);
  });

  it("settles by webhook once, however many times it arrives", async () => {
    const p = await signIn("Webhook Payer");
    await join(p, o);
    const a = await pay(p);
    payOnPaystack(a.body.reference, { channel: "bank_transfer" });
    const body = JSON.stringify({ event: "charge.success", data: { reference: a.body.reference } });
    const hook = (sig: string) => app.inject({ method: "POST", url: "/billing/paystack/webhook", payload: body, headers: { "content-type": "application/json", "x-paystack-signature": sig } });
    expect((await hook("00")).statusCode).toBe(401);
    expect((await status(p)).state).toBe("due");
    const sig = createHmac("sha512", SECRET).update(body).digest("hex");
    for (let i = 0; i < 3; i++) expect((await hook(sig)).statusCode).toBe(200);
    expect((await status(p)).state).toBe("paid");
    expect(await deliveredTo("Webhook Payer paid")).toHaveLength(1);
  });

  it("finds a payment whose result never arrived, and gives up after two days", async () => {
    const p = await signIn("Missed Webhook"), q = await signIn("Never Paid");
    await join(p, o);
    await join(q, o);
    const a = await pay(p), b = await pay(q);
    payOnPaystack(a.body.reference);
    await runBilling(new Date(Date.now() + 10 * 60_000));
    const st = async (r: string) => (await ownerDb.selectFrom("access_payment").select("status").where("reference", "=", r).executeTakeFirstOrThrow()).status;
    expect([await st(a.body.reference), await st(b.body.reference)]).toEqual(["success", "pending"]);
    await runBilling(new Date(Date.now() + 3 * 86_400_000));
    expect(await st(b.body.reference)).toBe("abandoned");
    // Paid after all, later: it still counts.
    payOnPaystack(b.body.reference);
    expect((await verify(q, b.body.reference)).body.status).toBe("success");
  });

  it("lets an administrator waive the fee", async () => {
    const p = await signIn("Free Entry");
    await join(p, o);
    const m = await waiting(o, p);
    expect((await call(p.token, "POST", `/admin/members/${m.membershipId}/waive-fee`, {})).status).toBe(403);
    expect((await decide(o, m.membershipId, "waive-fee")).status).toBe(200);
    expect((await status(p)).state).toBe("none");
    expect((await pay(p)).body.mode).toBe("none");
    expect((await decide(o, m.membershipId, "approve")).status).toBe(200);
  });

  it("keeps the fee people were shown, and frees them when the fee or the plan ends", async () => {
    const p = await signIn("Early Bird");
    await join(p, o);
    await settings(o, { amountNaira: 9000 });
    expect((await status(p)).amountKobo).toBe(500_000);
    const q = await signIn("Later Bird");
    await join(q, o);
    expect((await status(q)).amountKobo).toBe(900_000);
    await setChurch(o, { plan: "basic" });
    expect((await status(p)).state).toBe("none");
    expect((await waiting(o, p)).fee).toBeNull();
    expect((await call(q.token, "GET", `/churches/lookup?code=${o.code}`)).body.accessFee).toBeNull();
    // Turning it off still works without the plan; turning it on does not.
    expect((await settings(o, { enabled: false })).status).toBe(200);
    expect((await settings(o)).body.error.code).toBe("PLAN_NEEDED");
    await setChurch(o, { plan: "pro" });
    expect((await settings(o)).body.active).toBe(true);
  });

  it("never asks people who were already waiting when the fee was turned on", async () => {
    const x = await church("Free First");
    const p = await signIn("Before The Fee");
    await join(p, x);
    await setChurch(x, { plan: "pro", status: "verified" });
    await call(x.admin.token, "PUT", "/admin/access/payout", { ...ACCOUNT, accountName: "GRACE CHAPEL 6789" });
    await settings(x);
    expect((await status(p)).state).toBe("none");
    expect((await decide(x, (await waiting(x, p)).membershipId, "approve")).status).toBe(200);
  });
});

describe("after paying", () => {
  let o: Org, other: Org;
  beforeAll(async () => {
    o = await charging("River Church");
    other = await charging("Hill Church");
  });

  it("a declined person is told who has their money, and does not pay twice if they ask again", async () => {
    const { p } = await joinAndPay(o, "Turned Away");
    await ownerDb.updateTable("person").set({ email: "turned@home.example", email_verified_at: new Date() }).where("id", "=", p.personId).execute();
    const m = await waiting(o, p);
    expect(m.fee).toEqual({ amountKobo: 500_000, paid: true });
    expect((await decide(o, m.membershipId, "reject")).status).toBe(200);
    expect(await deliveredTo("About your request to join River Church")).toHaveLength(1);
    expect((await sales(o)).sales[0]).toMatchObject({ fullName: "Turned Away", declined: true });
    expect((await call(p.token, "GET", `/churches/lookup?code=${o.code}`)).body.accessFee).toBeNull();
    await join(p, o);
    expect((await status(p)).state).toBe("paid");
    expect((await waiting(o, p)).fee).toEqual({ amountKobo: 500_000, paid: true });
  });

  it("records a refund once, tells the person, and leaves it out of the total", async () => {
    const { p } = await joinAndPay(o, "Refund Me");
    await ownerDb.updateTable("person").set({ email: "refund@home.example", email_verified_at: new Date() }).where("id", "=", p.personId).execute();
    const before = await sales(o);
    const s = before.sales.find((x: any) => x.personId === p.personId);
    const url = `/admin/access/sales/${s.id}/refunded`;
    expect((await call(o.admin.token, "POST", url, {})).status).toBe(400);
    expect((await call(other.admin.token, "POST", url, { note: "Not mine" })).status).toBe(404);
    const after = (await call(o.admin.token, "POST", url, { note: "Moved away" })).body;
    expect(after).toMatchObject({ count: before.count - 1, totalKobo: before.totalKobo - 500_000 });
    expect((await call(o.admin.token, "POST", url, { note: "Again" })).status).toBe(404);
    expect(await deliveredTo("Refund from River Church")).toHaveLength(1);
    expect((await call(p.token, "GET", "/me/receipts")).body[0].refundedAt).toBeTruthy();
    // Still waiting, and now owes the fee again.
    expect((await status(p)).state).toBe("due");
  });

  it("points out someone who paid twice", async () => {
    const p = await signIn("Double Payer");
    await join(p, o);
    const a = await pay(p);
    txns.set(a.body.reference, txn(a.body.reference, 500_000, "abandoned"));
    const b = await pay(p);
    payOnPaystack(b.body.reference);
    await verify(p, b.body.reference);
    payOnPaystack(a.body.reference);
    await verify(p, a.body.reference);
    expect((await sales(o)).sales.filter((x: any) => x.paidTwice && x.personId === p.personId)).toHaveLength(2);
  });

  it("exports records safely, for this organization only", async () => {
    await joinAndPay(o, "=SUM(A1)");
    await joinAndPay(other, "Hill Person");
    const csv = (await call(o.admin.token, "GET", "/admin/access/sales.csv")).body as string;
    expect(csv).toContain(`"'=SUM(A1)"`);
    expect(csv).not.toContain("Hill Person");
    expect((await sales(o)).sales.some((x: any) => x.fullName === "Hill Person")).toBe(false);
  });

  it("takes DaveUp's share only when one is set", async () => {
    setFeePercent(2.5);
    try {
      const { reference } = await joinAndPay(other, "Fee Payer");
      expect(initialized.find((i) => i.reference === reference)!.payTo).toMatchObject({ platformFeeKobo: 12_500 });
      expect((await sales(other)).sales[0].platformFeeKobo).toBe(12_500);
    } finally {
      setFeePercent(0);
    }
  });

  it("keeps payment tables away from the app's own database role", async () => {
    for (const t of ["access_payment", "payout_account", "paid_access"] as const) await expect(withTenant(o.churchId, (tx) => tx.selectFrom(t).selectAll().execute())).rejects.toThrow(/permission denied/);
  });
});

it("sends Paystack the fields it documents", async () => {
  const seen: { method: string; url: string; body: any }[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const url = req.url!;
      seen.push({ method: req.method!, url, body: raw ? JSON.parse(raw) : null });
      const bad = url.includes("account_number=9");
      const data = url.startsWith("/bank/resolve")
        ? { account_name: " GRACE CHAPEL " }
        : url.startsWith("/bank")
          ? [{ code: "2", name: "Zed", active: true, is_deleted: null }, { code: "1", name: "Alpha", active: true }, { code: "1", name: "Alpha again", active: true }, { code: "3", name: "Gone", active: false }]
          : url.startsWith("/subaccount")
            ? { subaccount_code: "ACCT_x" }
            : { authorization_url: "https://checkout.example/x" };
      res.writeHead(bad ? 422 : 200, { "content-type": "application/json" }).end(JSON.stringify(bad ? { status: false, message: "Could not resolve account name" } : { status: true, data }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const ps = new PaystackApi("sk_test_local", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    expect(await ps.banks()).toEqual([{ code: "1", name: "Alpha" }, { code: "2", name: "Zed" }]);
    expect(await ps.resolveAccount(ACCOUNT)).toEqual({ accountName: "GRACE CHAPEL" });
    expect(await ps.resolveAccount({ ...ACCOUNT, accountNumber: "9999999999" })).toBeNull();
    expect(await ps.createSubaccount({ businessName: "Grace", ...ACCOUNT, platformPercent: 0 })).toEqual({ code: "ACCT_x" });
    expect(seen.at(-1)).toEqual({ method: "POST", url: "/subaccount", body: { business_name: "Grace", settlement_bank: "058", account_number: "0123456789", percentage_charge: 0 } });
    const base = { email: "a@b.example", amountKobo: 500_000, reference: "dva-1", callbackUrl: "https://x.example", metadata: {} };
    await ps.initialize({ ...base, payTo: { subaccount: "ACCT_x", platformFeeKobo: 0 } });
    expect(seen.at(-1)!.body).toMatchObject({ amount: 500_000, currency: "NGN", subaccount: "ACCT_x", bearer: "subaccount" });
    expect(seen.at(-1)!.body).not.toHaveProperty("transaction_charge");
    await ps.initialize({ ...base, payTo: { subaccount: "ACCT_x", platformFeeKobo: 12_500 } });
    expect(seen.at(-1)!.body.transaction_charge).toBe(12_500);
    await ps.initialize(base);
    expect(seen.at(-1)!.body).not.toHaveProperty("subaccount");
  } finally {
    server.close();
  }
});
