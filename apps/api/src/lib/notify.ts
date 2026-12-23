// Email notifications (PRD 12.3: meaningful, not noisy).
//
// Routes queue a notification in the same transaction as the event, so it is
// never lost and never sent for a change that rolled back. A background sender
// delivers the queue through Brevo with retries. The queue stores names and
// links only: never scores, answers, reflections or meeting notes.
import { sql, type Kysely } from "kysely";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import type { BriefCounts } from "@daveup/shared";
import { publish } from "./realtime";
import { queuePush } from "./push";
import { getEmailSender, renderEmail, type EmailContent } from "./email";

type Data = {
  "member.approved": { churchName: string };
  "admin.member_waiting": { name: string };
  "admin.discipler_request": { name: string };
  "discipler.approved": Record<string, never>;
  "discipler.declined": Record<string, never>;
  "relationship.requested": { otherName: string; relationshipId: string };
  "relationship.invited": { otherName: string; relationshipId: string };
  "relationship.suggested": { otherName: string; relationshipId: string; role: "disciple" | "discipler" };
  "relationship.accepted": { otherName: string; relationshipId: string };
  "relationship.active": { otherName: string; relationshipId: string };
  "relationship.ended": { otherName: string };
  "plan.to_confirm": { otherName: string; relationshipId: string };
  "plan.active": { otherName: string; relationshipId: string };
  "meeting.scheduled": { otherName: string; relationshipId: string; at: string; place: string | null };
  "check.open": { otherName: string; relationshipId: string; full: boolean; dueOn: string };
  /** To someone who has not finished a check 3 or 7 days after it was due. */
  "check.reminder": { otherName: string; relationshipId: string; full: boolean; dueOn: string; daysLate: number; otherDone: boolean };
  /** To the other person when a check is still not finished at the end of the grace period. */
  "check.pending": { name: string; relationshipId: string; full: boolean; dueOn: string; youDone: boolean };
  "course.decision": { courseId: string; courseTitle: string; outcome: "enrolled" | "waiting" | "declined" };
  "course.assignment": { courseId: string; courseTitle: string; lessonTitle: string; accepted: boolean };
  "course.completed": { courseId: string; courseTitle: string; certificateCode: string | null };
  "course.learner_left": { courseId: string; courseTitle: string; name: string };
  "course.reviewed": { courseId: string; courseTitle: string; approved: boolean };
  "admin.course_waiting": { courseId: string; courseTitle: string; name: string };
  "certificate.revoked": { courseTitle: string; issuer: string };
  "together.shared": { byName: string; title: string; what: "entry" | "project" | "board" | "note"; level: "view" | "comment" | "edit"; note: string | null; path: string };
  "together.mention": { byName: string; title: string; path: string };
  "together.comment": { byName: string; title: string; path: string };
  "together.task": { byName: string; taskTitle: string; itemTitle: string; path: string };
  "together.task_answer": { byName: string; taskTitle: string; accepted: boolean; path: string };
  "together.edit_request": { byName: string; title: string; path: string };
  "together.edit_answer": { title: string; approved: boolean; path: string };
  "event.invited": { eventId: string; eventName: string; byName: string };
  "event.request": { eventId: string; eventName: string; personId: string; name: string };
  "event.decision": { eventId: string; eventName: string; approved: boolean };
  "event.material": { eventId: string; eventName: string; title: string };
  "event.upload": { eventId: string; eventName: string; name: string };
  "event.mistake": { eventId: string; sessionId: string; sessionTitle: string; name: string };
  "space.mention": { byName: string; where: string | null; conversationId: string; messageId: string | null };
  "space.thread": { byName: string; where: string; conversationId: string; messageId: string };
  "space.request": { byName: string; spaceName: string; conversationId: string; personId: string };
  "space.decision": { spaceName: string; approved: boolean; conversationId: string };
  "space.meeting": { byName: string; title: string; spaceName: string; meetingId: string; at: string; repeat?: string };
  "space.meeting_soon": { title: string; spaceName: string; meetingId: string; at: string; minutes: number };
  "space.meeting_nudge": { byName: string; title: string; meetingId: string };
  "space.question": { byName: string; spaceName: string; conversationId: string };
  "space.unsent": { label: string };
  "space.birthday": { name: string; birthday: boolean; personId: string; on: string };
  "growth.done": { name: string; title: string; personId: string };
  "growth.idea": { name: string; title: string; personId: string };
  "growth.answer": { name: string; title: string; approved: boolean };
  "growth.task": { name: string; title: string };
  "growth.update": { name: string; body: string };
  "growth.remind": { name: string };
  "staff.report": { reason: string };
  "staff.backup_late": { at: string | null; error: string | null };
  "admin.report": { reason: string };
  "cell.added": { cellName: string; conversationId: string; addedBy: string; what?: string };
  "church.verified": { churchName: string };
  "church.storage": { churchName: string; used: string; limit: string };
  "church.suspended": { churchName: string };
  "church.reinstated": { churchName: string };
  "billing.paid": { churchName: string; planName: string; amount: string; interval: "month" | "year"; periodEnd: string; reference: string; renewal: boolean };
  /** To the person who paid to join. */
  "billing.access_receipt": { churchName: string; amount: string; reference: string };
  "billing.access_declined": { churchName: string; amount: string };
  "billing.access_refunded": { churchName: string; amount: string; note: string; item?: string };
  /** To the person who bought a course or Library item. */
  "billing.item_receipt": { churchName: string; amount: string; reference: string; item: string; href: string; until: string | null; waiting: boolean };
  /** To the organization's administrators. */
  "member.access_paid": { name: string; amount: string; again: boolean; waiting: boolean };
  "member.item_sold": { name: string; amount: string; item: string; waiting: boolean; again: boolean };
  "billing.payout_changed": { churchName: string; byName: string; bankName: string; accountName: string; last4: string; first: boolean };
  "billing.renew_soon": { churchName: string; planName: string; periodEnd: string };
  "billing.renew_due": { churchName: string; planName: string; graceUntil: string };
  "billing.failed": { churchName: string; planName: string; graceUntil: string };
  "billing.ended": { churchName: string; planName: string; reason: "grace" | "canceling" | "granted" };
  /** To the person whose account it is. */
  "account.delete_requested": { dueAt: string };
  "account.delete_soon": { dueAt: string };
  "account.delete_postponed": { dueAt: string };
  "account.kept": Record<string, never>;
  "account.two_factor_on": Record<string, never>;
  "account.two_factor_off": { byStaff: boolean };
  "account.two_factor_needed": { churchName: string };
  "account.recovery_used": { left: number };
  /** Someone got past the first step and is guessing codes. */
  "account.two_factor_guessed": Record<string, never>;
  "support.replied": Record<string, never>;
  "staff.support_message": { fromName: string; personId: string };
  /** To the network owner's administrators. */
  "network.joined": { orgName: string; networkName: string };
  "network.leave_request": { orgName: string; networkName: string; note: string | null };
  /** To the branch's administrators. */
  "network.left": { orgName: string; networkName: string; how: "approved" | "removed" };
  "network.leave_kept": { orgName: string; networkName: string };
  /** Monday morning, to each leader. Counts only: it also shows on lock screens. */
  "leader.brief": { churchName: string } & BriefCounts;
  "community.answer": { title: string; questionId: string; staff: boolean };
  "community.idea_status": { title: string; status: string; ideaId: string; note: string | null; yours: boolean };
  "community.warned": { what: string };
  "staff.plan_enquiry": {
    planName: string;
    churchName: string;
    city: string;
    currentPlan: string;
    fromName: string;
    email: string | null;
    phone: string | null;
    message: string;
    usage: string;
    churchId: string;
  };
};
export type NotificationKind = keyof Data;

