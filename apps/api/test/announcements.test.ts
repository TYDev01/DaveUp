// Announcements from DaveUp (migration 0035): writing, second-staff approval,
// who sees what, the Home card, Got it for critical notices and their push
// alert. End to end through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import webpush from "web-push";
import { config } from "../src/config";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { pushDueAnnouncements } from "../src/modules/announcements";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;

async function person(name: string, role: string | null = null): Promise<P> {
  const { id } = await ownerDb
    .insertInto("person")
    .values({ full_name: name, email: `a${++seq}@announce.test`, email_verified_at: new Date(), staff_role_id: role ? staffRole(role) : null })
    .returning("id")
    .executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}
const req = (p: P, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { authorization: `Bearer ${p.token}` } }).then((r) => ({ status: r.statusCode, body: r.body ? r.json() : null }));
const member = (churchId: string, p: P, isAdmin = false) =>
  ownerDb.insertInto("membership").values({ church_id: churchId, person_id: p.id, status: "approved", participation: "both", is_admin: isAdmin }).execute();

let writer: P, writer2: P, approver: P, agent: P;
let adminA: P, memberA: P, memberB: P, loner: P;
let orgA: string, orgB: string;

const draft = (over: Record<string, unknown> = {}) => ({
  title: "Waiting room for calls",
  body: "Hosts can now admit people one by one or all at once.",
  level: "info",
  onHome: true,
  onList: true,
  audience: { kind: "all" },
  startsAt: null,
  expiresDays: 7,
  ...over,
});
/** Write and approve one; returns its id. */
const publish = async (over: Record<string, unknown> = {}) => {
  const a = await req(writer, "POST", "/staff/announcements", draft(over));
  expect(a.status).toBe(201);
  expect((await req(approver, "POST", `/staff/announcements/${a.body.id}/approve`, {})).status).toBe(200);
  return a.body.id as string;
};
const seen = async (p: P) => (await req(p, "GET", "/announcements")).body;
const titles = (l: { title: string }[]) => l.map((x) => x.title);

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  writer = await person("Amaka Community", "community_manager");
  writer2 = await person("Ola Technical", "technical");
  approver = await person("Lead Approver", "support_lead");
  agent = await person("Chi Agent", "support_agent");
  adminA = await person("Admin A");
  memberA = await person("Member A");
  memberB = await person("Member B");
  loner = await person("No Org");
  orgA = (await req(adminA, "POST", "/churches", { email: "a@announce.test", acceptTerms: true, name: "Grace Chapel", city: "Uyo" })).body.church.id;
  const adminB = await person("Admin B");
  orgB = (await req(adminB, "POST", "/churches", { email: "b@announce.test", acceptTerms: true, name: "Hope Centre", city: "Lagos" })).body.church.id;
  await member(orgA, memberA);
  await member(orgB, memberB);
  await ownerDb.updateTable("church").set({ plan: "pro" }).where("id", "=", orgB).execute();
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe("writing and approving", () => {
  it("needs draft to write and approve to publish, and never by the writer", async () => {
    expect((await req(agent, "GET", "/staff/announcements")).status).toBe(403);
    expect((await req(approver, "POST", "/staff/announcements", draft())).status).toBe(403);
    expect((await req(writer, "POST", "/staff/announcements", draft({ title: "Hi" }))).status).toBe(400);
    expect((await req(writer, "POST", "/staff/announcements", draft({ onHome: false, onList: false }))).status).toBe(400);
    expect((await req(writer, "POST", "/staff/announcements", draft({ startsAt: new Date(Date.now() - 3_600_000).toISOString() }))).status).toBe(400);

    const a = await req(writer, "POST", "/staff/announcements", draft());
    expect(a.body).toMatchObject({ state: "pending", audienceLabel: "Everyone", author: { name: "Amaka Community" } });
    // Waiting for approval: members see nothing.
    expect((await seen(memberA)).list).toEqual([]);
    // The writer can't approve it, even with approve (a Super Admin writing).
    expect((await req(writer, "POST", `/staff/announcements/${a.body.id}/approve`, {})).status).toBe(403);
    const sa = await person("Sade Super", "super_admin");
    const own = await req(sa, "POST", "/staff/announcements", draft({ title: "Super's own" }));
    expect((await req(sa, "POST", `/staff/announcements/${own.body.id}/approve`, {})).status).toBe(403);
    expect((await req(sa, "DELETE", `/staff/announcements/${own.body.id}`)).status).toBe(200);

    const ok = await req(approver, "POST", `/staff/announcements/${a.body.id}/approve`, {});
    expect(ok.body).toMatchObject({ state: "live", decidedBy: { name: "Lead Approver" } });
    // Approving twice is refused.
    expect((await req(approver, "POST", `/staff/announcements/${a.body.id}/approve`, {})).status).toBe(409);
    expect(titles((await seen(memberA)).list)).toEqual(["Waiting room for calls"]);
    expect(titles((await seen(loner)).list)).toEqual(["Waiting room for calls"]);

    const audit = await ownerDb.selectFrom("audit_log").select("action").where("target_id", "=", a.body.id).orderBy("created_at").execute();
    expect(audit.map((x) => x.action)).toEqual(["staff.announcement_submitted", "staff.announcement_approved"]);

    // Unpublish takes it down at once.
    expect((await req(writer, "POST", `/staff/announcements/${a.body.id}/unpublish`, {})).body.state).toBe("unpublished");
    expect((await seen(memberA)).list).toEqual([]);
  });

  it("sends back with a note; the writer changes it and it waits again, or withdraws it", async () => {
    const a = await req(writer, "POST", "/staff/announcements", draft({ title: "Needs work" }));
    const back = await req(approver, "POST", `/staff/announcements/${a.body.id}/send-back`, { note: "Say which calls" });
    expect(back.body).toMatchObject({ state: "sent_back", reviewNote: "Say which calls" });
    expect((await req(writer2, "PUT", `/staff/announcements/${a.body.id}`, draft())).status).toBe(403);
    const again = await req(writer, "PUT", `/staff/announcements/${a.body.id}`, draft({ title: "Needs work: group calls" }));
    expect(again.body).toMatchObject({ state: "pending", title: "Needs work: group calls", reviewNote: null, decidedBy: null });
    expect((await req(writer, "DELETE", `/staff/announcements/${a.body.id}`)).status).toBe(200);
    expect((await req(writer, "GET", "/staff/announcements")).body.find((x: any) => x.id === a.body.id)).toBeUndefined();
  });

  it("schedules for later; a time that passed while waiting means now", async () => {
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const id = await publish({ title: "Coming soon", startsAt: later });
    expect((await req(writer, "GET", "/staff/announcements")).body.find((x: any) => x.id === id).state).toBe("scheduled");
    expect(titles((await seen(memberA)).list)).not.toContain("Coming soon");

    const a = await req(writer, "POST", "/staff/announcements", draft({ title: "Was scheduled", startsAt: new Date(Date.now() + 60_000).toISOString() }));
    await ownerDb.updateTable("announcement").set({ starts_at: new Date(Date.now() - 600_000) }).where("id", "=", a.body.id).execute();
    const ok = await req(approver, "POST", `/staff/announcements/${a.body.id}/approve`, {});
    expect(ok.body.state).toBe("live");
    expect(new Date(ok.body.startsAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    await req(approver, "POST", `/staff/announcements/${a.body.id}/unpublish`, {});
    await req(approver, "POST", `/staff/announcements/${id}/unpublish`, {});
  });
});

describe("who sees it", () => {
  it("goes to one organization, a role, or a plan", async () => {
    const org = await publish({ title: "For Grace only", audience: { kind: "org", churchId: orgA } });
    const leaders = await publish({ title: "For leaders", audience: { kind: "role", role: "leaders" } });
    const members = await publish({ title: "For members", audience: { kind: "role", role: "members" } });
    const pro = await publish({ title: "For Pro", audience: { kind: "plan", plan: "pro" } });

    expect(titles((await seen(adminA)).list).sort()).toEqual(["For Grace only", "For leaders"]);
    expect(titles((await seen(memberA)).list).sort()).toEqual(["For Grace only", "For members"]);
    expect(titles((await seen(memberB)).list).sort()).toEqual(["For Pro", "For members"]);
    expect((await seen(loner)).list).toEqual([]);

    // Reach counts people today.
    expect((await req(writer, "POST", "/staff/announcements/reach", { kind: "org", churchId: orgA })).body.people).toBe(2);
    expect((await req(writer, "POST", "/staff/announcements/reach", { kind: "plan", plan: "pro" })).body.people).toBe(2);
    const list = (await req(approver, "GET", "/staff/announcements")).body;
    expect(list.find((x: any) => x.id === org).audienceLabel).toBe("Grace Chapel");
    expect(list.find((x: any) => x.id === pro).audienceLabel).toBe("Pro plan");
    // Organization search for the composer.
    expect((await req(writer, "GET", "/staff/announcements/organizations?q=hope")).body.map((o: any) => o.name)).toEqual(["Hope Centre"]);

    for (const id of [org, leaders, members, pro]) await req(approver, "POST", `/staff/announcements/${id}/unpublish`, {});
  });

  it("expires after its days", async () => {
    const id = await publish({ title: "Short lived", expiresDays: 1 });
    await ownerDb.updateTable("announcement").set({ starts_at: new Date(Date.now() - 2 * 86_400_000) }).where("id", "=", id).execute();
    expect((await seen(memberA)).list).toEqual([]);
    expect((await req(writer, "GET", "/staff/announcements")).body.find((x: any) => x.id === id).state).toBe("expired");
  });
});

describe("the Home card", () => {
  it("shows one at a time, critical first; × closes Info and Important, Got it closes Critical", async () => {
    const info = await publish({ title: "An info note" });
    const listOnly = await publish({ title: "Page only", onHome: false });
    const important = await publish({ title: "Something important", level: "important" });
    const critical = await publish({ title: "Planned maintenance", level: "critical", onHome: false });

    let s = await seen(memberA);
    expect(s.home.title).toBe("Planned maintenance");
    expect(titles(s.list)).toContain("Page only");
    expect((await req(memberA, "POST", `/announcements/${critical}/dismiss`)).status).toBe(409);
    expect((await req(memberA, "POST", `/announcements/${critical}/acknowledge`)).status).toBe(200);
    expect((await seen(memberA)).home.title).toBe("Something important");
    await req(memberA, "POST", `/announcements/${important}/dismiss`);
    expect((await seen(memberA)).home.title).toBe("An info note");
    await req(memberA, "POST", `/announcements/${info}/dismiss`);
    s = await seen(memberA);
    expect(s.home).toBeNull();
    // Closed cards stay on the Announcements page.
    expect(titles(s.list)).toContain("Something important");
    // Others still get the card.
    expect((await seen(memberB)).home.title).toBe("Planned maintenance");

    const row = (await req(approver, "GET", "/staff/announcements")).body.find((x: any) => x.id === critical);
    expect(row).toMatchObject({ onHome: true, acknowledged: 1, dismissed: 0 });
    // Someone it isn't for can't close it.
    const org = await publish({ title: "Hope only", audience: { kind: "org", churchId: orgB } });
    expect((await req(memberA, "POST", `/announcements/${org}/dismiss`)).status).toBe(404);
    for (const id of [info, listOnly, important, critical, org]) await req(approver, "POST", `/staff/announcements/${id}/unpublish`, {});
  });

  it("sends one push alert for a critical notice when it goes live", async () => {
    const keys = webpush.generateVAPIDKeys();
    const before = { ...config.push };
    Object.assign(config.push, { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:test@daveup.test" });
    const device = { endpoint: "https://push.example.com/send/a", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
    expect((await req(memberA, "POST", "/push/subscriptions", device)).status).toBe(200);
    expect((await req(memberB, "POST", "/push/subscriptions", { ...device, endpoint: "https://push.example.com/send/b" })).status).toBe(200);

    await ownerDb.deleteFrom("push_outbox").execute();
    await publish({ title: "Info, no push" });
    const id = await publish({ title: "Outage tonight", level: "critical", audience: { kind: "org", churchId: orgA } });
    const out = await ownerDb.selectFrom("push_outbox").select(["person_id", "payload", "urgent"]).execute();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ person_id: memberA.id, urgent: true, payload: { title: "Outage tonight", url: "/announcements", kind: "announcement" } });
    // Only once.
    expect(await pushDueAnnouncements()).toBe(0);
    expect((await ownerDb.selectFrom("announcement").select("pushed_at").where("id", "=", id).executeTakeFirstOrThrow()).pushed_at).not.toBeNull();
    Object.assign(config.push, before);
  });
});
