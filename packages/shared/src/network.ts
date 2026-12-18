// Network: several organizations under one owner, sharing one pool of leader
// seats (V3 prototype, Release 36). The owner sees counts only, never anyone's
// journals, prayer requests, assessment answers or messages.
import { z } from "zod";

/** A Network is sold for at least this many organizations and leaders. */
export const NETWORK_MIN_ORGS = 5;
export const NETWORK_MIN_LEADERS = 100;
/** An invitation link works for this many days. */
export const NETWORK_INVITE_DAYS = 30;

export const NetworkInviteSchema = z.object({
  orgName: z.string().trim().min(2, "Enter the organization's name").max(120),
  email: z.string().trim().toLowerCase().email("Enter the administrator's email").max(200),
  /** Seats to give it when it joins. Empty: as many as it has leaders. */
  seats: z.number().int().positive().max(100_000).optional().nullable(),
});

export const NetworkSeatsSchema = z.object({ seats: z.number().int().min(1).max(100_000) });
export const NetworkTokenSchema = z.object({ token: z.string().trim().min(20).max(100) });
export const NetworkLeaveSchema = z.object({ note: z.string().trim().max(500).optional().or(z.literal("")) });

export interface NetworkOrgDto {
  churchId: string;
  name: string;
  city: string;
  isOwner: boolean;
  /** Seats assigned to it; null while the pool has no limit. */
  seats: number | null;
  leadersInUse: number;
  /** Approved members of the organization. */
  members: number;
  joinedAt: string;
  leaveRequest: { at: string; note: string | null; by: string | null } | null;
}

export interface NetworkInviteDto {
  id: string;
  orgName: string;
  email: string;
  seats: number | null;
  createdAt: string;
  expiresAt: string;
}

export interface NetworkOwnerDto {
  role: "owner";
  name: string;
  /** The seat pool; null means no limit. */
  pool: number | null;
  assigned: number;
  /** Seats not yet given to an organization; null when there is no limit. */
  unassigned: number | null;
  leadersInUse: number;
  members: number;
  /** Fewer than NETWORK_MIN_ORGS organizations. */
  belowMinimum: boolean;
  organizations: NetworkOrgDto[];
  invites: NetworkInviteDto[];
  log: { id: string; text: string; by: string | null; at: string }[];
}

export interface NetworkBranchDto {
  role: "branch";
  networkName: string;
  /** Seats from the network; null when the network has no limit. */
  seats: number | null;
  leadersInUse: number;
  joinedAt: string;
  leaveRequest: { at: string; note: string | null } | null;
}

export type NetworkDto = NetworkOwnerDto | NetworkBranchDto | { role: "none" };

/** What an invitation link shows before it is accepted. */
export interface NetworkInviteLookupDto {
  networkName: string;
  orgName: string;
  seats: number | null;
  status: "pending" | "accepted" | "cancelled" | "expired";
}

/** The owner's answer when inviting: the link, to share if the email does not arrive. */
export interface NetworkInviteCreatedDto {
  invite: NetworkInviteDto;
  link: string;
  emailed: boolean;
}
