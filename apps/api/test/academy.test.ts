// The Academy: enrolment, quizzes, assignments, classes with check-in,
// certificates, instructors and message guides, through the HTTP API.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { migrate } from "../src/db/migrate";
import { buildServer } from "../src/server";
import { closeDbs, ownerDb } from "../src/db/pool";
import { setEmailSender } from "../src/lib/email";
import { hmac, newSessionToken } from "../src/lib/crypto";
import { staffRole } from "./staff-role";

let app: FastifyInstance;
type P = { id: string; token: string };
let seq = 0;

async function person(name: string, opts: { staff?: boolean } = {}): Promise<P> {
  const { id } = await ownerDb
    .insertInto("person")
    .values({ full_name: name, email: `p${++seq}@academy.test`, email_verified_at: new Date(), staff_role_id: opts.staff ? staffRole() : null })
    .returning("id")
    .executeTakeFirstOrThrow();
  const token = newSessionToken();
  await ownerDb.insertInto("session").values({ person_id: id, token_hash: hmac(token), expires_at: new Date(Date.now() + 86_400_000) }).execute();
  return { id, token };
}

async function org(name: string, admin: P, members: P[]) {
  const c = await ownerDb.insertInto("church").values({ name, city: "Uyo", join_code: `A${++seq}XYZ`, created_by: admin.id }).returning("id").executeTakeFirstOrThrow();
  await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: admin.id, status: "approved", participation: "both", is_admin: true }).execute();
  for (const m of members) await ownerDb.insertInto("membership").values({ church_id: c.id, person_id: m.id, status: "approved", participation: "grow" }).execute();
  return c.id;
}

const req = (p: P | null, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url, payload: payload as any, headers: { ...(p ? { authorization: `Bearer ${p.token}` } : {}), ...headers } }).then((r) => {
    let body: any = null;
    try {
      body = r.body ? r.json() : null;
    } catch {
      body = r.body;
    }
    return { status: r.statusCode, body, headers: r.headers };
  });

let admin: P, member: P, second: P, teacher: P, otherAdmin: P;

beforeAll(async () => {
  await migrate({ reset: true });
  setEmailSender({ send: async () => {} });
  app = await buildServer();
  await app.ready();
  admin = await person("Ann Admin");
  member = await person("Mo Member");
  second = await person("Sade Second");
  teacher = await person("Tunde Teacher");
  otherAdmin = await person("Oli Other");
  await org("Grace Chapel", admin, [member, second, teacher]);
  await org("Hope House", otherAdmin, []);
});

afterAll(async () => {
  await app.close();
  await closeDbs();
});

const makeCourse = async (by: P, settings: object = {}, title = "Foundations") => {
  const id = (await req(by, "POST", "/training", { title, scope: "org" })).body.id as string;
  expect((await req(by, "PUT", `/training/${id}`, settings)).status).toBe(200);
  return id;
};
const addLesson = async (by: P, id: string, lesson: object) => {
  const r = await req(by, "POST", `/training/${id}/lessons`, lesson);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.lessons.at(-1).id as string;
};
const publish = async (by: P, id: string) => expect((await req(by, "POST", `/training/${id}/action`, { action: "publish" })).status).toBe(200);

