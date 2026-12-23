// Storage limits and extra storage packs, end to end: what counts, what
// happens when an organization is full, what administrators can see, and
// buying, renewing and dropping packs. Paystack is replaced by a recorder.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { syncChurch } from "../src/modules/billing";
import { LocalStorage, setStorage } from "../src/lib/storage";
import { GB } from "@daveup/shared";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
const emails: EmailMessage[] = [];
let phoneSeq = 800;
let dir = "";

const SECRET = "sk_test_storage_suite";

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
  const phone = `0805${String(++phoneSeq).padStart(7, "0")}`;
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
  dir = await mkdtemp(join(tmpdir(), "daveup-storage-"));
  setStorage(new LocalStorage(dir));
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  setPaystack(null);
  setStorage(null);
  await rm(dir, { recursive: true, force: true });
  await app?.close();
  await closeDbs();
});

type Org = Awaited<ReturnType<typeof church>>;
let org: Org, other: Org;
let cell = "", chat = "";
const BASIC = { plan: "basic", interval: "month", seats: 1, memberPacks: 0, storagePacks: 0 };

const conv = async (kind: string, name: string | null, people: [Person, "leader" | "member"][], more: object = {}) => {
  const { id } = await ownerDb.insertInto("conversation").values({ church_id: org.churchId, kind, name, created_by: org.admin.personId, ...more } as any).returning("id").executeTakeFirstOrThrow();
  await ownerDb.insertInto("conversation_member").values(people.map(([p, role]) => ({ conversation_id: id, church_id: org.churchId, person_id: p.personId, role }))).execute();
  return id;
};
/** A file already shared, of any size, without its bytes. */
async function kept(conversationId: string, by: Person, size: number, name = "Big.mp4", more: object = {}) {
  const id = crypto.randomUUID();
  await ownerDb.insertInto("shared_file").values({ id, church_id: org.churchId, conversation_id: conversationId, uploader_id: by.personId, name, mime: "video/mp4", size_bytes: size, storage_key: `t/${id}`, status: "ready", ready_at: new Date(), ...more } as any).execute();
  const m = await ownerDb.insertInto("message").values({ church_id: org.churchId, conversation_id: conversationId, sender_id: by.personId, kind: "file", file_id: id } as any).returning("id").executeTakeFirstOrThrow();
  return { id, messageId: m.id };
}
const ask = (p: Person, conversationId: string, size: number) => call(p.token, "POST", `/conversations/${conversationId}/files`, { name: "a.txt", mime: "text/plain", size });
const storage = async (p: Person = org.admin) => (await call(p.token, "GET", "/billing")).body.storage as { usedBytes: number; limitBytes: number | null };
async function buy(sel: object, p: Person = org.admin) {
  const r = await call(p.token, "POST", "/billing/checkout", sel);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  if (r.body.mode === "pay") {
    payOnPaystack(r.body.reference);
    const v = await call(p.token, "POST", "/billing/verify", { reference: r.body.reference });
    expect(v.body.status).toBe("success");
    return { ...r.body, message: v.body.message };
  }
  return r.body;
}

beforeAll(async () => {
  org = await church("Storage Church", ["Ada File", "Ben File"]);
  other = await church("Other Storage", []);
  const [ada, ben] = org.members as [Person, Person];
  cell = await conv("cell", "Media team", [[org.admin, "leader"], [ada, "member"], [ben, "member"]]);
  chat = await conv("direct", null, [[ada, "member"], [ben, "member"]], { direct_key: [ada.personId, ben.personId].sort().join(":") });
});

