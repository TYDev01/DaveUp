// The Academy: enrolment, the five lesson types, in-person classes with
// check-in, certificates anyone can verify, instructors and message guides.
import { z } from "zod";
import { SaleSchema } from "./access";
import type { LibraryFileDto, LibraryScope } from "./learning";

const Uuid = z.string().uuid();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

export const LESSON_KINDS = ["video", "reading", "quiz", "assignment", "live"] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];
export const LESSON_KIND_LABEL: Record<LessonKind, string> = { video: "Video", reading: "Reading", quiz: "Quiz", assignment: "Assignment", live: "Live session" };

export const COURSE_FORMATS = ["online", "in_person", "both"] as const;
export type CourseFormat = (typeof COURSE_FORMATS)[number];
export const COURSE_FORMAT_LABEL: Record<CourseFormat, string> = { online: "Online", in_person: "In person", both: "Online and in person" };

// ---- Course settings ----

export const CourseRulesSchema = z.object({
  /** Each request to enrol waits for an instructor. */
  approve: z.boolean().default(false),
  lessons: z.boolean().default(true),
  quiz: z.boolean().default(true),
  live: z.boolean().default(false),
  assignment: z.boolean().default(true),
  /** An instructor confirms each completion. */
  confirm: z.boolean().default(false),
  /** In-person sessions needed (0: none). */
  sessions: z.number().int().min(0).max(200).default(0),
});
export type CourseRules = z.infer<typeof CourseRulesSchema>;

export const CourseSettingsSchema = z
  .object({
    format: z.enum(COURSE_FORMATS),
    outcomes: z.string().trim().max(1000),
    requiresId: Uuid.nullable(),
    rules: CourseRulesSchema,
    certificate: z.boolean(),
    designId: Uuid.nullable(),
    /** Null: free. */
    sale: SaleSchema.nullable(),
  })
  .partial();

export const CourseActionSchema = z.object({
  action: z.enum(["publish", "return", "unpublish", "close", "reopen", "archive", "restore"]),
  note: z.string().trim().max(1000).optional(),
});
export type CourseAction = z.infer<typeof CourseActionSchema>["action"];

// ---- Lesson content ----

export const QuizQuestionSchema = z
  .object({
    text: z.string().trim().min(1, "Write the question").max(500),
    options: z.array(z.string().trim().min(1, "Fill in each answer").max(300)).min(2, "Add at least two answers").max(6),
    correct: z.number().int().min(0),
    why: z.string().trim().max(500).default(""),
  })
  .refine((q) => q.correct < q.options.length, { message: "Mark the correct answer", path: ["correct"] });
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

export const QuizSchema = z
  .object({
    questions: z.array(QuizQuestionSchema).min(1, "Add at least one question").max(50),
    passMark: z.number().int().min(1),
    /** 0: no limit. */
    tries: z.number().int().min(0).max(10).default(0),
  })
  .refine((q) => q.passMark <= q.questions.length, { message: "The pass mark is more than the number of questions", path: ["passMark"] });

