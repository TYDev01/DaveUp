// "Personal use" from the organization sheet: a session that looks at no
// organization, and switching back. Against the daveup_test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs } from "../src/db/pool";
import { setOtpSender } from "../src/lib/otp-sender";
import { setEmailSender } from "../src/lib/email";

let app: FastifyInstance;
const sentCodes = new Map<string, string>();
let phoneSeq = 0;

async function req(token: string | null, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

async function signIn(name: string) {
  const phone = `0808${String(++phoneSeq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  await req(v.body.token, "PATCH", "/me", { fullName: name });
  return v.body.token as string;
}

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

describe("personal use", () => {
  let admin: string;
  let churchId: string;

  it("closes the organization for this session, and keeps the list to switch back", async () => {
    admin = await signIn("Pat Leader");
    const c = await req(admin, "POST", "/churches", { name: "Hope House", city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
    expect(c.status).toBe(201);
    churchId = c.body.church.id;
    expect((await req(admin, "GET", "/me")).body.personal).toBe(false);

    const p = await req(admin, "POST", "/me/personal");
    expect(p.status).toBe(200);
    expect(p.body.personal).toBe(true);
    expect(p.body.membership).toBeNull();
    expect(p.body.memberships.map((m: any) => m.churchId)).toEqual([churchId]);
    // It sticks to the session.
    const me = (await req(admin, "GET", "/me")).body;
    expect(me.personal).toBe(true);
    expect(me.membership).toBeNull();
  });

  it("allows personal pages and refuses organization ones", async () => {
    expect((await req(admin, "GET", "/journal")).status).toBe(200);
    expect((await req(admin, "GET", "/line")).status).toBe(403);
    expect((await req(admin, "GET", "/admin/approvals")).status).toBe(403);
  });

  it("opens the organization again when switching to it", async () => {
    const s = await req(admin, "POST", "/me/organization", { churchId });
    expect(s.status).toBe(200);
    expect(s.body.personal).toBe(false);
    expect(s.body.membership.churchId).toBe(churchId);
    expect((await req(admin, "GET", "/line")).status).toBe(200);
  });

  it("is not a separate state for someone with no organization", async () => {
    const solo = await signIn("Sam Solo");
    const p = await req(solo, "POST", "/me/personal");
    expect(p.body.personal).toBe(false);
    expect(p.body.membership).toBeNull();
  });
});
