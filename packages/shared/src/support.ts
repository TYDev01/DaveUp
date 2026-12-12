// DaveUp Support (V3): a private thread between a person and the DaveUp team.
import { z } from "zod";

export const SUPPORT_MESSAGE_MAX = 2000;
/** The quick-action sheet keeps first messages short, as in the design. */
export const SUPPORT_SHEET_MAX = 600;
/** Messages a person may send to support in an hour. */
export const SUPPORT_HOURLY_LIMIT = 20;

export const SupportMessageSchema = z.object({
  body: z.string().trim().min(1, "Write your message first").max(SUPPORT_MESSAGE_MAX, `Keep it under ${SUPPORT_MESSAGE_MAX.toLocaleString("en")} characters`),
});

export const SUPPORT_STATUSES = ["open", "closed"] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];
export const SupportStatusSchema = z.object({ status: z.enum(SUPPORT_STATUSES) });

export interface SupportMessageDto {
  id: string;
  fromStaff: boolean;
  /** Staff replies: the staff member's first name. Your own messages: null. */
  staffName: string | null;
  body: string;
  createdAt: string;
}

/** Your thread with DaveUp Support. */
export interface SupportThreadDto {
  /** False until you first write. */
  started: boolean;
  status: SupportStatus;
  /** Staff replies you have not seen. */
  unread: number;
  messages: SupportMessageDto[];
}

// ---- Staff console ----

export interface StaffSupportThreadDto {
  personId: string;
  fullName: string | null;
  email: string | null;
  /** Organizations the person belongs to. */
  organizations: string[];
  status: SupportStatus;
  lastMessageAt: string;
  lastPreview: string;
  lastFromStaff: boolean;
  /** The person's messages staff have not opened. */
  unread: number;
}

export interface StaffSupportDetailDto {
  thread: StaffSupportThreadDto;
  messages: SupportMessageDto[];
}
