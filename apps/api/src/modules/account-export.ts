// A copy of everything DaveUp holds about one person: pages to read in a
// browser, the same as JSON to move elsewhere, and their own files. It holds
// what they wrote and what is recorded about them, not what other people
// wrote: other people's messages, answers and notes are theirs.
import { Readable } from "node:stream";
import { sql, type RawBuilder } from "kysely";
import { AREAS, getQuestion } from "@daveup/shared";
import { config } from "../config";
import { ownerDb } from "../db/pool";
import { getStorage } from "../lib/storage";
import { safeName, zip, type ZipEntry } from "../lib/zip";

interface OwnFile { id: string; name: string; size_bytes: string; storage_key: string; created_at: Date; folder: string }

/** Files they uploaded: to their journal and shared work, and in chats. */
export async function ownFiles(me: string): Promise<OwnFile[]> {
  const r = await sql<OwnFile>`
    select id, name, size_bytes, storage_key, created_at, 'journal' as folder from journal_file where person_id = ${me} and status = 'ready'
    union all
    select id, name, size_bytes, storage_key, created_at, 'messages' from shared_file where uploader_id = ${me} and status = 'ready'
    order by created_at, id`.execute(ownerDb);
  return r.rows;
}

type Row = Record<string, unknown>;
interface Section { file: string; title: string; about: string; rows: RawBuilder<Row> }

/** A conversation as this person sees it. */
const place = (me: string) => sql`coalesce(c.name, (select 'Chat with ' || string_agg(coalesce(p.full_name, 'Member'), ', ' order by p.full_name) from conversation_member cm join person p on p.id = cm.person_id where cm.conversation_id = c.id and cm.person_id <> ${me}), 'Chat')`;
const nameOf = (column: string) => sql`(select full_name from person where id = ${sql.ref(column)})`;

