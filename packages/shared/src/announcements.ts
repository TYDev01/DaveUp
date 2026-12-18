// Announcements from DaveUp (migration 0035). Staff with `draft` write one,
// a second staff member with `approve` publishes it.
import { z } from "zod";
import { PLAN_NAME } from "./billing";

export const ANNOUNCEMENT_LEVELS = ["info", "important", "critical"] as const;
export type AnnouncementLevel = (typeof ANNOUNCEMENT_LEVELS)[number];
export const ANNOUNCEMENT_LEVEL_LABEL: Record<AnnouncementLevel, string> = { info: "Info", important: "Important", critical: "Critical" };

export const ANNOUNCEMENT_AUDIENCES = ["all", "org", "role", "plan"] as const;
export type AnnouncementAudienceKind = (typeof ANNOUNCEMENT_AUDIENCES)[number];
export const ANNOUNCEMENT_ROLES = ["leaders", "members"] as const;
export type AnnouncementRole = (typeof ANNOUNCEMENT_ROLES)[number];
export const ANNOUNCEMENT_ROLE_LABEL: Record<AnnouncementRole, string> = { leaders: "Leaders and admins", members: "Members" };
export const ANNOUNCEMENT_PLANS = ["basic", "pro", "campus", "network"] as const;
export const ANNOUNCEMENT_EXPIRY_DAYS = [1, 7, 30] as const;

export const AnnouncementAudienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("org"), churchId: z.string().uuid() }),
  z.object({ kind: z.literal("role"), role: z.enum(ANNOUNCEMENT_ROLES) }),
  z.object({ kind: z.literal("plan"), plan: z.enum(ANNOUNCEMENT_PLANS) }),
]);
export type AnnouncementAudience = z.infer<typeof AnnouncementAudienceSchema>;

export const AnnouncementDraftSchema = z
  .object({
    title: z.string().trim().min(4, "Add a title of at least 4 characters").max(60),
    body: z.string().trim().min(8, "Add a message of at least 8 characters").max(200),
    level: z.enum(ANNOUNCEMENT_LEVELS),
    onHome: z.boolean(),
    onList: z.boolean(),
    audience: AnnouncementAudienceSchema,
    /** ISO time to go out; null sends it as soon as it is approved. */
    startsAt: z.string().datetime({ offset: true }).nullable(),
    expiresDays: z.union([z.literal(1), z.literal(7), z.literal(30)]),
  })
  .refine((d) => d.onHome || d.onList || d.level === "critical", { message: "Choose where it shows", path: ["onHome"] });
export type AnnouncementDraft = z.infer<typeof AnnouncementDraftSchema>;

export const AnnouncementReviewSchema = z.object({ note: z.string().trim().max(300).optional() });

/** Where an announcement is in its life. */
export type AnnouncementState = "pending" | "sent_back" | "scheduled" | "live" | "expired" | "unpublished";
export const ANNOUNCEMENT_STATE_LABEL: Record<AnnouncementState, string> = {
  pending: "Waiting for approval",
  sent_back: "Sent back",
  scheduled: "Scheduled",
  live: "Live",
  expired: "Expired",
  unpublished: "Unpublished",
};

/** What members see. */
export interface AnnouncementDto {
  id: string;
  title: string;
  body: string;
  level: AnnouncementLevel;
  startsAt: string;
}

export interface AnnouncementsDto {
  /** The one card for Home, or null. */
  home: AnnouncementDto | null;
  /** Live announcements for the Announcements page, newest first. */
  list: AnnouncementDto[];
}

/** What staff see. */
export interface StaffAnnouncementDto extends AnnouncementDto {
  state: AnnouncementState;
  onHome: boolean;
  onList: boolean;
  audience: AnnouncementAudience;
  /** Human description, e.g. "Pro plan" or the organization's name. */
  audienceLabel: string;
  expiresDays: number;
  expiresAt: string;
  createdAt: string;
  author: { id: string; name: string } | null;
  decidedBy: { id: string; name: string } | null;
  reviewNote: string | null;
  /** Critical notices: how many people pressed Got it. */
  acknowledged: number;
  /** Cards closed with ×. */
  dismissed: number;
}

export function announcementAudienceLabel(a: AnnouncementAudience, orgName?: string | null): string {
  if (a.kind === "all") return "Everyone";
  if (a.kind === "org") return orgName ?? "One organization";
  if (a.kind === "role") return ANNOUNCEMENT_ROLE_LABEL[a.role];
  return `${PLAN_NAME[a.plan]} plan`;
}
