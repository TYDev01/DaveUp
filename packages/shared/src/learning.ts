// Training (courses of lessons) and the Resource Centre (documents, videos
// and links). Content is DaveUp's (every organization sees it) or one
// organization's own.
import { z } from "zod";
import { SaleSchema, type SaleDto } from "./access";
import { CourseSettingsSchema, LessonExtrasSchema, type CourseFormat, type CourseRules, type CourseState, type EnrolmentDto, type IntakeDto, type LessonDetailDto, type LibraryItemType } from "./academy";

export type LibraryScope = "daveup" | "org";
export type ResourceKind = "file" | "link" | "video";

export const RESOURCE_CATEGORIES = ["Bible study", "Discipleship", "Prayer", "Leadership", "Devotionals", "Sermons", "Forms and guides", "General"] as const;

const Url = z
  .string()
  .trim()
  .max(1000)
  .url("Enter a full web address, starting with https://")
  .refine((u) => /^https?:\/\//i.test(u), "Enter a web address starting with https://");

export const LibraryUploadSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().max(200),
  size: z.number().int().positive(),
  scope: z.enum(["daveup", "org"]),
});

export const ResourceSchema = z
  .object({
    title: z.string().trim().min(1, "Give it a title").max(160),
    description: z.string().trim().max(2000).optional().nullable(),
    category: z.string().trim().min(1).max(60).default("General"),
    kind: z.enum(["file", "link", "video"]),
    url: Url.optional().nullable(),
    fileId: z.string().uuid().optional().nullable(),
    scope: z.enum(["daveup", "org"]),
    /** Null: free. Left out: unchanged. */
    sale: SaleSchema.nullable().optional(),
  })
  .refine((r) => (r.kind === "file" ? !!r.fileId : !!r.url), { message: "Add the file or the web address", path: ["url"] });

export const CourseSchema = z.object({
  title: z.string().trim().min(1, "Give the course a title").max(160),
  summary: z.string().trim().max(2000).optional().nullable(),
  published: z.boolean().optional(),
  scope: z.enum(["daveup", "org"]),
});

export const CourseUpdateSchema = CourseSchema.omit({ scope: true }).partial().merge(CourseSettingsSchema);

export const LessonSchema = z.object({
  title: z.string().trim().min(1, "Give the lesson a title").max(160),
  body: z.string().max(50000).default(""),
  videoUrl: Url.optional().nullable().or(z.literal("").transform(() => null)),
  fileId: z.string().uuid().optional().nullable(),
}).merge(LessonExtrasSchema);

export const OffSaleSchema = z.object({ off: z.boolean() });
export const LessonMoveSchema = z.object({ direction: z.enum(["up", "down"]) });
export const LessonDoneSchema = z.object({ done: z.boolean() });

export interface LibraryFileDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface LibraryUploadTicketDto {
  fileId: string;
  uploadUrl: string;
  headers: Record<string, string>;
}

/** What the viewer may add: DaveUp-wide content (staff) and their organization's own (admins). */
export interface LibraryRightsDto {
  daveup: boolean;
  org: boolean;
  orgName: string | null;
}

export interface ResourceDto {
  id: string;
  scope: LibraryScope;
  title: string;
  description: string | null;
  category: string;
  kind: ResourceKind;
  type: LibraryItemType;
  /** Null while locked, like `file`. */
  url: string | null;
  file: LibraryFileDto | null;
  createdAt: string;
  canEdit: boolean;
  /** Null: free. */
  sale: SaleDto | null;
  /** Paid, and this person has not bought it (or their time ran out). */
  locked: boolean;
  /** Hidden from everyone but buyers. */
  offSale: boolean;
}

export interface ResourceListDto {
  resources: ResourceDto[];
  rights: LibraryRightsDto;
}

export interface CourseSummaryDto {
  id: string;
  scope: LibraryScope;
  title: string;
  summary: string | null;
  published: boolean;
  lessonCount: number;
  completedCount: number;
  canEdit: boolean;
  updatedAt: string;
  format: CourseFormat;
  state: CourseState;
  certificate: boolean;
  /** In-person sessions in its first intake. */
  sessionCount: number;
  /** My place in it, or null. */
  enrolment: EnrolmentDto | null;
  /** Null: free. */
  sale: SaleDto | null;
}

export interface CourseListDto {
  courses: CourseSummaryDto[];
  /** May create courses: administrators, approved instructors and DaveUp staff. */
  canTeach: boolean;
  rights: LibraryRightsDto;
}

export interface LessonDto extends LessonDetailDto {
  id: string;
  position: number;
  title: string;
  body: string;
  videoUrl: string | null;
  file: LibraryFileDto | null;
  completed: boolean;
}

export interface CourseDto extends CourseSummaryDto {
  outcomes: string;
  /** The organization that sells it (and handles refunds). */
  sellerName: string;
  instructor: string;
  /** To message them; null for DaveUp courses. */
  instructorId: string | null;
  rules: CourseRules;
  designId: string | null;
  reviewNote: string | null;
  requires: { id: string; title: string; done: boolean } | null;
  intakes: IntakeDto[];
  lessons: LessonDto[];
}

/** A YouTube or Vimeo address as an embeddable player address, or null for any other site. */
export function embedUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
    if (host === "youtube.com") {
      const v = u.searchParams.get("v") ?? (u.pathname.startsWith("/shorts/") || u.pathname.startsWith("/embed/") ? u.pathname.split("/")[2] : null);
      return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
    }
    if (host === "vimeo.com" && /^\/\d+/.test(u.pathname)) return `https://player.vimeo.com/video/${u.pathname.split("/")[1]}`;
    return null;
  } catch {
    return null;
  }
}