/** Queue one notification per recipient. Call inside the transaction that made the change. */
export async function notify<K extends NotificationKind>(db: Kysely<DB>, churchId: string | null, personIds: string[], kind: K, data: Data[K]): Promise<void> {
  const ids = [...new Set(personIds)];
  if (ids.length === 0) return;
  await db
    .insertInto("notification")
    .values(ids.map((person_id) => ({ person_id, church_id: churchId, kind, data: JSON.stringify(data) })))
    .execute();
  // Open apps update their bell at once.
  if (churchId) for (let i = 0; i < ids.length; i += 150) await publish(db, { churchId, to: ids.slice(i, i + 150), event: { type: "activity" } });
  // Phones with notifications on show it too (the same words as Activity).
  const c = contentFor(kind, data as Record<string, unknown>, null);
  if (c) {
    const text = c.lines.find((l, i) => i > 0 || !/^Hi\b/.test(l)) ?? c.subject;
    // About a conversation (a mention, a reply in a thread): replaces that conversation's message notification.
    const conv = (data as { conversationId?: unknown }).conversationId;
    const tag = typeof conv === "string" ? conv.replace(/-/g, "") : kind;
    await queuePush(db, ids, { title: c.title, body: text, url: c.cta?.path ?? "/activity", tag, kind });
  }
}

/** Approved administrators of the church in the current tenant transaction. */
export async function churchAdminIds(db: Kysely<DB>): Promise<string[]> {
  const rows = await db.selectFrom("membership").select("person_id").where("status", "=", "approved").where("is_admin", "=", true).execute();
  return rows.map((r) => r.person_id);
}

const first = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] || "there";

function when(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { timeZone: config.timeZone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
}
function date(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { timeZone: config.timeZone, day: "numeric", month: "long", year: "numeric" });
}
function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: config.timeZone, hour: "numeric", minute: "2-digit" });
}
function day(isoDate: string) {
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: config.timeZone, day: "numeric", month: "long" });
}