describe("an online course", () => {
  let course: string, reading: string, quiz: string, task: string, code: string;

  it("hides quiz answers from learners, and limits tries", async () => {
    course = await makeCourse(admin, { certificate: true, outcomes: "Pray\nRead" });
    expect((await req(admin, "POST", `/training/${course}/action`, { action: "publish" })).status).toBe(400); // nothing to learn yet
    reading = await addLesson(admin, course, { title: "Read", body: "John 3", module: "Week 1" });
    quiz = await addLesson(admin, course, {
      title: "Quiz", kind: "quiz",
      quiz: { questions: [{ text: "Who came by night?", options: ["Peter", "Nicodemus"], correct: 1, why: "John 3:1" }, { text: "Where?", options: ["Here", "There"], correct: 0 }], passMark: 2, tries: 2 },
    });
    task = await addLesson(admin, course, { title: "Write", kind: "assignment", assignment: { due: "2030-01-01" } });
    await publish(admin, course);

    const joined = await req(member, "POST", `/training/${course}/enrol`, {});
    expect(joined.body.enrolment.status).toBe("enrolled");
    const seen = joined.body.lessons.find((l: any) => l.id === quiz);
    expect(seen.module).toBe("Week 1"); // carried from the lesson before it
    expect(JSON.stringify(seen)).not.toMatch(/correct|John 3:1/);

    const wrong = await req(member, "POST", `/lessons/${quiz}/quiz`, { answers: [0, 0] });
    expect(wrong.body).toMatchObject({ correct: 1, passed: false, triesLeft: 1, review: [] });
    const right = await req(member, "POST", `/lessons/${quiz}/quiz`, { answers: [1, 0] });
    expect(right.body).toMatchObject({ passed: true, review: [{ right: true, why: "John 3:1" }, { right: true, why: "" }] });
    expect((await req(member, "POST", `/lessons/${quiz}/quiz`, { answers: [1, 0] })).status).toBe(409);
    // A quiz cannot simply be ticked off.
    expect((await req(second, "PUT", `/lessons/${quiz}/progress`, { done: true })).status).toBe(400);
  });

  it("returns and accepts an assignment, then completes with a certificate", async () => {
    await req(member, "PUT", `/lessons/${reading}/progress`, { done: true });
    expect((await req(member, "PUT", `/lessons/${task}/submission`, { body: "", submit: true })).status).toBe(400);
    expect((await req(member, "PUT", `/lessons/${task}/submission`, { body: "My answer", submit: true })).body.status).toBe("submitted");
    expect((await req(second, "GET", `/teach/courses/${course}`)).status).toBe(403);
    expect((await req(admin, "GET", `/teach/courses/${course}`)).body.submissions).toEqual([expect.objectContaining({ body: "My answer", fullName: "Mo Member" })]);
    expect((await req(admin, "POST", `/teach/submissions/${task}/${member.id}`, { accept: false })).status).toBe(400); // say why
    await req(admin, "POST", `/teach/submissions/${task}/${member.id}`, { accept: false, comment: "Add a verse" });
    expect((await req(member, "GET", `/training/${course}`)).body.lessons.at(-1).assignment).toMatchObject({ status: "changes", comment: "Add a verse" });
    await req(member, "PUT", `/lessons/${task}/submission`, { body: "With a verse", submit: true });
    expect((await req(admin, "POST", `/teach/submissions/${task}/${member.id}`, { accept: true })).status).toBe(200);
    const done = (await req(member, "GET", `/training/${course}`)).body.enrolment;
    expect(done).toMatchObject({ status: "completed", certificateCode: expect.stringMatching(/^DU-/) });
    code = done.certificateCode;
  });

  it("lets anyone check a certificate, until it is revoked", async () => {
    const ok = await req(null, "GET", `/certificates/check/${code.toLowerCase()}`);
    expect(ok.body).toMatchObject({ found: true, revoked: false, certificate: { personName: "Mo Member", courseTitle: "Foundations", issuer: "Grace Chapel" } });
    expect(JSON.stringify(ok.body)).not.toContain(member.id);
    expect((await req(null, "GET", "/certificates/check/DU-NOPE-NOPE")).body.found).toBe(false);

    const [c] = (await req(admin, "GET", "/teach/certificates")).body;
    expect((await req(member, "GET", "/teach/certificates")).status).toBe(403);
    expect((await req(otherAdmin, "POST", `/teach/certificates/${c.id}/revoke`, { reason: "Mine now" })).status).toBe(404);
    const fresh = await req(admin, "POST", `/teach/certificates/${c.id}/reissue`, { personName: "Moses Member" });
    expect(fresh.body.personName).toBe("Moses Member");
    expect((await req(null, "GET", `/certificates/check/${code}`)).body).toEqual({ found: true, revoked: true, certificate: null });
    expect((await req(admin, "POST", `/teach/certificates/${fresh.body.id}/revoke`, { reason: "Issued in error" })).status).toBe(200);
    expect((await req(admin, "POST", `/teach/certificates/${fresh.body.id}/revoke`, { reason: "Issued in error" })).status).toBe(409);
  });

  it("waits for approval and confirmation when the course asks for them", async () => {
    const id = await makeCourse(admin, { rules: { approve: true, confirm: true } }, "Leaders");
    const l = await addLesson(admin, id, { title: "Private", body: "Secret text" });
    await publish(admin, id);
    expect((await req(member, "PUT", `/lessons/${l}/progress`, { done: true })).status).toBe(403);
    const asked = (await req(member, "POST", `/training/${id}/enrol`, {})).body;
    expect(asked.enrolment.status).toBe("requested");
    expect(asked.lessons[0].body).toBe("");
    await req(admin, "POST", `/teach/courses/${id}/learners/${member.id}`, { approve: true });
    expect((await req(admin, "POST", `/teach/courses/${id}/learners/${member.id}`, { approve: true })).status).toBe(409);
    expect((await req(admin, "POST", `/teach/courses/${id}/complete`, { personIds: [member.id] })).status).toBe(409);
    await req(member, "PUT", `/lessons/${l}/progress`, { done: true });
    expect((await req(admin, "GET", `/teach/courses/${id}`)).body.learners[0]).toMatchObject({ ready: true, missing: null });
    expect((await req(admin, "POST", `/teach/courses/${id}/complete`, { personIds: [member.id] })).body.completed).toBe(1);
    expect((await req(member, "GET", `/training/${id}`)).body.enrolment).toMatchObject({ status: "completed", certificateCode: null });
    expect((await req(admin, "POST", `/teach/courses/${id}/undo`, { personIds: [member.id] })).body.undone).toBe(1);
    expect((await req(member, "GET", `/training/${id}`)).body.enrolment.status).toBe("enrolled");
    const told = await ownerDb.selectFrom("notification").select("kind").where("person_id", "=", member.id).where("kind", "like", "course.%").execute();
    expect(new Set(told.map((n) => n.kind))).toEqual(new Set(["course.assignment", "course.completed", "course.decision"]));
  });

  it("holds people to the course that comes first", async () => {
    const id = await makeCourse(admin, { requiresId: course }, "Next steps");
    await addLesson(admin, id, { title: "One" });
    await publish(admin, id);
    expect((await req(second, "POST", `/training/${id}/enrol`, {})).body.error.code).toBe("REQUIRES");
    expect((await req(member, "POST", `/training/${id}/enrol`, {})).status).toBe(200);
  });
});

