// Chat, cells, shared files, calls and the DaveUp staff console:
// request validation and response shapes shared by the API, web and mobile.
import { z } from "zod";

// ---- Limits ----
export const MESSAGE_MAX_CHARS = 4000;
export const MESSAGES_PAGE = 50;
/** Largest file someone can share. */
export const FILE_MAX_BYTES = 50 * 1024 * 1024;
export const CELL_NAME_MAX = 80;
export const CELL_DESCRIPTION_MAX = 500;
/** A cell call can hold this many people at once. */
export const CALL_MAX_PARTICIPANTS = 100;
/** Reactions people can send during a call. */
export const CALL_REACTIONS = ["👍", "❤️", "😂", "🙏", "👏", "🎉", "🙌", "😮"] as const;
/** An unanswered direct call stops ringing after this long. */
export const CALL_RING_SECONDS = 45;
/** Someone waiting to be let in to a locked call asks again this often, which keeps them on the list. */
export const CALL_WAIT_SECONDS = 8;

/** Spaces are "general", "dept" and "cell"; channels belong to a space, topics to a channel. */
export type ConversationKind = "direct" | "group" | "cell" | "dept" | "general" | "channel" | "topic";
export const isSpaceKind = (k: ConversationKind): k is "cell" | "dept" | "general" => k === "cell" || k === "dept" || k === "general";
export type CellRole = "leader" | "member";
export type CallMedia = "audio" | "video";
export type ChurchStatus = "unverified" | "verified" | "suspended";
export type ChurchPlan = "basic" | "standard" | "pro" | "campus" | "network";

// ---- Requests ----

const Uuid = z.string().uuid();

/** Nobody named: everyone else in that room. Room 0 is the call itself, 1 and up are breakout rooms. */
export const CallMuteSchema = z.object({ personId: Uuid.optional(), room: z.number().int().min(0).max(20).default(0) });
export const BREAKOUT_MAX_ROOMS = 20;
export const BreakoutStartSchema = z.object({
  rooms: z.number().int().min(2, "Choose at least two rooms").max(BREAKOUT_MAX_ROOMS),
  people: z.array(z.object({ personId: Uuid, room: z.number().int().min(1).max(BREAKOUT_MAX_ROOMS) })).min(1, "Put someone in a room first").max(CALL_MAX_PARTICIPANTS),
});
/** Room 0: back to the call. */
export const BreakoutMoveSchema = z.object({ personId: Uuid, room: z.number().int().min(0).max(BREAKOUT_MAX_ROOMS) });
export const BreakoutEnterSchema = z.object({ room: z.number().int().min(0).max(BREAKOUT_MAX_ROOMS) });
export const CallLockSchema = z.object({ locked: z.boolean() });
/** Let one person in, or everyone waiting when nobody is named. */
export const CallAdmitSchema = z.object({ personId: Uuid.optional(), admit: z.boolean() });

export const DirectChatSchema = z.object({ personId: Uuid });

export const SendMessageSchema = z.object({
  body: z.string().trim().min(1, "Write a message").max(MESSAGE_MAX_CHARS, `Messages can be up to ${MESSAGE_MAX_CHARS} characters`),
  /** Client-made id so a retried send is not posted twice. */
  clientId: z.string().uuid().optional(),
  /** Answer inside a thread, under this message. */
  threadId: Uuid.nullish(),
  /** Quote this message. It may be from another conversation ("reply privately"). */
  replyTo: Uuid.nullish(),
  /** People named with @ in the words. */
  mentions: z.array(Uuid).max(50).optional(),
});

export const EditMessageSchema = z.object({
  body: z.string().trim().min(1, "Write a message").max(MESSAGE_MAX_CHARS),
});

export const MarkReadSchema = z.object({ seq: z.coerce.number().int().min(0) });

export const CreateCellSchema = z.object({
  name: z.string().trim().min(2, "Give the cell a name").max(CELL_NAME_MAX),
  description: z.string().trim().max(CELL_DESCRIPTION_MAX).optional().default(""),
  /** Empty: the organization's owner (who registered it) leads the cell. */
  leaderIds: z.array(Uuid).max(10).optional().default([]),
  memberIds: z.array(Uuid).max(500).optional().default([]),
});

export const UpdateCellSchema = z.object({
  name: z.string().trim().min(2).max(CELL_NAME_MAX).optional(),
  description: z.string().trim().max(CELL_DESCRIPTION_MAX).optional(),
});

export const AddCellMembersSchema = z.object({ personIds: z.array(Uuid).min(1).max(200) });
export const CellRoleSchema = z.object({ role: z.enum(["leader", "member"]) });

export const FileUploadRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(1).max(200).default("application/octet-stream"),
  size: z.number().int().positive().max(FILE_MAX_BYTES, `Files can be up to ${FILE_MAX_BYTES / 1024 / 1024} MB`),
});