/** Email wording for each notification. Short, specific, one action. */
export function contentFor(kind: string, d: Record<string, any>, recipientName: string | null): EmailContent | null {
  const hi = `Hi ${first(recipientName)},`;
  const rel = (label: string) => ({ label, path: `/relationships/${d.relationshipId}` });
  switch (kind as NotificationKind) {
    case "member.approved":
      return { subject: `You're in: ${d.churchName}`, title: `Welcome to ${d.churchName}`, lines: [hi, "Your organization has approved you on DaveUp. You can now choose a discipler and take the 12-area assessment."], cta: { label: "Open DaveUp", path: "/home" } };
    case "admin.member_waiting":
      return { subject: `${d.name} asked to join`, title: "A new member is waiting", lines: [hi, `${d.name} asked to join your organization on DaveUp.`], cta: { label: "Review approvals", path: "/admin/approvals" } };
    case "admin.discipler_request":
      return { subject: `${d.name} asked to become a discipler`, title: "A discipler request is waiting", lines: [hi, `${d.name} asked for discipler status.`], cta: { label: "Review approvals", path: "/admin/approvals" } };
    case "discipler.approved":
      return { subject: "You are now a discipler", title: "Your discipler status is approved", lines: [hi, "Your organization approved you as a discipler. Members can now choose you, and you can invite up to 12 people."], cta: { label: "Open My disciples", path: "/home" } };
    case "discipler.declined":
      return { subject: "About your discipler request", title: "Your discipler request was not approved", lines: [hi, "Your organization did not approve your discipler request this time. Speak with your organization administrator if you have questions."] };
    case "relationship.requested":
      return { subject: `${d.otherName} would like you to disciple them`, title: "A new discipleship request", lines: [hi, `${d.otherName} asked you to be their discipler. Take time to pray about it before you reply.`], cta: rel("Reply to the request") };
    case "relationship.invited":
      return { subject: `${d.otherName} invited you to be discipled`, title: "You have an invitation", lines: [hi, `${d.otherName} invited you to be their disciple. Nothing starts unless you accept.`], cta: rel("See the invitation") };
    case "relationship.suggested":
      return {
        subject: "Your organization suggested a discipleship pairing",
        title: d.role === "disciple" ? `Your organization suggested ${d.otherName} as your discipler` : `Your organization suggested you disciple ${d.otherName}`,
        lines: [hi, "It only goes ahead if you both accept."],
        cta: rel("Reply to the suggestion"),
      };
    case "relationship.accepted":
      return { subject: `${d.otherName} accepted`, title: `${d.otherName} accepted`, lines: [hi, "Next, you each complete the baseline assessment on your own. You see the results together once you have both finished."], cta: rel("Open DaveUp") };
    case "relationship.active":
      return { subject: "Your results are ready", title: "Your results are ready", lines: [hi, `You and ${d.otherName} have both finished the baseline. You can now see where your views differ and agree a growth plan.`], cta: rel("See your results") };
    case "relationship.ended":
      return { subject: "A discipleship relationship has ended", title: "A relationship has ended", lines: [hi, `Your discipleship relationship with ${d.otherName} has ended. Its history is kept under your organization's policy.`], cta: { label: "Open DaveUp", path: "/home" } };
    case "plan.to_confirm":
      return { subject: `${d.otherName} proposed a growth plan`, title: "A growth plan is waiting for you", lines: [hi, `${d.otherName} proposed a growth plan. It starts once you confirm it.`], cta: { label: "Review the plan", path: `/relationships/${d.relationshipId}#plan` } };
    case "plan.active":
      return { subject: "Your growth plan has started", title: "Your growth plan has started", lines: [hi, `You and ${d.otherName} have both confirmed the plan. This week's practice is ready.`], cta: { label: "See this week", path: `/relationships/${d.relationshipId}#plan` } };
    case "meeting.scheduled":
      return {
        subject: `Meeting with ${d.otherName}: ${when(d.at)}`,
        title: "A meeting is scheduled",
        lines: [hi, `${d.otherName} scheduled a meeting for ${when(d.at)}${d.place ? ` at ${d.place}` : ""}.`],
        cta: { label: "See meetings", path: `/relationships/${d.relationshipId}#meetings` },
      };
    case "check.open":
      return {
        subject: d.full ? "Your full assessment is open" : "Your monthly check is open",
        title: d.full ? "Time for the full assessment" : "Time for your monthly check",
        lines: [hi, `${d.full ? "All 60 questions, as at the baseline." : "Twelve questions, one from each area, about 4 minutes."} It is due ${day(d.dueOn)}. You and ${d.otherName} answer separately and see the change together.`],
        cta: rel("Start"),
      };
    case "check.reminder": {
      const what = d.full ? "full assessment" : "monthly check";
      return {
        subject: `Your ${what} is waiting`,
        title: `Your ${what} is waiting`,
        lines: [
          hi,
          `Your ${what} was due ${day(d.dueOn)}. ${d.otherDone ? `${d.otherName} has finished, and you will see the change together once you have too.` : `Neither you nor ${d.otherName} has finished it yet.`}`,
          d.full ? "Your answers are saved as you go, so you can do it in parts." : "It is twelve questions, about 4 minutes. Nothing is locked while it waits.",
        ],
        cta: rel("Continue"),
      };
    }
    case "check.pending": {
      const what = d.full ? "full assessment" : "monthly check";
      return {
        subject: `${d.name} has not finished the ${what}`,
        title: `${first(d.name)} has not finished yet`,
        lines: [
          hi,
          `The ${what} due ${day(d.dueOn)} is still open for ${d.name}. ${d.youDone ? "Your answers are in and stay private until you both have finished." : "You have not finished yours yet either."}`,
          "Nothing is locked or lost. A short word to see how they are may help.",
        ],
        cta: rel(d.youDone ? "Open the relationship" : "Continue mine"),
      };
    }
    case "course.decision": {
      const cta = { label: "Open the course", path: `/resources/academy/${d.courseId}` };
      if (d.outcome === "declined") return { subject: `About your request: ${d.courseTitle}`, title: "Your request was not approved", lines: [hi, `Your request to join ${d.courseTitle} was not approved this time. Speak with your instructor if you have questions.`] };
      if (d.outcome === "waiting") return { subject: `You are on the waiting list: ${d.courseTitle}`, title: "You are on the waiting list", lines: [hi, `${d.courseTitle} is full for now. You get a place as soon as one opens.`], cta };
      return { subject: `You have a place: ${d.courseTitle}`, title: "You are enrolled", lines: [hi, `You now have a place in ${d.courseTitle}.`], cta };
    }
    case "course.assignment":
      return {
        subject: d.accepted ? `Accepted: ${d.lessonTitle}` : `Changes requested: ${d.lessonTitle}`,
        title: d.accepted ? "Your assignment was accepted" : "Your instructor asked for changes",
        lines: [hi, d.accepted ? `Your instructor accepted ${d.lessonTitle} in ${d.courseTitle}.` : `Your instructor left a comment on ${d.lessonTitle} in ${d.courseTitle}. Open it to read the comment and send it again.`],
        cta: { label: "Open the course", path: `/resources/academy/${d.courseId}` },
      };
    case "course.completed":
      return {
        subject: `Completed: ${d.courseTitle}`,
        title: "You finished the course",
        lines: [hi, `Well done. You have completed ${d.courseTitle}.${d.certificateCode ? " Your certificate is ready." : ""}`],
        cta: d.certificateCode ? { label: "See your certificate", path: `/resources/certificates/${d.certificateCode}` } : { label: "Open the course", path: `/resources/academy/${d.courseId}` },
      };
    case "course.learner_left":
      return { subject: `${d.name} left ${d.courseTitle}`, title: "A learner has left", lines: [hi, `${d.name} has left ${d.courseTitle}. Their place is free again.`], cta: { label: "See learners", path: `/resources/teach/${d.courseId}/learners` } };
    case "course.reviewed":
      return {
        subject: d.approved ? `Published: ${d.courseTitle}` : `Changes needed: ${d.courseTitle}`,
        title: d.approved ? "Your course is live" : "Your course was returned",
        lines: [hi, d.approved ? `An administrator approved ${d.courseTitle}. Learners can now find it.` : `An administrator left a comment on ${d.courseTitle}. Make the changes and send it again.`],
        cta: { label: "Open the course", path: `/resources/teach/${d.courseId}` },
      };
    case "admin.course_waiting":
      return { subject: `Course to approve: ${d.courseTitle}`, title: "A course is waiting for approval", lines: [hi, `${d.name} sent ${d.courseTitle} for approval. Learners cannot see it until you approve it.`], cta: { label: "Review the course", path: `/resources/teach/${d.courseId}/approve` } };
    case "certificate.revoked":
      return { subject: `A certificate was withdrawn: ${d.courseTitle}`, title: "A certificate is no longer valid", lines: [hi, `${d.issuer} has withdrawn your certificate for ${d.courseTitle}. Speak with them if you have questions.`] };
    case "space.mention":
      return { subject: `${d.byName} mentioned you`, title: "You were mentioned", lines: [hi, `${d.byName} mentioned you${d.where ? ` in ${d.where}` : ""}.`], cta: { label: "Open it", path: `/messages/${d.conversationId}${d.messageId ? `/thread/${d.messageId}` : ""}` } };
    case "space.thread":
      return { subject: `${d.byName} replied in a thread`, title: "A new reply", lines: [hi, `${d.byName} replied to your thread in ${d.where}.`], cta: { label: "Open the thread", path: `/messages/${d.conversationId}/thread/${d.messageId}` } };
    case "space.request":
      return { subject: `${d.byName} asked to join ${d.spaceName}`, title: "Someone asked to join", lines: [hi, `${d.byName} asked to join ${d.spaceName}.`], cta: { label: "Answer the request", path: `/messages/spaces/${d.conversationId}/requests` } };
    case "space.decision":
      return d.approved
        ? { subject: `You are in: ${d.spaceName}`, title: `Welcome to ${d.spaceName}`, lines: [hi, `Your request to join ${d.spaceName} was approved.`], cta: { label: "Open it", path: `/messages/${d.conversationId}` } }
        : { subject: `About your request: ${d.spaceName}`, title: "Your request was not approved", lines: [hi, `Your request to join ${d.spaceName} was not approved this time.`] };
    case "space.meeting":
      return { subject: `${d.title}: ${when(d.at)}`, title: "A meeting is scheduled", lines: [hi, `${d.byName} scheduled ${d.title} with ${d.spaceName} for ${when(d.at)}.${d.repeat ? ` It repeats ${d.repeat}.` : ""}`], cta: { label: "See the meeting", path: `/messages/meetings/${d.meetingId}` } };
    case "space.meeting_soon":
      return { subject: d.minutes === 0 ? `${d.title} is starting` : `${d.title} starts soon`, title: d.minutes === 0 ? "A meeting is starting" : d.minutes === 1440 ? "A meeting is coming up" : "A meeting starts soon", lines: [hi, d.minutes === 0 ? `${d.title} with ${d.spaceName} is starting now.` : d.at ? `${d.title} with ${d.spaceName} ${d.minutes === 1440 ? `is on ${when(d.at)}` : `starts at ${clock(d.at)}`}.` : `${d.title} with ${d.spaceName} starts soon.`], cta: { label: "See the meeting", path: `/messages/meetings/${d.meetingId}` } };
    case "space.meeting_nudge":
      return { subject: `Are you coming? ${d.title}`, title: "Are you coming?", lines: [hi, `${d.byName} would like to know if you are coming to ${d.title}.`], cta: { label: "Answer", path: `/messages/meetings/${d.meetingId}` } };
    case "space.question":
      return { subject: `${d.byName} asked how you are`, title: "A check-in is waiting for you", lines: [hi, `${d.byName} asked everyone in ${d.spaceName} a question. Only the leaders see your answer.`], cta: { label: "Answer privately", path: `/messages/${d.conversationId}` } };
    case "space.unsent":
      return { subject: `A scheduled message was not sent`, title: "A scheduled message was not sent", lines: [hi, `Your message to ${d.label} could not be sent. Open Drafts and scheduled to see why.`], cta: { label: "Open it", path: "/messages/drafts?tab=scheduled" } };
    case "space.birthday":
      return { subject: `${d.name}: ${d.birthday ? "birthday" : "wedding anniversary"} today`, title: d.birthday ? "A birthday today" : "An anniversary today", lines: [hi, `It is ${d.name}'s ${d.birthday ? "birthday" : "wedding anniversary"} today.`], cta: { label: "Send a greeting", path: "/celebrations" } };
    case "growth.done":
      return { subject: `${d.name} checked in`, title: `${d.name} checked in`, lines: [hi, `${d.name} completed: ${d.title}.`], cta: { label: "See their growth plan", path: `/growth/${d.personId}` } };
    case "growth.idea":
      return { subject: `${d.name} added an item for you to approve`, title: "A growth item to approve", lines: [hi, `${d.name} would like to add: ${d.title}.`], cta: { label: "Review it", path: `/growth/${d.personId}` } };
    case "growth.answer":
      return { subject: `About your growth item: ${d.title}`, title: d.approved ? "Your growth item was approved" : "Your discipler asked for changes", lines: [hi, d.approved ? `${d.name} approved: ${d.title}.` : `${d.name} asked you to change: ${d.title}.`], cta: { label: "Open my growth plan", path: "/growth" } };
    case "growth.task":
      return { subject: `${d.name} added to your growth plan`, title: "A new daily task", lines: [hi, `${d.name} added: ${d.title}.`], cta: { label: "Open my growth plan", path: "/growth" } };
    case "growth.update":
      return { subject: `An update from ${d.name}`, title: `An update from ${d.name}`, lines: [hi, d.body.length > 300 ? `${d.body.slice(0, 300)}…` : d.body], cta: { label: "Open my growth plan", path: "/growth" } };
    case "growth.remind":
      return { subject: "Your assessment is waiting", title: "Your assessment is waiting", lines: [hi, `${d.name} is looking forward to starting with you. Your 12 short rounds are saved where you left them.`], cta: { label: "Continue my assessment", path: "/assessments" } };
    case "cell.added":
      return {
        subject: `You were added to ${d.cellName}`,
        title: `Welcome to ${d.cellName}`,
        lines: [hi, `${d.addedBy} added you to the ${d.what ?? "cell"} ${d.cellName} on DaveUp. You can now chat, share files and join its calls.`],
        cta: { label: "Open it", path: `/messages/${d.conversationId}` },
      };
    case "church.storage":
      return {
        subject: `${d.churchName} is almost out of storage`,
        title: "Storage is almost full",
        lines: [hi, `${d.churchName} has used ${d.used} of its ${d.limit} of storage. When it is full, no new files can be shared. Messages still work, and nothing is deleted.`, "You can add storage in packs of 30 GB, or remove large files."],
        cta: { label: "See storage", path: "/admin/storage" },
      };
    case "church.verified":
      return {
        subject: `${d.churchName} is verified on DaveUp`,
        title: "Your organization is verified",
        lines: [hi, `DaveUp has verified ${d.churchName}. Your organization now shows as verified to members who join.`],
        cta: { label: "Open the Organization console", path: "/admin" },
      };
    case "church.suspended":
      return {
        subject: `${d.churchName}'s DaveUp access is paused`,
        title: "Your organization's access is paused",
        lines: [hi, `DaveUp has paused access for ${d.churchName}. Members cannot use the app until access is restored. Please reply to this email or contact DaveUp support to resolve it.`],
      };
    case "church.reinstated":
      return {
        subject: `${d.churchName}'s DaveUp access is restored`,
        title: "Your organization's access is restored",
        lines: [hi, `Access for ${d.churchName} is restored. Members can use DaveUp again.`],
        cta: { label: "Open DaveUp", path: "/admin" },
      };
    case "billing.access_receipt":
      return {
        subject: `Receipt: ${d.amount} to ${d.churchName}`,
        title: "Payment received",
        lines: [hi, `You paid ${d.amount} to join ${d.churchName}. Payment reference: ${d.reference}.`, "An administrator now reviews your request. If you have a question or need a refund, contact the organization: the money went to its own account."],
        cta: { label: "See your receipts", path: "/purchases" },
      };
    case "billing.access_declined":
      return {
        subject: `About your request to join ${d.churchName}`,
        title: "Your request was not approved",
        lines: [hi, `${d.churchName} did not approve your request to join. You had paid ${d.amount}, which went to the organization's own account. Contact the organization about a refund.`],
        cta: { label: "See your receipts", path: "/purchases" },
      };
    case "billing.access_refunded":
      return {
        subject: `Refund from ${d.churchName}`,
        title: "Your payment was marked as refunded",
        lines: [hi, `${d.churchName} says it has returned your ${d.amount}${d.item ? ` for ${d.item}` : ""}. Its note: "${d.note}"`, "If the money has not reached you, contact the organization."],
        cta: { label: "See your receipts", path: "/purchases" },
      };
    case "billing.item_receipt":
      return {
        subject: `Receipt: ${d.item}`,
        title: "Payment received",
        lines: [
          hi,
          `You paid ${d.amount} to ${d.churchName} for ${d.item}. Payment reference: ${d.reference}.`,
          d.waiting ? "The class filled up while you were paying. You are on its waiting list and get the next place that opens. If you would rather not wait, ask the organization for a refund." : d.until ? `You can open it until ${date(d.until)}.` : "You can open it now, with no end date.",
          "For a question or a refund, contact the organization: the money went to its own account.",
        ],
        cta: { label: "Open it", path: d.href },
      };
    case "member.item_sold":
      return {
        subject: `${d.name} bought ${d.item}`,
        title: `${d.name} bought ${d.item}`,
        lines: [hi, `${d.name} paid ${d.amount} for ${d.item}.`, ...(d.waiting ? ["The class was already full, so they are on its waiting list. Add a place, or refund them."] : []), ...(d.again ? ["They had already paid for it, so you may owe them a refund."] : [])],
        cta: { label: "See payments", path: "/admin/access/payments" },
      };
    case "member.access_paid":
      return {
        subject: `${d.name} paid ${d.amount} to join`,
        title: d.waiting ? "A new member has paid and is waiting" : "A payment to join came in",
        lines: [
          hi,
          `${d.name} paid ${d.amount} to join your organization.`,
          ...(d.again ? ["They had already paid before, so you may owe them a refund."] : []),
          d.waiting ? "Review their request to let them in." : "They are not waiting for approval now. See your payments for details.",
        ],
        cta: d.waiting ? { label: "Review approvals", path: "/admin/approvals" } : { label: "See payments", path: "/admin/access/payments" },
      };
    case "account.delete_requested":
    case "account.delete_soon": {
      const soon = kind === "account.delete_soon";
      return {
        subject: `Your DaveUp account will be deleted on ${date(d.dueAt)}`,
        title: soon ? "Your account will be deleted soon" : "We will delete your account",
        lines: [
          hi,
          `Your account and personal data will be deleted on ${date(d.dueAt)}. Until then it works as usual, and you can download a copy of your data.`,
          soon ? "If you want to stay, keep your account before that day. It cannot be undone after." : "Changed your mind, or was this not you? Keep your account before that day. It cannot be undone after.",
        ],
        cta: { label: "Keep my account", path: "/account/data" },
      };
    }
    case "account.delete_postponed":
      return {
        subject: "Your DaveUp account has not been deleted yet",
        title: "We could not delete your account yet",
        lines: [hi, `Something has to be settled first, such as handing over an organization you are the only administrator of. We will try again on ${date(d.dueAt)}.`],
        cta: { label: "See what is needed", path: "/account/data" },
      };
    case "account.kept":
      return { subject: "Your DaveUp account stays", title: "You kept your account", lines: [hi, "Your account will not be deleted. Nothing was removed."], cta: { label: "Open DaveUp", path: "/home" } };
    case "account.two_factor_on":
      return {
        subject: "Two-factor sign-in is on",
        title: "Two-factor sign-in is on",
        lines: [hi, "From now on, signing in to DaveUp also needs a code from your authenticator app. Your other devices were signed out.", "Was this not you? Write to support@daveup.app at once."],
        cta: { label: "See your settings", path: "/account/two-factor" },
      };
    case "account.two_factor_off":
      return {
        subject: "Two-factor sign-in was turned off",
        title: "Two-factor sign-in was turned off",
        lines: [hi, d.byStaff ? "DaveUp Support turned it off for your account, and signed you out everywhere. Sign in again and set it up on your new phone." : "Signing in no longer needs a code from your authenticator app.", "Was this not you? Write to support@daveup.app at once."],
        cta: { label: "See your settings", path: "/account/two-factor" },
      };
    case "account.two_factor_needed":
      return {
        subject: `${d.churchName} now requires two-factor sign-in`,
        title: "Turn on two-factor sign-in",
        lines: [hi, `${d.churchName} now requires two-factor sign-in for its administrators. Your administrator tools open again once you turn it on. It takes about two minutes and needs an authenticator app on your phone.`],
        cta: { label: "Turn it on", path: "/account/two-factor" },
      };
    case "account.recovery_used":
      return {
        subject: "A recovery code was used on your account",
        title: "A recovery code was used",
        lines: [hi, `One of your recovery codes was just used. You have ${d.left} left.${d.left <= 3 ? " Get new ones before they run out." : ""}`, "Was this not you? Write to support@daveup.app at once."],
        cta: { label: "See your settings", path: "/account/two-factor" },
      };
    case "account.two_factor_guessed":
      return {
        subject: "Someone may be trying to sign in to your account",
        title: "Too many wrong codes",
        lines: [hi, "Someone entered 10 wrong two-factor codes for your account. App codes will not work for up to 15 minutes; a recovery code still does.", "If it was not you, they could not get in, but check that your email account is safe."],
        cta: { label: "See your settings", path: "/account/two-factor" },
      };
    case "billing.payout_changed":
      return {
        subject: `${d.first ? "Payout account added" : "Payout account changed"} for ${d.churchName}`,
        title: d.first ? "A payout account was added" : "Your payout account was changed",
        lines: [
          hi,
          `${d.byName} set the bank account that receives what members pay ${d.churchName}: ${d.accountName}, ${d.bankName}, ending ${d.last4}.`,
          "If you did not expect this, check it now and speak with your other administrators.",
        ],
        cta: { label: "Check the account", path: "/admin/access" },
      };
    case "billing.paid":
      return {
        subject: `Receipt: ${d.amount} for DaveUp ${d.planName}`,
        title: "Payment received",
        lines: [
          hi,
          `Thank you. We received ${d.amount} for ${d.churchName}'s ${d.planName} plan${d.renewal ? " renewal" : ""}, paid ${d.interval === "year" ? "yearly" : "monthly"}.`,
          `It is paid up to ${date(d.periodEnd)}. Payment reference: ${d.reference}.`,
          "Need a tax invoice? Reply to this email.",
        ],
        cta: { label: "See plan and billing", path: "/admin/billing" },
      };
    case "billing.renew_soon":
      return {
        subject: `${d.churchName}'s DaveUp plan renews on ${date(d.periodEnd)}`,
        title: "Your plan is due for renewal",
        lines: [hi, `${d.churchName}'s ${d.planName} plan is paid up to ${date(d.periodEnd)}. There is no saved card, so please pay for the next period by then. Card, bank transfer and USSD all work.`],
        cta: { label: "Renew now", path: "/admin/billing/change" },
      };
    case "billing.renew_due":
      return {
        subject: `Action needed: renew ${d.churchName}'s DaveUp plan`,
        title: "Your plan needs renewing",
        lines: [
          hi,
          `${d.churchName}'s ${d.planName} period has ended and has not been paid. Everything keeps working until ${date(d.graceUntil)}.`,
          "If it is not paid by then, your organization returns to Basic. Nothing is deleted and nobody loses access to their own data.",
        ],
        cta: { label: "Renew now", path: "/admin/billing/change" },
      };
    case "billing.failed":
      return {
        subject: `Payment failed for ${d.churchName}'s DaveUp plan`,
        title: "A payment did not go through",
        lines: [
          hi,
          `We could not charge the saved card for ${d.churchName}'s ${d.planName} plan. We will try again each day. Everything keeps working until ${date(d.graceUntil)}.`,
          "You can pay now with another card, bank transfer or USSD. If it is not paid by then, your organization returns to Basic. Nothing is deleted.",
        ],
        cta: { label: "Pay now", path: "/admin/billing/change" },
      };
    case "billing.ended":
      return {
        subject: `${d.churchName} is now on DaveUp Basic`,
        title: "Your organization is now on Basic",
        lines: [
          hi,
          d.reason === "canceling"
            ? `${d.churchName}'s ${d.planName} plan has ended as you asked.`
            : d.reason === "granted"
              ? `${d.churchName}'s ${d.planName} arrangement with DaveUp has ended.`
              : `${d.churchName}'s ${d.planName} plan was not renewed within the 14 days of grace.`,
          "Your organization is now on Basic. Nothing is deleted and everyone already in keeps their access. New disciplers, disciples and files need room within the Basic limits.",
        ],
        cta: { label: "Choose a plan", path: "/admin/billing/change" },
      };
    case "support.replied":
      return {
        subject: "DaveUp Support replied",
        title: "DaveUp Support replied to you",
        lines: [hi, "Someone from the DaveUp team has replied to your message. Open DaveUp to read it and reply."],
        cta: { label: "Read the reply", path: "/support" },
      };
    case "staff.support_message":
      return {
        subject: `Support message from ${d.fromName}`,
        title: `${d.fromName} wrote to DaveUp Support`,
        lines: [hi, `${d.fromName} has sent a support message. Open the staff console to read and reply.`],
        cta: { label: "Open the support inbox", path: `/staff/support?person=${d.personId}` },
      };
    case "together.shared": {
      const what = { entry: "a journal entry", project: "a project", board: "a vision board", note: "a team note" }[d.what as string] ?? "something";
      return { subject: `${d.byName} shared ${what} with you`, title: `${d.byName} shared ${what}`, lines: [hi, `${d.title}. You can ${{ view: "read it", comment: "read and comment", edit: "edit it" }[d.level as string]}.`, ...(d.note ? [`"${d.note}"`] : [])], cta: { label: "Open it", path: d.path } };
    }
    case "together.mention":
      return { subject: `${d.byName} mentioned you`, title: `${d.byName} mentioned you`, lines: [hi, d.title], cta: { label: "Open it", path: d.path } };
    case "together.comment":
      return { subject: `${d.byName} commented`, title: `${d.byName} commented`, lines: [hi, d.title], cta: { label: "Open it", path: d.path } };
    case "together.task":
      return { subject: `${d.byName} assigned you a task`, title: `${d.byName} assigned you a task`, lines: [hi, `${d.taskTitle} (${d.itemTitle}). You can accept or decline it.`], cta: { label: "Open the task", path: d.path } };
    case "together.task_answer":
      return { subject: `${d.byName} ${d.accepted ? "accepted" : "declined"} a task`, title: `${d.byName} ${d.accepted ? "accepted" : "declined"} a task`, lines: [hi, d.taskTitle], cta: { label: "Open the task", path: d.path } };
    case "together.edit_request":
      return { subject: `${d.byName} asks to edit`, title: `${d.byName} asks to edit`, lines: [hi, d.title], cta: { label: "Answer", path: d.path } };
    case "together.edit_answer":
      return { subject: d.approved ? "You can edit now" : "Your access stays the same", title: d.approved ? "You can edit now" : "Your access stays the same", lines: [hi, d.title], cta: { label: "Open it", path: d.path } };
    case "event.invited":
      return { subject: `Help run ${d.eventName}`, title: "You are invited to facilitate", lines: [hi, `${d.byName} invited you to help run ${d.eventName}.`], cta: { label: "See the invitation", path: `/journal/events/${d.eventId}` } };
    case "event.request":
      return { subject: `${d.name} asked to join ${d.eventName}`, title: "Someone asked to join your event", lines: [hi, `${d.name} asked to join ${d.eventName}.`], cta: { label: "Approve or decline", path: `/journal/events/${d.eventId}/join` } };
    case "event.decision":
      return d.approved
        ? { subject: `You're in: ${d.eventName}`, title: "You can open the event now", lines: [hi, `The organizer approved you for ${d.eventName}.`], cta: { label: "Open the event", path: `/journal/events/${d.eventId}` } }
        : { subject: `About ${d.eventName}`, title: "Your request was not approved", lines: [hi, `The organizer did not approve your request to join ${d.eventName}. Contact them if this is a mistake.`] };
    case "event.material":
      return { subject: `New version: ${d.title}`, title: "Event material updated", lines: [hi, `${d.title} in ${d.eventName} has a new version. Your notes are safe.`], cta: { label: "Open the event", path: `/journal/events/${d.eventId}` } };
    case "event.upload":
      return { subject: `${d.name} offered a file for ${d.eventName}`, title: "An upload is waiting for approval", lines: [hi, `${d.name} offered a file for ${d.eventName}.`], cta: { label: "Review it", path: `/journal/events/${d.eventId}/library` } };
    case "event.mistake":
      return { subject: `${d.name} reported an attendance mistake`, title: "Attendance needs a look", lines: [hi, `${d.name} says their attendance for ${d.sessionTitle} is wrong.`], cta: { label: "Open attendance", path: `/journal/events/${d.eventId}/sessions/${d.sessionId}` } };
    case "staff.backup_late":
      return {
        subject: "DaveUp backups need attention",
        title: "There is no recent backup",
        lines: [hi, d.at ? `The last good backup of the database was on ${when(d.at)}.` : "No backup of the database has worked yet.", ...(d.error ? [`The last try said: ${d.error}`] : []), "Open the backup service on Railway to see why."],
        cta: { label: "Open the staff console", path: "/staff" },
      };
    case "staff.report":
      return { subject: `New report: ${d.reason}`, title: "A report needs review", lines: [hi, `Someone sent a report: ${d.reason}.`], cta: { label: "Open reports", path: "/staff/reports" } };
    case "admin.report":
      return { subject: `A member sent a report: ${d.reason}`, title: "A report needs your attention", lines: [hi, `A member of your organization reported something: ${d.reason}. DaveUp Support has it too.`], cta: { label: "Open reports", path: "/admin/reports/received" } };
    case "network.joined":
      return {
        subject: `${d.orgName} joined your network`,
        title: `${d.orgName} joined ${d.networkName}`,
        lines: [hi, `${d.orgName} accepted your invitation and is now part of the ${d.networkName} network.`, "You can give it more leader seats from the Network dashboard."],
        cta: { label: "Open the Network dashboard", path: "/admin/network" },
      };
    case "network.leave_request":
      return {
        subject: `${d.orgName} asked to leave your network`,
        title: `${d.orgName} asked to leave`,
        lines: [hi, `${d.orgName} asked to leave the ${d.networkName} network.${d.note ? ` They wrote: "${d.note}"` : ""}`, "Approve it or keep the organization in your network from the Network dashboard."],
        cta: { label: "Answer the request", path: "/admin/network" },
      };
    case "network.left":
      return {
        subject: `${d.orgName} has left the ${d.networkName} network`,
        title: "Your organization has left the network",
        lines: [
          hi,
          d.how === "approved" ? `The ${d.networkName} network approved your request to leave.` : `The ${d.networkName} network removed ${d.orgName} from the network.`,
          `${d.orgName} keeps its members and spaces and is now on Basic. Nothing is deleted. You can choose a plan under Plan and billing.`,
        ],
        cta: { label: "Plan and billing", path: "/admin/billing" },
      };
    case "community.answer":
      return {
        subject: `New answer: ${d.title}`,
        title: d.staff ? "DaveUp answered your question" : "Someone answered your question",
        lines: [hi, `${d.staff ? "The DaveUp team" : "Someone in the Community"} answered "${d.title}".`],
        cta: { label: "Read the answer", path: `/community/help/${d.questionId}` },
      };
    case "community.idea_status":
      return {
        subject: `Idea update: ${d.title}`,
        title: `${d.yours ? "Your idea" : "An idea you voted for"} is now ${d.status}`,
        lines: [hi, `"${d.title}" is now ${d.status}.`, ...(d.note ? [d.note] : [])],
        cta: { label: "See the idea", path: `/community/ideas/${d.ideaId}` },
      };
    case "community.warned":
      return {
        subject: "Something you posted in the Community was removed",
        title: "A note from the Community moderators",
        lines: [hi, `We removed ${d.what} you posted in the DaveUp Community because it broke the community rules: be kind, keep private details private, and no ads or selling.`, "Please keep to the rules so everyone feels safe."],
        cta: { label: "Open Community", path: "/community" },
      };
    case "leader.brief": {
      const n = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
      const parts = [
        ...n(d.quiet, "person has gone quiet", "people have gone quiet"),
        ...n(d.quietSpaces, "space has had no activity", "spaces have had no activity"),
        ...n(d.checks, "monthly check is late", "monthly checks are late"),
        ...n(d.waiting, "request is waiting for an answer", "requests are waiting for an answer"),
        ...n(d.meetings, "meeting is coming up", "meetings are coming up"),
      ];
      return {
        subject: `Your week in ${d.churchName}`,
        title: `Your week in ${d.churchName}`,
        lines: [hi, `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.`],
        cta: { label: "See who and what", path: "/insight" },
        footer: "You get this on Mondays because you lead in your organization on DaveUp. To stop it, open Tools, then Notifications, and turn off Weekly leader brief.",
      };
    }
    case "network.leave_kept":
      return {
        subject: `${d.orgName} stays in the ${d.networkName} network`,
        title: "Your request to leave was not approved",
        lines: [hi, `The ${d.networkName} network kept ${d.orgName} in the network. Talk to the network's owner if you still want to leave.`],
        cta: { label: "Plan and billing", path: "/admin/billing" },
      };
    case "staff.plan_enquiry":
      return {
        subject: `${d.planName} enquiry: ${d.churchName}, ${d.city}`,
        title: `${d.churchName} asked about ${d.planName}`,
        lines: [
          hi,
          `${d.fromName} (${[d.email, d.phone].filter(Boolean).join(", ") || "no contact details"}) wrote about ${d.planName}:`,
          `"${d.message}"`,
          `Current plan: ${d.currentPlan}. In use: ${d.usage}.`,
          "To give them a plan, open the organization in the staff console and set it under Plan.",
        ],
        cta: { label: "Open in the staff console", path: `/staff/churches/${d.churchId}` },
      };
    default:
      return null;
  }
}

