// Spaces: departments, cells, channels and topics, and everything that happens
// in them (reactions, threads, send later, meetings, check-ins, greetings).
import { z } from "zod";
import { CELL_DESCRIPTION_MAX, CELL_NAME_MAX, MESSAGE_MAX_CHARS, type CellRole } from "./chat";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

/** The row under a message, then the whole choice. */
export const QUICK_REACTIONS = ["👍", "🙏", "❤️", "😂", "🎉", "🔥"] as const;
export const REACTIONS = [...QUICK_REACTIONS, "😊", "😮", "😢", "👏", "💯", "✅", "🙌", "😍", "🤝", "📖", "✝️", "🕊️", "☀️", "👀", "💡", "🚀", "😅", "🤔"] as const;
export const TOPIC_EMOJI = ["💬", "📌", "📸", "🎯", "🙏", "🚀"] as const;
export const ReactSchema = z.object({ emoji: z.enum(REACTIONS) });

// ---- Spaces ----

export const CreateSpaceSchema = z.object({
  kind: z.enum(["cell", "dept"]),
  name: z.string().trim().min(2, "Give it a name").max(60),
  description: z.string().trim().max(CELL_DESCRIPTION_MAX).default(""),
  purpose: z.enum(["fellowship", "project"]).default("fellowship"),
  visibility: z.enum(["private", "org"]).default("private"),
  endsOn: day.nullable().default(null),
  /** Departments: who leads it. */
  headId: uuid.nullable().default(null),
});
export const UpdateSpaceSchema = z
  .object({
    name: z.string().trim().min(2).max(CELL_NAME_MAX),
    description: z.string().trim().max(CELL_DESCRIPTION_MAX),
    visibility: z.enum(["private", "org"]),
    endsOn: day.nullable(),
    adminsOnly: z.boolean(),
    threads: z.boolean(),
    reactions: z.boolean(),
    membersAdd: z.boolean(),
  })
  .partial();
/** Channel names read like "sunday-shoot". */
export const channelName = (v: string) => v.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 30);
const ChannelName = z.string().transform(channelName).pipe(z.string().min(1, "Give the channel a name"));
export const CreateChannelSchema = z.object({
  name: ChannelName,
  description: z.string().trim().max(80).default(""),
  everyone: z.boolean().default(true),
  open: z.boolean().default(false),
  topics: z.boolean().default(false),
});
export const UpdateChannelSchema = z.object({ name: ChannelName, open: z.boolean(), topics: z.boolean() }).partial();
export const CreateTopicSchema = z.object({ name: z.string().trim().min(1, "Give the topic a name").max(40), emoji: z.enum(TOPIC_EMOJI).default("💬") });
export const PeopleSchema = z.object({ personIds: z.array(uuid).min(1).max(200) });
export const JoinByCodeSchema = z.object({ code: z.string().trim().toUpperCase().min(4, "Enter the code").max(20) });

/** What one person does with a conversation; nobody else sees these. */
export const MyConversationSchema = z
  .object({
    pinned: z.boolean(),
    favourite: z.boolean(),
    notify: z.enum(["all", "mentions", "mute"]),
    /** Mute for this many hours; null until turned back on; 0 to unmute. */
    muteHours: z.number().int().min(0).max(24 * 30).nullable(),
    markedUnread: z.boolean(),
    shelf: z.enum(["archived", "cleared"]).nullable(),
  })
  .partial();

export interface ChannelDto {
  id: string;
  name: string;
  description: string | null;
  /** The space's own chat: everyone, always first. */
  main: boolean;
  everyone: boolean;
  open: boolean;
  topicsOn: boolean;
  memberCount: number;
  topicCount: number;
  mine: boolean;
  unread: number;
  preview: string | null;
}
export interface TopicDto {
  id: string;
  name: string;
  emoji: string;
  unread: number;
  preview: string | null;
  at: string;
}
export interface SpaceMemberDto {
  personId: string;
  fullName: string;
  role: CellRole;
  department: string | null;
  isAdmin: boolean;
}
export interface SpaceDto {
  id: string;
  kind: "cell" | "dept" | "general";
  name: string;
  description: string | null;
  purpose: "fellowship" | "project";
  visibility: "private" | "org";
  endsOn: string | null;
  adminsOnly: boolean;
  threads: boolean;
  reactions: boolean;
  membersAdd: boolean;
  archived: boolean;
  photoVersion: string | null;
  /** Shown to its leaders only. */
  code: string | null;
  mine: boolean;
  canManage: boolean;
  canAdd: boolean;
  notify: "all" | "mentions" | "mute";
  members: SpaceMemberDto[];
  channels: ChannelDto[];
  /** People waiting to join (leaders only). */
  requests: { personId: string; fullName: string; at: string }[];
}
/** A space someone could join, or has asked to. */
export interface BrowseSpaceDto {
  id: string;
  kind: "cell" | "dept";
  name: string;
  description: string | null;
  purpose: "fellowship" | "project";
  memberCount: number;
  photoVersion: string | null;
  /** "waiting": you asked. "ask": a leader decides. "open": join straight away. */
  join: "waiting" | "ask" | "open";
}
export interface ChannelDetailDto {
  id: string;
  spaceId: string;
  spaceName: string;
  name: string;
  description: string | null;
  main: boolean;
  everyone: boolean;
  open: boolean;
  topicsOn: boolean;
  mine: boolean;
  canManage: boolean;
  members: SpaceMemberDto[];
  topics: TopicDto[];
}