describe("in-person classes", () => {
  it("fills places, keeps a waiting list, and takes attendance by code", async () => {
    const id = await makeCourse(admin, { format: "in_person", rules: { sessions: 1 }, certificate: true }, "Baptism class");
    const made = await req(admin, "POST", `/training/${id}/intakes`, { name: "January", venue: "Main hall", places: 1, startsAt: new Date().toISOString(), sessions: ["One", "Two"] });
    expect(made.status).toBe(201);
    const intake = made.body.intakes[0];
    expect(new Date(intake.sessions[1].startsAt).getTime() - new Date(intake.sessions[0].startsAt).getTime()).toBe(7 * 86_400_000);
    await publish(admin, id);
    expect((await req(member, "POST", `/training/${id}/enrol`, {})).status).toBe(400);
    expect((await req(second, "POST", `/training/${id}/enrol`, { intakeId: intake.id })).body.enrolment.status).toBe("enrolled");
    expect((await req(member, "POST", `/training/${id}/enrol`, { intakeId: intake.id })).body.enrolment.status).toBe("waiting");
    await req(second, "POST", `/training/${id}/leave`);
    expect((await req(member, "GET", `/training/${id}`)).body.enrolment.status).toBe("enrolled");

    const s = intake.sessions[0].id;
    expect((await req(member, "POST", `/classes/${s}/check-in`, { code: "123456" })).body.error.code).toBe("CHECKIN_CLOSED");
    expect((await req(member, "POST", `/classes/${s}/check-in-window`, { open: true })).status).toBe(404);
    const { code } = (await req(admin, "POST", `/classes/${s}/check-in-window`, { open: true })).body;
    expect(code).toMatch(/^\d{6}$/);
    const bad = code === "000000" ? "000001" : "000000";
    expect((await req(member, "POST", `/classes/${s}/check-in`, { code: bad })).body.error.code).toBe("CODE_WRONG");
    expect((await req(second, "POST", `/classes/${s}/check-in`, { code })).status).toBe(404); // left the class
    expect((await req(member, "POST", `/classes/${s}/check-in`, { code })).status).toBe(200);
    expect((await req(member, "POST", `/classes/${s}/check-in`, { code })).status).toBe(200); // twice is fine
    expect((await req(admin, "GET", `/classes/${s}/code`)).body.checkedIn).toBe(1);
    expect((await req(member, "GET", `/training/${id}`)).body.enrolment).toMatchObject({ status: "completed", certificateCode: expect.any(String) });

    await req(admin, "PUT", `/classes/${s}/attendance`, { marks: [{ personId: member.id, present: false }, { personId: otherAdmin.id, present: true }] });
    expect((await req(admin, "GET", `/classes/${s}`)).body.people).toEqual([{ personId: member.id, fullName: "Mo Member", present: false, method: "instructor" }]);
  });
});

