// The Journal with other people: projects, vision boards, team notes, sharing
// with people or a Space, comments and reports. Materials, official events and
// monthly look-backs are here too, because they use the same files.
import { z } from "zod";
import type { JournalDetails, JournalKind } from "./journal";
import { JOURNAL_PRIORITIES, JournalDueSchema, type JournalPriority } from "./journal";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const uuid = z.string().uuid();
const link = z.string().trim().url("Use a full link, starting with https://").regex(/^https?:\/\//i, "Use a link that starts with https://").max(1000);
const notEmpty = (v: object) => Object.values(v).some((x) => x !== undefined);

// ---------- Files ----------
/** What one person can keep in their Journal. */
export const JOURNAL_STORAGE_BYTES = 1024 * 1024 * 1024;
export const JournalUploadSchema = z.object({ name: z.string().trim().min(1).max(200), mime: z.string().max(120), size: z.number().int().positive() });
export interface JournalFileDto { id: string; name: string; mime: string; size: number; url: string }
export interface JournalStorageDto { used: number; limit: number; files: (JournalFileDto & { createdAt: string })[] }

// ---------- Access ----------
export const ACCESS_LEVELS = ["view", "comment", "edit"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
export type Access = AccessLevel | "owner";
export const ACCESS_LABEL: Record<Access, string> = { view: "View", comment: "Comment", edit: "Edit", owner: "Owner" };
export const ACCESS_PHRASE: Record<Access, string> = { view: "View only", comment: "Can comment", edit: "Can edit", owner: "Owner" };

/** What can be shared: a journal entry, or a project, board or team note. */
export type ShareTarget = "entries" | "items";
export const ShareAddSchema = z.object({
  personIds: z.array(uuid).max(50).default([]),
  spaceIds: z.array(uuid).max(10).default([]),
  level: z.enum(ACCESS_LEVELS),
  message: z.string().trim().max(300).optional(),
  /** Also post a link in the Spaces chosen. */
  post: z.boolean().default(false),
}).refine((v) => v.personIds.length + v.spaceIds.length > 0, "Choose someone first");
export const ShareLevelSchema = z.object({ level: z.enum(ACCESS_LEVELS) });

export interface AccessRowDto { id: string; personId: string | null; spaceId: string | null; name: string; people: number; level: AccessLevel; wantsEdit: boolean }
export interface AccessDto {
  title: string;
  /** "entry", "project", "board" or "note". */
  type: "entry" | ItemType;
  ownerId: string;
  ownerName: string;
  mine: Access;
  churchName: string | null;
  /** Only the owner sees the list. */
  access: AccessRowDto[];
}
export interface PersonPickDto { personId: string; name: string }
export interface SpacePickDto { spaceId: string; name: string; people: number }
export interface PickDto { people: PersonPickDto[]; spaces: SpacePickDto[] }

export interface SharedItemDto { target: ShareTarget; id: string; type: "entry" | ItemType; kind: JournalKind | null; title: string; ownerName: string; level: AccessLevel; updatedAt: string }

/** An entry someone shared, as the person it was shared with sees it. */
export interface SharedEntryDto {
  id: string;
  kind: JournalKind;
  title: string | null;
  body: string;
  details: JournalDetails;
  ownerId: string;
  ownerName: string;
  level: AccessLevel;
  /** Everyone who can open it, for mentions. */
  people: MemberDto[];
  createdAt: string;
  updatedAt: string;
}
export const SharedEntryEditSchema = z.object({ title: z.string().trim().max(120).nullable(), body: z.string().trim().min(1, "Write something first").max(20000), updatedAt: z.string().datetime() });

// ---------- Comments ----------
export const CommentSchema = z.object({
  body: z.string().trim().min(1, "Write a comment").max(2000),
  quote: z.string().trim().max(300).optional(),
  parentId: uuid.optional(),
  taskId: uuid.optional(),
  cardId: uuid.optional(),
  /** People picked after typing @. */
  mentions: z.array(uuid).max(20).default([]),
});
export interface CommentDto { id: string; parentId: string | null; authorId: string; authorName: string; quote: string | null; body: string; resolved: boolean; createdAt: string; mine: boolean }

export const REPORT_REASONS = ["harassment", "child", "spam", "private", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_REASON_LABEL: Record<ReportReason, string> = { harassment: "Harassment", child: "Unsafe for a child", spam: "Spam", private: "Private information", other: "Other" };
export const ReportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(2000).default(""),
  aboutId: uuid.nullable().default(null),
  targetType: z.enum(["entry", "project", "board", "note", "comment", "event", "person", "message", "community_idea", "community_comment", "community_question", "community_answer", "community_chat"]),
  targetId: uuid.nullable().default(null),
  /** Also tell the organization's administrators (never the person reported). */
  tellAdmins: z.boolean().default(false),
});
export interface ReportDto { id: string; reason: ReportReason; details: string; targetType: string; targetId: string | null; reporterName: string; aboutName: string | null; churchName: string | null; createdAt: string; handledAt: string | null }

// ---------- Items ----------
export type ItemType = "project" | "board" | "note";
export const PROJECT_TEMPLATES = ["blank", "launch", "event", "ministry"] as const;
export type ProjectTemplate = (typeof PROJECT_TEMPLATES)[number];
export const PROJECT_TEMPLATE_LABEL: Record<ProjectTemplate, string> = { blank: "Blank", launch: "Launch", event: "Event", ministry: "Ministry" };
/** Starting tasks: a template gives a shape, never content about you. */
export const PROJECT_TEMPLATE_TASKS: Record<ProjectTemplate, string[]> = {
  blank: [],
  launch: ["Agree the outcome", "Prepare the launch checklist", "Draft the launch message", "Invite people", "Review after launch"],
  event: ["Set the date and venue", "Agree the programme", "Confirm speakers and helpers", "Invite people", "Follow up afterwards"],
  ministry: ["Agree who we serve", "Form the team", "Plan the first month", "Pray together", "Review what we learned"],
};
export const ProjectSchema = z.object({
  title: z.string().trim().min(1, "Add a name").max(120),
  purpose: z.string().trim().max(1000).default(""),
  /** Belongs to my current organization, so members can be added. */
  org: z.boolean().default(false),
  startOn: day.nullable().default(null),
  targetOn: day.nullable().default(null),
  template: z.enum(PROJECT_TEMPLATES).default("blank"),
});
export const ProjectUpdateSchema = z.object({ title: z.string().trim().min(1).max(120).optional(), purpose: z.string().trim().max(1000).optional(), startOn: day.nullable().optional(), targetOn: day.nullable().optional(), archived: z.boolean().optional() }).refine(notEmpty, "Nothing to change");
export interface ProjectConfig { purpose: string; startOn: string | null; targetOn: string | null }

export interface MemberDto { personId: string; name: string; level: Access }
export interface ProjectCardDto { id: string; title: string; mine: Access; members: number; done: number; total: number; targetOn: string | null; archived: boolean; ownerName: string }
export interface ProjectDto extends ProjectCardDto {
  purpose: string;
  startOn: string | null;
  churchName: string | null;
  people: MemberDto[];
  tasks: TeamTaskDto[];
  entries: { id: string; kind: JournalKind; title: string; mine: boolean }[];
  files: { id: string; title: string; url: string; file: JournalFileDto | null; addedBy: string; canRemove: boolean }[];
  notes: { id: string; title: string; updatedAt: string }[];
}
export const ProjectAddSchema = z.object({ entryIds: z.array(uuid).min(1).max(50) });
export const ProjectFileSchema = z.object({ title: z.string().trim().min(1, "Add a title").max(120), fileId: uuid.optional(), url: link.optional() }).refine((v) => !!v.fileId !== !!v.url, "Choose a file or add a link");

// ---------- Tasks ----------
export const TASK_STATUSES = ["todo", "doing", "done"] as const;
export type TeamTaskStatus = (typeof TASK_STATUSES)[number];
export const TeamTaskSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(160),
  description: z.string().trim().max(2000).default(""),
  assigneeId: uuid.nullable().default(null),
  due: JournalDueSchema.nullable().default(null),
  priority: z.enum(JOURNAL_PRIORITIES).nullable().default(null),
  cardId: uuid.nullable().default(null),
});
export const TeamTaskUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  assigneeId: uuid.nullable().optional(),
  due: JournalDueSchema.nullable().optional(),
  priority: z.enum(JOURNAL_PRIORITIES).nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
}).refine(notEmpty, "Nothing to change");
export const TaskAnswerSchema = z.object({ accept: z.boolean() });
export interface TeamTaskDto {
  id: string;
  itemId: string;
  itemType: ItemType;
  itemTitle: string;
  cardId: string | null;
  title: string;
  description: string;
  assignee: { personId: string; name: string } | null;
  accepted: "none" | "waiting" | "accepted" | "declined";
  due: { at: string; allDay: boolean } | null;
  priority: JournalPriority | null;
  status: TeamTaskStatus;
  mine: boolean;
  /** Change its details; the assignee can always move it. */
  canEdit: boolean;
  comments: number;
}

