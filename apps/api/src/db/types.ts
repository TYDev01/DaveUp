// Kysely table types. Keep in sync with src/db/migrations.
import type { ColumnType, Generated } from "kysely";

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** A jsonb object: read parsed, written as JSON text. */
type Json = ColumnType<Record<string, any>, string | undefined, string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export interface PersonTable {
  id: Generated<string>;
  phone: string | null;
  full_name: string | null;
  email: string | null;
  email_verified_at: NullableTimestamp;
  notify_email: Generated<boolean>;
  /** The staff role; null for everyone who is not DaveUp staff (migration 0034). */
  staff_role_id: string | null;
  google_sub: string | null;
  terms_accepted_at: NullableTimestamp;
  birth_month: number | null;
  birth_day: number | null;
  birthday_visible: Generated<boolean>;
  preferred_name: string | null;
  title: string | null;
  activity_seen_at: NullableTimestamp;
  wedding_on: ColumnType<string | null, string | null | undefined, string | null>;
  chat_prefs: Json;
  /** Erased (migration 0043): no name or contact details are left. */
  deleted_at: NullableTimestamp;
  journal_week_goal: Generated<number>;
  journal_week_start: Generated<number>;
  verse_named: Generated<boolean>;
  verse_name: string | null;
  verse_topics: Generated<string[]>;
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
  purpose: Generated<"signin" | "change_email" | "delete_account">;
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
  /** Waiting for the second code (migration 0044): not signed in yet. */
  pending: Generated<boolean>;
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
  storage_packs: Generated<number>;
  storage_warned_at: NullableTimestamp;
  listed: Generated<boolean>;
  personal_verse: Generated<boolean>;
  contact_email: string | null;
  org_type: Generated<"church" | "campus" | "mentorship" | "apprenticeship">;
  heard_about: string | null;
  heard_about_detail: string | null;
  heard_about_at: NullableTimestamp;
  created_at: Timestamp;
  /** Administrators need two-factor sign-in (migration 0044). */
  admin_two_factor: Generated<boolean>;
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
  /** How this organization's leaders address them; empty: their own choice. */
  called_title: string | null;
  called_name: string | null;
  /** The fee they were shown when they asked to join; null when nothing is due. */
  access_fee_kobo: number | null;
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
  /** Late reminders sent: 0 none, 1 at 3 days, 2 at 7 days, 3 the other person told at 14 days. */
  reminder_step: Generated<number>;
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
  read_at: NullableTimestamp;
}

export interface ConversationTable {
  id: Generated<string>;
  church_id: string;
  kind: "direct" | "cell" | "group" | "dept" | "general" | "channel" | "topic";
  name: string | null;
  description: string | null;
  direct_key: string | null;
  created_by: string;
  created_at: Timestamp;
  last_message_at: Timestamp;
  archived_at: NullableTimestamp;
  parent_id: string | null;
  purpose: Generated<"fellowship" | "project">;
  visibility: Generated<"private" | "org">;
  ends_on: ColumnType<string | null, string | null | undefined, string | null>;
  emoji: string | null;
  everyone: Generated<boolean>;
  open: Generated<boolean>;
  topics_on: Generated<boolean>;
  admins_only: Generated<boolean>;
  threads_on: Generated<boolean>;
  reactions_on: Generated<boolean>;
  members_add: Generated<boolean>;
  code: string | null;
}

export interface ConversationPhotoTable {
  conversation_id: string;
  church_id: string;
  mime: "image/webp" | "image/jpeg" | "image/png";
  bytes: Buffer;
  updated_at: Generated<Date>;
}

export interface SpaceRequestTable {
  conversation_id: string;
  church_id: string;
  person_id: string;
  status: Generated<"waiting" | "approved" | "declined">;
  created_at: Timestamp;
  decided_by: string | null;
  decided_at: NullableTimestamp;
}

