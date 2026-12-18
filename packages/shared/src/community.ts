// DaveUp Community (migration 0036): Ideas, Help, Chat and What's new, for
// everyone on DaveUp across organizations.
import { z } from "zod";

export const COMMUNITY_RULES = [
  "Be kind and respectful.",
  "Don't share phone numbers, addresses or other private details.",
  "No ads, spam or selling.",
  "Report anything that worries you.",
] as const;

/** At most this many of your ideas can be waiting for review at once. */
export const MAX_OPEN_IDEAS = 3;

export const IDEA_STATUSES = ["under_review", "planned", "in_progress", "shipped", "declined"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];
export const IDEA_STATUS_LABEL: Record<IdeaStatus, string> = { under_review: "Under review", planned: "Planned", in_progress: "In progress", shipped: "Shipped", declined: "Declined" };

export const COMMUNITY_KINDS = ["idea", "comment", "question", "answer", "chat"] as const;
export type CommunityKind = (typeof COMMUNITY_KINDS)[number];
/** The content_report target type for each kind. */
export const communityReportType = (k: CommunityKind) => `community_${k}` as const;

export const IdeaSchema = z.object({
  title: z.string().trim().min(4, "Add a short title").max(70),
  body: z.string().trim().max(300).default(""),
});
export const CommunityQuestionSchema = z.object({
  title: z.string().trim().min(6, "Write your question").max(90),
  body: z.string().trim().max(300).default(""),
});
export const CommunityCommentSchema = z.object({ body: z.string().trim().min(1).max(500) });
export const CommunityAnswerSchema = z.object({
  body: z.string().trim().min(1).max(800),
  /** Staff only: post as the DaveUp team. */
  asStaff: z.boolean().default(false),
});
export const ChatSchema = z.object({ body: z.string().trim().min(1).max(400) });
export const IdeaStatusSchema = z.object({ status: z.enum(IDEA_STATUSES), note: z.string().trim().max(300).optional() });
export const ReleaseSchema = z
  .object({
    title: z.string().trim().min(2).max(60),
    newItems: z.array(z.string().trim().min(2).max(160)).max(15).default([]),
    improvedItems: z.array(z.string().trim().min(2).max(160)).max(15).default([]),
    fixedItems: z.array(z.string().trim().min(2).max(160)).max(15).default([]),
  })
  .refine((r) => r.newItems.length + r.improvedItems.length + r.fixedItems.length > 0, { message: "Add at least one item", path: ["newItems"] });
export const HideSchema = z.object({ kind: z.enum(COMMUNITY_KINDS), id: z.string().uuid() });
export const ModerateSchema = z.object({ action: z.enum(["remove", "warn", "dismiss"]) });

/** Who wrote something, as Community shows it: first name and initial, or the DaveUp team. */
export interface CommunityAuthor {
  name: string;
  staff: boolean;
}

export interface IdeaDto {
  id: string;
  title: string;
  body: string;
  status: IdeaStatus;
  statusNote: string | null;
  votes: number;
  voted: boolean;
  comments: number;
  author: CommunityAuthor | null;
  mine: boolean;
  createdAt: string;
}
export interface CommunityCommentDto {
  id: string;
  body: string;
  author: CommunityAuthor | null;
  mine: boolean;
  createdAt: string;
}
export interface IdeaDetailDto extends IdeaDto {
  commentList: CommunityCommentDto[];
}

export interface CommunityQuestionDto {
  id: string;
  title: string;
  body: string;
  solved: boolean;
  answers: number;
  /** A DaveUp-verified answer exists. */
  verified: boolean;
  author: CommunityAuthor | null;
  mine: boolean;
  createdAt: string;
}
export interface CommunityAnswerDto {
  id: string;
  body: string;
  author: CommunityAuthor | null;
  verified: boolean;
  /** The answer the asker (or DaveUp) marked as the solution. */
  solution: boolean;
  mine: boolean;
  createdAt: string;
}
export interface CommunityQuestionDetailDto extends CommunityQuestionDto {
  answerList: CommunityAnswerDto[];
}

export interface ChatMessageDto {
  id: string;
  body: string;
  author: CommunityAuthor | null;
  mine: boolean;
  createdAt: string;
}

export interface ReleaseDto {
  id: string;
  title: string;
  newItems: string[];
  improvedItems: string[];
  fixedItems: string[];
  createdAt: string;
}

export interface CommunityMeDto {
  agreed: boolean;
  /** Staff who can answer as DaveUp and verify answers. */
  canAnswerAsStaff: boolean;
  canModerate: boolean;
  canSetStatus: boolean;
}

/** A report about Community content, for staff with `mod`. */
export interface CommunityReportDto {
  id: string;
  reason: string;
  details: string;
  kind: CommunityKind;
  targetId: string;
  /** The reported words. Community is public, so staff may read it. */
  text: string | null;
  authorName: string | null;
  authorWarnings: number;
  removed: boolean;
  reporterName: string;
  createdAt: string;
  /** Where to see it in context. */
  link: string | null;
}