// ---------- Vision boards ----------
export const BOARD_TEMPLATES = [
  { id: "year", label: "My Year", areas: ["Faith", "Family", "Work", "Health", "Finance", "Impact"] },
  { id: "career", label: "Career", areas: ["Skills", "Work", "Network", "Finance"] },
  { id: "family", label: "Family", areas: ["Faith", "Home", "Time together", "Finance"] },
  { id: "ministry", label: "Ministry", areas: ["Faith", "People", "Service", "Growth"] },
  { id: "blank", label: "Blank board", areas: [] as string[] },
] as const;
export const BOARD_GROUPS = ["family", "team", "organization"] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];
export const BOARD_GROUP_LABEL: Record<BoardGroup, string> = { family: "Family", team: "Team", organization: "Organization" };
export const BOARD_REVIEWS = ["off", "monthly", "quarterly"] as const;
export type BoardReview = (typeof BOARD_REVIEWS)[number];
const year = z.number().int().min(2000).max(2100);
const areas = z.array(z.string().trim().min(1).max(40)).max(12);
export const BoardSchema = z.object({
  title: z.string().trim().min(1, "Add a name").max(120),
  year: year.nullable().default(null),
  areas: areas.default([]),
  /** A shared board belongs to my current organization. */
  group: z.enum(BOARD_GROUPS).nullable().default(null),
  /** Copy these cards from one of my boards. */
  copy: z.object({ boardId: uuid, cardIds: z.array(uuid).min(1).max(200) }).optional(),
});
export const BoardUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  year: year.nullable().optional(),
  areas: areas.optional(),
  /** Old name to new name, so cards follow a renamed area. */
  renamed: z.record(z.string().max(40), z.string().trim().min(1).max(40)).optional(),
  group: z.enum(BOARD_GROUPS).optional(),
  review: z.enum(BOARD_REVIEWS).optional(),
  reviewOn: day.nullable().optional(),
  reviewAt: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
}).refine(notEmpty, "Nothing to change");
export interface BoardConfig { year: number | null; areas: string[]; group: BoardGroup | null; review: BoardReview; reviewOn: string | null; reviewAt: string | null }