export interface MessageReactionTable {
  message_id: string;
  church_id: string;
  person_id: string;
  emoji: string;
  created_at: Timestamp;
}

export interface MessageSavedTable {
  message_id: string;
  church_id: string;
  person_id: string;
  created_at: Timestamp;
}

export interface ScheduledMessageTable {
  id: Generated<string>;
  church_id: string;
  person_id: string;
  send_at: ColumnType<Date, Date | string, Date | string>;
  label: string;
  plan: Json;
  status: Generated<"waiting" | "sent" | "failed">;
  error: string | null;
  created_at: Timestamp;
}

export interface SpaceMeetingTable {
  id: Generated<string>;
  church_id: string;
  conversation_id: string;
  title: string;
  starts_at: ColumnType<Date, Date | string, Date | string>;
  minutes: number;
  host_id: string;
  checkin: Generated<boolean>;
  agenda: ColumnType<{ title: string; minutes: number; personId: string | null }[], string | undefined, string>;
  /** Only on meetings reminded before migration 0046. */
  reminded_at: NullableTimestamp;
  nudged_at: NullableTimestamp;
  cancelled_at: NullableTimestamp;
  created_at: Timestamp;
  series_id: string | null;
  series_no: number | null;
  remind: ColumnType<number | null, number | null | undefined, number | null>;
  reminded: Generated<number[]>;
}