const sections = (me: string): Section[] => [
  {
    file: "profile", title: "Profile and settings", about: "Your details and how you set up DaveUp.",
    rows: sql`select full_name, preferred_name, title, email, email_verified_at, phone, google_sub is not null as signs_in_with_google, birth_day, birth_month, birthday_visible, wedding_on,
      notify_email, chat_prefs as chat_settings, journal_week_goal, journal_week_start, verse_name, verse_topics, terms_accepted_at, created_at as joined_daveup from person where id = ${me}`,
  },
  {
    file: "organizations", title: "Organizations", about: "Where you belong or have belonged.",
    rows: sql`select c.name as organization, c.city, m.status, m.is_admin as administrator, m.participation, m.department, m.called_title, m.called_name, m.created_at as asked_to_join, m.decided_at,
      (select jsonb_build_object('status', d.status, 'requested_at', d.requested_at, 'decided_at', d.decided_at) from discipler_status d where d.church_id = m.church_id and d.person_id = m.person_id) as discipler
      from membership m join church c on c.id = m.church_id where m.person_id = ${me} order by m.created_at`,
  },
  {
    file: "journal", title: "Journal", about: "Every entry, including deleted ones that are still in the bin.",
    rows: sql`select j.kind, j.title, j.body, j.details, j.tags, (select name from journal_folder where id = j.folder_id) as folder, j.about_faith, j.about_impact, j.pinned, j.favourite, j.priority, j.due_at, j.done_at,
      j.shared_at as shared_with_discipler_at, j.created_at, j.updated_at, j.deleted_at,
      (select jsonb_agg(jsonb_build_object('title', m.title, 'speaker', m.speaker, 'link', m.url, 'file_id', m.file_id)) from journal_material m where m.entry_id = j.id) as materials,
      (select jsonb_agg(jsonb_build_object('saved_at', v.created_at, 'name', v.name, 'title', v.title, 'body', v.body) order by v.created_at) from journal_entry_version v where v.entry_id = j.id) as earlier_versions
      from journal_entry j where j.person_id = ${me} order by j.created_at`,
  },
  { file: "look-backs", title: "Monthly look-backs", about: "What you wrote at the end of each month.", rows: sql`select month, highlights, well, learned, next, updated_at from journal_lookback where person_id = ${me} order by month` },
  { file: "material-notes", title: "Notes on materials", about: "Notes you made while reading or watching.", rows: sql`select quote, body as note, page, seconds, created_at from material_note where person_id = ${me} order by created_at` },
  {
    file: "goals", title: "Goals", about: "Your goals and the days you worked on them.",
    rows: sql`select g.title, g.area, g.status, g.note, g.created_at, g.archived_at, (select jsonb_agg(l.day order by l.day) from growth_log l where l.item_id = g.id) as days_done from growth_item g where g.person_id = ${me} order by g.created_at`,
  },
  {
    file: "growth-updates", title: "Growth updates", about: "Updates you wrote, and updates written to you.",
    rows: sql`select ${nameOf("u.from_id")} as from_person, ${nameOf("u.to_id")} as to_person, u.body, u.created_at from growth_update u where u.from_id = ${me} or u.to_id = ${me} order by u.created_at`,
  },
  {
    file: "assessments", title: "Assessments", about: "Your own answers. What someone else answered about you is theirs and is not included.",
    rows: sql`select a.kind, case when a.subject_id = ${me} then 'Yourself' else ${nameOf("a.subject_id")} end as about, a.status, a.started_at, a.submitted_at,
      (select jsonb_agg(jsonb_build_object('question', x.item_id, 'answer', x.value, 'no_occasion', x.no_occasion, 'evidence', x.evidence) order by x.item_id) from assessment_answer x where x.assessment_id = a.id) as answers
      from assessment a where a.respondent_id = ${me} order by a.started_at`,
  },
  {
    file: "discipleship", title: "Discipleship", about: "Your relationships, plans, reflections and meeting notes.",
    rows: sql`select case when r.disciple_id = ${me} then 'Disciple' else 'Discipler' end as your_role, case when r.disciple_id = ${me} then ${nameOf("r.discipler_id")} else ${nameOf("r.disciple_id")} end as with_person,
      r.status, r.created_at, r.activated_at, r.ended_at,
      (select jsonb_agg(jsonb_build_object('status', g.status, 'focus_areas', g.focus_areas, 'starts_on', g.starts_on, 'ends_on', g.ends_on,
        'practices', (select jsonb_agg(jsonb_build_object('title', pp.title, 'detail', pp.detail, 'times_per_week', pp.times_per_week,
          'days_done', case when r.disciple_id = ${me} then (select jsonb_agg(l.day order by l.day) from practice_log l where l.practice_id = pp.id) end) order by pp.position) from plan_practice pp where pp.plan_id = g.id)) order by g.created_at) from growth_plan g where g.relationship_id = r.id) as plans,
      (select jsonb_agg(jsonb_build_object('week', f.week_start, 'did', f.did, 'difficult', f.difficult, 'changed', f.changed, 'need_help', f.need_help) order by f.week_start) from reflection f where f.relationship_id = r.id and f.author_id = ${me}) as your_reflections,
      (select jsonb_agg(jsonb_build_object('at', m.scheduled_at, 'place', m.place, 'agenda', m.agenda, 'status', m.status, 'took_place', m.took_place, 'discussed', m.discussed, 'commitment', m.commitment, 'prayer', m.prayer, 'win', m.win) order by m.scheduled_at) from meeting m where m.relationship_id = r.id) as meetings
      from relationship r where r.discipler_id = ${me} or r.disciple_id = ${me} order by r.created_at`,
  },
  {
    file: "messages", title: "Messages you sent", about: "What you wrote in chats and spaces. Other people's messages are not included.",
    rows: sql`select ${place(me)} as conversation, o.name as organization, m.body, m.file_id, m.created_at, m.edited_at
      from message m join conversation c on c.id = m.conversation_id join church o on o.id = m.church_id
      where m.sender_id = ${me} and m.deleted_at is null and m.kind in ('text', 'file') order by m.created_at, m.seq`,
  },
  {
    file: "reactions-and-saved", title: "Reactions and saved messages", about: "Where you reacted or saved a message.",
    rows: sql`select x.what, ${place(me)} as conversation, x.created_at from (
        select 'Reacted ' || emoji as what, message_id, created_at from message_reaction where person_id = ${me}
        union all select 'Saved', message_id, created_at from message_saved where person_id = ${me}) x
      join message m on m.id = x.message_id join conversation c on c.id = m.conversation_id order by x.created_at`,
  },
  { file: "scheduled-messages", title: "Scheduled messages", about: "Messages you set to send later.", rows: sql`select label as to_whom, plan as message, send_at, status, created_at from scheduled_message where person_id = ${me} order by created_at` },
  {
    file: "calls-and-meetings", title: "Calls and meetings", about: "Calls you joined and meetings you were invited to.",
    rows: sql`select x.* from (
        select 'Call' as what, ${place(me)} as title, p.joined_at as at, p.left_at, null::text as your_answer from call_participant p join call_session s on s.id = p.call_id join conversation c on c.id = s.conversation_id where p.person_id = ${me}
        union all select 'Meeting', m.title, m.starts_at, null, p.answer from space_meeting_person p join space_meeting m on m.id = p.meeting_id where p.person_id = ${me}) x order by x.at`,
  },
  {
    file: "meeting-reminders", title: "Meeting reminders", about: "The reminder times you chose, in minutes before the start. Empty means none.",
    rows: sql`select coalesce(m.title, s.title) as meeting, case when r.series_id is null then 'One meeting' else 'Every date' end as applies_to, array_to_string(r.minutes, ', ') as minutes_before
      from space_meeting_reminder r left join space_meeting m on m.id = r.meeting_id left join space_meeting_series s on s.id = r.series_id where r.person_id = ${me} order by 1`,
  },
  {
    file: "check-ins", title: "Check-ins", about: "Questions you answered, and questions you asked.",
    rows: sql`select x.* from (
        select 'Answered' as what, q.question, q.options->a.choice as answer, a.note, a.answered_at as at from space_answer a join space_question q on q.id = a.question_id where a.person_id = ${me}
        union all select 'Asked', q.question, null, null, q.created_at from space_question q where q.asked_by = ${me}) x order by x.at`,
  },
  {
    file: "courses", title: "Courses", about: "What you enrolled in, your work and your attendance.",
    rows: sql`select c.title as course, e.status, e.created_at as enrolled_at, e.completed_at,
      (select jsonb_agg(jsonb_build_object('lesson', l.title, 'completed_at', p.completed_at) order by p.completed_at) from lesson_progress p join lesson l on l.id = p.lesson_id where p.person_id = ${me} and l.course_id = c.id) as lessons_done,
      (select jsonb_agg(jsonb_build_object('lesson', l.title, 'correct', q.correct, 'total', q.total, 'passed', q.passed, 'at', q.created_at) order by q.created_at) from quiz_attempt q join lesson l on l.id = q.lesson_id where q.person_id = ${me} and l.course_id = c.id) as quizzes,
      (select jsonb_agg(jsonb_build_object('lesson', l.title, 'answer', s.body, 'status', s.status, 'comment', s.comment, 'sent_at', s.submitted_at) order by s.submitted_at) from lesson_submission s join lesson l on l.id = s.lesson_id where s.person_id = ${me} and l.course_id = c.id) as assignments,
      (select jsonb_agg(jsonb_build_object('class', s.title, 'at', s.starts_at, 'present', a.present) order by s.starts_at) from class_attendance a join class_session s on s.id = a.session_id where a.person_id = ${me} and s.course_id = c.id) as attendance
      from course c left join course_enrolment e on e.course_id = c.id and e.person_id = ${me}
      where e.person_id is not null
        or exists (select 1 from lesson l join lesson_progress p on p.lesson_id = l.id where l.course_id = c.id and p.person_id = ${me})
        or exists (select 1 from lesson l join lesson_submission s on s.lesson_id = l.id where l.course_id = c.id and s.person_id = ${me})
        or exists (select 1 from lesson l join quiz_attempt q on q.lesson_id = l.id where l.course_id = c.id and q.person_id = ${me})
      order by c.title`,
  },
  { file: "certificates", title: "Certificates", about: "Certificates in your name.", rows: sql`select person_name as name, course_title as course, issuer, completed_on, code, created_at as issued_at, revoked_at, revoke_reason from certificate where person_id = ${me} order by created_at` },
  {
    file: "events", title: "Events", about: "Events you joined, and your attendance.",
    rows: sql`select e.name as event, o.name as organization, e.starts_on, e.ends_on, m.role, m.status, m.created_at,
      (select jsonb_agg(jsonb_build_object('session', s.title, 'starts_at', s.starts_at, 'present', a.present, 'how', a.method, 'note', a.reason) order by s.starts_at) from event_attendance a join event_session s on s.id = a.session_id where s.event_id = e.id and a.person_id = ${me}) as attendance,
      (select jsonb_agg(jsonb_build_object('title', x.title, 'link', x.url, 'file_id', x.file_id, 'status', x.status)) from event_material x where x.event_id = e.id and x.added_by = ${me}) as materials_you_added
      from event_member m join event e on e.id = m.event_id join church o on o.id = e.church_id where m.person_id = ${me} order by e.starts_on`,
  },
  {
    file: "shared-work", title: "Projects, boards and team notes", about: "The ones you own. Comments and tasks by other people are not included.",
    rows: sql`select i.type, i.title, i.created_at, i.updated_at, i.archived_at,
      (select jsonb_agg(jsonb_build_object('name', s.name, 'text', s.body, 'status', s.status) order by s.position) from note_section s where s.note_id = i.id) as sections,
      (select jsonb_agg(jsonb_build_object('title', t.title, 'description', t.description, 'due_at', t.due_at, 'status', t.status) order by t.created_at) from collab_task t where t.item_id = i.id and t.created_by = ${me}) as tasks,
      (select jsonb_agg(jsonb_build_object('kind', b.kind, 'title', b.title, 'description', b.description, 'area', b.area, 'target_on', b.target_on, 'status', b.status, 'file_id', b.photo_id) order by b.position) from board_card b where b.board_id = i.id and b.added_by = ${me}) as cards,
      (select jsonb_agg(jsonb_build_object('title', f.title, 'link', f.url, 'file_id', f.file_id)) from project_file f where f.project_id = i.id and f.added_by = ${me}) as files
      from collab_item i where i.owner_id = ${me} order by i.created_at`,
  },
  {
    file: "comments-and-tasks", title: "Comments and tasks", about: "Comments you wrote, and tasks given to you.",
    rows: sql`select x.* from (
        select 'Comment' as what, body as text, null::text as status, created_at from collab_comment where author_id = ${me}
        union all select 'Task', title, status, created_at from collab_task where assignee_id = ${me}) x order by x.created_at`,
  },
  {
    file: "community", title: "DaveUp Community", about: "What you posted. Posts removed by DaveUp are marked.",
    rows: sql`select x.* from (
        select 'Question' as what, title, body, created_at, removed_at from community_question where author_id = ${me}
        union all select 'Answer', null, body, created_at, removed_at from community_answer where author_id = ${me}
        union all select 'Idea', title, body, created_at, removed_at from community_idea where author_id = ${me}
        union all select 'Comment on an idea', null, body, created_at, removed_at from community_idea_comment where author_id = ${me}
        union all select 'Vote for an idea', i.title, null, v.created_at, null from community_idea_vote v join community_idea i on i.id = v.idea_id where v.person_id = ${me}
        union all select 'Chat', null, body, created_at, removed_at from community_chat where author_id = ${me}) x order by x.created_at`,
  },
  { file: "support", title: "Support", about: "Your conversation with DaveUp Support.", rows: sql`select case when from_staff then 'DaveUp Support' else 'You' end as from_whom, body, created_at from support_message where person_id = ${me} order by created_at` },
  { file: "reports", title: "Reports you made", about: "Safety reports you sent.", rows: sql`select reason, details, target_type as about, created_at, handled_at from content_report where reporter_id = ${me} order by created_at` },
  {
    file: "made-for-organizations", title: "Made for organizations", about: "Things you created that belong to an organization.",
    rows: sql`select x.what, x.title, o.name as organization, x.created_at from (
        select 'Course' as what, title, church_id, created_at from course where created_by = ${me}
        union all select 'Library item', title, church_id, created_at from resource where created_by = ${me}
        union all select 'Message guide', title, church_id, created_at from message_guide where created_by = ${me}
        union all select 'Event', name, church_id, created_at from event where created_by = ${me}
        union all select 'Meeting', title, church_id, created_at from space_meeting where host_id = ${me}) x left join church o on o.id = x.church_id order by x.created_at`,
  },
  {
    file: "payments", title: "Payments", about: "What you paid organizations on DaveUp.",
    rows: sql`select o.name as organization, case p.kind when 'join' then 'Fee to join' else p.item_title end as what_for, p.amount_kobo / 100.0 as amount_naira, p.status, p.reference, p.channel, p.created_at, p.paid_at, p.access_until, p.refunded_at, p.refund_note
      from access_payment p join church o on o.id = p.church_id where p.person_id = ${me} order by p.created_at`,
  },
  { file: "activity", title: "Activity", about: "Notifications DaveUp sent you.", rows: sql`select kind, data as details, created_at, read_at, sent_at as emailed_at from notification where person_id = ${me} order by created_at` },
  {
    file: "security", title: "Sign-ins, devices and blocked people", about: "Where you are signed in, and important actions on your account.",
    rows: sql`select x.* from (
        select 'Signed in' as what, null::text as detail, created_at as at, coalesce(revoked_at, expires_at) as ended_at from session where person_id = ${me} and not pending
        union all select 'Two-factor sign-in turned on', null, enabled_at, null from two_factor where person_id = ${me} and enabled_at is not null
        union all select 'Notifications turned on', user_agent, created_at, null from push_subscription where person_id = ${me}
        union all select 'Blocked', p.full_name, b.created_at, null from person_block b join person p on p.id = b.blocked_id where b.blocker_id = ${me}
        union all select 'Action', action, created_at, null from audit_log where actor_id = ${me}) x order by x.at`,
  },
];

