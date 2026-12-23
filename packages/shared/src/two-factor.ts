// Two-factor sign-in: a code from an authenticator app after the usual sign-in.
import { z } from "zod";

export const RECOVERY_CODES = 10;
const RECOVERY_LENGTH = 10;

/** Either the 6 digits from the app, or a recovery code ("ABCDE-23456", typed any way). */
export const TwoFactorCodeSchema = z.object({
  code: z
    .string()
    .max(40)
    .transform((v) => v.replace(/[\s-]/g, "").toUpperCase())
    .refine((v) => /^\d{6}$/.test(v) || (/^[A-Z0-9]+$/.test(v) && v.length === RECOVERY_LENGTH), "Enter the 6 digits from your app, or a recovery code"),
});

export const AdminTwoFactorSchema = z.object({ required: z.boolean() });

/** Staff turning it off for someone who is locked out: how they checked who it is. */
export const TwoFactorResetSchema = z.object({ reason: z.string().trim().min(5, "Say how you checked who this is").max(500) });

/** What signing in answers. With `twoFactor`, the token only works for POST /auth/two-factor. */
export interface SignedInDto {
  personId: string;
  isNew: boolean;
  needsProfile: boolean;
  token: string;
  twoFactor: boolean;
}

export interface TwoFactorDto {
  enabledAt: string | null;
  recoveryLeft: number;
  /** Who requires it of this person: organizations they administer, or "DaveUp". Empty: it is their choice. */
  requiredBy: string[];
}

export interface TwoFactorSetupDto {
  /** To type by hand, when the QR code can't be scanned. */
  secret: string;
  /** What the QR code holds. */
  uri: string;
}

/** Shown once. */
export interface RecoveryCodesDto {
  codes: string[];
}

export interface AdminTwoFactorDto {
  required: boolean;
  admins: { personId: string; fullName: string; on: boolean }[];
}