describe("the limit", () => {
  it("adds up the files an organization keeps, and stops only new ones", async () => {
    const [ada] = org.members as [Person];
    expect(await storage()).toEqual({ usedBytes: 0, limitBytes: GB });
    const big = await kept(cell, ada, GB - 1000);
    expect((await storage()).usedBytes).toBe(GB - 1000);
    const no = await ask(ada, cell, 1001);
    expect([no.status, no.body.error.code]).toEqual([409, "STORAGE_FULL"]);
    expect(no.body.error.message).toContain("of its 1 GB");
    // Words still go through, and so does a file that fits.
    expect((await call(ada.token, "POST", `/conversations/${cell}/messages`, { body: "Hello" })).status).toBeLessThan(300);
    expect((await ask(ada, cell, 1000)).status).toBe(201);
    // Another organization has its own room.
    expect((await storage(other.admin)).usedBytes).toBe(0);
    // Deleting the message frees it.
    expect((await call(org.admin.token, "DELETE", `/messages/${big.messageId}`)).status).toBe(200);
    expect((await storage()).usedBytes).toBe(1000);
    await ownerDb.deleteFrom("shared_file").where("church_id", "=", org.churchId).where("status", "=", "pending").execute();
  });

  it("does not let uploads started together share the last of the room", async () => {
    const [ada, ben] = org.members as [Person, Person];
    const f = await kept(cell, ada, GB - 1500);
    const got = await Promise.all([ask(ada, cell, 1000), ask(ben, cell, 1000), ask(ada, chat, 1000)]);
    expect(got.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    // One that was never finished gives its room back after an hour.
    await ownerDb.updateTable("shared_file").set({ created_at: new Date(Date.now() - 3_700_000) } as any).where("church_id", "=", org.churchId).where("status", "=", "pending").execute();
    expect((await storage()).usedBytes).toBe(GB - 1500);
    await call(org.admin.token, "DELETE", `/messages/${f.messageId}`);
    await ownerDb.deleteFrom("shared_file").where("church_id", "=", org.churchId).where("status", "=", "pending").execute();
  });

  it("checks again when an old upload is finished after its room was given away", async () => {
    const [ada] = org.members as [Person];
    const t = (await ask(ada, cell, 5)).body;
    expect((await call(ada.token, "PUT", `/files/${t.fileId}/content`, "hello", { "content-type": "text/plain" })).status).toBe(200);
    await ownerDb.updateTable("shared_file").set({ created_at: new Date(Date.now() - 3_700_000) } as any).where("id", "=", t.fileId).execute();
    const f = await kept(cell, ada, GB - 2);
    expect((await call(ada.token, "POST", `/files/${t.fileId}/complete`, {})).body.error.code).toBe("STORAGE_FULL");
    await call(org.admin.token, "DELETE", `/messages/${f.messageId}`);
    expect((await call(ada.token, "POST", `/files/${t.fileId}/complete`, {})).status).toBe(201);
    expect((await storage()).usedBytes).toBe(5);
  });

  it("counts Library files while they are used", async () => {
    const add = async (church_id: string | null, age: number) => {
      const id = crypto.randomUUID();
      await ownerDb.insertInto("library_file").values({ id, church_id, uploader_id: org.admin.personId, name: "g.pdf", mime: "application/pdf", size_bytes: 2000, storage_key: `l/${id}`, status: "ready", created_at: new Date(Date.now() - age) } as any).execute();
      return id;
    };
    const used = await add(org.churchId, 3 * 86_400_000);
    await add(org.churchId, 3 * 86_400_000); // left behind by a removed resource
    await add(null, 0); // DaveUp's own
    const r = await ownerDb.insertInto("resource").values({ church_id: org.churchId, title: "Guide", category: "General", kind: "file", file_id: used, created_by: org.admin.personId } as any).returning("id").executeTakeFirstOrThrow();
    expect((await storage()).usedBytes).toBe(2005);
    expect((await call(org.admin.token, "DELETE", `/resources/${r.id}`)).status).toBe(200);
    expect((await storage()).usedBytes).toBe(5);
    // Uploads to the Library are held to the same limit.
    const f = await kept(cell, org.admin, GB - 100);
    expect((await call(org.admin.token, "POST", "/library/uploads", { name: "x.pdf", mime: "application/pdf", size: 500, scope: "org" })).body.error.code).toBe("STORAGE_FULL");
    await call(org.admin.token, "DELETE", `/messages/${f.messageId}`);
  });

  it("tells the administrators once when it is almost full", async () => {
    const [ada] = org.members as [Person];
    const f = await kept(cell, ada, Math.round(GB * 0.95));
    const share = async () => {
      const t = (await ask(ada, cell, 2)).body;
      await call(ada.token, "PUT", `/files/${t.fileId}/content`, "ok", { "content-type": "text/plain" });
      expect((await call(ada.token, "POST", `/files/${t.fileId}/complete`, {})).status).toBe(201);
    };
    await share();
    await share();
    const told = await ownerDb.selectFrom("notification").select(["person_id", "data"]).where("kind", "=", "church.storage").execute();
    // Only this organization's administrator.
    expect(told.map((n) => n.person_id)).toEqual([org.admin.personId]);
    expect((await deliveredTo("almost out of storage"))[0]!.text).toContain("973 MB of its 1 GB");
    await call(org.admin.token, "DELETE", `/messages/${f.messageId}`);
  });
});

describe("where it goes", () => {
  it("shows totals to administrators, and never what is in private chats", async () => {
    const [ada, ben] = org.members as [Person, Person];
    const channel = await conv("channel", "Design", [[org.admin, "member"], [ada, "member"]], { parent_id: cell });
    const closed = await conv("cell", "Elders", [[ben, "leader"]]);
    await kept(chat, ada, 9000, "Private.pdf");
    await kept(closed, ben, 8000, "Elders.pdf");
    const design = await kept(channel, ada, 7000, "Poster.png");
    await kept(cell, ada, 6000, "Clip.mp4");
    const r = await call(org.admin.token, "GET", "/admin/storage");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ limitBytes: GB, packs: 0, chats: { bytes: 9000, files: 1 }, library: { bytes: 0, files: 0 } });
    expect(r.body.spaces).toEqual([
      { id: cell, name: "Media team", bytes: 13009, files: 5 },
      { id: closed, name: "Elders", bytes: 8000, files: 1 },
    ]);
    expect(r.body.largest.slice(0, 2)).toMatchObject([
      { name: "Poster.png", place: "Media team · Design", messageId: design.messageId, uploaderName: "Ada File" },
      { name: "Clip.mp4", place: "Media team" },
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/Private|Elders\.pdf/);
    expect((await call(ada.token, "GET", "/admin/storage")).status).toBe(403);
    expect((await call(other.admin.token, "GET", "/admin/storage")).body.spaces).toEqual([]);
  });
});