// ---------- Pages ----------

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const label = (key: string) => { const s = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); };
const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !(v instanceof Date) && !Array.isArray(v) && Object.keys(v as object).length === 0);
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;

function show(v: unknown): string {
  if (v instanceof Date || (typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v)))) return esc(new Date(v).toLocaleString("en-GB", { timeZone: config.timeZone, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string" && v.startsWith("files/")) return `<a href="../${v.split("/").map(encodeURIComponent).join("/")}">${esc(v.split("/").at(-1)!)}</a>`;
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object" || x === null) ? v.map(show).join(", ") : `<ol>${v.map((x) => `<li>${show(x)}</li>`).join("")}</ol>`;
  if (typeof v === "object" && v !== null) return fields(v as Row);
  return esc(String(v));
}
const fields = (r: Row) => `<dl>${Object.entries(r).filter(([, v]) => !empty(v)).map(([k, v]) => `<dt>${esc(label(k))}</dt><dd>${show(v)}</dd>`).join("")}</dl>`;

const STYLE = `body{font:16px/1.55 system-ui,sans-serif;color:#1e293b;background:#f7f8fa;margin:0}main{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{font-size:28px;margin:0 0 8px}a{color:#1e3a8a}p{color:#475569}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:16px 20px;margin:12px 0}dl{margin:0}dt{font-size:13px;font-weight:700;color:#64748b;margin-top:10px}dt:first-child{margin-top:0}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}ol{margin:4px 0;padding-left:22px}li{margin:6px 0}td{padding:6px 16px 6px 0;vertical-align:top}`;
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

/** Ids of their files become paths in the ZIP. A file that belongs to someone else is only named as such. */
function link(v: unknown, paths: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => link(x, paths));
  if (typeof v !== "object" || v === null || v instanceof Date) return v;
  const out: Row = {};
  for (const [k, x] of Object.entries(v)) {
    if ((k === "file_id" || k === "photoId" || k === "voiceId") && typeof x === "string") out[k === "photoId" ? "photo" : k === "voiceId" ? "voice_note" : "file"] = paths.get(x) ?? "Not in this copy";
    else if (k === "question" && typeof x === "string" && getQuestion(x)) out[k] = getQuestion(x)!.text;
    else if (k === "focus_areas" && Array.isArray(x)) out[k] = x.map((n) => AREAS.find((a) => a.number === n)?.name ?? n);
    else out[k] = link(x, paths);
  }
  return out;
}

async function* entries(me: string): AsyncGenerator<ZipEntry> {
  const at = new Date();
  const files = await ownFiles(me);
  // Numbered, so two files with one name both fit.
  const paths = new Map(files.map((f, i) => [f.id, `files/${f.folder}/${String(i + 1).padStart(3, "0")} ${safeName(f.name)}`]));
  const listed: { title: string; about: string; file: string; count: number }[] = [];
  for (const s of sections(me)) {
    const rows = (await s.rows.execute(ownerDb)).rows.map((r) => link(r, paths) as Row);
    if (rows.length === 0) continue;
    listed.push({ title: s.title, about: s.about, file: s.file, count: rows.length });
    yield { name: `data/${s.file}.json`, at, body: JSON.stringify(rows, null, 2) };
    yield { name: `pages/${s.file}.html`, at, body: page(s.title, `<p><a href="../index.html">Back to the list</a></p><h1>${esc(s.title)}</h1><p>${esc(s.about)}</p>${rows.map((r) => `<div class="card">${fields(r)}</div>`).join("\n")}`) };
  }

  const photo = await ownerDb.selectFrom("person_avatar").select(["mime", "bytes"]).where("person_id", "=", me).executeTakeFirst();
  const photoPath = photo ? `files/profile-photo.${photo.mime.split("/")[1]}` : null;
  if (photo) yield { name: photoPath!, at, body: Readable.from([photo.bytes]) };

  const storage = getStorage();
  const missing: string[] = [];
  let added = 0;
  for (const f of files) {
    const bytes = await storage?.open(f.storage_key).catch((err) => (console.error("[account] a file could not be added to a copy:", err instanceof Error ? err.message : err), null));
    if (!bytes) {
      missing.push(f.name);
      continue;
    }
    added += 1;
    yield { name: paths.get(f.id)!, at: f.created_at, body: bytes };
  }

  const list = listed.map((s) => `<tr><td><a href="pages/${s.file}.html">${esc(s.title)}</a></td><td>${s.count}</td><td>${esc(s.about)}</td></tr>`).join("");
  yield {
    name: "index.html",
    at,
    body: page(
      "Your DaveUp data",
      `<h1>Your DaveUp data</h1><p>Everything DaveUp holds about you on ${show(at)}. Keep this file somewhere safe: it includes private things such as your journal.</p>
<div class="card"><table>${list}</table></div>
<p>${added ? `Your files (${added}) are in the "files" folder.` : "You have no uploaded files."} ${photoPath ? "Your profile photo is there too." : ""} The "data" folder has the same information as JSON, to move it to another service.</p>
${missing.length ? `<p>These files could not be added. Download your data again later, or write to support@daveup.app: ${missing.map(esc).join(", ")}</p>` : ""}
<p>What other people wrote is theirs, so it is not here. For anything else about your data, write to support@daveup.app.</p>`,
    ),
  };
}

export async function exportStream(me: string): Promise<Readable> {
  const s = Readable.from(zip(entries(me)));
  s.on("error", (err) => console.error("[account] a download stopped:", err.message));
  return s;
}
