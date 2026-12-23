// The Academy: courses of lessons (video, reading, quiz, assignment, live),
// enrolment, in-person classes with check-in, and the tools to teach them.
//
// Access follows learning.ts: a course is DaveUp's (managed by staff) or one
// organization's. Its administrators manage every course; an approved
// instructor manages the courses they created, and an administrator approves
// each one before learners see it.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import {
  AttendanceSchema,
  CheckinWindowSchema,
  ClassCodeSchema,
  CourseActionSchema,
  CourseRulesSchema,
  CourseSchema,
  CourseUpdateSchema,
  DecideSchema,
  EnrolSchema,
  InstructorSchema,
  IntakeSchema,
  LessonDoneSchema,
  LessonMoveSchema,
  LessonSchema,
  PersonIdsSchema,
  QuizAnswersSchema,
  ReviewSubmissionSchema,
  SubmissionSchema,
  type ClassCodeDto,
  type ClassRegisterDto,
  type CourseDto,
  type CourseListDto,
  type CourseManageDto,
  type CourseRules,
  type CourseState,
  type CourseSummaryDto,
  type IntakeDto,
  type LessonDetailDto,
  type LessonKind,
  type QuizQuestion,
  type QuizResultDto,
  type SellingDto,
  type TeachHomeDto,
} from "@daveup/shared";
import { ownerDb, type Tx } from "../db/pool";
import { audit } from "../lib/audit";
import { checkCode, currentCode } from "../lib/checkin";
import { notify } from "../lib/notify";
import { badRequest, conflict, forbidden, notFound, parse, tooMany } from "../lib/errors";
import { IdParam, attachable, canSee, churchFor, fileDto, rights, scopeOf, viewer, type Viewer } from "./learning";
import { accessTo, assertNoBuyers, liveCoursePayment, livePayment, saleDto, saleValues, selling } from "../lib/paid-items";
import { issueCertificate, withdrawCertificate } from "./certificates";

const LearnerParam = z.object({ id: z.string().uuid(), personId: z.string().uuid() });
const CHECKIN_AFTER_START_MS = 30 * 60_000;
const UNDO_MS = 24 * 3_600_000;
const KEEP_OPEN = "Close enrolment or archive it instead: they keep it. Or refund them first.";

type CourseOwner = { church_id: string | null; created_by: string };
/** Administrators (or DaveUp staff) manage every course on their side; instructors, their own. */
const managesAll = (v: Viewer, churchId: string | null) => (churchId === null ? v.staff : v.isAdmin && v.churchId === churchId);
const canTeach = (v: Viewer, c: CourseOwner) => managesAll(v, c.church_id) || (v.instructor && c.church_id !== null && c.church_id === v.churchId && c.created_by === v.personId);

const rulesOf = (raw: unknown): CourseRules => CourseRulesSchema.parse(raw ?? {});

function stateOf(c: { archived_at: Date | null; published: boolean; enrol_closed: boolean; review: string }): CourseState {
  if (c.archived_at) return "archived";
  if (c.published) return c.enrol_closed ? "closed" : "live";
  return c.review === "pending" ? "pending" : c.review === "returned" ? "returned" : "draft";
}

// ---- Reading courses ----

async function courseRows(v: Viewer, onlyId?: string) {
  let q = ownerDb
    .selectFrom("course as c")
    .leftJoin("course_enrolment as en", (j) => j.onRef("en.course_id", "=", "c.id").on("en.person_id", "=", v.personId))
    .leftJoin("certificate as ce", (j) => j.onRef("ce.course_id", "=", "c.id").on("ce.person_id", "=", v.personId).on("ce.revoked_at", "is", null))
    .leftJoin("access_payment as pay", "pay.id", "en.payment_id")
    .innerJoin("person as t", "t.id", "c.created_by")
    .selectAll("c")
    .select([
      "t.full_name as teacher",
      "en.status as en_status",
      "en.intake_id as en_intake",
      "en.completed_at as en_completed",
      "ce.code as cert_code",
      "en.payment_id as en_payment",
      livePayment("pay").as("pay_live"),
      sql<string>`(select count(*) from lesson l where l.course_id = c.id)`.as("lesson_count"),
      sql<string>`(select count(*) from lesson l join lesson_progress p on p.lesson_id = l.id where l.course_id = c.id and p.person_id = ${v.personId})`.as("done_count"),
      sql<string>`(select count(*) from class_session s where s.intake_id = (select i.id from course_intake i where i.course_id = c.id order by i.created_at limit 1))`.as("session_count"),
    ])
    .where((e) => (v.churchId ? e.or([e("c.church_id", "is", null), e("c.church_id", "=", v.churchId)]) : e("c.church_id", "is", null)))
    .orderBy("c.church_id", "desc")
    .orderBy("c.created_at", "desc");
  if (onlyId) q = q.where("c.id", "=", onlyId);
  const found = await q.execute();
  const paid = found.filter((c) => c.price_kobo).map((c) => c.id);
  const [bought, sells] = await Promise.all([accessTo(v.personId, "course", paid), paid.length ? selling(v.churchId) : { ok: false }]);
  const rows = found.map((c) => ({ ...c, bought: bought.get(c.id), sells: sells.ok }));
  const learning = (s: string | null) => s === "enrolled" || s === "completed";
  // Learners see live courses; people already in one keep it after it is archived.
  return rows.filter((c) => canTeach(v, c) || (c.published && (!c.archived_at || learning(c.en_status))));
}
type CourseRow = Awaited<ReturnType<typeof courseRows>>[number];

/**
 * Whether a place in a course opens its lessons. A place that was bought
 * closes when the purchase ends or is refunded; a place from when the course
 * was free stays open.
 */
const placeOpen = (e: { status: string | null; price: number | null; payment: string | null; live: boolean | null }) =>
  (e.status === "enrolled" || e.status === "completed") && (!e.price || !e.payment || !!e.live);
const openTo = (c: CourseRow) => placeOpen({ status: c.en_status, price: c.price_kobo, payment: c.en_payment, live: c.pay_live });

/** The price, and whether this person has it: through their place, or a purchase they have not used yet. */
function courseSale(c: CourseRow) {
  const inside = openTo(c);
  const until = c.en_payment ? (c.bought?.until ?? null) : null;
  return saleDto(c, c.sells && stateOf(c) === "live", inside ? { state: "active", until } : c.bought);
}

function summaryDto(v: Viewer, c: CourseRow): CourseSummaryDto {
  return {
    id: c.id,
    scope: scopeOf(c.church_id),
    title: c.title,
    summary: c.summary,
    published: c.published,
    lessonCount: Number(c.lesson_count),
    completedCount: Number(c.done_count),
    canEdit: canTeach(v, c),
    updatedAt: c.updated_at.toISOString(),
    format: c.format,
    state: stateOf(c),
    certificate: c.certificate,
    sessionCount: Number(c.session_count),
    enrolment: c.en_status ? { status: c.en_status, intakeId: c.en_intake, completedAt: c.en_completed?.toISOString() ?? null, certificateCode: c.cert_code } : null,
    sale: courseSale(c),
  };
}