export interface SpaceMeetingSeriesTable {
  id: Generated<string>;
  church_id: string;
  conversation_id: string;
  host_id: string;
  title: string;
  first_at: ColumnType<Date, Date | string, Date | string>;
  minutes: number;
  checkin: boolean;
  remind: number | null;
  repeat: "daily" | "weekly" | "monthly" | "yearly";
  ends_after: number | null;
  made: Generated<number>;
  cancelled_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface SpaceMeetingReminderTable {
  id: Generated<string>;
  church_id: string;
  person_id: string;
  meeting_id: string | null;
  series_id: string | null;
  minutes: number[];
}

export interface SpaceMeetingPersonTable {
  meeting_id: string;
  church_id: string;
  person_id: string;
  answer: "going" | "maybe" | "no" | null;
  seen_at: NullableTimestamp;
  present_at: NullableTimestamp;
}

export interface SpaceQuestionTable {
  id: Generated<string>;
  church_id: string;
  conversation_id: string;
  asked_by: string;
  question: string;
  options: ColumnType<{ text: string; flag: boolean }[], string, string>;
  nudged_at: NullableTimestamp;
  closed_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface SpaceAnswerTable {
  question_id: string;
  church_id: string;
  person_id: string;
  choice: number;
  note: Generated<string>;
  answered_at: Generated<Date>;
}

export interface CelebrationSettingTable {
  church_id: string;
  birthdays: Generated<boolean>;
  anniversaries: Generated<boolean>;
  hour: Generated<number>;
  general: Generated<boolean>;
  birthday_text: string;
  anniversary_text: string;
  set_by: string;
  updated_at: Generated<Date>;
}

export interface CelebrationGreetingTable {
  church_id: string;
  person_id: string;
  kind: "birthday" | "anniversary";
  year: number;
  state: "sent" | "skipped" | "scheduled";
  scheduled_id: string | null;
  updated_at: Generated<Date>;
}

export interface PersonPresenceTable {
  person_id: string;
  state: "online" | "away" | "offline";
  seen_at: Generated<Date>;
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
  pinned_at: NullableTimestamp;
  favourite: Generated<boolean>;
  notify: Generated<"all" | "mentions" | "mute">;
  muted_until: NullableTimestamp;
  marked_unread: Generated<boolean>;
  shelf: "archived" | "cleared" | null;
  delivered_seq: ColumnType<string, string | number | undefined, string | number>;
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
  locked_at: NullableTimestamp;
  breakout_rooms: Generated<number>;
  breakout_round: Generated<number>;
}

export interface BackupRunTable {
  id: Generated<string>;
  started_at: Timestamp;
  finished_at: NullableTimestamp;
  ok: boolean | null;
  name: string | null;
  bytes: string | null;
  error: string | null;
  alerted_at: NullableTimestamp;
}

export interface CallBreakoutTable {
  call_id: string;
  church_id: string;
  person_id: string;
  room: number;
}

export interface CallWaitingTable {
  call_id: string;
  church_id: string;
  person_id: string;
  asked_at: Timestamp;
  seen_at: Timestamp;
  let_in: boolean | null;
}

export interface LeaderBriefTable {
  church_id: string;
  person_id: string;
  week: DateString;
  sent: boolean;
  created_at: Timestamp;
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
  thread_id: string | null;
  pinned_at: NullableTimestamp;
  pinned_by: string | null;
}

type Plan = "basic" | "standard" | "pro" | "campus" | "network";
type Interval = "month" | "year";

export interface ChurchBillingTable {
  church_id: string;
  plan: Generated<Plan>;
  extra_blocks: Generated<number>;
  seats: Generated<number>;
  member_packs: Generated<number>;
  storage_packs: Generated<number>;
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
  next_storage: number | null;
  coupon_id: string | null;
  coupon_payments_left: Generated<number>;
  /** A code the organization saved for its next payment (migration 0032). */
  saved_coupon_code: string | null;
  /** A staff grant paid outside checkout (true) or complimentary (false). */
  granted_billed: Generated<boolean>;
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
  storage_packs: Generated<number>;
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

export interface PayoutAccountTable {
  church_id: string;
  bank_code: string;
  bank_name: string;
  account_name: string;
  last4: string;
  subaccount_code: string;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface PaidAccessTable {
  church_id: string;
  enabled: Generated<boolean>;
  amount_kobo: number;
  refund_terms: string;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface AccessPaymentTable {
  id: Generated<string>;
  church_id: string;
  person_id: string;
  reference: string;
  amount_kobo: number;
  platform_fee_kobo: Generated<number>;
  subaccount_code: string;
  payout_last4: string;
  checkout_url: string | null;
  status: Generated<"pending" | "success" | "failed" | "abandoned">;
  channel: string | null;
  paystack_id: string | number | null;
  failure: string | null;
  paid_at: NullableTimestamp;
  refunded_at: NullableTimestamp;
  refunded_by: string | null;
  refund_note: string | null;
  created_at: Timestamp;
  kind: Generated<"join" | "course" | "resource">;
  course_id: string | null;
  resource_id: string | null;
  intake_id: string | null;
  item_title: string | null;
  access_months: number | null;
  access_until: NullableTimestamp;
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
  price_kobo: number | null;
  access_months: number | null;
  refund_terms: string | null;
  off_sale: Generated<boolean>;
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
  format: Generated<"online" | "in_person" | "both">;
  outcomes: Generated<string>;
  review: Generated<"none" | "pending" | "returned">;
  review_note: string | null;
  enrol_closed: Generated<boolean>;
  archived_at: Date | null;
  requires_id: string | null;
  rules: Json;
  certificate: Generated<boolean>;
  design_id: string | null;
  price_kobo: number | null;
  access_months: number | null;
  refund_terms: string | null;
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
  kind: Generated<"video" | "reading" | "quiz" | "assignment" | "live">;
  module: Generated<string>;
  minutes: number | null;
  transcript: Generated<string>;
  content: Json;
  free_preview: Generated<boolean>;
}

export interface ChurchInstructorTable {
  church_id: string;
  person_id: string;
  added_by: string;
  created_at: Timestamp;
}

export interface CertificateDesignTable {
  id: Generated<string>;
  church_id: string | null;
  name: string;
  is_default: Generated<boolean>;
  config: Json;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CourseIntakeTable {
  id: Generated<string>;
  course_id: string;
  name: string;
  venue: string;
  places: number;
  enrol_by: string | null;
  self_checkin: Generated<boolean>;
  created_at: Timestamp;
}

export interface CourseEnrolmentTable {
  course_id: string;
  person_id: string;
  intake_id: string | null;
  status: "requested" | "enrolled" | "waiting" | "declined" | "left" | "completed";
  created_at: Timestamp;
  updated_at: Timestamp;
  completed_at: Date | null;
  /** The purchase behind their place; null when they enrolled free. */
  payment_id: string | null;
}

export interface ClassSessionTable {
  id: Generated<string>;
  course_id: string;
  intake_id: string | null;
  lesson_id: string | null;
  title: string;
  starts_at: ColumnType<Date, Date | string, Date | string>;
  checkin_until: Date | null;
}

export interface ClassAttendanceTable {
  session_id: string;
  person_id: string;
  present: boolean;
  method: "code" | "instructor";
  marked_by: string | null;
  created_at: Timestamp;
}

export interface QuizAttemptTable {
  id: Generated<string>;
  lesson_id: string;
  person_id: string;
  correct: number;
  total: number;
  passed: boolean;
  created_at: Timestamp;
}

export interface LessonSubmissionTable {
  lesson_id: string;
  person_id: string;
  body: string;
  status: "draft" | "submitted" | "changes" | "accepted";
  comment: string | null;
  submitted_at: Date | null;
  updated_at: Timestamp;
}

export interface CertificateTable {
  id: Generated<string>;
  code: string;
  church_id: string | null;
  course_id: string | null;
  person_id: string;
  person_name: string;
  course_title: string;
  issuer: string;
  design: Json;
  steps: Generated<number>;
  completed_on: ColumnType<string, string, string>;
  issued_by: string | null;
  created_at: Timestamp;
  revoked_at: Date | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

export interface MessageGuideTable {
  id: Generated<string>;
  church_id: string;
  title: string;
  scripture: string;
  preached_on: ColumnType<string, string, string>;
  summary: string;
  reflect: string[];
  practice: string;
  status: Generated<"pending" | "returned" | "published">;
  note: string | null;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface LessonProgressTable {
  person_id: string;
  lesson_id: string;
  completed_at: Timestamp;
}

/** Accounts waiting to be deleted (migration 0043). */
export interface AccountDeletionTable {
  person_id: string;
  requested_at: Timestamp;
  due_at: ColumnType<Date, Date, Date>;
  reminded_at: NullableTimestamp;
}

/** An authenticator app (migration 0044). */
export interface TwoFactorTable {
  person_id: string;
  secret: string;
  enabled_at: NullableTimestamp;
  last_step: Generated<string>;
  failed: Generated<number>;
  failed_from: NullableTimestamp;
  created_at: Timestamp;
}

export interface TwoFactorRecoveryTable {
  person_id: string;
  code_hash: string;
  used_at: NullableTimestamp;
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
  /** Plans it is for; empty means every paid plan (migration 0032). */
  plans: ColumnType<string[], string[] | undefined, string[]>;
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

// ---------- The Journal with other people (0026) ----------

export interface JournalFileTable {
  id: Generated<string>;
  person_id: string;
  name: string;
  mime: string;
  size_bytes: ColumnType<string, number | string, number | string>;
  storage_key: string;
  status: Generated<"pending" | "ready">;
  created_at: Timestamp;
}

export interface CollabItemTable {
  id: Generated<string>;
  type: "project" | "board" | "note";
  owner_id: string;
  church_id: string | null;
  title: string;
  config: Json;
  project_id: string | null;
  archived_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CollabAccessTable {
  id: Generated<string>;
  item_id: string | null;
  entry_id: string | null;
  person_id: string | null;
  conversation_id: string | null;
  church_id: string;
  level: "view" | "comment" | "edit";
  wants_edit: Generated<boolean>;
  added_by: string;
  created_at: Timestamp;
}

export interface CollabLeftTable {
  person_id: string;
  access_id: string;
}

export interface ProjectEntryTable {
  project_id: string;
  entry_id: string;
  created_at: Timestamp;
}

export interface ProjectFileTable {
  id: Generated<string>;
  project_id: string;
  title: string;
  file_id: string | null;
  url: string | null;
  added_by: string;
  created_at: Timestamp;
}

export interface BoardCardTable {
  id: Generated<string>;
  board_id: string;
  kind: "photo" | "statement" | "scripture" | "goal";
  title: string;
  description: Generated<string>;
  area: string | null;
  photo_id: string | null;
  target_on: string | null;
  target_year: number | null;
  status: Generated<"dreaming" | "doing" | "achieved">;
  achieved_on: string | null;
  sensitive: Generated<boolean>;
  goal_id: string | null;
  position: number;
  added_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface NoteSectionTable {
  id: Generated<string>;
  note_id: string;
  name: string;
  body: Generated<string>;
  owner_id: string | null;
  status: Generated<"drafting" | "review" | "done">;
  review_on: string | null;
  position: number;
  revision: Generated<number>;
  updated_by: string | null;
  updated_at: Timestamp;
}

export interface NoteVersionTable {
  id: Generated<string>;
  note_id: string;
  section_id: string | null;
  name: string | null;
  sections: Json;
  by_id: string | null;
  created_at: Timestamp;
}

export interface NotePresenceTable {
  note_id: string;
  person_id: string;
  section_id: string | null;
  editing: Generated<boolean>;
  seen_at: Timestamp;
}

export interface CollabTaskTable {
  id: Generated<string>;
  item_id: string;
  card_id: string | null;
  title: string;
  description: Generated<string>;
  assignee_id: string | null;
  accepted: Generated<"none" | "waiting" | "accepted" | "declined">;
  due_at: NullableTimestamp;
  due_all_day: Generated<boolean>;
  priority: "low" | "medium" | "high" | null;
  status: Generated<"todo" | "doing" | "done">;
  done_at: NullableTimestamp;
  created_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CollabCommentTable {
  id: Generated<string>;
  item_id: string | null;
  entry_id: string | null;
  task_id: string | null;
  card_id: string | null;
  parent_id: string | null;
  author_id: string;
  quote: string | null;
  body: string;
  resolved_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface ContentReportTable {
  id: Generated<string>;
  reporter_id: string;
  about_id: string | null;
  church_id: string | null;
  reason: "harassment" | "child" | "spam" | "private" | "other";
  details: Generated<string>;
  target_type: string;
  target_id: string | null;
  tell_admins: Generated<boolean>;
  handled_at: NullableTimestamp;
  handled_by: string | null;
  created_at: Timestamp;
}

export interface EventTable {
  id: Generated<string>;
  church_id: string;
  name: string;
  kind: "conference" | "seminar" | "workshop" | "training";
  venue: Generated<string>;
  starts_on: string;
  ends_on: string;
  code: string;
  code_until: string | null;
  capacity: Generated<number>;
  approval: Generated<boolean>;
  uploads: Generated<boolean>;
  created_by: string;
  created_at: Timestamp;
}

export interface EventMemberTable {
  event_id: string;
  person_id: string;
  role: "organizer" | "facilitator" | "attendee";
  status: "joined" | "requested" | "invited" | "declined" | "left";
  created_at: Timestamp;
}

export interface EventSessionTable {
  id: Generated<string>;
  event_id: string;
  title: string;
  host: Generated<string>;
  starts_at: Timestamp;
  minutes: number;
  place: "online" | "in_person" | "both";
  venue: Generated<string>;
  locked: Generated<boolean>;
  waiting_room: Generated<boolean>;
  video: Generated<boolean>;
  attendance: Generated<boolean>;
  min_percent: Generated<number>;
  self_checkin: Generated<boolean>;
  checkin_until: NullableTimestamp;
  facilitator_id: string | null;
  ended_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface EventAttendanceTable {
  session_id: string;
  person_id: string;
  present: boolean | null;
  method: "code" | "online" | "organizer" | null;
  seconds: Generated<number>;
  room: "waiting" | "in" | "removed" | null;
  seen_at: NullableTimestamp;
  reason: string | null;
  marked_by: string | null;
  mistake: string | null;
  updated_at: Timestamp;
}

export interface EventMaterialTable {
  id: Generated<string>;
  event_id: string;
  session_id: string | null;
  title: string;
  presenter: Generated<string>;
  file_id: string | null;
  library_id: string | null;
  url: string | null;
  status: Generated<"draft" | "published" | "offered">;
  opens_at: NullableTimestamp;
  download: Generated<boolean>;
  version: Generated<number>;
  added_by: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface EventMaterialVersionTable {
  material_id: string;
  version: number;
  file_id: string | null;
  library_id: string | null;
  url: string | null;
  note: Generated<string>;
  created_at: Timestamp;
}

export interface JournalMaterialTable {
  id: Generated<string>;
  entry_id: string;
  session_id: string | null;
  kind: "file" | "audio" | "video" | "link";
  title: string;
  speaker: Generated<string>;
  file_id: string | null;
  library_id: string | null;
  url: string | null;
  created_at: Timestamp;
}

export interface MaterialNoteTable {
  id: Generated<string>;
  person_id: string;
  material_id: string | null;
  event_material_id: string | null;
  version: number | null;
  page: number | null;
  seconds: number | null;
  quote: string | null;
  body: string;
  created_at: Timestamp;
}

export interface JournalLookbackTable {
  person_id: string;
  month: string;
  highlights: Json;
  well: Generated<string>;
  learned: Generated<string>;
  next: Generated<string>;
  updated_at: Timestamp;
}

export interface GrowthItemTable {
  id: Generated<string>;
  church_id: string | null;
  person_id: string | null;
  created_by: string;
  title: string;
  area: number;
  status: Generated<"ok" | "pending" | "changes">;
  note: string | null;
  created_at: Timestamp;
  archived_at: NullableTimestamp;
}

export interface GrowthLogTable {
  item_id: string;
  person_id: string;
  day: DateString;
  done_at: Timestamp;
}

export interface GrowthUpdateTable {
  id: Generated<string>;
  church_id: string;
  from_id: string;
  to_id: string | null;
  body: string;
  created_at: Timestamp;
}

export interface PushSubscriptionTable {
  id: Generated<string>;
  person_id: string;
  session_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: Timestamp;
  last_ok_at: NullableTimestamp;
  failures: Generated<number>;
}

export interface PushOutboxTable {
  /** bigserial: pg returns it as a string. */
  id: ColumnType<string, never, never>;
  person_id: string;
  payload: Json;
  urgent: Generated<boolean>;
  created_at: Timestamp;
  sent_at: NullableTimestamp;
}

export type LeadPlan = "pro" | "campus" | "network";

export interface SalesLeadTable {
  id: Generated<string>;
  church_id: string;
  plan: LeadPlan;
  status: Generated<"new" | "contacted" | "won" | "lost">;
  source: Generated<"in_app" | "staff">;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SalesLeadNoteTable {
  id: Generated<string>;
  lead_id: string;
  kind: "request" | "note";
  plan: LeadPlan | null;
  body: string;
  phone: string | null;
  author_id: string | null;
  created_at: Generated<Date>;
}

export interface NetworkMemberTable {
  network_id: string;
  church_id: string;
  seats: Generated<number>;
  joined_at: Generated<Date>;
  leave_requested_at: Date | null;
  leave_requested_by: string | null;
  leave_note: string | null;
}

export interface NetworkInviteTable {
  id: Generated<string>;
  network_id: string;
  org_name: string;
  email: string;
  seats: number | null;
  token_hash: string;
  status: Generated<"pending" | "accepted" | "cancelled">;
  accepted_church: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  expires_at: Date;
  answered_at: Date | null;
}

export interface MemberInviteTable {
  id: Generated<string>;
  church_id: string;
  email: string | null;
  full_name: string | null;
  department: string | null;
  email_hash: string;
  status: Generated<"pending" | "accepted" | "declined" | "cancelled">;
  delivery: Generated<"queued" | "sent" | "failed">;
  attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  queued_at: Generated<Date>;
  created_by: string;
  created_at: Generated<Date>;
  expires_at: Date;
}

export interface NetworkLogTable {
  id: Generated<string>;
  network_id: string;
  actor_id: string | null;
  text: string;
  created_at: Generated<Date>;
}

export interface StaffRoleTable {
  id: Generated<string>;
  key: string | null;
  name: string;
  description: string | null;
  permissions: ColumnType<string[], string[], string[]>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AnnouncementTable {
  id: Generated<string>;
  title: string;
  body: string;
  level: Generated<"info" | "important" | "critical">;
  on_home: Generated<boolean>;
  on_list: Generated<boolean>;
  audience: Generated<"all" | "org" | "role" | "plan">;
  audience_church_id: string | null;
  audience_role: "leaders" | "members" | null;
  audience_plan: "basic" | "pro" | "campus" | "network" | null;
  starts_at: Generated<Date>;
  expires_days: Generated<number>;
  status: Generated<"pending" | "approved" | "sent_back" | "unpublished">;
  created_by: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  review_note: string | null;
  pushed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AnnouncementSeenTable {
  announcement_id: string;
  person_id: string;
  dismissed_at: Generated<Date>;
  acknowledged: Generated<boolean>;
}

export interface CommunityMemberTable {
  person_id: string;
  agreed_at: Generated<Date>;
  warnings: Generated<number>;
  last_warned_at: Date | null;
}

export type IdeaStatus = "under_review" | "planned" | "in_progress" | "shipped" | "declined";

export interface CommunityIdeaTable {
  id: Generated<string>;
  author_id: string | null;
  title: string;
  body: Generated<string>;
  status: Generated<IdeaStatus>;
  status_note: string | null;
  status_by: string | null;
  status_at: Date | null;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface CommunityIdeaVoteTable {
  idea_id: string;
  person_id: string;
  created_at: Generated<Date>;
}

export interface CommunityIdeaCommentTable {
  id: Generated<string>;
  idea_id: string;
  author_id: string | null;
  body: string;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface CommunityQuestionTable {
  id: Generated<string>;
  author_id: string | null;
  title: string;
  body: Generated<string>;
  solved_answer_id: string | null;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface CommunityAnswerTable {
  id: Generated<string>;
  question_id: string;
  author_id: string | null;
  body: string;
  as_staff: Generated<boolean>;
  verified_at: Date | null;
  verified_by: string | null;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface CommunityChatTable {
  id: Generated<string>;
  author_id: string | null;
  body: string;
  removed_at: Date | null;
  removed_by: string | null;
  created_at: Generated<Date>;
}

export interface CommunityHiddenTable {
  person_id: string;
  target_type: "idea" | "comment" | "question" | "answer" | "chat";
  target_id: string;
  created_at: Generated<Date>;
}

export interface CommunityReleaseTable {
  id: Generated<string>;
  title: string;
  new_items: ColumnType<string[], string[] | undefined, string[]>;
  improved_items: ColumnType<string[], string[] | undefined, string[]>;
  fixed_items: ColumnType<string[], string[] | undefined, string[]>;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface DB {
  growth_item: GrowthItemTable;
  growth_log: GrowthLogTable;
  growth_update: GrowthUpdateTable;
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
  push_subscription: PushSubscriptionTable;
  push_outbox: PushOutboxTable;
  conversation: ConversationTable;
  conversation_member: ConversationMemberTable;
  conversation_photo: ConversationPhotoTable;
  space_request: SpaceRequestTable;
  message_reaction: MessageReactionTable;
  message_saved: MessageSavedTable;
  scheduled_message: ScheduledMessageTable;
  space_meeting: SpaceMeetingTable;
  space_meeting_person: SpaceMeetingPersonTable;
  space_meeting_series: SpaceMeetingSeriesTable;
  space_meeting_reminder: SpaceMeetingReminderTable;
  space_question: SpaceQuestionTable;
  space_answer: SpaceAnswerTable;
  celebration_setting: CelebrationSettingTable;
  celebration_greeting: CelebrationGreetingTable;
  person_presence: PersonPresenceTable;
  department: DepartmentTable;
  shared_file: SharedFileTable;
  call_session: CallSessionTable;
  call_participant: CallParticipantTable;
  call_waiting: CallWaitingTable;
  call_breakout: CallBreakoutTable;
  backup_run: BackupRunTable;
  leader_brief: LeaderBriefTable;
  message: MessageTable;
  church_billing: ChurchBillingTable;
  billing_payment: BillingPaymentTable;
  payout_account: PayoutAccountTable;
  paid_access: PaidAccessTable;
  access_payment: AccessPaymentTable;
  journal_entry: JournalEntryTable;
  journal_folder: JournalFolderTable;
  journal_entry_version: JournalEntryVersionTable;
  library_file: LibraryFileTable;
  resource: ResourceTable;
  course: CourseTable;
  lesson: LessonTable;
  lesson_progress: LessonProgressTable;
  church_instructor: ChurchInstructorTable;
  certificate_design: CertificateDesignTable;
  course_intake: CourseIntakeTable;
  course_enrolment: CourseEnrolmentTable;
  class_session: ClassSessionTable;
  class_attendance: ClassAttendanceTable;
  quiz_attempt: QuizAttemptTable;
  lesson_submission: LessonSubmissionTable;
  certificate: CertificateTable;
  message_guide: MessageGuideTable;
  person_block: PersonBlockTable;
  account_deletion: AccountDeletionTable;
  two_factor: TwoFactorTable;
  two_factor_recovery: TwoFactorRecoveryTable;
  coupon: CouponTable;
  coupon_redemption: CouponRedemptionTable;
  sales_lead: SalesLeadTable;
  sales_lead_note: SalesLeadNoteTable;
  network_member: NetworkMemberTable;
  network_invite: NetworkInviteTable;
  member_invite: MemberInviteTable;
  network_log: NetworkLogTable;
  staff_role: StaffRoleTable;
  announcement: AnnouncementTable;
  announcement_seen: AnnouncementSeenTable;
  community_member: CommunityMemberTable;
  community_idea: CommunityIdeaTable;
  community_idea_vote: CommunityIdeaVoteTable;
  community_idea_comment: CommunityIdeaCommentTable;
  community_question: CommunityQuestionTable;
  community_answer: CommunityAnswerTable;
  community_chat: CommunityChatTable;
  community_hidden: CommunityHiddenTable;
  community_release: CommunityReleaseTable;
  page_view: PageViewTable;
  support_thread: SupportThreadTable;
  support_message: SupportMessageTable;
  journal_file: JournalFileTable;
  collab_item: CollabItemTable;
  collab_access: CollabAccessTable;
  collab_left: CollabLeftTable;
  project_entry: ProjectEntryTable;
  project_file: ProjectFileTable;
  board_card: BoardCardTable;
  note_section: NoteSectionTable;
  note_version: NoteVersionTable;
  note_presence: NotePresenceTable;
  collab_task: CollabTaskTable;
  collab_comment: CollabCommentTable;
  content_report: ContentReportTable;
  event: EventTable;
  event_member: EventMemberTable;
  event_session: EventSessionTable;
  event_attendance: EventAttendanceTable;
  event_material: EventMaterialTable;
  event_material_version: EventMaterialVersionTable;
  journal_material: JournalMaterialTable;
  material_note: MaterialNoteTable;
  journal_lookback: JournalLookbackTable;
}