export const CARD_KINDS = ["photo", "statement", "scripture", "goal"] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export const CARD_KIND_LABEL: Record<CardKind, string> = { photo: "Photo", statement: "Statement", scripture: "Scripture", goal: "Goal" };
export const CARD_STATUSES = ["dreaming", "doing", "achieved"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];
export const CARD_STATUS_LABEL: Record<CardStatus, string> = { dreaming: "Dreaming", doing: "In progress", achieved: "Achieved" };
const cardFields = {
  kind: z.enum(CARD_KINDS),
  title: z.string().trim().min(1, "Add a title").max(160),
  description: z.string().trim().max(1000),
  area: z.string().trim().min(1).max(40).nullable(),
  photoId: uuid.nullable(),
  targetOn: day.nullable(),
  targetYear: year.nullable(),
  status: z.enum(CARD_STATUSES),
  sensitive: z.boolean(),
  goalId: uuid.nullable(),
};
export const CardSchema = z.object({
  ...cardFields,
  description: cardFields.description.default(""),
  area: cardFields.area.default(null),
  photoId: cardFields.photoId.default(null),
  targetOn: cardFields.targetOn.default(null),
  targetYear: cardFields.targetYear.default(null),
  status: cardFields.status.default("dreaming"),
  sensitive: cardFields.sensitive.default(false),
  goalId: cardFields.goalId.default(null),
});
export const CardUpdateSchema = z.object(cardFields).partial().extend({ move: z.enum(["earlier", "later"]).optional() }).refine(notEmpty, "Nothing to change");
/** "You did it!": the date, and optionally a win or testimony saved to my Journal. */
export const CardAchievedSchema = z.object({
  on: day,
  memory: z.object({ kind: z.enum(["win", "testimony"]), title: z.string().trim().max(120).default(""), story: z.string().trim().min(1, "Tell the story").max(5000), photoId: uuid.nullable().default(null) }).nullable().default(null),
});
export interface CardDto {
  id: string;
  kind: CardKind;
  title: string;
  description: string;
  area: string | null;
  photoUrl: string | null;
  photoId: string | null;
  targetOn: string | null;
  targetYear: number | null;
  status: CardStatus;
  achievedOn: string | null;
  sensitive: boolean;
  /** Only its owner sees a linked goal. */
  goal: { id: string; title: string } | null;
  addedBy: string;
}
export interface BoardCardDto { id: string; title: string; year: number | null; shared: boolean; members: number; mine: Access; ownerName: string; cards: number; updatedAt: string }
export interface BoardDto extends BoardCardDto { areas: string[]; group: BoardGroup | null; review: BoardReview; reviewOn: string | null; reviewAt: string | null; churchName: string | null; items: CardDto[]; people: MemberDto[]; tasks: TeamTaskDto[] }