// ---- Names in personal messages ----

/** How leaders address someone in this organization. Empty: the person's own choice. */
export const CalledSchema = z.object({
  title: z.string().trim().max(20).transform((v) => v.replace(/[<>{}]/g, "").replace(/\s+/g, " ")),
  name: z.string().trim().max(30).transform((v) => v.replace(/[<>{}]/g, "").replace(/\s+/g, " ")),
});
export const TITLES = ["Pastor", "Elder", "Deacon", "Dr.", "Engr.", "Mr.", "Mrs.", "Bro.", "Sis."] as const;
export const MERGE_FIELDS = [
  ["title_name", "Title and name"],
  ["preferred_name", "Preferred name"],
  ["first_name", "First name"],
  ["title", "Title"],
] as const;
export interface CalledDto {
  personId: string;
  fullName: string;
  title: string | null;
  name: string | null;
}
const tidy = (v: string) => v.replace(/ {2,}/g, " ").replace(/ ([,.!?])/g, "$1").trim();
export const firstNameOf = (full: string) => full.trim().split(/\s+/)[0] || full;
export const hasFields = (v: string) => /\{(title_name|preferred_name|first_name|full_name|title)\}/.test(v);
/** A message to one person. */
export function mergeFor(text: string, p: Omit<CalledDto, "personId">): string {
  if (!hasFields(text)) return text;
  const name = p.name?.trim() || firstNameOf(p.fullName);
  const title = p.title?.trim() ?? "";
  const values: Record<string, string> = { title_name: title ? `${title} ${name}` : name, preferred_name: name, first_name: firstNameOf(p.fullName), full_name: p.fullName, title };
  return tidy(text.replace(/\{(title_name|preferred_name|first_name|full_name|title)\}/g, (_, k: string) => values[k]!));
}
/** The same message where everyone can see it. */
export const mergeForAll = (text: string) => (hasFields(text) ? tidy(text.replace(/\{(title_name|preferred_name|first_name|full_name)\}/g, "everyone").replace(/\{title\}/g, "")) : text);

// ---- New message: spaces and people together, now or later ----

export const BroadcastSchema = z
  .object({
    body: z.string().trim().min(1, "Write a message").max(MESSAGE_MAX_CHARS),
    /** Post where everyone in these conversations sees it. */
    spaceIds: z.array(uuid).max(20).default([]),
    peopleIds: z.array(uuid).max(200).default([]),
    /** Members of a space to message one by one (its leaders only). */
    members: z.array(z.object({ spaceId: uuid, personIds: z.array(uuid).min(1).max(1000) })).max(20).default([]),
    /** One group chat with everyone chosen, instead of separate messages. */
    group: z.boolean().default(false),
  })
  .refine((v) => v.spaceIds.length + v.peopleIds.length + v.members.length > 0, "Choose who it goes to");
export type BroadcastInput = z.infer<typeof BroadcastSchema>;
export const ScheduleSchema = z.object({ sendAt: z.string().datetime({ offset: true }), message: BroadcastSchema });
export interface BroadcastResultDto {
  posted: number;
  sent: number;
  /** People who could not be messaged (they left, or one of you blocked the other). */
  skipped: number;
  groupId: string | null;
}
export interface ScheduledDto {
  id: string;
  label: string;
  body: string;
  sendAt: string;
  error: string | null;
}

// ---- Meetings ----

export const MEETING_REPEATS = ["daily", "weekly", "monthly", "yearly"] as const;
export type MeetingRepeat = (typeof MEETING_REPEATS)[number];
export const REPEAT_LABEL: Record<MeetingRepeat, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month", yearly: "Every year" };
/** Minutes before the start that a reminder can come. 0 is at the start. */
export const REMIND_MINUTES = [0, 10, 60, 1440] as const;
export type RemindMinutes = (typeof REMIND_MINUTES)[number];
export const REMIND_LABEL: Record<RemindMinutes, string> = { 0: "At the start", 10: "10 minutes before", 60: "1 hour before", 1440: "1 day before" };
const remindMinutes = z.union([z.literal(0), z.literal(10), z.literal(60), z.literal(1440)]);