async function loadCourse(v: Viewer, id: string): Promise<CourseDto> {
  const [c] = await courseRows(v, id);
  if (!c) throw notFound("Course not found");
  const teach = canTeach(v, c);
  const inside = teach || openTo(c);
  const [lessons, tries, subs, sessions, intakes, requires] = await Promise.all([
    ownerDb
      .selectFrom("lesson as l")
      .leftJoin("library_file as f", "f.id", "l.file_id")
      .leftJoin("lesson_progress as p", (j) => j.onRef("p.lesson_id", "=", "l.id").on("p.person_id", "=", v.personId))
      .selectAll("l")
      .select(["f.id as f_id", "f.name as f_name", "f.mime as f_mime", "f.size_bytes as f_size", "p.completed_at"])
      .where("l.course_id", "=", id)
      .orderBy("l.position")
      .execute(),
    ownerDb.selectFrom("quiz_attempt as q").innerJoin("lesson as l", "l.id", "q.lesson_id").select(["q.lesson_id", (e) => e.fn.countAll<string>().as("n")]).where("l.course_id", "=", id).where("q.person_id", "=", v.personId).groupBy("q.lesson_id").execute(),
    ownerDb.selectFrom("lesson_submission as s").innerJoin("lesson as l", "l.id", "s.lesson_id").select(["s.lesson_id", "s.body", "s.status", "s.comment"]).where("l.course_id", "=", id).where("s.person_id", "=", v.personId).execute(),
    ownerDb
      .selectFrom("class_session as s")
      .leftJoin("class_attendance as a", (j) => j.onRef("a.session_id", "=", "s.id").on("a.person_id", "=", v.personId))
      .select(["s.id", "s.intake_id", "s.lesson_id", "s.title", "s.starts_at", "s.checkin_until", "a.present", "a.method"])
      .where("s.course_id", "=", id)
      .orderBy("s.starts_at")
      .execute(),
    ownerDb
      .selectFrom("course_intake as i")
      .selectAll("i")
      .select(sql<string>`(select count(*) from course_enrolment e where e.intake_id = i.id and e.status in ('enrolled', 'completed'))`.as("taken"))
      .where("i.course_id", "=", id)
      .orderBy("i.created_at")
      .execute(),
    c.requires_id
      ? ownerDb
          .selectFrom("course as r")
          .leftJoin("course_enrolment as e", (j) => j.onRef("e.course_id", "=", "r.id").on("e.person_id", "=", v.personId))
          .select(["r.id", "r.title", "e.status"])
          .where("r.id", "=", c.requires_id)
          .executeTakeFirst()
      : null,
  ]);
  const today = new Date().toISOString().slice(0, 10);

  const previewed = (l: (typeof lessons)[number]) => !!c.price_kobo && l.free_preview;
  // Before enrolling, people see the outline only (older clients show a free course's lessons straight away when no approval is needed).
  const readable = (l: (typeof lessons)[number]) => inside || previewed(l) || (!c.price_kobo && !rulesOf(c.rules).approve);

  const detail = (l: (typeof lessons)[number]): LessonDetailDto => {
    const x = l.content;
    const s = sessions.find((y) => y.lesson_id === l.id);
    const sub = subs.find((y) => y.lesson_id === l.id);
    return {
      preview: l.free_preview,
      kind: l.kind,
      module: l.module,
      minutes: l.minutes,
      transcript: inside || previewed(l) ? l.transcript : "",
      quiz: l.kind === "quiz" && inside && x.questions
        ? {
            // The answers never reach a learner's browser.
            questions: (x.questions as QuizQuestion[]).map((q) => (teach ? q : { text: q.text, options: q.options })),
            passMark: x.passMark,
            tries: x.tries ?? 0,
            triesUsed: Number(tries.find((t) => t.lesson_id === l.id)?.n ?? 0),
          }
        : null,
      live: l.kind === "live" && s ? { startsAt: s.starts_at.toISOString(), minutes: x.minutes ?? 60, host: x.host ?? "", link: inside ? (x.link ?? null) : null, sessionId: s.id, present: s.present } : null,
      assignment: l.kind === "assignment" ? { due: x.due ?? null, status: sub?.status ?? "none", body: sub?.body ?? "", comment: sub?.comment ?? null } : null,
    };
  };

  return {
    ...summaryDto(v, c),
    outcomes: c.outcomes,
    sellerName: c.church_id === null ? "DaveUp" : (v.orgName ?? ""),
    instructor: c.church_id === null ? "DaveUp" : (c.teacher ?? ""),
    instructorId: c.church_id === null ? null : c.created_by,
    rules: rulesOf(c.rules),
    designId: c.design_id,
    reviewNote: teach ? c.review_note : null,
    requires: requires ? { id: requires.id, title: requires.title, done: requires.status === "completed" } : null,
    intakes: intakes.map((i): IntakeDto => {
      const mine = sessions.filter((s) => s.intake_id === i.id);
      const left = Math.max(0, i.places - Number(i.taken));
      return {
        id: i.id,
        name: i.name,
        venue: i.venue,
        places: i.places,
        placesLeft: left,
        enrolBy: i.enrol_by,
        open: !i.enrol_by || i.enrol_by >= today,
        selfCheckin: i.self_checkin,
        startsAt: mine[0]?.starts_at.toISOString() ?? null,
        sessions: mine.map((s) => ({ id: s.id, title: s.title, startsAt: s.starts_at.toISOString(), present: s.present, method: s.method, checkinOpen: i.self_checkin && !!s.checkin_until && s.checkin_until > new Date() })),
      };
    }),
    lessons: lessons.map((l) => ({
      id: l.id,
      position: l.position,
      title: l.title,
      body: readable(l) ? l.body : "",
      videoUrl: readable(l) ? l.video_url : null,
      file: l.f_id && readable(l) ? fileDto({ id: l.f_id, name: l.f_name!, mime: l.f_mime!, size_bytes: l.f_size! }) : null,
      completed: !!l.completed_at,
      ...detail(l),
    })),
  };
}

// ---- Who may do what ----

async function editableCourse(v: Viewer, id: string) {
  const c = await ownerDb.selectFrom("course").selectAll().where("id", "=", id).executeTakeFirst();
  if (!c || !canSee(v, c.church_id)) throw notFound("Course not found");
  if (!canTeach(v, c)) throw forbidden("You cannot change this course");
  return c;
}

async function editableLesson(v: Viewer, lessonId: string) {
  const l = await ownerDb.selectFrom("lesson").selectAll().where("id", "=", lessonId).executeTakeFirst();
  if (!l) throw notFound("Lesson not found");
  const course = await editableCourse(v, l.course_id).catch((e) => {
    throw e.status === 404 ? notFound("Lesson not found") : e;
  });
  return { ...l, church_id: course.church_id };
}

/** A lesson this person is learning from. Joins an open course on first use. */
async function learnableLesson(v: Viewer, lessonId: string, kinds: LessonKind[]) {
  const l = await ownerDb
    .selectFrom("lesson as l")
    .innerJoin("course as c", "c.id", "l.course_id")
    .leftJoin("course_enrolment as e", (j) => j.onRef("e.course_id", "=", "c.id").on("e.person_id", "=", v.personId))
    .leftJoin("access_payment as pay", "pay.id", "e.payment_id")
    .select(["c.price_kobo", "e.payment_id", livePayment("pay").as("pay_live"), "l.id", "l.course_id", "l.kind", "l.content", "c.church_id", "c.created_by", "c.published", "c.rules", "c.format", "c.enrol_closed", "c.archived_at", "c.requires_id", "e.status"])
    .where("l.id", "=", lessonId)
    .executeTakeFirst();
  if (!l || !canSee(v, l.church_id) || (!l.published && !canTeach(v, l))) throw notFound("Lesson not found");
  if (!kinds.includes(l.kind)) throw badRequest("WRONG_LESSON", "This lesson is finished another way");
  if (l.price_kobo && !placeOpen({ status: l.status, price: l.price_kobo, payment: l.payment_id, live: l.pay_live })) throw forbidden("Buy this course to use its lessons");
  if (l.status !== "enrolled" && l.status !== "completed") {
    const open = l.format !== "in_person" && !rulesOf(l.rules).approve && !l.enrol_closed && !l.archived_at && !l.requires_id && l.status !== "left";
    if (!open) throw forbidden("Enrol in this course first");
    await ownerDb.insertInto("course_enrolment").values({ course_id: l.course_id, person_id: v.personId, status: "enrolled" }).onConflict((oc) => oc.columns(["course_id", "person_id"]).doUpdateSet({ status: "enrolled" })).execute();
  }
  return l;
}