// ---------- Team notes ----------
export const NOTE_TEMPLATES = ["blank", "meeting", "project", "event"] as const;
export type NoteTemplate = (typeof NOTE_TEMPLATES)[number];
export const NOTE_TEMPLATE_LABEL: Record<NoteTemplate, string> = { blank: "Blank", meeting: "Meeting", project: "Project", event: "Event" };
export const NOTE_TEMPLATE_SECTIONS: Record<NoteTemplate, string[]> = { blank: [], meeting: ["Agenda", "Decisions", "Actions"], project: ["Outcome", "Progress", "Risks"], event: ["Programme", "People", "Follow-up"] };
export const SECTION_STATUSES = ["drafting", "review", "done"] as const;
export type SectionStatus = (typeof SECTION_STATUSES)[number];
export const SECTION_STATUS_LABEL: Record<SectionStatus, string> = { drafting: "Drafting", review: "Ready for review", done: "Done" };
/** People seen in the last this many seconds are "here now". */
export const NOTE_HERE_SECONDS = 20;
export const TeamNoteSchema = z.object({ title: z.string().trim().min(1, "Add a title").max(120), projectId: uuid.nullable().default(null), template: z.enum(NOTE_TEMPLATES).default("blank"), firstSection: z.string().trim().min(1).max(80).default("Updates") });
export const SectionAddSchema = z.object({ name: z.string().trim().min(1, "Add a name").max(80) });
export const SectionTextSchema = z.object({ body: z.string().max(20000), revision: z.number().int().positive() });
export const SectionInfoSchema = z.object({ name: z.string().trim().min(1).max(80).optional(), ownerId: uuid.nullable().optional(), status: z.enum(SECTION_STATUSES).optional(), reviewOn: day.nullable().optional() }).refine(notEmpty, "Nothing to change");
export const PresenceSchema = z.object({ sectionId: uuid.nullable().default(null), editing: z.boolean().default(false) });
export interface NoteSectionDto { id: string; name: string; body: string; owner: { personId: string; name: string } | null; status: SectionStatus; reviewOn: string | null; revision: number; updatedBy: string | null; updatedAt: string }
export interface PresenceDto { personId: string; name: string; sectionId: string | null; editing: boolean; level: Access; me: boolean }
export interface TeamNoteCardDto { id: string; title: string; project: string | null; template: NoteTemplate; here: number; updatedAt: string; mySection: boolean }
export interface TeamNoteDto { id: string; title: string; mine: Access; ownerName: string; project: { id: string; title: string } | null; sections: NoteSectionDto[]; here: PresenceDto[]; people: MemberDto[]; openComments: number; tasks: TeamTaskDto[] }
export interface NoteVersionDto { id: string; name: string | null; sectionId: string | null; sections: { id: string; name: string; body: string }[]; by: string; createdAt: string }