describe("extra storage packs", () => {
  it("can be bought on Basic, which stays Basic", async () => {
    const q = (await call(org.admin.token, "POST", "/billing/quote", { ...BASIC, storagePacks: 2 })).body;
    expect(q).toMatchObject({ mode: "pay", amountKobo: 6_000_00 });
    const r = await buy({ ...BASIC, storagePacks: 2 });
    expect(r.message).toContain("extra storage is ready");
    const b = (await call(org.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ plan: "basic", status: "active", storagePacks: 2, periodPriceKobo: 6_000_00, limits: { disciplers: 1, disciples: 3 }, storage: { limitBytes: 61 * GB } });
    expect((await deliveredTo("Receipt"))[0]!.subject).toContain("Basic, 60 GB extra storage");
    const [ada] = org.members as [Person];
    await kept(cell, ada, 2 * GB);
    expect((await ask(ada, cell, 1000)).status).toBe(201);
  });

  it("does not take plan coupons on Basic", async () => {
    await ownerDb.insertInto("coupon").values({ code: "EVERY50", kind: "percent", value: 50, payments: 1, plans: [], created_by: org.admin.personId } as any).execute();
    expect((await call(org.admin.token, "POST", "/billing/quote", { ...BASIC, storagePacks: 3, couponCode: "EVERY50" })).body).toMatchObject({ discountKobo: 0, couponError: expect.stringContaining("not for extra storage") });
  });

  it("credits unused time when more is added, and renews on the saved card", async () => {
    const q = (await call(org.admin.token, "POST", "/billing/quote", { ...BASIC, storagePacks: 3 })).body;
    expect(q.amountKobo).toBe(9_000_00 - q.creditKobo);
    expect(q.creditKobo).toBeGreaterThan(5_900_00);
    await setBilling(org.churchId, { period_end: new Date(Date.now() - 1000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 6_000_00 });
    expect((await call(org.admin.token, "GET", "/billing")).body).toMatchObject({ plan: "basic", status: "active", storagePacks: 2 });
  });

  it("moves with the plan: Pro adds its own storage, and fewer packs wait for renewal", async () => {
    await buy({ plan: "pro", interval: "month", seats: 5, memberPacks: 0, storagePacks: 2 });
    expect((await storage()).limitBytes).toBe(85 * GB);
    const less = await call(org.admin.token, "POST", "/billing/checkout", { plan: "pro", interval: "month", seats: 5, memberPacks: 0, storagePacks: 1 });
    expect(less.body.mode).toBe("schedule");
    let b = (await call(org.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ storagePacks: 2, nextChange: { plan: "pro", seats: 5, storagePacks: 1 } });
    // Back to Basic but keeping a pack is a paid renewal, not a cancellation.
    await call(org.admin.token, "POST", "/billing/checkout", { ...BASIC, storagePacks: 1 });
    b = (await call(org.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ status: "active", nextChange: { plan: "basic", storagePacks: 1 } });
    await setBilling(org.churchId, { period_end: new Date(Date.now() - 1000), last_attempt_at: null });
    await runBilling();
    expect(charges.at(-1)).toMatchObject({ amountKobo: 3_000_00 });
    expect((await call(org.admin.token, "GET", "/billing")).body).toMatchObject({ plan: "basic", storagePacks: 1, seats: 1, storage: { limitBytes: 31 * GB } });
  });

  it("ends with the period; files stay, and only new uploads stop", async () => {
    const [ada] = org.members as [Person];
    expect((await call(org.admin.token, "POST", "/billing/checkout", BASIC)).body.mode).toBe("schedule");
    expect((await call(org.admin.token, "GET", "/billing")).body.status).toBe("canceling");
    await setBilling(org.churchId, { period_end: new Date(Date.now() - 1000) });
    await runBilling();
    const b = (await call(org.admin.token, "GET", "/billing")).body;
    expect(b).toMatchObject({ status: "free", storagePacks: 0, storage: { limitBytes: GB } });
    expect(b.storage.usedBytes).toBeGreaterThan(2 * GB);
    expect((await ask(ada, cell, 10)).body.error.code).toBe("STORAGE_FULL");
    expect(await ownerDb.selectFrom("shared_file").select("id").where("church_id", "=", org.churchId).where("name", "=", "Big.mp4").where("status", "=", "ready").execute()).toHaveLength(1);
    const ended = (await deliveredTo("is now on DaveUp Basic"))[0]!;
    expect(ended.text).toContain("extra storage plan has ended as you asked");
  });

  it("can be set by staff, and stays with an organization in a network", async () => {
    const staff = await signIn("Plan Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() } as any).where("id", "=", staff.personId).execute();
    await ownerDb.updateTable("church").set({ status: "verified" }).where("id", "=", other.churchId).execute();
    const set = await call(staff.token, "POST", `/staff/churches/${other.churchId}/plan`, { plan: "campus", seats: 10, storagePacks: 1 });
    expect(set.body).toMatchObject({ plan: "campus", storagePacks: 1, storage: { limitBytes: 50 * GB } });
    const net = await call(staff.token, "POST", `/staff/churches/${other.churchId}/plan`, { plan: "network", seats: 100, storagePacks: 2 });
    expect(net.body.storage.limitBytes).toBe(560 * GB);
    await syncChurch(ownerDb, other.churchId);
    expect((await storage(other.admin)).limitBytes).toBe(560 * GB);
    expect((await call(staff.token, "POST", `/staff/churches/${other.churchId}/plan`, { plan: "network", seats: 0 })).body.storage.limitBytes).toBeNull();
  });
});