// ---- Progress and completion ----

/** Each learner's finished lessons and classes, and what is still missing. */
async function progressOf(db: Tx | typeof ownerDb, courseId: string, rules: CourseRules, onlyPerson?: string) {
  const lessons = await db.selectFrom("lesson").select(["id", "kind", "title"]).where("course_id", "=", courseId).orderBy("position").execute();
  let done = db.selectFrom("lesson_progress as p").innerJoin("lesson as l", "l.id", "p.lesson_id").select(["p.person_id", "p.lesson_id", "p.completed_at"]).where("l.course_id", "=", courseId);
  let attended = db.selectFrom("class_attendance as a").innerJoin("class_session as s", "s.id", "a.session_id").select(["a.person_id", "a.created_at"]).where("s.course_id", "=", courseId).where("s.intake_id", "is not", null).where("a.present", "=", true);
  if (onlyPerson) {
    done = done.where("p.person_id", "=", onlyPerson);
    attended = attended.where("a.person_id", "=", onlyPerson);
  }
  const [doneRows, classRows] = await Promise.all([done.execute(), attended.execute()]);
  const needs: Record<LessonKind, boolean> = { video: rules.lessons, reading: rules.lessons, quiz: rules.quiz, assignment: rules.assignment, live: rules.live };
  const required = lessons.filter((l) => needs[l.kind]);
  const word: Record<LessonKind, string> = { video: "Lessons to finish", reading: "Lessons to finish", quiz: "Quiz not passed", assignment: "Assignment not accepted", live: "Live session not attended" };
  return (personId: string) => {
    const ids = new Set(doneRows.filter((r) => r.person_id === personId).map((r) => r.lesson_id));
    const classes = classRows.filter((r) => r.person_id === personId);
    const next = required.find((l) => !ids.has(l.id));
    const times = [...doneRows.filter((r) => r.person_id === personId).map((r) => r.completed_at), ...classes.map((r) => r.created_at)].map((d) => new Date(d).getTime());
    return {
      steps: ids.size,
      sessions: classes.length,
      lastActiveAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
      // Nothing required means nothing to complete automatically.
      missing: next ? word[next.kind] : classes.length < rules.sessions ? "Classes to attend" : required.length === 0 && rules.sessions === 0 ? "No completion rule" : null,
    };
  };
}

/** Finish the course for a learner who has met every rule, with its certificate. */
async function complete(tx: Tx, course: { id: string; title: string; church_id: string | null; certificate: boolean; design_id: string | null }, personId: string, by: string | null): Promise<boolean> {
  const r = await tx.updateTable("course_enrolment").set({ status: "completed", completed_at: new Date(), updated_at: new Date() }).where("course_id", "=", course.id).where("person_id", "=", personId).where("status", "=", "enrolled").executeTakeFirst();
  if (Number(r.numUpdatedRows) !== 1) return false;
  const certificateCode = course.certificate ? await issueCertificate(tx, course, personId, by) : null;
  await notify(tx, course.church_id, [personId], "course.completed", { courseId: course.id, courseTitle: course.title, certificateCode });
  return true;
}

/** After any progress: complete the course unless an instructor confirms by hand. */
async function settle(tx: Tx, courseId: string, personId: string): Promise<void> {
  const c = await tx.selectFrom("course").select(["id", "title", "church_id", "certificate", "design_id", "rules"]).where("id", "=", courseId).executeTakeFirstOrThrow();
  const rules = rulesOf(c.rules);
  if (rules.confirm) return;
  if ((await progressOf(tx, courseId, rules, personId))(personId).missing === null) await complete(tx, c, personId, null);
}

const markDone = (tx: Tx, lessonId: string, personId: string) => tx.insertInto("lesson_progress").values({ person_id: personId, lesson_id: lessonId }).onConflict((oc) => oc.doNothing()).execute();
const unmark = (tx: Tx, lessonId: string, personId: string) => tx.deleteFrom("lesson_progress").where("person_id", "=", personId).where("lesson_id", "=", lessonId).execute();

/** Record attendance, carrying a live lesson's result into the learner's progress. */
async function attend(tx: Tx, s: { id: string; course_id: string; lesson_id: string | null }, personId: string, present: boolean | null, method: "code" | "instructor", by: string | null) {
  if (present === null) await tx.deleteFrom("class_attendance").where("session_id", "=", s.id).where("person_id", "=", personId).execute();
  else
    await tx
      .insertInto("class_attendance")
      .values({ session_id: s.id, person_id: personId, present, method, marked_by: by })
      .onConflict((oc) => oc.columns(["session_id", "person_id"]).doUpdateSet({ present, method, marked_by: by, created_at: new Date() }))
      .execute();
  if (s.lesson_id) await (present ? markDone(tx, s.lesson_id, personId) : unmark(tx, s.lesson_id, personId));
  if (present) await settle(tx, s.course_id, personId);
}

/** Give places that opened up to the people who have waited longest. */
export async function promoteWaiting(tx: Tx, intakeId: string) {
  const i = await tx.selectFrom("course_intake").select("places").where("id", "=", intakeId).forUpdate().executeTakeFirst();
  if (!i) return;
  const taken = await tx.selectFrom("course_enrolment").select((e) => e.fn.countAll<string>().as("n")).where("intake_id", "=", intakeId).where("status", "in", ["enrolled", "completed"]).executeTakeFirstOrThrow();
  const free = i.places - Number(taken.n);
  if (free <= 0) return;
  const next = await tx.selectFrom("course_enrolment").select(["course_id", "person_id"]).where("intake_id", "=", intakeId).where("status", "=", "waiting").orderBy("updated_at").limit(free).execute();
  if (next.length === 0) return;
  const c = await tx.selectFrom("course").select(["id", "title", "church_id"]).where("id", "=", next[0]!.course_id).executeTakeFirstOrThrow();
  for (const n of next) await tx.updateTable("course_enrolment").set({ status: "enrolled", updated_at: new Date() }).where("course_id", "=", n.course_id).where("person_id", "=", n.person_id).execute();
  await notify(tx, c.church_id, next.map((n) => n.person_id), "course.decision", { courseId: c.id, courseTitle: c.title, outcome: "enrolled" });
}

/** Take a place in an intake, or a spot on its waiting list. Locks the intake, so it never overfills. */
async function placeIn(tx: Tx, courseId: string, intakeId: string): Promise<"enrolled" | "waiting"> {
  const i = await tx.selectFrom("course_intake").select(["places", "enrol_by"]).where("id", "=", intakeId).where("course_id", "=", courseId).forUpdate().executeTakeFirst();
  if (!i) throw badRequest("NO_INTAKE", "Choose an intake");
  if (i.enrol_by && i.enrol_by < new Date().toISOString().slice(0, 10)) throw conflict("ENROL_CLOSED", "Enrolment for this intake has closed");
  const taken = await tx.selectFrom("course_enrolment").select((e) => e.fn.countAll<string>().as("n")).where("intake_id", "=", intakeId).where("status", "in", ["enrolled", "completed"]).executeTakeFirstOrThrow();
  return Number(taken.n) < i.places ? "enrolled" : "waiting";
}