// ---------- Materials ----------
export const MATERIAL_KINDS = ["file", "audio", "video", "link"] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];
export const MaterialSchema = z.object({
  kind: z.enum(MATERIAL_KINDS),
  title: z.string().trim().min(1, "Add a title").max(120),
  speaker: z.string().trim().max(120).default(""),
  sessionId: uuid.nullable().default(null),
  fileId: uuid.optional(),
  libraryId: uuid.optional(),
  url: link.optional(),
}).refine((v) => [v.fileId, v.libraryId, v.url].filter(Boolean).length === 1, "Choose a file or add a web address");
export const MaterialNoteSchema = z.object({ body: z.string().trim().min(1, "Write your note").max(4000), page: z.number().int().min(1).max(5000).nullable().default(null), seconds: z.number().int().min(0).max(86400).nullable().default(null), quote: z.string().trim().max(1000).nullable().default(null) });
export interface MaterialNoteDto { id: string; body: string; page: number | null; seconds: number | null; quote: string | null; version: number | null; createdAt: string }
export interface MaterialDto { id: string; entryId: string; sessionId: string | null; kind: MaterialKind; title: string; speaker: string; url: string; external: boolean; mime: string | null; size: number | null; notes: number }
export interface MaterialDetailDto { title: string; speaker: string; url: string; external: boolean; mime: string | null; kind: MaterialKind; download: boolean; version: number | null; notes: MaterialNoteDto[] }

// ---------- Official events ----------
export const EVENT_KINDS = ["conference", "seminar", "workshop", "training"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const EVENT_KIND_LABEL: Record<EventKind, string> = { conference: "Conference", seminar: "Seminar", workshop: "Workshop", training: "Training" };
export const EventSchema = z.object({ name: z.string().trim().min(1, "Add a name").max(120), kind: z.enum(EVENT_KINDS), venue: z.string().trim().max(160).default(""), startsOn: day, endsOn: day }).refine((v) => v.endsOn >= v.startsOn, "The end date cannot be before the start date");
export const EventUpdateSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), venue: z.string().trim().max(160).optional(), startsOn: day.optional(), endsOn: day.optional(), capacity: z.number().int().min(1).max(5000).optional(), codeUntil: day.nullable().optional(), approval: z.boolean().optional(), uploads: z.boolean().optional(), resetCode: z.literal(true).optional() }).refine(notEmpty, "Nothing to change");
export const EventJoinSchema = z.object({ code: z.string().trim().toUpperCase().min(4, "Type the event code").max(20) });
export const EventInviteSchema = z.object({ personId: uuid });
export const EventAnswerSchema = z.object({ accept: z.boolean() });
export const EventSessionSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(120),
  startsAt: z.string().datetime(),
  minutes: z.number().int().min(5).max(720),
  host: z.string().trim().min(1, "Add the host").max(120),
  place: z.enum(["online", "in_person", "both"]),
  venue: z.string().trim().max(160).default(""),
  waitingRoom: z.boolean().default(false),
  video: z.boolean().default(true),
  attendance: z.boolean().default(true),
  minPercent: z.number().int().min(1).max(100).default(50),
  selfCheckin: z.boolean().default(true),
  facilitatorId: uuid.nullable().default(null),
}).refine((v) => v.place === "online" || v.venue, { message: "Add the venue", path: ["venue"] });
export const EventCodeSchema = z.object({ code: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6}$/, "Enter all 6 digits.")) });
export const EventMarksSchema = z.object({ marks: z.array(z.object({ personId: uuid, present: z.boolean().nullable() })).min(1).max(5000), reason: z.string().trim().max(300).optional() });
export const EventMistakeSchema = z.object({ sessionId: uuid, note: z.string().trim().min(1, "Describe what is wrong.").max(500) });
export const EventMaterialSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(120),
  presenter: z.string().trim().max(120).default(""),
  sessionId: uuid.nullable().default(null),
  fileId: uuid.optional(),
  libraryId: uuid.optional(),
  url: link.optional(),
  /** draft: only the team. now. at: from opensAt. after: when its session ends. */
  release: z.enum(["draft", "now", "at", "after"]),
  opensAt: z.string().datetime().nullable().default(null),
  download: z.boolean().default(false),
}).refine((v) => v.release !== "at" || v.opensAt, "Choose the date and time it opens");
export const EventMaterialVersionSchema = z.object({ fileId: uuid.optional(), libraryId: uuid.optional(), url: link.optional(), note: z.string().trim().max(300).default(""), tell: z.boolean().default(false) }).refine((v) => [v.fileId, v.libraryId, v.url].filter(Boolean).length === 1, "Choose a file or add a web address");