export const LiveSchema = z.object({
  startsAt: z.string().datetime({ offset: true }),
  minutes: z.number().int().min(5).max(600),
  host: z.string().trim().min(1, "Add the host's name").max(120),
  link: z.string().trim().max(1000).url("Enter a full web address, starting with https://").refine((u) => /^https:\/\//i.test(u), "Enter a web address starting with https://").nullable().default(null),
});
export const AssignmentSchema = z.object({ due: isoDay.nullable().default(null) });

/** Added to a lesson's title, text, video and file. */
export const LessonExtrasSchema = z.object({
  kind: z.enum(LESSON_KINDS).optional(),
  module: z.string().trim().max(120).optional(),
  minutes: z.number().int().min(1).max(600).nullable().optional(),
  transcript: z.string().max(50000).optional(),
  quiz: QuizSchema.optional(),
  live: LiveSchema.optional(),
  assignment: AssignmentSchema.optional(),
  /** Paid courses: anyone can open this video or reading before buying. */
  preview: z.boolean().optional(),
});
export type LessonExtras = z.infer<typeof LessonExtrasSchema>;

// ---- Learning ----

export const EnrolSchema = z.object({ intakeId: Uuid.nullable().optional() });
export const QuizAnswersSchema = z.object({ answers: z.array(z.number().int().min(0)).min(1).max(50) });
export const SubmissionSchema = z
  .object({ body: z.string().trim().max(20000), submit: z.boolean() })
  .refine((s) => !s.submit || s.body.length > 0, { message: "Write your answer before you submit", path: ["body"] });
export const ReviewSubmissionSchema = z
  .object({ accept: z.boolean(), comment: z.string().trim().max(2000).default("") })
  .refine((s) => s.accept || s.comment.length > 0, { message: "Write a comment so the learner knows what to change", path: ["comment"] });

export type EnrolmentStatus = "requested" | "enrolled" | "waiting" | "declined" | "left" | "completed";
export interface EnrolmentDto {
  status: EnrolmentStatus;
  intakeId: string | null;
  completedAt: string | null;
  certificateCode: string | null;
}

/** draft → (pending → returned) → live; closed still teaches, archived is hidden. */
export type CourseState = "draft" | "pending" | "returned" | "live" | "closed" | "archived";

export interface QuizResultDto {
  correct: number;
  total: number;
  passMark: number;
  passed: boolean;
  /** Null: no limit. */
  triesLeft: number | null;
  /** The explanation for each question, once answered. */
  review: { right: boolean; why: string }[];
}

export interface LessonDetailDto {
  /** Open before buying the course. */
  preview: boolean;
  kind: LessonKind;
  module: string;
  minutes: number | null;
  transcript: string;
  /** Learners get questions without the answers; people who teach it get both. */
  quiz: { questions: { text: string; options: string[]; correct?: number; why?: string }[]; passMark: number; tries: number; triesUsed: number } | null;
  live: { startsAt: string; minutes: number; host: string; link: string | null; sessionId: string; present: boolean | null } | null;
  assignment: { due: string | null; status: "none" | "draft" | "submitted" | "changes" | "accepted"; body: string; comment: string | null } | null;
}

export interface ClassSessionDto {
  id: string;
  title: string;
  startsAt: string;
  /** My attendance; null when not marked. */
  present: boolean | null;
  method: "code" | "instructor" | null;
  checkinOpen: boolean;
}

export interface IntakeDto {
  id: string;
  name: string;
  venue: string;
  places: number;
  placesLeft: number;
  enrolBy: string | null;
  open: boolean;
  selfCheckin: boolean;
  startsAt: string | null;
  sessions: ClassSessionDto[];
}

export const IntakeSchema = z.object({
  name: z.string().trim().min(1, "Name the intake").max(80),
  venue: z.string().trim().min(1, "Add the venue").max(160),
  places: z.number().int().min(1).max(2000),
  enrolBy: isoDay.nullable().default(null),
  selfCheckin: z.boolean().default(true),
  /** The first session; the rest follow weekly. */
  startsAt: z.string().datetime({ offset: true }),
  sessions: z.array(z.string().trim().min(1, "Name each session").max(160)).min(1, "Add at least one session").max(60),
});

export const ClassCodeSchema = z.object({ code: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6}$/, "Enter all 6 digits")) });
export const CheckinWindowSchema = z.object({ open: z.boolean() });
export const AttendanceSchema = z.object({ marks: z.array(z.object({ personId: Uuid, present: z.boolean().nullable() })).max(2000) });

export interface ClassRegisterDto {
  id: string;
  title: string;
  startsAt: string;
  courseId: string;
  courseTitle: string;
  online: boolean;
  checkinUntil: string | null;
  selfCheckin: boolean;
  people: { personId: string; fullName: string; present: boolean | null; method: "code" | "instructor" | null }[];
}
/** The code on the host's screen. It changes every 30 seconds. */
export interface ClassCodeDto {
  code: string | null;
  secondsLeft: number;
  checkedIn: number;
  checkinUntil: string | null;
}

// ---- Teaching ----

export const PersonIdsSchema = z.object({ personIds: z.array(Uuid).min(1, "Select at least one learner").max(500) });
export const DecideSchema = z.object({ approve: z.boolean() });
export const InstructorSchema = z.object({ personId: Uuid, on: z.boolean() });