/**
 * Put someone who has just paid into the course. If the class filled up while
 * they were paying, they are first in line for the next place.
 */
export async function enrolPaid(tx: Tx, courseId: string, personId: string, intakeId: string | null, paymentId: string): Promise<"enrolled" | "waiting"> {
  let status: "enrolled" | "waiting" = "enrolled";
  const had = await tx.selectFrom("course_enrolment").select(["status", "intake_id"]).where("course_id", "=", courseId).where("person_id", "=", personId).forUpdate().executeTakeFirst();
  if (had?.status === "enrolled" || had?.status === "completed") {
    // Bought again after it ended: the same place, open again.
    await tx.updateTable("course_enrolment").set({ payment_id: paymentId, updated_at: new Date() }).where("course_id", "=", courseId).where("person_id", "=", personId).execute();
    return "enrolled";
  }
  if (intakeId) {
    const i = await tx.selectFrom("course_intake").select("places").where("id", "=", intakeId).forUpdate().executeTakeFirst();
    const taken = await tx.selectFrom("course_enrolment").select((e) => e.fn.countAll<string>().as("n")).where("intake_id", "=", intakeId).where("status", "in", ["enrolled", "completed"]).executeTakeFirstOrThrow();
    if (i && Number(taken.n) >= i.places) status = "waiting";
  }
  const values = { status, intake_id: intakeId, payment_id: paymentId, updated_at: new Date() };
  await tx.insertInto("course_enrolment").values({ course_id: courseId, person_id: personId, ...values }).onConflict((oc) => oc.columns(["course_id", "person_id"]).doUpdateSet(values)).execute();
  return status;
}

/** After a refund: close the place that payment opened, unless another payment still covers it. */
export async function closePaidPlace(tx: Tx, courseId: string, personId: string, paymentId: string): Promise<void> {
  const e = await tx.selectFrom("course_enrolment").select(["status", "intake_id"]).where("course_id", "=", courseId).where("person_id", "=", personId).where("payment_id", "=", paymentId).forUpdate().executeTakeFirst();
  if (!e) return;
  const other = await liveCoursePayment(tx, personId, courseId);
  // Someone who finished keeps their record and certificate.
  const status = other || e.status === "completed" ? e.status : "left";
  await tx.updateTable("course_enrolment").set({ status, ...(other ? { payment_id: other } : {}), updated_at: new Date() }).where("course_id", "=", courseId).where("person_id", "=", personId).execute();
  if (status === "left" && e.intake_id && e.status === "enrolled") await promoteWaiting(tx, e.intake_id);
}

/** Checks a course can be bought now, by this person, for this class. */
export async function courseToBuy(v: Viewer, id: string, intakeId: string | null): Promise<{ churchId: string; dto: CourseDto }> {
  const dto = await loadCourse(v, id);
  if (!dto.sale || !v.churchId) throw notFound("Course not found");
  if (dto.sale.access !== "active") {
    if (dto.state !== "live") throw conflict("ENROL_CLOSED", "This course is not taking new learners");
    if (dto.requires && !dto.requires.done) throw conflict("REQUIRES", `Finish ${dto.requires.title} first`);
    // Buying again after access ended keeps the place they had.
    const back = dto.enrolment?.status === "enrolled" || dto.enrolment?.status === "completed";
    if (!back) checkIntake(dto, intakeId);
    if (!back && intakeId && !dto.intakes.some((i) => i.id === intakeId && i.placesLeft > 0)) throw conflict("FULL", "This class is full. Choose another, or check again later.");
  }
  return { churchId: v.churchId, dto };
}

function checkIntake(c: CourseDto, intakeId: string | null) {
  if (c.format !== "online" && c.intakes.length > 0 && !intakeId) throw badRequest("NO_INTAKE", "Choose an intake");
  if (c.format === "in_person" && c.intakes.length === 0) throw conflict("NO_INTAKE", "No intake is open yet");
  if (!intakeId) return;
  const i = c.intakes.find((x) => x.id === intakeId);
  if (!i) throw badRequest("NO_INTAKE", "Choose an intake");
  if (!i.open) throw conflict("ENROL_CLOSED", "Enrolment for this intake has closed");
}

// ---- Lessons and sessions ----

function lessonValues(b: z.output<typeof LessonSchema>) {
  const kind: LessonKind = b.kind ?? (b.videoUrl ? "video" : "reading");
  if (kind === "quiz" && !b.quiz) throw badRequest("QUIZ_EMPTY", "Add at least one question");
  if (kind === "live" && !b.live) throw badRequest("LIVE_TIME", "Add the date, time and host");
  const content = kind === "quiz" ? b.quiz : kind === "live" ? { minutes: b.live!.minutes, host: b.live!.host, link: b.live!.link } : kind === "assignment" ? { due: b.assignment?.due ?? null } : {};
  return { kind, title: b.title, body: b.body, video_url: b.videoUrl ?? null, minutes: b.minutes ?? null, transcript: b.transcript ?? "", content: JSON.stringify(content), ...(b.preview !== undefined ? { free_preview: b.preview && (kind === "video" || kind === "reading") } : {}), ...(b.module !== undefined ? { module: b.module } : {}) };
}

async function syncLiveSession(tx: Tx, courseId: string, lessonId: string, b: z.output<typeof LessonSchema>, kind: LessonKind) {
  if (kind !== "live") return void (await tx.deleteFrom("class_session").where("lesson_id", "=", lessonId).execute());
  const values = { title: b.title, starts_at: new Date(b.live!.startsAt) };
  await tx.insertInto("class_session").values({ course_id: courseId, lesson_id: lessonId, ...values }).onConflict((oc) => oc.column("lesson_id").doUpdateSet(values)).execute();
}

// ---- Check-in codes ----

async function hostedSession(v: Viewer, id: string) {
  const s = await ownerDb
    .selectFrom("class_session as s")
    .innerJoin("course as c", "c.id", "s.course_id")
    .leftJoin("course_intake as i", "i.id", "s.intake_id")
    .select(["s.id", "s.course_id", "s.intake_id", "s.lesson_id", "s.title", "s.starts_at", "s.checkin_until", "c.title as course_title", "c.church_id", "c.created_by", "i.self_checkin"])
    .where("s.id", "=", id)
    .executeTakeFirst();
  if (!s || !canSee(v, s.church_id) || !canTeach(v, s)) throw notFound("Session not found");
  return s;
}

const peopleOf = (s: { course_id: string; intake_id: string | null }) => {
  const q = ownerDb.selectFrom("course_enrolment as e").innerJoin("person as p", "p.id", "e.person_id").where("e.course_id", "=", s.course_id).where("e.status", "in", ["enrolled", "completed"]);
  return s.intake_id ? q.where("e.intake_id", "=", s.intake_id) : q;
};