export const MeetingSchema = z.object({
  spaceId: uuid,
  title: z.string().trim().min(1, "Give the meeting a title").max(80),
  startsAt: z.string().datetime({ offset: true }),
  minutes: z.number().int().min(5).max(720),
  checkin: z.boolean().default(true),
  /** Null: it happens once. */
  repeat: z.enum(MEETING_REPEATS).nullable().default(null),
  /** How many dates in all. Null: until someone cancels it. */
  endsAfter: z.number().int().min(2).max(366).nullable().default(null),
  /** When everyone is reminded, unless they choose for themselves. Null: no reminder. */
  remind: remindMinutes.nullable().default(10),
});
/** Your own reminder times for a meeting, or for every date if it repeats. */
export const MeetingRemindersSchema = z.object({ minutes: z.array(remindMinutes).max(4).transform((m) => [...new Set(m)].sort((a, b) => a - b)) });
export const CancelMeetingSchema = z.object({ series: z.boolean().default(false) });
export const AgendaSchema = z.object({
  items: z.array(z.object({ title: z.string().trim().min(1).max(60), minutes: z.number().int().min(1).max(240), personId: uuid.nullable().default(null) })).max(20),
});
export const MEETING_ANSWERS = ["going", "maybe", "no"] as const;
export type MeetingAnswer = (typeof MEETING_ANSWERS)[number];
export const MeetingAnswerSchema = z.object({ answer: z.enum(MEETING_ANSWERS) });
export const MeetingCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code") });
export interface AgendaItemDto {
  title: string;
  minutes: number;
  personId: string | null;
  personName: string | null;
}
export interface SpaceMeetingDto {
  id: string;
  /** The conversation it belongs to, and whose call it uses. */
  conversationId: string;
  spaceId: string;
  spaceName: string;
  spaceKind: "cell" | "dept" | "general" | "group" | "direct" | "channel" | "topic";
  photoVersion: string | null;
  title: string;
  startsAt: string;
  minutes: number;
  hostId: string;
  hostName: string;
  checkin: boolean;
  cancelled: boolean;
  past: boolean;
  isHost: boolean;
  answer: MeetingAnswer | null;
  present: boolean;
  presentCount: number;
  agenda: AgendaItemDto[];
  /** Set when it repeats. */
  series: { id: string; repeat: MeetingRepeat; endsAfter: number | null; /** This is date number… */ no: number; cancelled: boolean } | null;
  /** When you are reminded: your own choice, or the host's. */
  reminders: RemindMinutes[];
}
/** The coming dates of a meeting that repeats. */
export interface MeetingDateDto {
  id: string;
  startsAt: string;
  cancelled: boolean;
  answer: MeetingAnswer | null;
}
export interface InvitationDto {
  personId: string;
  fullName: string;
  state: "going" | "maybe" | "no" | "seen" | "delivered" | "waiting";
  present: boolean;
}
export interface MeetingInvitationsDto {
  people: InvitationDto[];
  nudgedAt: string | null;
}

// ---- Check-ins ----

export const QuestionSchema = z.object({
  question: z.string().trim().min(1, "Write a question").max(160),
  options: z.array(z.object({ text: z.string().trim().min(1).max(30), flag: z.boolean().default(false) })).min(2, "Give at least two answers").max(4),
});
export const SpaceAnswerSchema = z.object({ choice: z.number().int().min(0).max(3), note: z.string().trim().max(200).default("") });
export const QUESTION_TEMPLATES = [
  { name: "Wellbeing", question: "How are you doing this week, {preferred_name}?", options: [{ text: "Doing well", flag: false }, { text: "Could use prayer", flag: true }, { text: "Please call me", flag: true }] },
  { name: "Attendance", question: "Will you be at the next gathering?", options: [{ text: "Yes", flag: false }, { text: "No", flag: false }, { text: "Not sure", flag: true }] },
  { name: "Support", question: "Is there anything we can help you with?", options: [{ text: "No, all good", flag: false }, { text: "Yes, please reach out", flag: true }] },
] as const;
export interface QuestionDto {
  id: string;
  conversationId: string;
  spaceName: string;
  question: string;
  options: { text: string; flag: boolean }[];
  closed: boolean;
  canManage: boolean;
  mine: { choice: number; note: string } | null;
  asked: number;
  /** Leaders only. */
  answered: number | null;
  flagged: number | null;
  createdAt: string;
}
export interface QuestionResultsDto extends QuestionDto {
  answers: { personId: string; fullName: string; choice: number; note: string; at: string }[];
  waiting: { personId: string; fullName: string }[];
  nudgedAt: string | null;
}

