// DaveUp staff roles and permissions (V3 prototype, Release 7 and Release 39).
// A staff member has one role; a role is a set of permissions. Super Admin
// has them all. No permission ever opens journals, prayer requests,
// assessment answers or chats: those are not something staff can be given.
import { z } from "zod";

export const STAFF_PERMISSIONS = ["tickets", "acct", "plans", "billing", "safety", "verify", "mod", "ideas", "learn", "draft", "approve", "ads", "music", "tech", "stats", "roles"] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

/** What each permission lets staff do, in plain words. `built: false` marks parts of the console not built yet. */
export const STAFF_PERMISSION_INFO: Record<StaffPermission, { label: string; does: string; built: boolean }> = {
  tickets: { label: "Support inbox", does: "Read and answer support messages", built: true },
  acct: { label: "Accounts", does: "Look up organizations and people, and rename organizations", built: true },
  plans: { label: "Plans", does: "Set an organization's plan and seats, and work sales leads", built: true },
  billing: { label: "Billing", does: "Coupons, payments and sales leads", built: true },
  safety: { label: "Safety", does: "Suspend and reinstate organizations", built: true },
  verify: { label: "Verification", does: "Verify new organizations", built: true },
  mod: { label: "Moderation", does: "Reports about people and content", built: true },
  ideas: { label: "Ideas and What's new", does: "Set the status of Community ideas and post What's new", built: true },
  learn: { label: "Training and library", does: "DaveUp courses and resources", built: true },
  draft: { label: "Draft announcements", does: "Write announcements to users", built: true },
  approve: { label: "Approve announcements", does: "Approve announcements someone else wrote", built: true },
  ads: { label: "Sponsored items", does: "Sponsored items and their approval", built: false },
  music: { label: "Music", does: "Playlists and tracks", built: false },
  tech: { label: "Technical", does: "Technical tools", built: false },
  stats: { label: "Insights", does: "Overview figures, reports, site visits and marketing channels", built: true },
  roles: { label: "Staff and roles", does: "Give staff roles, make custom roles, and see every staff action", built: true },
};

/** The role every permission belongs to. Kept in step with migration 0034. */
export const SUPER_ADMIN_ROLE = "super_admin";
/** DaveUp keeps at least this many Super Admins once it has them. */
export const MIN_SUPER_ADMINS = 2;

export const StaffRoleSchema = z.object({
  name: z.string().trim().min(2, "Give the role a name").max(60),
  description: z.string().trim().max(200).optional().or(z.literal("")),
  permissions: z.array(z.enum(STAFF_PERMISSIONS)).min(1, "Choose at least one permission").max(STAFF_PERMISSIONS.length),
});

/** Give a person a staff role, or take staff access away (null). */
export const StaffAssignSchema = z.object({ roleId: z.string().uuid().nullable() });

export interface StaffRoleDto {
  id: string;
  /** Built-in roles have a key (e.g. super_admin) and cannot be changed. */
  key: string | null;
  name: string;
  description: string | null;
  permissions: StaffPermission[];
  builtIn: boolean;
  /** How many people have it. */
  people: number;
}

/** The signed-in person's staff access, on /me. */
export interface StaffAccessDto {
  roleId: string | null;
  roleName: string;
  permissions: StaffPermission[];
  superAdmin: boolean;
}

/** True when `access` has any of `need` (or is staff at all, with no `need`). */
export function staffCan(access: { permissions: readonly string[] } | null | undefined, ...need: StaffPermission[]): boolean {
  if (!access) return false;
  return need.length === 0 || need.some((p) => access.permissions.includes(p));
}