export async function academyRoutes(app: FastifyInstance) {
  // ---- Finding and joining ----

  app.get("/training", async (req): Promise<CourseListDto> => {
    const v = await viewer(req);
    return { courses: (await courseRows(v)).map((c) => summaryDto(v, c)), canTeach: v.staff || v.isAdmin || v.instructor, rights: rights(v) };
  });

  app.get("/training/:id", async (req): Promise<CourseDto> => loadCourse(await viewer(req), parse(IdParam, req.params).id));

  app.post("/training/:id/enrol", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const { intakeId } = parse(EnrolSchema, req.body ?? {});
    const course = await loadCourse(v, id);
    const st = course.enrolment?.status;
    if (st === "enrolled" || st === "completed") throw conflict("ALREADY_IN", "You are already enrolled");
    if (course.state !== "live") throw conflict("ENROL_CLOSED", "This course is not taking new learners");
    if (course.requires && !course.requires.done) throw conflict("REQUIRES", `Finish ${course.requires.title} first`);
    checkIntake(course, intakeId ?? null);
    // Back after leaving: what they paid for still counts.
    const payment = course.sale ? await liveCoursePayment(ownerDb, v.personId, id) : null;
    if (course.sale && !payment) throw conflict("PAY_FIRST", "Buy this course to enrol");
    await ownerDb.transaction().execute(async (tx) => {
      const place = intakeId ? await placeIn(tx, id, intakeId) : "enrolled";
      const status = course.rules.approve ? "requested" : place;
      await tx
        .insertInto("course_enrolment")
        .values({ course_id: id, person_id: v.personId, intake_id: intakeId ?? null, status, payment_id: payment })
        .onConflict((oc) => oc.columns(["course_id", "person_id"]).doUpdateSet({ status, intake_id: intakeId ?? null, payment_id: payment, updated_at: new Date() }))
        .execute();
    });
    return loadCourse(v, id);
  });

  /** Leave. Progress and attendance are kept in case they come back. */
  app.post("/training/:id/leave", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    await ownerDb.transaction().execute(async (tx) => {
      const e = await tx.selectFrom("course_enrolment").select(["status", "intake_id"]).where("course_id", "=", id).where("person_id", "=", v.personId).forUpdate().executeTakeFirst();
      if (!e || !["enrolled", "waiting", "requested"].includes(e.status)) throw conflict("NOT_IN", "You are not enrolled in this course");
      await tx.updateTable("course_enrolment").set({ status: "left", updated_at: new Date() }).where("course_id", "=", id).where("person_id", "=", v.personId).execute();
      if (e.intake_id && e.status === "enrolled") await promoteWaiting(tx, e.intake_id);
      const c = await tx.selectFrom("course").select(["title", "church_id", "created_by"]).where("id", "=", id).executeTakeFirstOrThrow();
      const me = await tx.selectFrom("person").select("full_name").where("id", "=", v.personId).executeTakeFirstOrThrow();
      if (e.status === "enrolled" && c.church_id) await notify(tx, c.church_id, [c.created_by], "course.learner_left", { courseId: id, courseTitle: c.title, name: me.full_name ?? "A learner" });
    });
    return { ok: true };
  });

  // ---- Learning ----

  /** Mark a video or reading done (or not done) for me. */
  app.put("/lessons/:id/progress", async (req): Promise<{ completed: boolean }> => {
    const v = await viewer(req);
    const { done } = parse(LessonDoneSchema, req.body);
    const l = await learnableLesson(v, parse(IdParam, req.params).id, ["video", "reading"]);
    await ownerDb.transaction().execute(async (tx) => {
      if (!done) return void (await unmark(tx, l.id, v.personId));
      await markDone(tx, l.id, v.personId);
      await settle(tx, l.course_id, v.personId);
    });
    return { completed: done };
  });

  app.post("/lessons/:id/quiz", async (req): Promise<QuizResultDto> => {
    const v = await viewer(req);
    const { answers } = parse(QuizAnswersSchema, req.body);
    const l = await learnableLesson(v, parse(IdParam, req.params).id, ["quiz"]);
    const quiz = l.content as { questions: QuizQuestion[]; passMark: number; tries: number };
    if (answers.length !== quiz.questions.length) throw badRequest("ANSWER_ALL", "Answer every question");
    const right = quiz.questions.map((q, i) => q.correct === answers[i]);
    const correct = right.filter(Boolean).length;
    const passed = correct >= quiz.passMark;
    return ownerDb.transaction().execute(async (tx) => {
      // One try at a time per learner, so the limit holds.
      await tx.selectFrom("course_enrolment").select("status").where("course_id", "=", l.course_id).where("person_id", "=", v.personId).forUpdate().execute();
      const used = Number((await tx.selectFrom("quiz_attempt").select((e) => e.fn.countAll<string>().as("n")).where("lesson_id", "=", l.id).where("person_id", "=", v.personId).executeTakeFirstOrThrow()).n);
      if (quiz.tries && used >= quiz.tries) throw conflict("NO_TRIES", "You have used every try. Ask your instructor for help.");
      await tx.insertInto("quiz_attempt").values({ lesson_id: l.id, person_id: v.personId, correct, total: right.length, passed }).execute();
      if (passed) {
        await markDone(tx, l.id, v.personId);
        await settle(tx, l.course_id, v.personId);
      }
      const triesLeft = quiz.tries ? quiz.tries - used - 1 : null;
      // Explanations give the answers away, so they wait until there is nothing left to try.
      const reveal = passed || triesLeft === 0;
      return { correct, total: right.length, passMark: quiz.passMark, passed, triesLeft, review: reveal ? quiz.questions.map((q, i) => ({ right: right[i]!, why: q.why })) : [] };
    });
  });

  app.put("/lessons/:id/submission", async (req): Promise<{ status: "draft" | "submitted" }> => {
    const v = await viewer(req);
    const b = parse(SubmissionSchema, req.body);
    const l = await learnableLesson(v, parse(IdParam, req.params).id, ["assignment"]);
    const status = b.submit ? "submitted" : "draft";
    const r = await ownerDb
      .insertInto("lesson_submission")
      .values({ lesson_id: l.id, person_id: v.personId, body: b.body, status, submitted_at: b.submit ? new Date() : null })
      .onConflict((oc) => oc.columns(["lesson_id", "person_id"]).doUpdateSet({ body: b.body, status, submitted_at: b.submit ? new Date() : null, updated_at: new Date() }).where("lesson_submission.status", "!=", "accepted"))
      .returning("status")
      .executeTakeFirst();
    if (!r) throw conflict("ACCEPTED", "Your instructor has already accepted this");
    return { status };
  });

  /** Check in to a class with the code on the host's screen (typed, or from its QR code). */
  app.post("/classes/:id/check-in", async (req): Promise<{ at: string; title: string; courseId: string }> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const { code } = parse(ClassCodeSchema, req.body);
    const s = await ownerDb
      .selectFrom("class_session as s")
      .innerJoin("course_enrolment as e", (j) => j.onRef("e.course_id", "=", "s.course_id").on("e.person_id", "=", v.personId))
      .innerJoin("course as c", "c.id", "s.course_id")
      .leftJoin("access_payment as pay", "pay.id", "e.payment_id")
      .select(["s.id", "s.course_id", "s.lesson_id", "s.title", "s.checkin_until", "s.intake_id", "e.intake_id as mine", "e.status", "c.price_kobo", "e.payment_id", livePayment("pay").as("pay_live")])
      .where("s.id", "=", id)
      .executeTakeFirst();
    if (!s || !placeOpen({ status: s.status, price: s.price_kobo, payment: s.payment_id, live: s.pay_live }) || (s.intake_id && s.intake_id !== s.mine)) throw notFound("You are not enrolled in this class");
    if (!s.checkin_until || s.checkin_until < new Date()) throw conflict("CHECKIN_CLOSED", "Check-in is closed. Ask the instructor to open it or mark you.");
    checkCode(v.personId, id, code);
    const at = await ownerDb.transaction().execute(async (tx) => {
      const had = await tx.selectFrom("class_attendance").select(["present", "created_at"]).where("session_id", "=", id).where("person_id", "=", v.personId).executeTakeFirst();
      // Scanning again does not add a second record.
      if (had?.present) return had.created_at;
      await attend(tx, s, v.personId, true, "code", null);
      return new Date();
    });
    return { at: at.toISOString(), title: s.title, courseId: s.course_id };
  });

  // ---- Teaching: courses ----

  app.get("/teach", async (req): Promise<TeachHomeDto> => {
    const v = await viewer(req);
    if (!v.staff && !v.isAdmin && !v.instructor) throw forbidden("Only instructors and administrators can teach");
    const churchId = v.isAdmin || v.instructor ? v.churchId : null;
    const admin = managesAll(v, churchId);
    let q = ownerDb
      .selectFrom("course as c")
      .innerJoin("person as p", "p.id", "c.created_by")
      .select([
        "c.id", "c.title", "c.published", "c.enrol_closed", "c.archived_at", "c.review", "c.created_by", "p.full_name",
        sql<string>`(select count(*) from course_enrolment e where e.course_id = c.id and e.status in ('enrolled', 'completed'))`.as("learners"),
        sql<string>`(select count(*) from lesson_submission s join lesson l on l.id = s.lesson_id where l.course_id = c.id and s.status = 'submitted') + (select count(*) from course_enrolment e where e.course_id = c.id and e.status = 'requested')`.as("to_review"),
        sql<string>`(select count(*) from lesson l where l.course_id = c.id)`.as("lessons"),
      ])
      .where("c.church_id", churchId === null ? "is" : "=", churchId)
      .orderBy("c.updated_at", "desc");
    if (!admin) q = q.where("c.created_by", "=", v.personId);
    const rows = await q.execute();
    const instructors = admin && churchId
      ? await ownerDb
          .selectFrom("church_instructor as i")
          .innerJoin("person as p", "p.id", "i.person_id")
          .select(["p.id", "p.full_name", sql<string>`(select count(*) from course c where c.church_id = i.church_id and c.created_by = i.person_id)`.as("n")])
          .where("i.church_id", "=", churchId)
          .orderBy("p.full_name")
          .execute()
      : [];
    return {
      scope: scopeOf(churchId),
      orgName: churchId ? v.orgName : null,
      admin,
      courses: rows.map((c) => ({ id: c.id, title: c.title, state: stateOf(c), learners: Number(c.learners), toReview: Number(c.to_review) })),
      waiting: admin ? rows.filter((c) => stateOf(c) === "pending").map((c) => ({ id: c.id, title: c.title, instructor: c.full_name ?? "", lessons: Number(c.lessons) })) : [],
      instructors: instructors.map((i) => ({ personId: i.id, fullName: i.full_name ?? "", courses: Number(i.n) })),
    };
  });

  /** Whether this organization can charge, for the price step and the Library form. */
  app.get("/teach/selling", async (req): Promise<SellingDto> => {
    const v = await viewer(req);
    if (!v.isAdmin && !v.instructor) throw forbidden("Only instructors and administrators set prices");
    return { ...(await selling(v.churchId)), admin: v.isAdmin };
  });

  app.put("/teach/instructors", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    if (!v.isAdmin || !v.churchId) throw forbidden("Only administrators choose instructors");
    const { personId, on } = parse(InstructorSchema, req.body);
    if (on) {
      const m = await ownerDb.selectFrom("membership").select("person_id").where("church_id", "=", v.churchId).where("person_id", "=", personId).where("status", "=", "approved").executeTakeFirst();
      if (!m) throw notFound("That person is not a member");
      await ownerDb.insertInto("church_instructor").values({ church_id: v.churchId, person_id: personId, added_by: v.personId }).onConflict((oc) => oc.doNothing()).execute();
    } else await ownerDb.deleteFrom("church_instructor").where("church_id", "=", v.churchId).where("person_id", "=", personId).execute();
    await audit(ownerDb, { churchId: v.churchId, actorId: v.personId, action: on ? "instructor.added" : "instructor.removed", targetType: "person", targetId: personId }).catch(() => {});
    return { ok: true };
  });

  app.post("/training", async (req, reply): Promise<CourseDto> => {
    const v = await viewer(req);
    const b = parse(CourseSchema, req.body);
    const own = b.scope === "org" && v.instructor && !v.isAdmin;
    const churchId = own ? v.churchId : churchFor(v, b.scope);
    const { id } = await ownerDb
      .insertInto("course")
      .values({ church_id: churchId, title: b.title, summary: b.summary || null, published: !own && (b.published ?? false), created_by: v.personId })
      .returning("id")
      .executeTakeFirstOrThrow();
    reply.code(201);
    return loadCourse(v, id);
  });

  app.put("/training/:id", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const b = parse(CourseUpdateSchema, req.body);
    if (b.published && !managesAll(v, c.church_id)) throw forbidden("An administrator publishes your course");
    if (b.requiresId) {
      const r = await ownerDb.selectFrom("course").select("church_id").where("id", "=", b.requiresId).executeTakeFirst();
      if (!r || b.requiresId === id || !canSee(v, r.church_id)) throw badRequest("REQUIRES", "Choose another course");
    }
    if (b.designId) {
      const d = await ownerDb.selectFrom("certificate_design").select("church_id").where("id", "=", b.designId).executeTakeFirst();
      if (!d || d.church_id !== c.church_id) throw badRequest("DESIGN", "Choose one of your certificate designs");
    }
    if (b.sale !== undefined && c.published && !managesAll(v, c.church_id)) throw forbidden("An administrator changes the price of a published course");
    const sale = await saleValues(c.church_id, b.sale, c);
    const price = "price_kobo" in sale ? sale.price_kobo : c.price_kobo;
    if (price && (b.rules ?? rulesOf(c.rules)).approve) throw badRequest("PAID_APPROVAL", "People who buy a course are enrolled straight away. Turn off approving each request, or make the course free.");
    if (b.published === false && c.published) await assertNoBuyers("course", id, KEEP_OPEN);
    await ownerDb
      .updateTable("course")
      .set({
        ...sale,
        ...(b.title !== undefined ? { title: b.title } : {}),
        ...(b.summary !== undefined ? { summary: b.summary || null } : {}),
        ...(b.published !== undefined ? { published: b.published, review: "none" as const } : {}),
        ...(b.format !== undefined ? { format: b.format } : {}),
        ...(b.outcomes !== undefined ? { outcomes: b.outcomes } : {}),
        ...(b.requiresId !== undefined ? { requires_id: b.requiresId } : {}),
        ...(b.rules !== undefined ? { rules: JSON.stringify(b.rules) } : {}),
        ...(b.certificate !== undefined ? { certificate: b.certificate } : {}),
        ...(b.designId !== undefined ? { design_id: b.designId } : {}),
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .execute();
    if ((price ?? null) !== c.price_kobo) await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "course.price_changed", targetType: "course", targetId: id, data: { from: c.price_kobo, to: price ?? null } });
    return loadCourse(v, id);
  });

  /** Publish (instructors: send for approval), return, close, archive. */
  app.post("/training/:id/action", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const { action, note } = parse(CourseActionSchema, req.body);
    const full = managesAll(v, c.church_id);
    if (action === "publish") {
      const has = await ownerDb.selectFrom("lesson").select("id").where("course_id", "=", id).limit(1).executeTakeFirst();
      const classes = await ownerDb.selectFrom("course_intake").select("id").where("course_id", "=", id).limit(1).executeTakeFirst();
      if (!has && !classes) throw badRequest("EMPTY", "Add a lesson or an in-person intake first");
    }
    if (action === "return" && !full) throw forbidden("Only administrators review courses");
    if ((action === "unpublish" || action === "return") && c.published) await assertNoBuyers("course", id, KEEP_OPEN);
    if (action === "return" && !note) throw badRequest("NOTE", "Write a comment before returning it");
    const set = {
      publish: full ? { published: true, review: "none" as const, review_note: null, enrol_closed: false } : { review: "pending" as const, review_note: null },
      return: { published: false, review: "returned" as const, review_note: note ?? null },
      unpublish: { published: false, review: "none" as const },
      close: { enrol_closed: true },
      reopen: { enrol_closed: false },
      archive: { archived_at: new Date() },
      restore: { archived_at: null },
    }[action];
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("course").set({ ...set, updated_at: new Date() }).where("id", "=", id).execute();
      if (action === "publish" && !full) {
        const [me, admins] = [
          await tx.selectFrom("person").select("full_name").where("id", "=", v.personId).executeTakeFirstOrThrow(),
          await tx.selectFrom("membership").select("person_id").where("church_id", "=", c.church_id!).where("status", "=", "approved").where("is_admin", "=", true).execute(),
        ];
        await notify(tx, c.church_id, admins.map((a) => a.person_id), "admin.course_waiting", { courseId: id, courseTitle: c.title, name: me.full_name ?? "An instructor" });
      }
      if (full && c.review === "pending" && c.created_by !== v.personId && (action === "publish" || action === "return"))
        await notify(tx, c.church_id, [c.created_by], "course.reviewed", { courseId: id, courseTitle: c.title, approved: action === "publish" });
    });
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: action === "publish" && !full ? "course.submitted" : `course.${action}`, targetType: "course", targetId: id, data: { title: c.title } }).catch(() => {});
    return loadCourse(v, id);
  });

  app.delete("/training/:id", async (req) => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    await assertNoBuyers("course", id, KEEP_OPEN);
    await ownerDb.deleteFrom("course").where("id", "=", id).execute();
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "course.removed", targetType: "course", targetId: id, data: { title: c.title } }).catch(() => {});
    return { ok: true };
  });

  // ---- Teaching: lessons ----

  app.post("/training/:id/lessons", async (req, reply): Promise<CourseDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const b = parse(LessonSchema, req.body);
    const fileId = await attachable(b.fileId, c.church_id);
    const values = lessonValues(b);
    await ownerDb.transaction().execute(async (tx) => {
      const last = await tx.selectFrom("lesson").select(["position", "module"]).where("course_id", "=", id).orderBy("position", "desc").limit(1).executeTakeFirst();
      const l = await tx.insertInto("lesson").values({ module: last?.module ?? "", ...values, course_id: id, position: Number(last?.position ?? 0) + 1, file_id: fileId }).returning("id").executeTakeFirstOrThrow();
      await syncLiveSession(tx, id, l.id, b, values.kind);
      await tx.updateTable("course").set({ updated_at: new Date() }).where("id", "=", id).execute();
    });
    reply.code(201);
    return loadCourse(v, id);
  });

  app.put("/lessons/:id", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const l = await editableLesson(v, parse(IdParam, req.params).id);
    const b = parse(LessonSchema, req.body);
    const fileId = await attachable(b.fileId, l.church_id);
    const values = lessonValues({ ...b, kind: b.kind ?? (l.kind === "video" || l.kind === "reading" ? undefined : l.kind) });
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("lesson").set({ ...values, file_id: fileId, updated_at: new Date() }).where("id", "=", l.id).execute();
      await syncLiveSession(tx, l.course_id, l.id, b, values.kind);
      await tx.updateTable("course").set({ updated_at: new Date() }).where("id", "=", l.course_id).execute();
    });
    return loadCourse(v, l.course_id);
  });

  app.delete("/lessons/:id", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const l = await editableLesson(v, parse(IdParam, req.params).id);
    await ownerDb.deleteFrom("lesson").where("id", "=", l.id).execute();
    return loadCourse(v, l.course_id);
  });

  /** Swap a lesson with the one before or after it. */
  app.post("/lessons/:id/move", async (req): Promise<CourseDto> => {
    const v = await viewer(req);
    const { direction } = parse(LessonMoveSchema, req.body);
    const l = await editableLesson(v, parse(IdParam, req.params).id);
    await ownerDb.transaction().execute(async (tx) => {
      const other = await tx
        .selectFrom("lesson")
        .select(["id", "position", "module"])
        .where("course_id", "=", l.course_id)
        .where("position", direction === "up" ? "<" : ">", l.position)
        .orderBy("position", direction === "up" ? "desc" : "asc")
        .limit(1)
        .executeTakeFirst();
      if (!other) return;
      // Crossing into another module joins it, without swapping places.
      if (other.module !== l.module) return void (await tx.updateTable("lesson").set({ module: other.module }).where("id", "=", l.id).execute());
      await tx.updateTable("lesson").set({ position: other.position }).where("id", "=", l.id).execute();
      await tx.updateTable("lesson").set({ position: l.position }).where("id", "=", other.id).execute();
    });
    return loadCourse(v, l.course_id);
  });

  // ---- Teaching: in-person classes ----

  app.post("/training/:id/intakes", async (req, reply): Promise<CourseDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    await editableCourse(v, id);
    const b = parse(IntakeSchema, req.body);
    const first = new Date(b.startsAt).getTime();
    await ownerDb.transaction().execute(async (tx) => {
      const i = await tx.insertInto("course_intake").values({ course_id: id, name: b.name, venue: b.venue, places: b.places, enrol_by: b.enrolBy, self_checkin: b.selfCheckin }).returning("id").executeTakeFirstOrThrow();
      await tx.insertInto("class_session").values(b.sessions.map((title, n) => ({ course_id: id, intake_id: i.id, title, starts_at: new Date(first + n * 7 * 86_400_000) }))).execute();
    });
    reply.code(201);
    return loadCourse(v, id);
  });

  app.get("/classes/:id", async (req): Promise<ClassRegisterDto> => {
    const s = await hostedSession(await viewer(req), parse(IdParam, req.params).id);
    const people = await peopleOf(s)
      .leftJoin("class_attendance as a", (j) => j.onRef("a.person_id", "=", "p.id").on("a.session_id", "=", s.id))
      .select(["p.id", "p.full_name", "a.present", "a.method"])
      .orderBy("p.full_name")
      .execute();
    return {
      id: s.id, title: s.title, startsAt: s.starts_at.toISOString(), courseId: s.course_id, courseTitle: s.course_title, online: !s.intake_id,
      checkinUntil: s.checkin_until && s.checkin_until > new Date() ? s.checkin_until.toISOString() : null,
      selfCheckin: s.self_checkin ?? true,
      people: people.map((p) => ({ personId: p.id, fullName: p.full_name ?? "", present: p.present, method: p.method })),
    };
  });

  app.put("/classes/:id/attendance", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const s = await hostedSession(v, parse(IdParam, req.params).id);
    const { marks } = parse(AttendanceSchema, req.body);
    const allowed = new Set((await peopleOf(s).select("p.id").execute()).map((p) => p.id));
    await ownerDb.transaction().execute(async (tx) => {
      for (const m of marks) if (allowed.has(m.personId)) await attend(tx, s, m.personId, m.present, "instructor", v.personId);
    });
    return { ok: true };
  });

  app.post("/classes/:id/check-in-window", async (req): Promise<ClassCodeDto> => {
    const s = await hostedSession(await viewer(req), parse(IdParam, req.params).id);
    const { open } = parse(CheckinWindowSchema, req.body);
    if (open && s.self_checkin === false) throw conflict("NO_SELF_CHECKIN", "This class does not use self check-in");
    // Closes 30 minutes after the start, or 30 minutes from now if the class has begun.
    const until = open ? new Date(Math.max(s.starts_at.getTime(), Date.now()) + CHECKIN_AFTER_START_MS) : null;
    await ownerDb.updateTable("class_session").set({ checkin_until: until }).where("id", "=", s.id).execute();
    return codeDto({ ...s, checkin_until: until });
  });

  async function codeDto(s: { id: string; checkin_until: Date | null }): Promise<ClassCodeDto> {
    const open = !!s.checkin_until && s.checkin_until > new Date();
    const n = await ownerDb.selectFrom("class_attendance").select((e) => e.fn.countAll<string>().as("n")).where("session_id", "=", s.id).where("present", "=", true).executeTakeFirstOrThrow();
    const c = currentCode(s.id);
    return { code: open ? c.code : null, secondsLeft: c.secondsLeft, checkedIn: Number(n.n), checkinUntil: open ? s.checkin_until!.toISOString() : null };
  }
  app.get("/classes/:id/code", async (req) => codeDto(await hostedSession(await viewer(req), parse(IdParam, req.params).id)));

  // ---- Teaching: learners ----

  app.get("/teach/courses/:id", async (req): Promise<CourseManageDto> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const rules = rulesOf(c.rules);
    const [people, subs, sessions, steps, progress] = await Promise.all([
      ownerDb.selectFrom("course_enrolment as e").innerJoin("person as p", "p.id", "e.person_id").select(["p.id", "p.full_name", "e.status", "e.completed_at"]).where("e.course_id", "=", id).where("e.status", "not in", ["left", "declined"]).orderBy("p.full_name").execute(),
      ownerDb.selectFrom("lesson_submission as s").innerJoin("lesson as l", "l.id", "s.lesson_id").innerJoin("person as p", "p.id", "s.person_id").select(["l.id", "l.title", "p.id as person_id", "p.full_name", "s.body", "s.submitted_at"]).where("l.course_id", "=", id).where("s.status", "=", "submitted").orderBy("s.submitted_at").execute(),
      ownerDb.selectFrom("class_session as s").leftJoin("course_intake as i", "i.id", "s.intake_id").select(["s.id", "s.title", "s.starts_at", "s.intake_id", "i.name", sql<string>`(select count(*) from class_attendance a where a.session_id = s.id)`.as("marked")]).where("s.course_id", "=", id).orderBy("s.starts_at").execute(),
      ownerDb.selectFrom("lesson").select((e) => e.fn.countAll<string>().as("n")).where("course_id", "=", id).executeTakeFirstOrThrow(),
      progressOf(ownerDb, id, rules),
    ]);
    return {
      id,
      title: c.title,
      state: stateOf(c),
      steps: Number(steps.n),
      learners: people.map((p) => {
        const x = progress(p.id);
        return { personId: p.id, fullName: p.full_name ?? "", status: p.status, stepsDone: x.steps, sessionsAttended: x.sessions, lastActiveAt: x.lastActiveAt, ready: p.status === "enrolled" && x.missing === null, undoUntil: p.status === "completed" && p.completed_at && p.completed_at.getTime() + UNDO_MS > Date.now() ? new Date(p.completed_at.getTime() + UNDO_MS).toISOString() : null, missing: p.status === "completed" ? null : x.missing };
      }),
      submissions: subs.map((s) => ({ lessonId: s.id, lessonTitle: s.title, personId: s.person_id, fullName: s.full_name ?? "", body: s.body, submittedAt: s.submitted_at?.toISOString() ?? null })),
      sessions: sessions.map((s) => ({ id: s.id, title: s.title, startsAt: s.starts_at.toISOString(), online: !s.intake_id, intakeName: s.name, marked: Number(s.marked) })),
    };
  });

  app.post("/teach/courses/:id/learners/:personId", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const { id, personId } = parse(LearnerParam, req.params);
    const c = await editableCourse(v, id);
    const { approve } = parse(DecideSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const e = await tx.selectFrom("course_enrolment").select(["status", "intake_id"]).where("course_id", "=", id).where("person_id", "=", personId).forUpdate().executeTakeFirst();
      if (e?.status !== "requested") throw conflict("NOT_WAITING", "That request has already been answered");
      const status = !approve ? "declined" : e.intake_id ? await placeIn(tx, id, e.intake_id) : "enrolled";
      await tx.updateTable("course_enrolment").set({ status, updated_at: new Date() }).where("course_id", "=", id).where("person_id", "=", personId).execute();
      await notify(tx, c.church_id, [personId], "course.decision", { courseId: id, courseTitle: c.title, outcome: status });
    });
    return { ok: true };
  });

  app.post("/teach/submissions/:id/:personId", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const { id, personId } = parse(LearnerParam, req.params);
    const l = await editableLesson(v, id);
    const b = parse(ReviewSubmissionSchema, req.body);
    await ownerDb.transaction().execute(async (tx) => {
      const r = await tx.updateTable("lesson_submission").set({ status: b.accept ? "accepted" : "changes", comment: b.comment || null, updated_at: new Date() }).where("lesson_id", "=", id).where("person_id", "=", personId).where("status", "=", "submitted").executeTakeFirst();
      if (Number(r.numUpdatedRows) !== 1) throw conflict("NOT_WAITING", "That submission has already been reviewed");
      const c = await tx.selectFrom("course").select("title").where("id", "=", l.course_id).executeTakeFirstOrThrow();
      await notify(tx, l.church_id, [personId], "course.assignment", { courseId: l.course_id, courseTitle: c.title, lessonTitle: l.title, accepted: b.accept });
      if (!b.accept) return;
      await markDone(tx, id, personId);
      await settle(tx, l.course_id, personId);
    });
    return { ok: true };
  });

  /** Confirm completions by hand, issuing certificates where the course gives them. */
  app.post("/teach/courses/:id/complete", async (req): Promise<{ completed: number }> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const { personIds } = parse(PersonIdsSchema, req.body);
    const rules = rulesOf(c.rules);
    const completed = await ownerDb.transaction().execute(async (tx) => {
      const progress = await progressOf(tx, id, rules);
      let n = 0;
      for (const p of new Set(personIds)) if (progress(p).missing === null && (await complete(tx, c, p, v.personId))) n++;
      return n;
    });
    if (completed === 0) throw conflict("NOT_READY", "Those learners have not met every rule yet");
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "course.completions", targetType: "course", targetId: id, data: { title: c.title, count: completed } }).catch(() => {});
    return { completed };
  });

  /** Undo a completion within a day, withdrawing its certificate. */
  app.post("/teach/courses/:id/undo", async (req): Promise<{ undone: number }> => {
    const v = await viewer(req);
    const { id } = parse(IdParam, req.params);
    const c = await editableCourse(v, id);
    const { personIds } = parse(PersonIdsSchema, req.body);
    const undone = await ownerDb.transaction().execute(async (tx) => {
      const rows = await tx
        .updateTable("course_enrolment")
        .set({ status: "enrolled", completed_at: null, updated_at: new Date() })
        .where("course_id", "=", id)
        .where("person_id", "in", personIds)
        .where("status", "=", "completed")
        .where("completed_at", ">", new Date(Date.now() - UNDO_MS))
        .returning("person_id")
        .execute();
      for (const r of rows) await withdrawCertificate(tx, id, r.person_id, v.personId);
      return rows.length;
    });
    if (!undone) throw conflict("TOO_LATE", "Completions can be undone for 24 hours only");
    await audit(ownerDb, { churchId: c.church_id, actorId: v.personId, action: "course.completions_undone", targetType: "course", targetId: id, data: { title: c.title, count: undone } }).catch(() => {});
    return { undone };
  });
}