describe("instructors", () => {
  it("teach their own courses, and an administrator approves each one", async () => {
    expect((await req(teacher, "POST", "/training", { title: "Mine", scope: "org" })).status).toBe(403);
    expect((await req(admin, "PUT", "/teach/instructors", { personId: otherAdmin.id, on: true })).status).toBe(404);
    await req(admin, "PUT", "/teach/instructors", { personId: teacher.id, on: true });
    const adminCourse = await makeCourse(admin, {}, "Admin only");
    expect((await req(teacher, "PUT", `/training/${adminCourse}`, { title: "Taken" })).status).toBe(403);

    const id = await makeCourse(teacher, {}, "Giving");
    await addLesson(teacher, id, { title: "One" });
    expect((await req(teacher, "PUT", `/training/${id}`, { published: true })).status).toBe(403);
    expect((await req(teacher, "POST", `/training/${id}/action`, { action: "publish" })).body.state).toBe("pending");
    expect((await req(member, "GET", `/training/${id}`)).status).toBe(404);
    expect((await req(admin, "GET", "/teach")).body.waiting).toEqual([{ id, title: "Giving", instructor: "Tunde Teacher", lessons: 1 }]);
    expect((await req(admin, "POST", `/training/${id}/action`, { action: "return", note: "Add a verse" })).body).toMatchObject({ state: "returned", reviewNote: "Add a verse" });
    await req(teacher, "POST", `/training/${id}/action`, { action: "publish" });
    expect((await req(admin, "POST", `/training/${id}/action`, { action: "publish" })).body.state).toBe("live");
    expect((await req(member, "GET", `/training/${id}`)).status).toBe(200);
    expect((await req(teacher, "GET", "/teach")).body.courses.map((c: any) => c.title)).toEqual(["Giving"]);
  });
});

describe("the daily verse and message guides", () => {
  it("keeps each person's verse choices", async () => {
    expect((await req(member, "GET", "/verse")).body).toEqual({ named: true, name: "Mo", topics: [], originalOnly: false });
    expect((await req(member, "PUT", "/verse", { named: false, name: "Moses", topics: ["Peace"] })).body).toMatchObject({ named: false, name: "Moses", topics: ["Peace"] });
    expect((await req(member, "PUT", "/verse/organization", { personal: false })).status).toBe(403);
    await req(admin, "PUT", "/verse/organization", { personal: false });
    expect((await req(member, "GET", "/verse")).body.originalOnly).toBe(true);
  });

  it("shows a guide to members only once it is approved", async () => {
    const guide = { title: "Grace", scripture: "Ephesians 2:8", preachedOn: "2026-12-13", summary: "Grace is a gift.", reflect: ["Where do you need grace?"], practice: "Thank God daily." };
    expect((await req(member, "POST", "/guides", guide)).status).toBe(403);
    const g = (await req(teacher, "POST", "/guides", guide)).body;
    expect(g).toMatchObject({ status: "pending", mine: true, preachedOn: "2026-12-13" });
    expect((await req(member, "GET", `/guides/${g.id}`)).status).toBe(404);
    expect((await req(teacher, "POST", `/guides/${g.id}/review`, { approve: true })).status).toBe(403);
    await req(admin, "POST", `/guides/${g.id}/review`, { approve: true });
    expect((await req(member, "GET", "/guides")).body.map((x: any) => x.title)).toEqual(["Grace"]);
    expect((await req(otherAdmin, "GET", `/guides/${g.id}`)).status).toBe(404);
    // Changing it takes it back to review.
    expect((await req(teacher, "PUT", `/guides/${g.id}`, guide)).body.status).toBe("pending");
  });
});
