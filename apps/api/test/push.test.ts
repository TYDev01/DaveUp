// Push notifications: subscribing a device, what gets pushed (messages follow
// the same rules as the in-app sound, notifications go too), and devices that
// stop: signed out, gone at the push service, or failing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import webpush from "web-push";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { config } from "../src/config";
import { setOtpSender } from "../src/lib/otp-sender";
import { notify } from "../src/lib/notify";
import { deliverPushes, setPushSender, type PushSendOptions, type PushTarget } from "../src/lib/push";

let app: FastifyInstance;
const codes = new Map<string, string>();
let seq = 0;
type P = { token: string; id: string };
const req = async (p: P | null, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) => {
  const r = await app.inject({ method, url, payload: payload as any, headers: p ? { authorization: `Bearer ${p.token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
async function signIn(name: string): Promise<P> {
  const phone = `0806${String(++seq).padStart(7, "0")}`;
  await req(null, "POST", "/auth/otp/request", { phone });
  const v = await req(null, "POST", "/auth/otp/verify", { phone, code: codes.get("+234" + phone.slice(1))! });
  const p = { token: v.body.token, id: v.body.personId };
  await req(p, "PATCH", "/me", { fullName: name });
  return p;
}

/** What the fake push service received. */
let sent: { endpoint: string; payload: any; opts: PushSendOptions }[] = [];
/** Endpoints the fake push service answers with this status. */
const refuse = new Map<string, number>();
const device = (name: string) => ({ endpoint: `https://push.example.com/send/${name}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
/** Send everything queued, recording only this round. */
const drain = async () => {
  sent = [];
  while (await ownerDb.selectFrom("push_outbox").select("id").where("sent_at", "is", null).executeTakeFirst()) await deliverPushes();
};
const to = (p: string) => sent.filter((s) => s.endpoint.endsWith(`/${p}`));

let ada: P, bola: P, chidi: P;
let dm: string;

beforeAll(async () => {
  await migrate({ reset: true });
  // Real keys, so the code paths match production; sending goes to the fake below.
  const keys = webpush.generateVAPIDKeys();
  Object.assign(config.push, { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:test@daveup.test" });
  setPushSender({
    send: async (t: PushTarget, payload: string, opts: PushSendOptions) => {
      const status = refuse.get(t.endpoint);
      if (status) throw Object.assign(new Error(`refused ${status}`), { statusCode: status });
      sent.push({ endpoint: t.endpoint, payload: JSON.parse(payload), opts });
    },
  });
  setOtpSender({ send: async (to: string, code: string) => void codes.set(to, code) } as any);
  app = await buildServer();
  [ada, bola, chidi] = [await signIn("Ada Obi"), await signIn("Bola Ade"), await signIn("Chidi Eze")];
  const c = await req(ada, "POST", "/churches", { name: "Push Chapel", city: "Owerri", email: "p@daveup.test", acceptTerms: true, participation: "both" });
  for (const p of [bola, chidi]) await req(p, "POST", "/churches/join", { code: c.body.church.joinCode, participation: "both" });
  for (const m of (await req(ada, "GET", "/admin/approvals")).body.members) await req(ada, "POST", `/admin/members/${m.membershipId}/approve`, {});
  dm = (await req(ada, "POST", "/conversations/direct", { personId: bola.id })).body.id;
});
afterAll(async () => {
  await app?.close();
  await closeDbs();
});

let msgSeq = 0;
const say = (p: P, conv: string, body: string) => req(p, "POST", `/conversations/${conv}/messages`, { body, clientId: `00000000-0000-4000-8000-${String(++msgSeq).padStart(12, "0")}` });

describe("turning notifications on", () => {
  it("gives browsers the public key", async () => {
    const r = await req(null, "GET", "/push/config");
    expect(r.body).toEqual({ enabled: true, publicKey: config.push.publicKey });
  });

  it("subscribes a device for the signed-in person, and refuses bad ones", async () => {
    expect((await req(null, "POST", "/push/subscriptions", device("ada"))).status).toBe(401);
    expect((await req(ada, "POST", "/push/subscriptions", { ...device("ada"), endpoint: "http://insecure.example.com/x" })).status).toBe(400);
    expect((await req(ada, "POST", "/push/subscriptions", device("ada"))).status).toBe(200);
    expect((await req(bola, "POST", "/push/subscriptions", device("bola"))).status).toBe(200);
    // Subscribing again changes nothing.
    expect((await req(bola, "POST", "/push/subscriptions", device("bola"))).status).toBe(200);
    expect(await ownerDb.selectFrom("push_subscription").select("person_id").execute()).toHaveLength(2);
  });

  it("sends a test notification to the person's own devices", async () => {
    expect((await req(chidi, "POST", "/push/test")).body.error.code).toBe("NO_DEVICE");
    await req(ada, "POST", "/push/test");
    await drain();
    expect(sent).toEqual([expect.objectContaining({ endpoint: device("ada").endpoint, payload: expect.objectContaining({ title: "Notifications are on" }) })]);
  });
});

describe("what is pushed", () => {
  it("pushes a direct message to the other person only, urgently, collapsed per conversation", async () => {
    await say(ada, dm, "Are we still meeting at 5?");
    await drain();
    expect(to("ada")).toEqual([]);
    expect(to("bola")).toEqual([
      expect.objectContaining({
        payload: { title: "Ada Obi", body: "Are we still meeting at 5?", url: `/messages/${dm}`, tag: dm.replace(/-/g, ""), kind: "message" },
        opts: { ttl: 86_400, urgency: "high", topic: dm.replace(/-/g, "") },
      }),
    ]);
  });

  it("queues nothing for people with no device", async () => {
    const gc = (await req(ada, "POST", "/conversations/direct", { personId: chidi.id })).body.id;
    await say(ada, gc, "Hi Chidi");
    expect(await ownerDb.selectFrom("push_outbox").select("id").where("person_id", "=", chidi.id).execute()).toEqual([]);
  });

  it("follows the person's settings: direct messages off, quiet hours, muted chats", async () => {
    await req(bola, "PATCH", "/me/chat-prefs", { direct: false });
    await say(ada, dm, "One more thing");
    await drain();
    expect(to("bola")).toEqual([]);

    await req(bola, "PATCH", "/me/chat-prefs", { direct: true, quiet: true });
    await say(ada, dm, "Late note");
    await drain();
    expect(to("bola")[0]?.payload.quiet).toBe(true);

    await req(bola, "PATCH", "/me/chat-prefs", { quiet: false });
    await req(bola, "PUT", `/conversations/${dm}/mine`, { muteHours: 8 });
    await say(ada, dm, "Muted?");
    await drain();
    expect(to("bola")).toEqual([]);
    await req(bola, "PUT", `/conversations/${dm}/mine`, { muteHours: 0 });
    await say(ada, dm, "Back");
    await drain();
    expect(to("bola")).toHaveLength(1);
  });

  it("pushes notifications too, with the words Activity shows", async () => {
    await notify(ownerDb, null, [bola.id], "check.open", { otherName: "Ada Obi", relationshipId: "11111111-1111-4111-8111-111111111111", full: false, dueOn: "2026-12-30" });
    await drain();
    expect(to("bola")[0]).toMatchObject({
      payload: { title: "Time for your monthly check", url: "/relationships/11111111-1111-4111-8111-111111111111", kind: "check.open" },
      opts: { urgency: "normal" },
    });
    expect(to("bola")[0]!.payload.body).toContain("Ada Obi");
    expect(to("bola")[0]!.payload.body).not.toMatch(/^Hi\b/);
  });
});

describe("devices that stop", () => {
  it("forgets a device the push service says is gone", async () => {
    refuse.set(device("bola").endpoint, 410);
    await say(ada, dm, "Anyone there?");
    await drain();
    refuse.clear();
    expect(await ownerDb.selectFrom("push_subscription").select("id").where("person_id", "=", bola.id).execute()).toEqual([]);
  });

  it("drops a device after repeated failures, but not after one", async () => {
    await req(bola, "POST", "/push/subscriptions", device("bola"));
    refuse.set(device("bola").endpoint, 500);
    await say(ada, dm, "1");
    await drain();
    expect(await ownerDb.selectFrom("push_subscription").select("failures").where("person_id", "=", bola.id).executeTakeFirst()).toEqual({ failures: 1 });
    for (let i = 2; i <= 5; i++) {
      await say(ada, dm, String(i));
      await drain();
    }
    expect(await ownerDb.selectFrom("push_subscription").select("id").where("person_id", "=", bola.id).execute()).toEqual([]);
    refuse.clear();
  });

  it("stops at sign-out, and a shared phone moves to whoever turns it on next", async () => {
    await req(bola, "POST", "/push/subscriptions", device("shared"));
    await req(bola, "POST", "/auth/logout");
    expect(await ownerDb.selectFrom("push_subscription").select("id").where("endpoint", "=", device("shared").endpoint).execute()).toEqual([]);
    await say(ada, dm, "After sign-out");
    await drain();
    expect(to("shared")).toEqual([]);

    // Chidi turns notifications on with the same browser: it is now theirs only.
    await req(chidi, "POST", "/push/subscriptions", device("shared"));
    const row = await ownerDb.selectFrom("push_subscription").select("person_id").where("endpoint", "=", device("shared").endpoint).executeTakeFirstOrThrow();
    expect(row.person_id).toBe(chidi.id);
  });

  it("sends nothing to a session that was revoked another way", async () => {
    const s = await ownerDb.selectFrom("push_subscription").select("session_id").where("person_id", "=", ada.id).executeTakeFirstOrThrow();
    await ownerDb.updateTable("session").set({ revoked_at: new Date() }).where("id", "=", s.session_id).execute();
    await notify(ownerDb, null, [ada.id], "check.open", { otherName: "Bola Ade", relationshipId: "11111111-1111-4111-8111-111111111111", full: false, dueOn: "2026-12-30" });
    await drain();
    expect(to("ada")).toEqual([]);
  });

  it("turns a device off on request, only for its owner", async () => {
    await req(ada, "DELETE", "/push/subscriptions", { endpoint: device("shared").endpoint });
    expect(await ownerDb.selectFrom("push_subscription").select("id").where("endpoint", "=", device("shared").endpoint).execute()).toHaveLength(1);
    await req(chidi, "DELETE", "/push/subscriptions", { endpoint: device("shared").endpoint });
    expect(await ownerDb.selectFrom("push_subscription").select("id").where("endpoint", "=", device("shared").endpoint).execute()).toEqual([]);
  });
});