export const FileCompleteSchema = z.object({
  /** Optional words sent with the file. */
  caption: z.string().trim().max(MESSAGE_MAX_CHARS).optional(),
  threadId: Uuid.nullish(),
  /** A voice note, and how long it is. */
  voiceSeconds: z.number().int().min(1).max(60 * 30).nullish(),
});

export const StartCallSchema = z.object({ media: z.enum(["audio", "video"]) });

// Staff
export const ChurchStatusSchema = z.object({
  status: z.enum(["unverified", "verified", "suspended"]),
  reason: z.string().trim().max(500).optional(),
});
export const ChurchPlanSchema = z.object({ plan: z.enum(["basic", "standard", "pro", "campus", "network"]) });

// ---- Responses ----

export interface ChatFeaturesDto {
  /** LiveKit is configured. */
  calls: boolean;
  /** File storage is configured. */
  files: boolean;
  fileMaxBytes: number;
}

export interface DirectoryPersonDto {
  personId: string;
  fullName: string;
  department: string | null;
  isAdmin: boolean;
}

export interface ActiveCallDto {
  id: string;
  media: CallMedia;
  startedBy: string;
  startedByName: string;
  startedAt: string;
  participantCount: number;
}

export interface ConversationSummaryDto {
  id: string;
  kind: ConversationKind;
  /** The cell name, or the other person's name. */
  title: string;
  /** Direct chats: the other person. */
  otherPersonId: string | null;
  description: string | null;
  memberCount: number;
  myRole: CellRole;
  unread: number;
  lastMessage: { preview: string; senderName: string | null; at: string } | null;
  lastMessageAt: string;
  archived: boolean;
  activeCall: ActiveCallDto | null;
  /** Channels and topics: what they belong to, and the space at the top. */
  parentId: string | null;
  spaceId: string | null;
  spaceName: string | null;
  spaceKind: "cell" | "dept" | "general" | null;
  photoVersion: string | null;
  purpose: "fellowship" | "project";
  emoji: string | null;
  topicsOn: boolean;
  everyone: boolean;
  open: boolean;
  /** Someone named you in what you have not read. */
  mentioned: boolean;
  pinned: boolean;
  favourite: boolean;
  muted: boolean;
  notify: "all" | "mentions" | "mute";
  /** Put away by this person only. */
  shelf: "archived" | "cleared" | null;
}

export interface ConversationMemberDto {
  personId: string;
  fullName: string;
  role: CellRole;
  department: string | null;
}

export interface ConversationDetailDto extends ConversationSummaryDto {
  members: ConversationMemberDto[];
  /** Cells: the viewer may add and remove members (a leader or church admin). */
  canManage: boolean;
  /** The other person in a direct chat has left the church. */
  readOnly: boolean;
  /** Direct chats: the viewer blocked the other person. */
  blockedByMe: boolean;
  /** Direct chats: either person blocked the other, so nobody can send. */
  blocked: boolean;
  /** Why the viewer cannot write here, in words. Null when they can. */
  gate: string | null;
  /** The same for answers in a thread, which a space can allow on its own. */
  threadGate: string | null;
  threads: boolean;
  reactions: boolean;
  /** Pin for everyone: leaders in a space, anyone in a direct or group chat. */
  canPin: boolean;
  /** The viewer may start a call here: anyone in a direct chat; in a cell, its leaders, disciplers and admins. */
  canStartCall: boolean;
}

export interface FileDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  uploaderName: string;
  createdAt: string;
  /** Same-origin path that checks access and serves or redirects to the file. */
  url: string;
}

/** A file in any conversation the viewer is in (Spaces, "Files"). */
export interface RecentFileDto extends FileDto {
  conversationId: string;
}

export interface MessageDto {
  id: string;
  seq: number;
  conversationId: string;
  kind: "text" | "file" | "call" | "system";
  senderId: string | null;
  senderName: string | null;
  body: string | null;
  file: FileDto | null;
  call: { id: string; media: CallMedia; durationSeconds: number | null; answered: boolean; ended: boolean } | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  threadId: string | null;
  /** Answers in the thread under this message. */
  thread: { count: number; lastAt: string } | null;
  reply: { id: string; name: string; text: string; source: string | null } | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  mentions: { personId: string; name: string }[];
  pinned: boolean;
  saved: boolean;
  forwarded: boolean;
  /** Sent one by one to the members of this space. */
  via: string | null;
  voiceSeconds: number | null;
  card: MessageCardDto | null;
  /** Your own messages. Null for everyone else's. */
  status: "sent" | "delivered" | "read" | null;
}

/** Something richer than words: a check-in, a meeting's agenda, a Journal entry's copy, a resource. */
export type MessageCardDto =
  | { type: "question"; id: string }
  | { type: "agenda"; id: string }
  | { type: "entry"; title: string; sub: string; body: string }
  | { type: "resource"; title: string; sub: string; href: string };

export interface MessagesPageDto {
  messages: MessageDto[];
  /** More, older messages exist. */
  hasMore: boolean;
}