/** Receipts, payment problems, staff enquiries and support replies are sent even when someone turned notification emails off. */
const essential = (kind: string) => kind.startsWith("account.") || kind.startsWith("billing.") || kind.startsWith("network.") || kind.startsWith("staff.") || kind === "support.replied" || kind === "community.warned";

/** Shown in Activity only: an email for every comment would be noise. */
const IN_APP_ONLY = new Set(["member.item_sold", "growth.done", "growth.idea", "growth.answer", "growth.task", "growth.update", "together.comment", "together.task_answer", "space.mention", "space.thread", "space.meeting_soon", "space.meeting_nudge", "space.question", "space.birthday"]);

/** Minutes to wait after each failed attempt; after the last one the notification is marked failed. */
const BACKOFF_MINUTES = [1, 5, 30, 120];

/**
 * Deliver due notifications. Safe to run on several servers at once: rows are
 * claimed with SKIP LOCKED so each is sent once.
 */
export async function deliverPending(limit = 25): Promise<{ sent: number; skipped: number; failed: number }> {
  const out = { sent: 0, skipped: 0, failed: 0 };
  await ownerDb.transaction().execute(async (tx) => {
    const due = await tx
      .selectFrom("notification")
      .selectAll()
      .where("status", "=", "pending")
      // The database wrote this time, so the database compares it.
      .where("next_attempt_at", "<=", sql<Date>`clock_timestamp()`)
      .orderBy("created_at")
      .limit(limit)
      .forUpdate()
      .skipLocked()
      .execute();
    if (due.length === 0) return;
    const people = await tx
      .selectFrom("person")
      .select(["id", "full_name", "email", "email_verified_at", "notify_email"])
      .where("id", "in", [...new Set(due.map((n) => n.person_id))])
      .execute();

    for (const n of due) {
      const p = people.find((x) => x.id === n.person_id);
      const content = contentFor(n.kind, n.data, p?.full_name ?? null);
      if (!p?.email || !p.email_verified_at || (!p.notify_email && !essential(n.kind)) || !content || IN_APP_ONLY.has(n.kind)) {
        await tx.updateTable("notification").set({ status: "skipped" }).where("id", "=", n.id).execute();
        out.skipped += 1;
        continue;
      }
      try {
        await getEmailSender().send({ to: p.email, toName: p.full_name, ...renderEmail(content) });
        await tx.updateTable("notification").set({ status: "sent", sent_at: new Date(), attempts: n.attempts + 1, last_error: null }).where("id", "=", n.id).execute();
        out.sent += 1;
      } catch (err) {
        const attempts = n.attempts + 1;
        const wait = BACKOFF_MINUTES[attempts - 1];
        await tx
          .updateTable("notification")
          .set({
            attempts,
            last_error: String(err instanceof Error ? err.message : err).slice(0, 500),
            ...(wait === undefined ? { status: "failed" } : { next_attempt_at: new Date(Date.now() + wait * 60_000) }),
          })
          .where("id", "=", n.id)
          .execute();
        out.failed += 1;
      }
    }
  });
  return out;
}

/** Run the sender every few seconds inside the API process. Returns a stop function. */
export function startNotificationWorker(intervalMs = 5_000): () => Promise<void> {
  let running: Promise<unknown> | null = null;
  const tick = () => {
    if (running) return; // never overlap
    running = deliverPending()
      .catch((err) => console.error("[notify] delivery error:", err instanceof Error ? err.message : err))
      .finally(() => (running = null));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
