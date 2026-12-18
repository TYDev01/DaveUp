// DaveUp Support: a person's private thread with the DaveUp team, and the
// staff inbox, through the HTTP API against the daveup_test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { SUPPORT_HOURLY_LIMIT } from "@daveup/shared";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender } from "../src/lib/email";
import { config } from "../src/config";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
let phoneSeq = 0;
type P = { token: string; personId: string };

async function call(token: string, url: string) {
  const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function post(token: string | null, url: string, payload: unknown) {
  const res = await app.inject({ method: "POST", url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function signIn(name: string): Promise<P> {
  const phone = `0807${String(++phoneSeq).padStart(7, "0")}`;
  await post(null, "/auth/otp/request", { phone });
  const v = await post(null, "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  await app.inject({ method: "PATCH", url: "/me", payload: { fullName: name }, headers: { authorization: `Bearer ${v.body.token}` } });
  return { token: v.body.token, personId: v.body.personId };
}

const queued = async (kind: string, personId?: string) => {
  let q = ownerDb.selectFrom("notification").select(["person_id", "data"]).where("kind", "=", kind);
  if (personId) q = q.where("person_id", "=", personId);
  return q.execute();
};

beforeAll(async () => {
  await migrate({ reset: true });
  setOtpSender({ send: async (phone, code) => void sentCodes.set(phone, code) });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await closeDbs();
});

describe("DaveUp Support", () => {
  let staff: P, staff2: P, ada: P, ben: P, orgName: string;

  it("lets anyone signed in write, with or without an organization", async () => {
    staff = await signIn("Grace Staff");
    staff2 = await signIn("Femi Staff");
    await ownerDb.updateTable("person").set({ staff_role_id: staffRole() }).where("id", "in", [staff.personId, staff2.personId]).execute();
    ada = await signIn("Ada Member");
    ben = await signIn("Ben Solo");
    orgName = "Support Chapel";
    const c = await post(ada.token, "/churches", { name: orgName, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
    expect(c.status).toBe(201);

    expect((await call(ada.token, "/support")).body).toEqual({ started: false, status: "open", unread: 0, messages: [] });
    expect((await post(null, "/support/messages", { body: "hi" })).status).toBe(401);
    expect((await post(ada.token, "/support/messages", { body: "   " })).status).toBe(400);
    expect((await post(ada.token, "/support/messages", { body: "x".repeat(2001) })).status).toBe(400);

    const m = await post(ada.token, "/support/messages", { body: "How do I add another leader?" });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ fromStaff: false, staffName: null, body: "How do I add another leader?" });
    const t = await call(ada.token, "/support");
    expect(t.body.started).toBe(true);
    expect(t.body.messages.map((x: any) => x.body)).toEqual(["How do I add another leader?"]);

    // Ben has no organization and can still write.
    expect((await post(ben.token, "/support/messages", { body: "I cannot find my invite code" })).status).toBe(201);
  });

  it("keeps each thread private to its person", async () => {
    const t = await call(ben.token, "/support");
    expect(t.body.messages.map((x: any) => x.body)).toEqual(["I cannot find my invite code"]);
    expect((await call(ada.token, "/staff/support")).status).toBe(403);
    expect((await call(ada.token, `/staff/support/${ben.personId}`)).status).toBe(403);
    expect((await post(ada.token, `/staff/support/${ben.personId}/messages`, { body: "pretending" })).status).toBe(403);
  });

  it("emails staff once per batch, not for every message", async () => {
    // Ada's first message and Ben's: one email each, to each staff member.
    expect((await queued("staff.support_message", staff.personId)).length).toBe(2);
    expect((await queued("staff.support_message", staff2.personId)).length).toBe(2);
    await post(ada.token, "/support/messages", { body: "Also, where are invoices?" });
    // Still two per staff member (Ada's first message and Ben's), not three.
    expect((await queued("staff.support_message", staff.personId)).length).toBe(2);
    // A staff member who writes to support is not emailed about their own message.
    await post(staff.token, "/support/messages", { body: "test from staff" });
    expect((await queued("staff.support_message", staff.personId)).length).toBe(2);
    expect((await queued("staff.support_message", staff2.personId)).length).toBe(3);
    // The email names the person, with no message content.
    const data = (await queued("staff.support_message", staff2.personId)).map((r) => (typeof r.data === "string" ? JSON.parse(r.data) : r.data));
    expect(data.some((d: any) => d.fromName === "Ada Member" && d.personId === ada.personId && !("body" in d))).toBe(true);
  });

  it("also tells staff named in server settings, once their email is verified", async () => {
    const named = await signIn("Settings Staff");
    const email = "named.staff@daveup.test";
    await ownerDb.updateTable("person").set({ email, email_verified_at: null }).where("id", "=", named.personId).execute();
    config.superAdminEmails.push(email);
    try {
      const cy = await signIn("Cy Writer");
      await post(cy.token, "/support/messages", { body: "first" });
      expect((await queued("staff.support_message", named.personId)).length).toBe(0);
      await ownerDb.updateTable("person").set({ email_verified_at: new Date() }).where("id", "=", named.personId).execute();
      const dee = await signIn("Dee Writer");
      await post(dee.token, "/support/messages", { body: "second" });
      expect((await queued("staff.support_message", named.personId)).length).toBe(1);
      expect((await call(named.token, "/staff/support")).status).toBe(200);
    } finally {
      config.superAdminEmails.splice(config.superAdminEmails.indexOf(email), 1);
    }
  });

  it("shows staff an inbox with unread counts and organizations", async () => {
    const list = await call(staff.token, "/staff/support");
    expect(list.status).toBe(200);
    const row = list.body.find((r: any) => r.personId === ada.personId);
    expect(row).toMatchObject({ fullName: "Ada Member", organizations: [orgName], status: "open", unread: 2, lastPreview: "Also, where are invoices?", lastFromStaff: false });
    expect(list.body.find((r: any) => r.personId === ben.personId)).toMatchObject({ organizations: [], unread: 1 });

    const d = await call(staff.token, `/staff/support/${ada.personId}`);
    expect(d.body.messages.length).toBe(2);
    expect(d.body.thread.unread).toBe(0);
    expect((await call(staff.token, "/staff/support")).body.find((r: any) => r.personId === ada.personId).unread).toBe(0);
    expect((await call(staff.token, `/staff/support/${ada.personId}`)).status).toBe(200);
    const nobody = await signIn("Never Wrote");
    expect((await call(staff.token, `/staff/support/${nobody.personId}`)).status).toBe(404);
  });

  it("delivers staff replies to the person, with an email but no content in it", async () => {
    const r = await post(staff.token, `/staff/support/${ada.personId}/messages`, { body: "Open Tools, then Leaders, then Add leader." });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ fromStaff: true, staffName: "Grace" });

    const t = await call(ada.token, "/support");
    expect(t.body.unread).toBe(1);
    expect(t.body.messages.at(-1)).toMatchObject({ fromStaff: true, staffName: "Grace", body: "Open Tools, then Leaders, then Add leader." });
    const mail = await queued("support.replied", ada.personId);
    expect(mail.length).toBe(1);
    expect(JSON.stringify(mail[0]!.data)).not.toContain("Leaders");

    expect((await post(ada.token, "/support/read", {})).status).toBe(200);
    expect((await call(ada.token, "/support")).body.unread).toBe(0);
    // Ben saw nothing of it.
    expect((await call(ben.token, "/support")).body.unread).toBe(0);
  });

  it("closes a thread, and a new message reopens it and tells staff again", async () => {
    const c = await post(staff.token, `/staff/support/${ada.personId}/status`, { status: "closed" });
    expect(c.body.status).toBe("closed");
    expect((await call(staff.token, "/staff/support")).body.some((r: any) => r.personId === ada.personId)).toBe(false);
    expect((await call(staff.token, "/staff/support?status=closed")).body.map((r: any) => r.personId)).toEqual([ada.personId]);
    expect((await call(ada.token, "/support")).body.status).toBe("closed");

    const before = (await queued("staff.support_message", staff2.personId)).length;
    await post(ada.token, "/support/messages", { body: "One more question" });
    expect((await call(ada.token, "/support")).body.status).toBe("open");
    expect((await queued("staff.support_message", staff2.personId)).length).toBe(before + 1);
  });

  it("limits how many messages a person can send in an hour", async () => {
    const spam = await signIn("Busy Writer");
    for (let i = 0; i < SUPPORT_HOURLY_LIMIT; i++) expect((await post(spam.token, "/support/messages", { body: `message ${i}` })).status).toBe(201);
    expect((await post(spam.token, "/support/messages", { body: "one too many" })).status).toBe(429);
  });
});
