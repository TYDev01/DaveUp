// Kysely table types. Keep in sync with src/db/migrations.
import type { ColumnType, Generated } from "kysely";

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export interface PersonTable {
  id: Generated<string>;
  phone: string | null;
  full_name: string | null;
  email: string | null;
  email_verified_at: NullableTimestamp;
  notify_email: Generated<boolean>;
  is_super_admin: Generated<boolean>;
  google_sub: string | null;
  terms_accepted_at: NullableTimestamp;
  birth_month: number | null;
  birth_day: number | null;
  birthday_visible: Generated<boolean>;
  preferred_name: string | null;
  title: string | null;
  activity_seen_at: NullableTimestamp;
  journal_week_goal: Generated<number>;
  journal_week_start: Generated<number>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PersonAvatarTable {
  person_id: string;
  mime: "image/webp" | "image/jpeg" | "image/png";
  bytes: Buffer;
  updated_at: Generated<Date>;
}

export interface OtpChallengeTable {
  id: Generated<string>;
  phone: string | null;
  email: string | null;
  purpose: Generated<"signin" | "change_email">;
  person_id: string | null;
  code_hash: string;
  expires_at: Timestamp;
  attempts: Generated<number>;
  consumed_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface SessionTable {
  id: Generated<string>;
  person_id: string;
  token_hash: string;
  created_at: Timestamp;
  expires_at: Timestamp;
  revoked_at: NullableTimestamp;
  active_church_id: string | null;
  /** "Personal use": this session looks at no organization. */
  personal: Generated<boolean>;
}

export interface ChurchTable {
  id: Generated<string>;
  name: string;
  city: string;
  join_code: string;
  plan: Generated<"basic" | "standard" | "pro" | "campus" | "network">;
  status: Generated<"unverified" | "verified" | "suspended">;
  verified_at: NullableTimestamp;
  created_by: string;
  settings: Generated<Record<string, unknown>>;
  extra_blocks: Generated<number>;
  seats: Generated<number>;
  member_packs: Generated<number>;
  listed: Generated<boolean>;
  contact_email: string | null;
  org_type: Generated<"church" | "campus" | "mentorship" | "apprenticeship">;
  heard_about: string | null;
  heard_about_detail: string | null;
  heard_about_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface PageViewTable {
  id: Generated<string>;
  created_at: Generated<Date>;
  path: string;
  visitor_id: string;
  referrer_host: string | null;
  utm_source: string | null;
  signed_in: Generated<boolean>;
}

export interface DepartmentTable {
  id: Generated<string>;
  church_id: string;
  name: string;
  created_by: string;
  created_at: Generated<Date>;
}

export interface MembershipTable {
  id: Generated<string>;
  church_id: string;
  person_id: string;
  status: "pending" | "approved" | "rejected" | "left";
  participation: "grow" | "disciple" | "both";
  department: string | null;
  is_admin: Generated<boolean>;
  created_at: Timestamp;
  decided_at: NullableTimestamp;
  decided_by: string | null;
  /** Inner-ring favourites on Home; null until chosen. */
  line_favorites: string[] | null;
}

export interface DisciplerStatusTable {
  id: Generated<string>;
  church_id: string;
  person_id: string;
  status: "requested" | "approved" | "rejected" | "suspended" | "revoked";
  note: string | null;
  requested_at: Timestamp;
  decided_at: NullableTimestamp;
  decided_by: string | null;
}

export interface RelationshipTable {
  id: Generated<string>;
  church_id: string;
  discipler_id: string;
  disciple_id: string;
  status: "requested" | "accepted_baseline_pending" | "active" | "paused" | "ended" | "declined";
  initiated_by: "disciple" | "discipler" | "church";
  proposed_by: string | null;
  discipler_accepted_at: NullableTimestamp;
  disciple_accepted_at: NullableTimestamp;
  disclosure_confirmed_at: NullableTimestamp;
  baseline_a_id: string | null;
  baseline_b_id: string | null;
  created_at: Timestamp;
  accepted_at: NullableTimestamp;
  activated_at: NullableTimestamp;
  ended_at: NullableTimestamp;
  end_reason: string | null;
}

export interface AssessmentTable {
  id: Generated<string>;
  church_id: string;
  version: "A" | "B";
  respondent_id: string;
  subject_id: string;
  relationship_id: string | null;
  status: Generated<"in_progress" | "submitted">;
  started_at: Timestamp;
  submitted_at: NullableTimestamp;
  kind: Generated<"full" | "check">;
  item_index: number | null;
  check_round: number | null;
  cycle_id: string | null;
}

/** DATE columns come back as "YYYY-MM-DD" (see pool.ts). */
type DateString = string;

export interface AssessmentCycleTable {
  id: Generated<string>;
  church_id: string;
  relationship_id: string;
  number: number;
  kind: "full" | "check";
  item_index: number | null;
  check_round: number | null;
  due_on: DateString;
  test_a_id: string | null;
  test_b_id: string | null;
  created_at: Timestamp;
  completed_at: NullableTimestamp;
}

export interface GrowthPlanTable {
  id: Generated<string>;
  church_id: string;
  relationship_id: string;
  status: "draft" | "active" | "replaced" | "discarded";
  focus_areas: number[];
  length_days: number;
  starts_on: DateString | null;
  ends_on: DateString | null;
  edited_by: string;
  confirmed_by_disciple_at: NullableTimestamp;
  confirmed_by_discipler_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PlanPracticeTable {
  id: Generated<string>;
  church_id: string;
  plan_id: string;
  position: number;
  title: string;
  detail: string | null;
  times_per_week: number;
  area: number | null;
}

export interface PracticeLogTable {
  practice_id: string;
  church_id: string;
  day: DateString;
  done_at: Timestamp;
}

export interface ReflectionTable {
  id: Generated<string>;
  church_id: string;
  relationship_id: string;
  week_start: DateString;
  did: string | null;
  difficult: string | null;
  changed: string | null;
  need_help: string | null;
  author_id: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MeetingTable {
  id: Generated<string>;
  church_id: string;
  relationship_id: string;
  scheduled_at: Timestamp;
  place: string | null;
  agenda: string | null;
  status: Generated<"scheduled" | "held" | "missed" | "cancelled">;
  created_by: string;
  created_at: Timestamp;
  took_place: boolean | null;
  discussed: string | null;
  commitment: string | null;
  prayer: string | null;
  win: string | null;
  recorded_by: string | null;
  recorded_at: NullableTimestamp;
}

export interface AssessmentAnswerTable {
  assessment_id: string;
  church_id: string;
  item_id: string;
  value: number | null;
  no_occasion: boolean;
  evidence: string | null;
  updated_at: Timestamp;
}

export interface AuditLogTable {
  id: Generated<string>;
  church_id: string | null;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  data: ColumnType<Record<string, unknown>, string | undefined, string>;
  created_at: Timestamp;
}

export interface NotificationTable {
  id: Generated<string>;
  person_id: string;
  church_id: string | null;
  kind: string;
  data: ColumnType<Record<string, unknown>, string | undefined, string>;
  status: Generated<"pending" | "sent" | "skipped" | "failed">;
  attempts: Generated<number>;
  next_attempt_at: Timestamp;
  last_error: string | null;
  created_at: Timestamp;
  sent_at: NullableTimestamp;
}

type Json = ColumnType<Record<string, unknown>, string | undefined, string>;

export interface ConversationTable {
  id: Generated<string>;
  church_id: string;
  kind: "direct" | "cell";
  name: string | null;
  description: string | null;
  direct_key: string | null;
  created_by: string;
  created_at: Timestamp;
  last_message_at: Timestamp;
  archived_at: NullableTimestamp;
}

export interface ConversationMemberTable {
  conversation_id: string;
  church_id: string;
  person_id: string;
  role: Generated<"leader" | "member">;
  /** bigint: pg returns it as a string. */
  last_read_seq: ColumnType<string, string | number | undefined, string | number>;
  added_by: string | null;
  added_at: Timestamp;
}

export interface SharedFileTable {
  id: Generated<string>;
  church_id: string;
  conversation_id: string;
  uploader_id: string;
  name: string;
  mime: string;
  size_bytes: ColumnType<string, string | number, string | number>;
  storage_key: string;
  status: Generated<"pending" | "ready" | "deleted">;
  created_at: Timestamp;
  ready_at: NullableTimestamp;
  deleted_at: NullableTimestamp;
}

export interface CallSessionTable {
  id: Generated<string>;
  church_id: string;
  conversation_id: string;
  started_by: string;
  media: "audio" | "video";
  room_name: string;
  started_at: Timestamp;
  answered_at: NullableTimestamp;
  ended_at: NullableTimestamp;
}

export interface CallParticipantTable {
  call_id: string;
  church_id: string;
  person_id: string;
  joined_at: Timestamp;
  left_at: NullableTimestamp;
}

export interface MessageTable {
  id: Generated<string>;
  seq: ColumnType<string, never, never>;
  church_id: string;
  conversation_id: string;
  sender_id: string | null;
  kind: Generated<"text" | "file" | "call" | "system">;
  body: string | null;
  file_id: string | null;
  call_id: string | null;
  data: Json;
  created_at: Timestamp;
  edited_at: NullableTimestamp;
  deleted_at: NullableTimestamp;
}

type Plan = "basic" | "standard" | "pro" | "campus" | "network";
type Interval = "month" | "year";

export interface ChurchBillingTable {
  church_id: string;
  plan: Generated<Plan>;
  extra_blocks: Generated<number>;
  seats: Generated<number>;
  member_packs: Generated<number>;
  interval: Interval | null;
  status: Generated<"free" | "active" | "canceling" | "grace" | "granted">;
  period_start: NullableTimestamp;
  period_end: NullableTimestamp;
  period_price_kobo: Generated<number>;
  grace_until: NullableTimestamp;
  granted_until: NullableTimestamp;
  granted_note: string | null;
  founding_until: NullableTimestamp;
  next_plan: "basic" | "standard" | "pro" | null;
  next_blocks: number | null;
  next_seats: number | null;
  next_packs: number | null;
  coupon_id: string | null;
  coupon_payments_left: Generated<number>;
  next_interval: Interval | null;
  billing_email: string | null;
  auth_code: string | null;
  auth_label: string | null;
  paystack_customer: string | null;
  last_attempt_at: NullableTimestamp;
  reminded_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface BillingPaymentTable {
  id: Generated<string>;
  church_id: string;
  reference: string;
  kind: "checkout" | "renewal";
  plan: Plan;
  interval: Interval;
  extra_blocks: Generated<number>;
  seats: Generated<number>;
  member_packs: Generated<number>;
  coupon_id: string | null;
  discount_kobo: Generated<number>;
  amount_kobo: number;
  period_price_kobo: number;
  founding: Generated<boolean>;
  status: Generated<"pending" | "success" | "failed" | "abandoned">;
  channel: string | null;
  paystack_id: string | number | null;
  failure: string | null;
  period_start: NullableTimestamp;
  period_end: NullableTimestamp;
  paid_at: NullableTimestamp;
  created_by: string | null;
  created_at: Timestamp;
}

export interface JournalEntryTable {
  id: Generated<string>;
  person_id: string;
  title: string | null;
  body: string;
  shared_relationship_id: string | null;
  shared_at: NullableTimestamp;
  kind: Generated<import("@daveup/shared").JournalKind>;
  about_faith: Generated<boolean>;
  about_impact: Generated<boolean>;
  /** Type-specific fields (JournalDetails). */
  details: ColumnType<import("@daveup/shared").JournalDetails, string | undefined, string>;
  due_at: NullableTimestamp;
  due_all_day: Generated<boolean>;
  done_at: NullableTimestamp;
  source_entry_id: string | null;
  folder_id: string | null;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  pinned: Generated<boolean>;
  favourite: Generated<boolean>;
  deleted_at: NullableTimestamp;
  priority: import("@daveup/shared").JournalPriority | null;
  doing: Generated<boolean>;
  parent_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface JournalFolderTable {
  id: Generated<string>;
  person_id: string;
  name: string;
  parent_id: string | null;
  colour: import("@daveup/shared").JournalFolderColour | null;
  created_at: Generated<Date>;
}

export interface JournalEntryVersionTable {
  id: Generated<string>;
  entry_id: string;
  kind: string;
  title: string | null;
  body: string;
  details: ColumnType<import("@daveup/shared").JournalDetails, string | undefined, string>;
  name: string | null;
  created_at: Generated<Date>;
}

export interface LibraryFileTable {
  id: string;
  church_id: string | null;
  uploader_id: string;
  name: string;
  mime: string;
  size_bytes: ColumnType<string, number | string, number | string>;
  storage_key: string;
  status: Generated<"pending" | "ready">;
  created_at: Timestamp;
}

export interface ResourceTable {
  id: Generated<string>;
  church_id: string | null;
  title: string;
  description: string | null;
  category: Generated<string>;
  kind: "file" | "link" | "video";
  url: string | null;
  file_id: string | null;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CourseTable {
  id: Generated<string>;
  church_id: string | null;
  title: string;
  summary: string | null;
  published: Generated<boolean>;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface LessonTable {
  id: Generated<string>;
  course_id: string;
  position: number;
  title: string;
  body: Generated<string>;
  video_url: string | null;
  file_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface LessonProgressTable {
  person_id: string;
  lesson_id: string;
  completed_at: Timestamp;
}

export interface PersonBlockTable {
  blocker_id: string;
  blocked_id: string;
  created_at: Timestamp;
}

export interface CouponTable {
  id: Generated<string>;
  code: string;
  kind: "percent" | "amount";
  value: number;
  payments: Generated<number>;
  expires_at: NullableTimestamp;
  max_redemptions: number | null;
  redemptions: Generated<number>;
  active: Generated<boolean>;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
}

export interface CouponRedemptionTable {
  coupon_id: string;
  church_id: string;
  payment_id: string;
  created_at: Timestamp;
}

export interface SupportThreadTable {
  person_id: string;
  status: Generated<"open" | "closed">;
  last_message_at: Timestamp;
  person_read_at: Timestamp;
  staff_read_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface SupportMessageTable {
  id: Generated<string>;
  person_id: string;
  from_staff: boolean;
  author_id: string | null;
  church_id: string | null;
  body: string;
  created_at: Timestamp;
}

export interface DB {
  person: PersonTable;
  person_avatar: PersonAvatarTable;
  otp_challenge: OtpChallengeTable;
  session: SessionTable;
  church: ChurchTable;
  membership: MembershipTable;
  discipler_status: DisciplerStatusTable;
  relationship: RelationshipTable;
  assessment: AssessmentTable;
  assessment_answer: AssessmentAnswerTable;
  audit_log: AuditLogTable;
  assessment_cycle: AssessmentCycleTable;
  growth_plan: GrowthPlanTable;
  plan_practice: PlanPracticeTable;
  practice_log: PracticeLogTable;
  reflection: ReflectionTable;
  meeting: MeetingTable;
  notification: NotificationTable;
  conversation: ConversationTable;
  conversation_member: ConversationMemberTable;
  department: DepartmentTable;
  shared_file: SharedFileTable;
  call_session: CallSessionTable;
  call_participant: CallParticipantTable;
  message: MessageTable;
  church_billing: ChurchBillingTable;
  billing_payment: BillingPaymentTable;
  journal_entry: JournalEntryTable;
  journal_folder: JournalFolderTable;
  journal_entry_version: JournalEntryVersionTable;
  library_file: LibraryFileTable;
  resource: ResourceTable;
  course: CourseTable;
  lesson: LessonTable;
  lesson_progress: LessonProgressTable;
  person_block: PersonBlockTable;
  coupon: CouponTable;
  coupon_redemption: CouponRedemptionTable;
  page_view: PageViewTable;
  support_thread: SupportThreadTable;
  support_message: SupportMessageTable;
}
