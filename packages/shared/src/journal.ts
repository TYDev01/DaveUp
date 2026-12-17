// Journal: private entries, optionally shared one at a time with a discipler.
import { z } from "zod";

export const JOURNAL_BODY_MAX = 20000;
export const JOURNAL_TITLE_MAX = 120;
export const JOURNAL_PAGE = 30;

/** Ideas for when someone does not know what to write. */
export const JOURNAL_PROMPTS = [
  "What did God show me this week?",
  "Where did I see growth, and where did I struggle?",
  "A verse that stayed with me, and why",
  "Something I am grateful for today",
  "What I want to talk about with my discipler",
  "A step I will take this week",
] as const;

/**
 * Every kind of entry. The first six came first and stay valid; the Create
 * sheet (V3 design) offers the fifteen in JOURNAL_CREATE_GROUPS.
 */
export const JOURNAL_KINDS = [
  "reflection", "prayer", "gratitude", "god_said", "correction", "work_win",
  "note", "meeting", "win", "insight", "sermon", "song", "idea", "vision", "strategy", "goal", "task", "project",
] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];
export const JOURNAL_KIND_LABEL: Record<JournalKind, string> = {
  reflection: "Reflection",
  prayer: "Prayer",
  gratitude: "Gratitude",
  god_said: "What God said",
  correction: "Correction",
  work_win: "Work win",
  note: "Quick note",
  meeting: "Meeting",
  win: "Win",
  insight: "Insight",
  sermon: "Sermon",
  song: "Song",
  idea: "Idea",
  vision: "Vision",
  strategy: "Strategy",
  goal: "Goal",
  task: "Task",
  project: "Project",
};
/** The short line under each tile in the Create sheet. */
export const JOURNAL_KIND_HINT: Record<JournalKind, string> = {
  reflection: "Lesson",
  prayer: "Track answers",
  gratitude: "3 good things",
  god_said: "What you heard",
  correction: "What you learned",
  work_win: "Faith at work",
  note: "No category",
  meeting: "Events, training",
  win: "Celebrate",
  insight: "Apply it",
  sermon: "Takeaways",
  song: "Lyrics, voice",
  idea: "Explore it",
  vision: "See ahead",
  strategy: "Decide",
  goal: "Measure",
  task: "Get it done",
  project: "Organise work",
};
/** The question each kind of entry starts from. */
export const JOURNAL_KIND_PROMPT: Record<JournalKind, string> = {
  reflection: "What did God show you today?",
  prayer: "What are you praying about?",
  gratitude: "What are you thankful for today?",
  god_said: "What did God say to you, and where?",
  correction: "What did you learn from correction?",
  work_win: "What went well at work, and how did faith shape it?",
  note: "What's on your mind or your plate?",
  meeting: "What was the meeting about, and what came out of it?",
  win: "What went well? Celebrate it.",
  insight: "What did you see, and how will you apply it?",
  sermon: "Capture key points as you listen.",
  song: "Lyrics, a melody, or what the song stirred in you",
  idea: "What is the idea, and what would it take?",
  vision: "What do you see ahead?",
  strategy: "What are you deciding, and why?",
  goal: "What do you want to reach, and how will you measure it?",
  task: "What needs doing?",
  project: "What is the project, and what are the next steps?",
};

/** The Create sheet: five groups, told apart by their headings (not by colour). */
export const JOURNAL_CREATE_GROUPS: { label: string; kinds: JournalKind[] }[] = [
  { label: "Capture", kinds: ["note", "meeting", "win"] },
  { label: "Reflect", kinds: ["gratitude", "reflection", "insight"] },
  { label: "Faith", kinds: ["prayer", "sermon", "song"] },
  { label: "Build", kinds: ["idea", "vision", "strategy"] },
  { label: "Act", kinds: ["goal", "task", "project"] },
];

/** Kinds that usually have a due date and can be ticked off. They make up the Plans tab. */
export const JOURNAL_PLAN_KINDS: JournalKind[] = ["goal", "task", "project"];