export interface LearnerDto {
  personId: string;
  fullName: string;
  status: EnrolmentStatus;
  stepsDone: number;
  sessionsAttended: number;
  lastActiveAt: string | null;
  /** Met every rule, and waiting for an instructor. */
  ready: boolean;
  /** A completion can be undone until then. */
  undoUntil: string | null;
  /** The first thing still missing. */
  missing: string | null;
}
export interface SubmissionDto {
  lessonId: string;
  lessonTitle: string;
  personId: string;
  fullName: string;
  body: string;
  submittedAt: string | null;
}
export interface CourseManageDto {
  id: string;
  title: string;
  state: CourseState;
  steps: number;
  learners: LearnerDto[];
  submissions: SubmissionDto[];
  sessions: { id: string; title: string; startsAt: string; online: boolean; intakeName: string | null; marked: number }[];
}
export interface TeachHomeDto {
  scope: LibraryScope;
  orgName: string | null;
  /** May approve courses and guides, and choose instructors. */
  admin: boolean;
  courses: { id: string; title: string; state: CourseState; learners: number; toReview: number }[];
  /** Admins: instructors' courses waiting for approval. */
  waiting: { id: string; title: string; instructor: string; lessons: number }[];
  instructors: { personId: string; fullName: string; courses: number }[];
}

// ---- Certificates ----

export const CERT_LAYOUTS = ["classic", "modern", "minimal"] as const;
export const CERT_ACCENTS = { Navy: "#0A2468", Green: "#14532D", Wine: "#7F1D3F", Black: "#111827" } as const;
export const CERT_HEADINGS = ["Certificate of completion", "Certificate of participation", "Certificate of attendance"] as const;

export const CertConfigSchema = z.object({
  layout: z.enum(CERT_LAYOUTS).default("classic"),
  accent: z.enum(["#0A2468", "#14532D", "#7F1D3F", "#111827"]).default("#0A2468"),
  heading: z.enum(CERT_HEADINGS).default("Certificate of completion"),
  line: z.string().trim().min(1).max(80).default("has completed"),
  showDate: z.boolean().default(true),
  showSteps: z.boolean().default(false),
  signers: z.array(z.object({ name: z.string().trim().min(1).max(80), title: z.string().trim().min(1, "Each signer needs a title").max(80) })).max(2).default([]),
});
export type CertConfig = z.infer<typeof CertConfigSchema>;
export const CertDesignSchema = z.object({ name: z.string().trim().min(1, "Name the design").max(60), config: CertConfigSchema, isDefault: z.boolean().optional() });
export interface CertDesignDto {
  id: string;
  name: string;
  isDefault: boolean;
  config: CertConfig;
  courses: number;
}

export interface CertificateDto {
  id: string;
  code: string;
  personName: string;
  courseTitle: string;
  issuer: string;
  completedOn: string;
  steps: number;
  revoked: boolean;
  design: CertConfig;
}
/** What anyone with the code sees. Nothing else about the person. */
export interface CertificateCheckDto {
  found: boolean;
  revoked: boolean;
  certificate: Omit<CertificateDto, "id" | "revoked"> | null;
}
export const RevokeSchema = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });
export const ReissueSchema = z.object({ personName: z.string().trim().min(2, "Enter the correct name").max(120) });

// ---- Message guides ----

export const MessageGuideSchema = z.object({
  title: z.string().trim().min(1, "Give it a title").max(160),
  scripture: z.string().trim().min(1, "Add the scripture").max(160),
  preachedOn: isoDay,
  summary: z.string().trim().min(1, "Write it in short").max(2000),
  reflect: z.array(z.string().trim().min(1).max(500)).min(1, "Add a reflection question").max(2),
  practice: z.string().trim().min(1, "Add a practice for the week").max(1000),
});
export const GuideReviewSchema = z
  .object({ approve: z.boolean(), note: z.string().trim().max(1000).default("") })
  .refine((g) => g.approve || g.note.length > 0, { message: "Write a comment before returning it", path: ["note"] });
export interface MessageGuideDto extends z.infer<typeof MessageGuideSchema> {
  id: string;
  status: "pending" | "returned" | "published";
  note: string | null;
  author: string;
  mine: boolean;
}

/** A library item's type, for filters and icons. */
export type LibraryItemType = "Video" | "Audio" | "Document" | "Image" | "Link";
export function libraryItemType(r: { kind: "file" | "link" | "video"; file: Pick<LibraryFileDto, "mime"> | null }): LibraryItemType {
  if (r.kind === "video") return "Video";
  if (r.kind === "link") return "Link";
  const m = r.file?.mime ?? "";
  return m.startsWith("video/") ? "Video" : m.startsWith("audio/") ? "Audio" : m.startsWith("image/") ? "Image" : "Document";
}