// ---- Your settings ----

export const ChatPrefsSchema = z.object({
  sounds: z.boolean(),
  mentions: z.boolean(),
  direct: z.boolean(),
  meetings: z.boolean(),
  quiet: z.boolean(),
  online: z.boolean(),
  receipts: z.boolean(),
  /** Leaders: the weekly brief on Monday morning. */
  brief: z.boolean(),
});
export type ChatPrefs = z.infer<typeof ChatPrefsSchema>;
export const CHAT_PREFS_DEFAULT: ChatPrefs = { sounds: true, mentions: true, direct: true, meetings: true, quiet: false, online: true, receipts: true, brief: true };
export const chatPrefs = (v: unknown): ChatPrefs => ({ ...CHAT_PREFS_DEFAULT, ...ChatPrefsSchema.partial().catch({}).parse(v ?? {}) });
export const ChatPrefsPatchSchema = ChatPrefsSchema.partial();
/** Quiet hours: 10 at night to 6 in the morning, on this device's clock. */
export const isQuiet = (p: ChatPrefs, at = new Date()) => p.quiet && (at.getHours() >= 22 || at.getHours() < 6);

export type PresenceState = "online" | "away" | "offline";
/** personId -> state. Empty when you hide your own. */
export type OnlineDto = Record<string, { state: PresenceState; seenAt: string }>;

// ---- Message details ----

export interface MessageDetailsDto {
  /** Your own messages: who has it. Null when receipts are off. */
  read: PersonRefDto[] | null;
  delivered: PersonRefDto[];
  waiting: PersonRefDto[];
  reactions: { emoji: string; personId: string; fullName: string }[];
}
export interface PersonRefDto {
  personId: string;
  fullName: string;
}

export const ShareCardSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("entry"), entryId: uuid, threadId: uuid.nullable().default(null) }),
  z.object({ type: z.literal("resource"), title: z.string().trim().min(1).max(160), sub: z.string().trim().max(120), href: z.string().max(300).regex(/^\/resources(\/[\w\-/?=&.%]*)?$/), threadId: uuid.nullable().default(null) }),
]);
export const ForwardSchema = z.object({ conversationId: uuid });

/** Found by searching Spaces. */
export interface SpaceSearchDto {
  messages: { id: string; conversationId: string; title: string; kind: string; senderName: string; body: string; at: string }[];
  files: { id: string; conversationId: string; name: string; mime: string; size: number; uploaderName: string; url: string }[];
}
export interface SavedMessageDto {
  id: string;
  conversationId: string;
  title: string;
  senderId: string | null;
  senderName: string;
  text: string;
  at: string;
}

// ---- Celebrations ----

export const CelebrationSettingSchema = z.object({
  birthdays: z.boolean(),
  anniversaries: z.boolean(),
  hour: z.number().int().min(0).max(23),
  general: z.boolean(),
  birthdayText: z.string().trim().min(1).max(600),
  anniversaryText: z.string().trim().min(1).max(600),
});
export type CelebrationSetting = z.infer<typeof CelebrationSettingSchema>;
export const CELEBRATION_DEFAULT: CelebrationSetting = {
  birthdays: false,
  anniversaries: false,
  hour: 8,
  general: false,
  birthdayText: "Happy birthday, {preferred_name}! 🎉 Thank you for being part of us. May this new year of your life be full of grace.",
  anniversaryText: "Happy anniversary, {title_name}! 💐 Celebrating {years} years with you. God keep you both.",
};
export const GreetSchema = z.object({
  personId: uuid,
  kind: z.enum(["birthday", "anniversary"]),
  action: z.enum(["send", "schedule", "skip", "include"]),
  text: z.string().trim().max(1000).default(""),
});

/** Someone in your organization, as Spaces shows them. */
export interface PersonProfileDto {
  personId: string;
  fullName: string;
  isAdmin: boolean;
  departments: string[];
  /** Your own profile: departments you have asked to join. */
  waitingFor: string[];
  /** Spaces you are both in. */
  shared: { id: string; kind: "cell" | "dept" | "general"; name: string; purpose: "fellowship" | "project"; memberCount: number; photoVersion: string | null }[];
  files: { id: string; conversationId: string; name: string; mime: string; size: number; url: string }[];
  /** Your chat with them, when there is one. */
  chatId: string | null;
  blockedByMe: boolean;
  /** Leaders: how they are addressed in personal messages. */
  called: { title: string | null; name: string | null } | null;
}