export type EventRole = "organizer" | "facilitator" | "attendee";
export interface EventCardDto { id: string; name: string; kind: EventKind; venue: string; startsOn: string; endsOn: string; churchName: string; role: EventRole; status: "joined" | "requested" | "invited" }
export interface EventsHomeDto { events: EventCardDto[]; canCreate: boolean; needsPlan: boolean; orgName: string | null }
export interface EventSessionDto { id: string; title: string; host: string; startsAt: string; minutes: number; place: "online" | "in_person" | "both"; venue: string; waitingRoom: boolean; locked: boolean; video: boolean; attendance: boolean; minPercent: number; selfCheckin: boolean; facilitatorId: string | null; ended: boolean; checkinOpen: boolean; canHost: boolean; mine: { present: boolean | null; method: "code" | "online" | "organizer" | null; minutes: number; mistakeSent: boolean } | null }
export interface EventMaterialDto { id: string; title: string; presenter: string; sessionId: string | null; sessionTitle: string | null; status: "draft" | "published" | "offered"; opensAt: string | null; open: boolean; download: boolean; version: number; kind: MaterialKind; mime: string | null; size: number | null; addedBy: string; canEdit: boolean; createdAt: string; updatedAt: string }
export interface EventPersonDto { personId: string; name: string; role: EventRole; status: "joined" | "requested" | "invited" }
export interface EventDto extends EventCardDto { sessions: EventSessionDto[]; materials: EventMaterialDto[]; uploads: boolean; organizers: string[]; manage: { code: string; codeUntil: string | null; capacity: number; approval: boolean; joined: number; people: EventPersonDto[] } | null }
export interface EventAttendeeDto { personId: string; name: string; present: boolean | null; method: "code" | "online" | "organizer" | null; minutes: number; room: "waiting" | "in" | "removed" | null; mistake: string | null }
export interface EventCheckinDto { code: string | null; secondsLeft: number; checkedIn: number; until: string | null }
export interface EventRoomDto { state: "waiting" | "in" | "removed" | "ended" | "closed" | "locked"; url: string | null; token: string | null; video: boolean; host: boolean; minutes: number; needed: number }

// ---------- Look-backs ----------
export interface HighlightDto { type: "win" | "prayer" | "milestone" | "gratitude" | "task" | "card"; id: string; title: string }
export const LookbackSaveSchema = z.object({
  highlights: z.array(z.object({ type: z.enum(["win", "prayer", "milestone", "gratitude", "task", "card"]), id: z.string().max(80), title: z.string().max(200) })).max(5, "Pick up to 5"),
  well: z.string().trim().max(4000).default(""),
  learned: z.string().trim().max(4000).default(""),
  next: z.string().trim().max(4000).default(""),
});
export interface LookbackDto {
  month: string;
  tasks: number;
  milestones: { done: number; total: number };
  wins: number;
  prayers: number;
  entries: number;
  goals: { id: string; title: string; done: number; total: number }[];
  memories: { id: string; kind: JournalKind; title: string }[];
  choices: HighlightDto[];
  saved: (z.infer<typeof LookbackSaveSchema> & { updatedAt: string }) | null;
}
export interface LookbackMonthDto { month: string; entries: number; saved: boolean; highlights: number }