/** Days a week the "Your week" card aims for. Flexible: missing it is not a broken streak. */
export const JOURNAL_WEEKLY_GOAL = 3;

/** Bible versions offered for sermon notes. */
export const BIBLE_VERSIONS = ["KJV", "NKJV", "NIV", "ESV", "NLT", "NASB", "AMP", "MSG", "CSB", "RSV"] as const;

const shortText = (max: number) => z.string().trim().max(max).optional();
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

export const JOURNAL_TAG_MAX = 30;
export const JOURNAL_TAGS_MAX = 10;
export const JOURNAL_PRIORITIES = ["low", "medium", "high"] as const;
export type JournalPriority = (typeof JOURNAL_PRIORITIES)[number];

/** How a goal's progress is shown. */
export const JOURNAL_PROGRESS_METHODS = ["manual", "milestones", "tasks"] as const;
export type JournalProgressMethod = (typeof JOURNAL_PROGRESS_METHODS)[number];
export const JOURNAL_MILESTONES_MAX = 30;

/** A step towards a goal. Finishing linked tasks does not complete it: you confirm it. */
export const JournalMilestoneSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1, "Add a title").max(120),
  due: isoDay.optional(),
  notes: shortText(300),
  doneOn: isoDay.optional(),
});
export type JournalMilestone = z.infer<typeof JournalMilestoneSchema>;

/** Notes on one session of a conference or seminar. */
export const JournalSessionSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1, "Add a session title").max(120),
  speaker: shortText(120),
  on: isoDay.optional(),
  at: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  notes: shortText(8000),
  takeaway: shortText(500),
});
export type JournalSession = z.infer<typeof JournalSessionSchema>;

/** Type-specific fields. Every field is optional; sermon notes use most of them. */
export const JournalDetailsSchema = z
  .object({
    speaker: shortText(120),
    /** The day it was preached (YYYY-MM-DD). */
    preachedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-29").optional(),
    series: shortText(120),
    scripture: shortText(160),
    bibleVersion: shortText(16),
    /** The one thing to remember. */
    takeaway: shortText(500),
    /** Slides, audio, video or a link. */
    materials: z
      .array(z.object({ label: z.string().trim().max(120).optional(), url: z.string().trim().url("Use a full link, starting with https://").max(1000) }))
      .max(10)
      .optional(),
    /** Goals: how progress is measured, why it matters, and how it is tracked. */
    measure: shortText(300),
    why: shortText(500),
    progressMethod: z.enum(JOURNAL_PROGRESS_METHODS).optional(),
    /** Manual progress: where you are now and where you are going. */
    current: z.number().min(0).max(1_000_000_000).optional(),
    target: z.number().min(0).max(1_000_000_000).optional(),
    milestones: z.array(JournalMilestoneSchema).max(JOURNAL_MILESTONES_MAX).optional(),
    /** Answers to the template's questions (JOURNAL_TEMPLATES), by field key. */
    fields: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,23}$/), z.string().trim().max(4000)).refine((f) => Object.keys(f).length <= 20, "Too many answers").optional(),
    /** Parts with a name: song sections and agenda items. */
    blocks: z.array(z.object({ label: z.string().trim().max(80), text: z.string().trim().max(6000) })).max(30).optional(),
    /** Strategy: the options being weighed. */
    options: z.array(z.object({ name: z.string().trim().max(120), benefit: z.string().trim().max(500), risk: z.string().trim().max(500) })).max(8).optional(),
    /** Small steps ticked off inside the entry (an idea's tests). */
    steps: z.array(JournalMilestoneSchema).max(JOURNAL_MILESTONES_MAX).optional(),
    /** Meeting notes: the format, and the sessions of a conference or seminar. */
    format: z.enum(["meeting", "conference", "seminar"]).optional(),
    sessions: z.array(JournalSessionSchema).max(40).optional(),
    /** A picture that goes with the entry, and a voice note. */
    photoId: z.string().uuid().optional(),
    voiceId: z.string().uuid().optional(),
    /** Prayer: where it stands, and the day it was answered. */
    prayer: z.enum(["praying", "waiting", "answered"]).optional(),
    answeredOn: isoDay.optional(),
  })
  .strict();
