// Your data: downloading everything, and deleting the account.
import { z } from "zod";

/** Days between asking to delete an account and it being erased. */
export const DELETION_WAIT_DAYS = 14;
/** What someone types to confirm. */
export const DELETION_WORD = "DELETE";
/** Copies one person can download in an hour. */
export const EXPORTS_PER_HOUR = 5;
/** The name left on what stays behind. */
export const DELETED_NAME = "Former member";

export const DeleteAccountSchema = z.object({
  confirm: z.string().trim().toUpperCase().refine((v) => v === DELETION_WORD, `Type ${DELETION_WORD} to confirm`),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code").optional(),
});

export interface DeletionBlockerDto {
  /** last_admin: other members would have no administrator. network: it owns a network. staff: they work for DaveUp. */
  kind: "last_admin" | "network" | "staff";
  churchId: string | null;
  churchName: string | null;
}

export interface MyDataDto {
  /** Set while the account waits to be deleted. */
  deletion: { requestedAt: string; dueAt: string } | null;
  /** What must be settled before the account can be deleted. */
  blockers: DeletionBlockerDto[];
  /** Organizations with nobody else in them: they close with the account. */
  closes: string[];
  /** Where the confirmation code goes; null when there is nowhere to send one. */
  codeTo: { by: "email" | "phone"; to: string } | null;
  /** The person's own files, included in the download. */
  files: { count: number; bytes: number };
  /** Downloads left this hour. */
  exportsLeft: number;
}