export interface UploadTicketDto {
  fileId: string;
  /** PUT the raw bytes here. Absolute (object storage) or same-origin (/api/...). */
  uploadUrl: string;
  headers: Record<string, string>;
}

export interface CallJoinDto {
  call: ActiveCallDto & { conversationId: string };
  /** A leader in a group call: may mute other people, lock the call and let people in. */
  canModerate: boolean;
  /** LiveKit server address (wss://...). */
  url: string;
  token: string;
}
/** The call is locked: ask again until a leader lets you in. */
export interface CallWaitDto {
  waiting: true;
  callId: string;
}
/** For the call's leaders: is it locked, and who is waiting. */
export interface CallDoorDto {
  locked: boolean;
  waiting: { personId: string; fullName: string }[];
}

/** Breakout rooms of a call. `rooms` is 0 when they are closed. */
export interface BreakoutsDto {
  rooms: number;
  /** Goes up each time rooms open. */
  round: number;
  /** The room you were put in. 0: none. */
  mine: number;
  /** Who is in the call and the room they belong in (0: none). Leaders see everyone; others see their own room. */
  people: { personId: string; fullName: string; room: number }[];
}
export interface BreakoutEnterDto {
  room: number;
  url: string;
  token: string;
}

export interface CellAdminDto {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  leaders: { personId: string; fullName: string }[];
  createdAt: string;
  lastMessageAt: string;
  archived: boolean;
  /** The admin is in the cell, so can open its chat. */
  iAmMember: boolean;
}

/** Realtime events pushed over the WebSocket at /realtime. */
export type RealtimeEvent =
  | { type: "hello"; personId: string }
  | { type: "message"; conversationId: string; seq: number; senderId: string | null; threadId?: string | null }
  | { type: "message.changed"; conversationId: string; messageId: string }
  | { type: "conversation"; conversationId: string }
  | { type: "read"; conversationId: string; personId: string; seq: number }
  | { type: "delivered"; conversationId: string; personId: string; seq: number }
  | { type: "typing"; conversationId: string; personId: string; name: string }
  | { type: "call.ring"; callId: string; conversationId: string; media: CallMedia; fromId: string; fromName: string; title: string }
  | { type: "call.update"; callId: string; conversationId: string }
  | { type: "call.ended"; callId: string; conversationId: string }
  /** Locked or unlocked, someone is waiting, or someone was let in or turned away. */
  | { type: "call.door"; callId: string; conversationId: string }
  /** Breakout rooms opened or closed, or someone was moved: refetch GET /calls/:id/breakouts. */
  | { type: "call.rooms"; callId: string; conversationId: string }
  /** A meeting you asked to be reminded of. Minutes before the start: 0, 10, 60 or 1440. */
  | { type: "meeting.soon"; meetingId: string; title: string; startsAt: string; minutes: number }
  /** Something new in Notifications. */
  | { type: "activity" }
  /** DaveUp Support replied: refetch GET /support. */
  | { type: "support" };

/** What the browser may send over the WebSocket. */
export type RealtimeClientEvent = { type: "typing"; conversationId: string } | { type: "away"; away: boolean } | { type: "ping" };

// ---- Staff console ----

export interface StaffBackupDto {
  /** The last good backup. */
  at: string | null;
  /** None for a day and a half. */
  late: boolean;
  /** Backups have been tried at least once. */
  started: boolean;
}

export interface StaffOverviewDto {
  backup: StaffBackupDto;
  churches: { total: number; unverified: number; verified: number; suspended: number };
  people: number;
  approvedMembers: number;
  pendingMembers: number;
  cells: number;
  messagesLast7Days: number;
  callsLast7Days: number;
  filesStoredBytes: number;
}

export interface StaffChurchDto {
  id: string;
  name: string;
  city: string;
  status: ChurchStatus;
  plan: ChurchPlan;
  createdAt: string;
  verifiedAt: string | null;
  members: number;
  pending: number;
  cells: number;
  admins: { personId: string; fullName: string | null; email: string | null; phone: string | null }[];
}

export interface StaffChurchDetailDto extends StaffChurchDto {
  joinCode: string;
  disciplers: number;
  activeRelationships: number;
  messagesLast30Days: number;
  recentActivity: { action: string; actorName: string | null; at: string; data: Record<string, unknown> }[];
}

export interface StaffPersonDto {
  personId: string;
  fullName: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  createdAt: string;
  church: { id: string; name: string; status: string; isAdmin: boolean } | null;
  isSuperAdmin: boolean;
  /** Staff because SUPER_ADMIN_EMAILS names them; cannot be removed in the app. */
  superAdminFromConfig: boolean;
  /** Their staff role; null for people who are not staff. */
  staffRole: { id: string | null; name: string } | null;
  /** Two-factor sign-in is on. */
  twoFactor: boolean;
}

export interface StaffAuditDto {
  action: string;
  actorName: string | null;
  churchName: string | null;
  targetType: string;
  at: string;
  data: Record<string, unknown>;
}
