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
});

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
  stats: { streak: number; thisMonth: number; lastSeven: boolean[] };
  /** Disciplers the writer may share an entry with (active relationships where they are the disciple). */
  shareTargets: { relationshipId: string; disciplerName: string; churchName: string }[];
}

/** An entry a disciple shared with their discipler. */
export interface SharedJournalEntryDto {
  id: string;
  title: string | null;
  body: string;
  createdAt: string;
  sharedAt: string;
}
