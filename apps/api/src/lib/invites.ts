// Invitations to join an organization, sent by email from a list
// (modules/member-invites.ts). The link is worked out from the invitation, so
// it is never stored, and an address is kept only while its invitation waits.
import type { Kysely } from "kysely";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { hmac, safeEqualHex } from "./crypto";

export const inviteEmailHash = (email: string) => hmac(`member-invite-email:${email.trim().toLowerCase()}`);
export const inviteToken = (id: string) => `${id}.${hmac(`member-invite:${id}`)}`;

/** The invitation a link belongs to, or null when the link is not one of ours. */
export function inviteIdFrom(token: string): string | null {
  const m = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(token);
  return m && safeEqualHex(m[2]!, hmac(`member-invite:${m[1]}`)) ? m[1]! : null;
}

/** The open invitation to this organization sent to this person's verified email. Locked for the transaction. */
export async function invitedTo(tx: Kysely<DB>, churchId: string, personId: string) {
  // Read apart: the tenant role may not see whether an email is verified.
  const email = await verifiedEmail(personId);
  if (!email) return undefined;
  return tx
    .selectFrom("member_invite")
    .select(["id", "department", "created_by"])
    .where("church_id", "=", churchId)
    .where("email_hash", "=", inviteEmailHash(email))
    .where("status", "=", "pending")
    .where("expires_at", ">", new Date())
    .forUpdate()
    .executeTakeFirst();
}

export async function verifiedEmail(personId: string): Promise<string | null> {
  const p = await ownerDb.selectFrom("person").select(["email", "email_verified_at"]).where("id", "=", personId).executeTakeFirst();
  return p?.email_verified_at ? p.email : null;
}

/** Answered or cancelled: the name and address go. */
export async function closeInvite(tx: Kysely<DB>, id: string, status: "accepted" | "declined" | "cancelled"): Promise<void> {
  await tx.updateTable("member_invite").set({ status, email: null, full_name: null, department: null }).where("id", "=", id).execute();
}