export type JournalDetails = z.infer<typeof JournalDetailsSchema>;

/** A due date (YYYY-MM-DD) and, optionally, a time (HH:MM, in the app's time zone). */
export const JournalDueSchema = z.object({
  on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date"),
  at: z.string().regex(/^\d{2}:\d{2}$/).optional().nullable(),
});
export type JournalDue = z.infer<typeof JournalDueSchema>;

export const JournalEntrySchema = z.object({
  kind: z.enum(JOURNAL_KINDS).default("reflection"),
  aboutFaith: z.boolean().default(false),
  aboutImpact: z.boolean().default(false),
  /** Share it with the discipler in this relationship as it is saved (null keeps it private). */
  shareWith: z.string().uuid().nullable().optional(),
  title: z.string().trim().max(JOURNAL_TITLE_MAX).optional().nullable(),
  body: z.string().trim().min(1, "Write something first").max(JOURNAL_BODY_MAX, `Entries can be up to ${JOURNAL_BODY_MAX.toLocaleString("en")} characters`),
  details: JournalDetailsSchema.optional(),
  /** When it is due (null clears it). */
  due: JournalDueSchema.nullable().optional(),
  /**
   * "I will act on it": also create a task, due on this day, linked to this
   * entry. Only when creating.
   */
  action: z.object({ text: z.string().trim().min(1, "Write the action").max(JOURNAL_TITLE_MAX), due: JournalDueSchema }).optional(),
  /** Where it lives and how it is found. Left out on update: unchanged. */
  folderId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(JOURNAL_TAG_MAX)).max(JOURNAL_TAGS_MAX).optional(),
  /** Tasks. */
  priority: z.enum(JOURNAL_PRIORITIES).nullable().optional(),
  doing: z.boolean().optional(),
  /** The goal or project it belongs to. */
  parentId: z.string().uuid().nullable().optional(),
});

/** Recently deleted keeps entries this many days. */
export const JOURNAL_BIN_DAYS = 30;

