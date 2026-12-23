// The organization's activity log: which recorded actions its administrators
// see, and in what words. Anything not listed here is never shown to them:
// assessments, plans, meetings between two people and DaveUp's own sales notes
// are recorded too, and stay private.
import { z } from "zod";

export const LOG_GROUPS = ["people", "discipleship", "spaces", "learning", "money", "settings"] as const;
export type LogGroup = (typeof LOG_GROUPS)[number];
export const LOG_GROUP_NAME: Record<LogGroup, string> = { people: "People", discipleship: "Discipleship", spaces: "Spaces", learning: "Learning and events", money: "Money", settings: "Settings" };

const ACTIONS: Record<LogGroup, Record<string, string>> = {
  people: {
    "membership.requested": "Asked to join",
    "membership.approved": "Approved a member",
    "membership.rejected": "Declined a request to join",
    "membership.removed": "Removed a member",
    "membership.accepted_invite": "Accepted an invitation and joined",
    "member.made_admin": "Made someone an administrator",
    "member.admin_removed": "Removed someone as administrator",
    "member.department_changed": "Changed a member's department",
    "invite.sent": "Invited people from a list",
    "invite.resent": "Sent an invitation again",
    "invite.cancelled": "Cancelled an invitation",
    "report.handled": "Marked a report as handled",
    "report.reopened": "Reopened a report",
  },
  discipleship: {
    "discipler_status.requested": "Asked to be a discipler",
    "discipler_status.approved": "Approved a discipler",
    "discipler_status.rejected": "Declined a discipler request",
    "discipler_status.suspended": "Suspended a discipler",
    "discipler_status.revoked": "Ended someone's discipler status",
    "discipler_status.reinstated": "Reinstated a discipler",
    "relationship.requested": "Asked for a discipler",
    "relationship.invited": "Invited someone to be discipled",
    "relationship.suggested": "Suggested a discipler",
    "relationship.suggestion_withdrawn": "Withdrew a suggestion",
    "relationship.suggestion_accepted": "Accepted a suggested discipleship",
    "relationship.accepted": "Accepted a discipleship",
    "relationship.activated": "Discipleship started",
    "relationship.declined": "Declined a discipleship",
    "relationship.withdrawn": "Withdrew a discipleship request",
    "relationship.ended": "Ended a discipleship",
    "relationship.ended_with_concern": "Ended a discipleship and raised a concern",
  },
  spaces: {
    "cell.created": "Created a cell",
    "cell.archived": "Archived a cell",
    "cell.unarchived": "Reopened a cell",
    "cell.members_added": "Added people to a cell",
    "cell.member_removed": "Removed someone from a cell",
    "cell.left": "Left a cell",
    "department.created": "Created a department space",
    "channel.deleted": "Deleted a channel",
  },
  learning: {
    "course.submitted": "Asked for a course to be published",
    "course.publish": "Published a course",
    "course.unpublish": "Unpublished a course",
    "course.return": "Sent a course back for changes",
    "course.close": "Closed a course to new people",
    "course.reopen": "Reopened a course to new people",
    "course.archive": "Archived a course",
    "course.restore": "Restored a course",
    "course.removed": "Deleted a course",
    "course.price_changed": "Changed a course's price",
    "course.completions": "Marked people as completed",
    "course.completions_undone": "Undid completions",
    "instructor.added": "Made someone an instructor",
    "instructor.removed": "Removed someone as instructor",
    "certificate.revoked": "Revoked a certificate",
    "certificate.reissued": "Reissued a certificate",
    "resource.added": "Added to the Library",
    "resource.removed": "Removed from the Library",
    "resource.price_changed": "Changed a Library price",
    "resource.on_sale": "Put a Library item on sale",
    "resource.off_sale": "Took a Library item off sale",
    "event.created": "Created an event",
    "event.deleted": "Deleted an event",
    "event.attendance": "Changed event attendance",
  },
  money: {
    "billing.paid": "Paid for the plan",
    "billing.change_scheduled": "Scheduled a plan change",
    "billing.cancelled": "Cancelled the plan",
    "billing.resumed": "Kept the plan after cancelling",
    "billing.grace": "Plan payment due",
    "billing.ended": "Paid plan ended",
    "billing.contact_changed": "Changed the billing email",
    "billing.coupon_saved": "Saved a coupon",
    "billing.coupon_cleared": "Removed a coupon",
    "billing.card_removed": "Removed the payment card",
    "access.paid": "Paid the organization",
    "access.refunded": "Marked a payment as refunded",
    "access.waived": "Waived a member's fee",
    "access.payout_changed": "Changed the payout account",
    "access.settings_changed": "Changed the fee to join",
    "staff.church_plan": "Changed the plan",
  },
  settings: {
    "church.registered": "Registered the organization",
    "church.renamed": "Renamed the organization",
    "staff.church_renamed": "Renamed the organization",
    "church.profile_updated": "Updated the organization profile",
    "church.code_changed": "Changed the organization code",
    "church.listed": "Showed the organization in search",
    "church.unlisted": "Hid the organization from search",
    "church.two_factor_required": "Required two-factor sign-in for administrators",
    "church.two_factor_optional": "Stopped requiring two-factor sign-in",
    "department.added": "Added a department",
    "department.removed": "Removed a department",
    "church.structure_added": "Added departments and cells from a list",
    "staff.church_verified": "Verified the organization",
    "staff.church_unverified": "Marked the organization unverified",
    "staff.church_suspended": "Suspended the organization",
    "network.joined": "Joined a network",
    "network.invited": "Invited an organization to the network",
    "network.leave_approved": "Left the network",
    "network.removed": "Removed from the network",
    "network.seats": "Changed network seats",
  },
};

export const LOG_LABEL: Record<string, string> = Object.assign({}, ...Object.values(ACTIONS));
export const logActions = (group?: LogGroup): string[] => Object.keys(group ? ACTIONS[group] : LOG_LABEL);

export const OrgLogQuerySchema = z.object({
  group: z.enum(LOG_GROUPS).optional(),
  /** The last entry already shown. */
  before: z.string().regex(/^\d{1,18}$/).optional(),
});

export interface OrgLogEntryDto {
  id: string;
  at: string;
  action: string;
  /** Who did it: a member's name, "DaveUp staff", or "DaveUp" for things that happen by themselves. */
  who: string;
  /** Whom or what it was about. */
  about: string | null;
  detail: string | null;
}

export interface OrgLogDto {
  entries: OrgLogEntryDto[];
  more: boolean;
}
