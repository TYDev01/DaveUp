// Profile pictures: upload, who may see them, blocks, replace and remove,
// through the HTTP API against the daveup_test database (reset before the run).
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
type P = { token: string; personId: string };

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 3)]);

async function req(token: string | null, method: string, url: string, payload?: unknown, contentType?: string) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  if (contentType) headers["content-type"] = contentType;
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers });
  const isJson = (res.headers["content-type"] ?? "").toString().includes("json");
  return { status: res.statusCode, body: isJson && res.body ? JSON.parse(res.body) : null, raw: res.rawPayload, headers: res.headers };
}

async function signIn(name: string): Promise<P> {
  const phone = `0807${String(++phoneSeq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: sentCodes.get("+234" + phone.slice(1))! });
  await req(v.body.token, "PATCH", "/me", { fullName: name });
  return { token: v.body.token, personId: v.body.personId };
}

async function church(name: string, names: string[]) {
  const admin = await signIn(`${name} Admin`);
  const c = await req(admin.token, "POST", "/churches", { name, city: "Uyo", email: "org@daveup.test", acceptTerms: true, participation: "both" });
  expect(c.status).toBe(201);
  const people: Record<string, P> = {};
  for (const n of names) {
    const p = await signIn(n);
    expect((await req(p.token, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "both" })).status).toBe(201);
    people[n] = p;
  }
  for (const m of (await req(admin.token, "GET", "/admin/approvals")).body.members) await req(admin.token, "POST", `/admin/members/${m.membershipId}/approve`, {});
  return { admin, people };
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

describe("profile pictures", () => {
  let p: Record<string, P>;
  let outsider: P;

  it("uploads a picture and shows it on your profile", async () => {
    p = (await church("Photo Chapel", ["Ada", "Ben", "Cara"])).people;
    outsider = (await church("Elsewhere", ["Out"])).people.Out!;
    expect((await req(p.Ada!.token, "GET", "/me")).body.person.avatarVersion).toBeNull();

    const up = await req(p.Ada!.token, "PUT", "/me/avatar", PNG, "image/png");
    expect(up.status).toBe(200);
    expect(typeof up.body.avatarVersion).toBe("string");
    expect((await req(p.Ada!.token, "GET", "/me")).body.person.avatarVersion).toBe(up.body.avatarVersion);

    const own = await req(p.Ada!.token, "GET", `/people/${p.Ada!.personId}/avatar`);
    expect(own.status).toBe(200);
    expect(own.headers["content-type"]).toBe("image/png");
    expect(own.headers["content-security-policy"]).toContain("sandbox");
    expect(Buffer.compare(own.raw, PNG)).toBe(0);
  });

  it("checks the bytes, not the declared type, and limits the size", async () => {
    expect((await req(p.Ben!.token, "PUT", "/me/avatar", Buffer.from("<svg onload=alert(1)>"), "image/png")).status).toBe(400);
    expect((await req(p.Ben!.token, "PUT", "/me/avatar", Buffer.from("<html></html>"), "text/html")).status).toBe(400);
    expect((await req(p.Ben!.token, "PUT", "/me/avatar", Buffer.alloc(0), "image/png")).status).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(310_000)]);
    expect((await req(p.Ben!.token, "PUT", "/me/avatar", big, "image/png")).status).toBe(413);
    // The stored type comes from the bytes: a JPEG sent as PNG is served as JPEG.
    expect((await req(p.Ben!.token, "PUT", "/me/avatar", JPEG, "image/png")).status).toBe(200);
    expect((await req(p.Ada!.token, "GET", `/people/${p.Ben!.personId}/avatar`)).headers["content-type"]).toBe("image/jpeg");
    expect((await req(null, "PUT", "/me/avatar", PNG, "image/png")).status).toBe(401);
  });

  it("shows pictures to people in the same organization only", async () => {
    expect((await req(p.Cara!.token, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(200);
    expect((await req(outsider.token, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(404);
    expect((await req(null, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(401);
    const dir = await req(p.Cara!.token, "GET", "/people/avatars");
    expect(Object.keys(dir.body).sort()).toEqual([p.Ada!.personId, p.Ben!.personId].sort());
    expect((await req(outsider.token, "GET", "/people/avatars")).body).toEqual({});
  });

  it("hides pictures between people who blocked each other, both ways", async () => {
    expect((await req(p.Ada!.token, "POST", "/blocks", { personId: p.Cara!.personId })).status).toBeLessThan(300);
    expect((await req(p.Cara!.token, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(404);
    expect(Object.keys((await req(p.Cara!.token, "GET", "/people/avatars")).body)).toEqual([p.Ben!.personId]);
    expect(Object.keys((await req(p.Ada!.token, "GET", "/people/avatars")).body).sort()).toEqual([p.Ada!.personId, p.Ben!.personId].sort());
    await req(p.Ada!.token, "DELETE", `/blocks/${p.Cara!.personId}`);
    expect((await req(p.Cara!.token, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(200);
  });

  it("replaces and removes a picture", async () => {
    const before = (await req(p.Ada!.token, "GET", "/me")).body.person.avatarVersion;
    await new Promise((r) => setTimeout(r, 5));
    const up = await req(p.Ada!.token, "PUT", "/me/avatar", JPEG, "image/jpeg");
    expect(up.body.avatarVersion).not.toBe(before);
    const etag = (await req(p.Ben!.token, "GET", `/people/${p.Ada!.personId}/avatar`)).headers.etag as string;
    const again = await app.inject({ method: "GET", url: `/people/${p.Ada!.personId}/avatar`, headers: { authorization: `Bearer ${p.Ben!.token}`, "if-none-match": etag } });
    expect(again.statusCode).toBe(304);

    expect((await req(p.Ada!.token, "DELETE", "/me/avatar")).status).toBe(200);
    expect((await req(p.Ada!.token, "GET", "/me")).body.person.avatarVersion).toBeNull();
    expect((await req(p.Ben!.token, "GET", `/people/${p.Ada!.personId}/avatar`)).status).toBe(404);
  });
});