/** Pin, favourite, file, tag or link an entry without rewriting it. */
export const JournalMetaSchema = z
  .object({
    folderId: z.string().uuid().nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(JOURNAL_TAG_MAX)).max(JOURNAL_TAGS_MAX).optional(),
    pinned: z.boolean().optional(),
    favourite: z.boolean().optional(),
    priority: z.enum(JOURNAL_PRIORITIES).nullable().optional(),
    doing: z.boolean().optional(),
    parentId: z.string().uuid().nullable().optional(),
    /** Goals: tick milestones or move manual progress without making a version. */
    milestones: z.array(JournalMilestoneSchema).max(JOURNAL_MILESTONES_MAX).optional(),
    current: z.number().min(0).max(1_000_000_000).optional(),
    /** Tick small steps, or say where a prayer stands, without making a version. */
    steps: z.array(JournalMilestoneSchema).max(JOURNAL_MILESTONES_MAX).optional(),
    prayer: z.enum(["praying", "waiting", "answered"]).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change");

export const JOURNAL_FOLDER_COLOURS = ["amber", "violet", "pink", "cyan"] as const;
export type JournalFolderColour = (typeof JOURNAL_FOLDER_COLOURS)[number];

export const JournalFolderSchema = z.object({
  name: z.string().trim().min(1, "Add a name").max(60),
  /** One level of subfolders. */
  parentId: z.string().uuid().nullable().optional(),
  colour: z.enum(JOURNAL_FOLDER_COLOURS).nullable().optional(),
});
export const JournalFolderUpdateSchema = JournalFolderSchema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to change");

export interface JournalFolderDto {
  id: string;
  name: string;
  parentId: string | null;
  colour: JournalFolderColour | null;
  /** Entries in this folder (not its subfolders), outside Recently deleted. */
  count: number;
}

export interface JournalFoldersDto {
  folders: JournalFolderDto[];
  unfiled: number;
  pinned: number;
  favourites: number;
  sharedByMe: number;
  deleted: number;
  /** Every tag in use, most used first. */
  tags: { tag: string; count: number }[];
}

export interface JournalVersionDto {
  id: string;
  kind: JournalKind;
  title: string | null;
  body: string;
  name: string | null;
  createdAt: string;
}

/** "Your week": the goal (0 when off), the week's first day, and the days written this week. */
export const JournalWeekGoalSchema = z.object({
  days: z.number().int().min(0).max(7),
  startsOn: z.union([z.literal(0), z.literal(1), z.literal(6)]),
});
export type JournalWeekGoal = z.infer<typeof JournalWeekGoalSchema>;

/** Filters for GET /journal. */
export const JournalListQuerySchema = z.object({
  before: z.string().datetime().optional(),
  kind: z.enum(JOURNAL_KINDS).optional(),
  tag: z.string().trim().min(1).max(JOURNAL_TAG_MAX).optional(),
  /** A folder id, or "unfiled". */
  folder: z.union([z.string().uuid(), z.literal("unfiled")]).optional(),
  view: z.enum(["pinned", "favourites", "shared", "deleted"]).optional(),
  /** Words in the title, text, tags or sermon details. */
  q: z.string().trim().min(1).max(100).optional(),
  /** Created on or after / before these days (YYYY-MM-DD), for the calendar. */
  from: isoDay.optional(),
  to: isoDay.optional(),
});
export type JournalListQuery = z.infer<typeof JournalListQuerySchema>;

/** Tick an entry off, or open it again. */
export const JournalDoneSchema = z.object({ done: z.boolean() });

/** Share an entry with the discipler in one relationship, or stop sharing (null). */
export const JournalShareSchema = z.object({ relationshipId: z.string().uuid().nullable() });

export interface JournalEntryDto {
  id: string;
  kind: JournalKind;
  aboutFaith: boolean;
  aboutImpact: boolean;
  title: string | null;
  body: string;
  details: JournalDetails;
  /** When it is due: an instant, and whether only the day matters ("Anytime"). */
  due: { at: string; allDay: boolean } | null;
  doneAt: string | null;
  /** The entry this one was written from (the sermon behind an action step). */
  sourceEntryId: string | null;
  createdAt: string;
  updatedAt: string;
  /** Who can read it besides the writer. */
  sharedWith: { relationshipId: string; disciplerName: string; sharedAt: string } | null;
  folderId: string | null;
  tags: string[];
  pinned: boolean;
  favourite: boolean;
  /** In Recently deleted since then. */
  deletedAt: string | null;
  priority: JournalPriority | null;
  doing: boolean;
  /** How many people, Spaces and projects it is shared with, besides a discipler. */
  others: number;
  /** The goal or project it belongs to. */
  parent: { id: string; kind: JournalKind; title: string | null } | null;
}

export interface JournalListDto {
  entries: JournalEntryDto[];
  /** Open items due today or earlier, soonest first (the "Due today" list). */
  dueToday: JournalEntryDto[];
  /** Open goals, tasks and projects, soonest due first (the Plans tab). */
  plans: JournalEntryDto[];
  /** How many entries there are of each kind (the Folders tab). */
  kindCounts: Partial<Record<JournalKind, number>>;
  /** Pass as ?before= to load older entries; null when there are no more. */
  nextBefore: string | null;
  /** Days in a row with an entry (counting today or yesterday), entries this month, and which of the last 7 days have one (oldest first). */
  stats: {
    streak: number;
    thisMonth: number;
    lastSeven: boolean[];
    /** This calendar week, from its first day: which days have an entry. */
    week: { goal: number; startsOn: 0 | 1 | 6; days: boolean[]; startOn: string };
  };
  /** Disciplers the writer may share an entry with (active relationships where they are the disciple). */
  shareTargets: { relationshipId: string; disciplerName: string; churchName: string }[];
}

/** One entry on its own page, with the tasks and goals linked to it. */
export interface JournalEntryDetailDto {
  entry: JournalEntryDto;
  /** Tasks and goals that belong to it, and action steps written from it. */
  linked: JournalEntryDto[];
  /** The entry this one was written from. */
  source: { id: string; kind: JournalKind; title: string | null } | null;
  versions: number;
}

/** An entry a disciple shared with their discipler. */
export interface SharedJournalEntryDto {
  id: string;
  title: string | null;
  body: string;
  createdAt: string;
  sharedAt: string;
}

// ---------- Templates ----------

export interface TemplateField {
  key: string;
  label: string;
  placeholder?: string;
  /** line: one line. text: several. date, or one of a few choices. */
  type: "line" | "text" | "date" | "choice";
  options?: readonly string[];
}
export interface JournalTemplate {
  title?: { label: string; placeholder: string };
  /** The main words. Optional when the questions above it can stand alone. */
  body: { label: string; placeholder: string; optional?: boolean };
  before: TemplateField[];
  after: TemplateField[];
  photo?: string;
  voice?: boolean;
  blocks?: { label: string; add: string; placeholder: string; start: string[] };
  save: string;
}
const line = (key: string, label: string, placeholder = ""): TemplateField => ({ key, label, placeholder, type: "line" });
const text = (key: string, label: string, placeholder = ""): TemplateField => ({ key, label, placeholder, type: "text" });

/** The questions each kind of entry asks. Kinds that are not here use a plain page. */
export const JOURNAL_TEMPLATES: Partial<Record<JournalKind, JournalTemplate>> = {
  reflection: {
    title: { label: "Title", placeholder: "Add a title" },
    body: { label: "What happened?", placeholder: "Write freely. Only you can read this." },
    before: [],
    after: [text("learned", "What did I learn?", "One thing you see now"), text("next", "What will I do next?", "A step to take")],
    save: "Save reflection",
  },
  win: {
    title: { label: "My win", placeholder: "What went well?" },
    body: { label: "What happened?", placeholder: "Tell the story" },
    before: [],
    after: [line("helped", "Who helped?", "Add a name"), text("why", "Why it matters", "What changed?"), line("next", "Next step", "Build on this win")],
    photo: "+ Add a photo",
    save: "Save win",
  },
  gratitude: {
    body: { label: "A moment to remember (optional)", placeholder: "What made it special?", optional: true },
    before: [line("one", "I’m grateful for (1)", "Add something"), line("two", "I’m grateful for (2)", "Add something"), line("three", "I’m grateful for (3)", "Add something")],
    after: [],
    photo: "+ Add a photo memory",
    save: "Save gratitude",
  },
  insight: {
    title: { label: "The insight", placeholder: "Say it in one line" },
    body: { label: "Why it stands out", placeholder: "What did it help me see?" },
    before: [{ key: "source", label: "Source type", type: "choice", options: ["Book", "Talk", "Person", "Life"] }, line("sourceName", "Source name", "Title or person")],
    after: [text("apply", "How I’ll apply it", "One practical response")],
    save: "Save insight",
  },
  song: {
    title: { label: "Song title", placeholder: "Untitled song" },
    body: { label: "About this song", placeholder: "What stirred it?", optional: true },
    before: [line("key", "Key", "G"), line("tempo", "Tempo (BPM)", "72")],
    after: [],
    blocks: { label: "Section", add: "+ Add section", placeholder: "Write your lyrics here", start: ["Verse 1", "Chorus"] },
    voice: true,
    save: "Save song",
  },
  idea: {
    title: { label: "Idea name", placeholder: "Name the idea" },
    body: { label: "Problem", placeholder: "What needs solving?" },
    before: [{ key: "stage", label: "Stage", type: "choice", options: ["Spark", "Exploring", "Testing", "Parked"] }],
    after: [text("possibility", "Possibility", "What could we try?"), line("who", "Who benefits?", "Describe the people")],
    save: "Save idea",
  },
  vision: {
    title: { label: "Vision title", placeholder: "Name what you see" },
    body: { label: "Future picture", placeholder: "What does it look like?" },
    before: [],
    after: [text("why", "Why it matters", "Who will it help?"), line("horizon", "Time horizon", "December 2029")],
    photo: "+ Add a vision image",
    save: "Save vision",
  },
  strategy: {
    title: { label: "Strategy name", placeholder: "Name the decision" },
    body: { label: "Objective", placeholder: "What must we achieve?" },
    before: [],
    after: [text("decision", "Decision", "Which option will we take?"), text("reason", "Reason", "Why this choice?"), { key: "review", label: "Review date", type: "date" }],
    save: "Save strategy",
  },
  prayer: {
    title: { label: "Title", placeholder: "Name this prayer" },
    body: { label: "My request", placeholder: "What are you praying about?" },
    before: [],
    after: [line("scripture", "Scripture (optional)", "James 1:5")],
    save: "Save prayer",
  },
  meeting: {
    title: { label: "Meeting title", placeholder: "Add a title" },
    body: { label: "Notes", placeholder: "Capture the discussion.", optional: true },
    before: [{ key: "date", label: "Date", type: "date" }, line("attendees", "Attendees", "Add names")],
    after: [text("decisions", "Decisions", "What did we agree?")],
    blocks: { label: "Agenda item", add: "+ Add agenda item", placeholder: "What to cover", start: [] },
    save: "Save meeting",
  },
};
/** Meeting notes for a conference, or for a seminar, workshop or training. */
export const MEETING_FORMATS: Record<"conference" | "seminar", JournalTemplate> = {
  conference: {
    title: { label: "Event name", placeholder: "Add the name" },
    body: { label: "Event summary", placeholder: "Takeaways and follow-ups", optional: true },
    before: [line("theme", "Theme", "Add the theme"), line("venue", "Venue", "Add the venue"), { key: "date", label: "Start date", type: "date" }, { key: "end", label: "End date", type: "date" }],
    after: [line("follow", "Person to follow up", "Add a name"), line("followWhy", "Reason", "Why follow up?")],
    save: "Save event",
  },
  seminar: {
    title: { label: "Topic", placeholder: "Add the topic" },
    body: { label: "Notes", placeholder: "Capture the key points.", optional: true },
    before: [line("trainer", "Facilitator or trainer", "Add a name"), { key: "date", label: "Date", type: "date" }, text("objectives", "Objectives", "What should I be able to do after this?")],
    after: [line("exercise", "Exercise activity", "Add the activity"), text("answer", "My answer", "Add your answer"), text("result", "Result", "What happened?"), text("questions", "Questions", "Things to ask or explore")],
    save: "Save notes",
  },
};
export const templateOf = (kind: JournalKind, details: Pick<JournalDetails, "format"> = {}): JournalTemplate | undefined =>
  kind === "meeting" && details.format && details.format !== "meeting" ? MEETING_FORMATS[details.format] : JOURNAL_TEMPLATES[kind];

/** What an entry says when its main words were left blank: the first answer given. */
export function bodyFrom(template: JournalTemplate, body: string, d: JournalDetails): string {
  if (body.trim()) return body.trim();
  const answers = [...template.before, ...template.after].filter((f) => f.type !== "date" && f.type !== "choice").map((f) => d.fields?.[f.key]);
  return [...answers, ...(d.blocks ?? []).map((b) => b.text || b.label), ...(d.sessions ?? []).map((s) => s.title)].find((t) => t?.trim())?.trim() ?? "";
}
