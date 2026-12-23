"use client";
// Running a course: learners, submissions, sessions, completion, closing.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { type ClassRegisterDto, type CourseDto, type CourseManageDto, type CourseState, type TeachHomeDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { saveBlob } from "@/lib/certificatePdf";
import { Area, Box, Btn, Check, Go, Input, Pending, Row, Sub, TextBtn, TextLink, dayOf, plural, useMsg, when, type Tone } from "../kit";
import { HostCodeView } from "../checkin";
import { T, WithCourse, WithManage } from "./common";

export const STATE: Record<CourseState, [string, Tone]> = { draft: ["Draft", "wn"], pending: ["In review", "wn"], returned: ["Returned", "er"], live: ["Live", "ok"], closed: ["Closed", "t2"], archived: ["Archived", "t2"] };

export function TeachHome() {
  const res = useApi<TeachHomeDto>("/teach");
  const d = res.data;
  if (!d) return <Sub back="/resources/academy" title="Teaching"><Pending error={res.error} retry={res.reload} /></Sub>;
  return (
    <Sub back="/resources/academy" eyebrow={d.orgName ?? "DaveUp"} title="Teaching">
      <Go href={`${T}/new`}>Create course</Go>
      <h2>{d.admin ? "Courses" : "My courses"}</h2>
      {d.courses.map((c) => {
        const [tag, tone] = STATE[c.state];
        return <Row key={c.id} icon="cap" title={c.title} sub={[plural(c.learners, "learner"), c.toReview > 0 && `${c.toReview} to review`].filter(Boolean).join(" · ")} tag={tag} tone={tone} href={`${T}/${c.id}`} />;
      })}
      {d.courses.length === 0 && <Box>No courses yet. Create the first one: it stays a draft until you publish it.</Box>}
      <h2>Certificates and library</h2>
      <Row icon="award" title="Certificate designs" sub={d.admin ? "Design, signers, issued certificates" : "See the designs you can use"} href={`${T}/designs`} />
      <Row icon="book" title="Library publishing" sub="Videos, files and message guides" href={`${T}/library`} />
      {d.admin && d.scope === "org" && (
        <>
          <h2>Admin only</h2>
          <Row icon="people" title="Instructors and approvals" sub="Who can teach, courses waiting" tag={d.waiting.length || null} tone="wn" href={`${T}/instructors`} />
          <Row icon="folder" title="Sales and payouts" sub="Paid courses and Library items" href="/admin/access/payments" />
        </>
      )}
    </Sub>
  );
}

export function ManageCourse({ id }: { id: string }) {
  return (
    <WithManage id={id} title="Manage course">
      {(m) => {
        const inIt = m.learners.filter((l) => l.status === "enrolled" || l.status === "completed");
        const done = m.learners.filter((l) => l.status === "completed").length;
        const requests = m.learners.filter((l) => l.status === "requested").length;
        const ready = m.learners.filter((l) => l.ready).length;
        const first = m.submissions[0];
        const published = m.state === "live" || m.state === "closed" || m.state === "archived";
        return (
          <Sub back={T} eyebrow={STATE[m.state][0]} title={m.title}>
            {!published && <Go href={`${T}/${id}/review`}>{m.state === "pending" ? "See the review" : "Continue setting up"}</Go>}
            <div className="rs-g3">
              <div className="rs-stat"><b>{inIt.length}</b>Learners</div>
              <div className="rs-stat"><b>{done}</b>Completed</div>
              <div className="rs-stat"><b>{m.submissions.length + requests}</b>To review</div>
            </div>
            <Row icon="people" title="Learners" sub={requests ? `${plural(requests, "request")} waiting` : "Progress and status"} tag={requests || null} tone="wn" href={`${T}/${id}/learners`} />
            <Row icon="assignment" title="Submissions" sub={m.submissions.length ? `${m.submissions.length} waiting` : "None waiting"} tag={m.submissions.length || null} tone="wn" href={first ? `${T}/${id}/submissions/${first.lessonId}/${first.personId}` : undefined} />
            <Row icon="calendar" title="Sessions and attendance" sub="QR check-in and registers" href={`${T}/${id}/sessions`} />
            <Row icon="check" title="Confirm completions" sub={ready ? `${plural(ready, "learner")} ready` : "Nobody is waiting"} href={`${T}/${id}/complete`} />
            <Row icon="teach" title="Edit course" sub="Basics, lessons, rules, price and certificate" href={`${T}/${id}/review`} />
            <TextLink href={`${T}/${id}/close`}>Close or archive course</TextLink>
          </Sub>
        );
      }}
    </WithManage>
  );
}

export function Learners({ id }: { id: string }) {
  const msg = useMsg();
  return (
    <WithManage id={id} title="Learners">
      {(m, reload) => {
        const decide = (personId: string, name: string, approve: boolean) =>
          void msg.run(async () => {
            await api(`/teach/courses/${id}/learners/${personId}`, { method: "POST", body: { approve } });
            await reload();
            return approve ? `${name} is enrolled.` : `Request declined. ${name} is told.`;
          });
        return (
          <Sub back={`${T}/${id}`} eyebrow={m.title} title="Learners">
            {m.learners.filter((l) => l.status === "requested").map((l) => (
              <Box key={l.personId}>
                <div style={{ fontSize: 14, fontWeight: 800 }}>{l.fullName}</div>
                <div className="rs-sm">Enrolment request</div>
                <div className="rs-g2">
                  <Btn disabled={msg.busy} onClick={() => decide(l.personId, l.fullName, true)}>Approve request</Btn>
                  <Btn kind="line" disabled={msg.busy} onClick={() => decide(l.personId, l.fullName, false)}>Decline</Btn>
                </div>
              </Box>
            ))}
            {msg.view}
            {m.learners.filter((l) => l.status !== "requested").map((l) => {
              const sub = m.submissions.find((s) => s.personId === l.personId);
              const progress = [m.steps > 0 && `${l.stepsDone} of ${plural(m.steps, "step")}`, l.sessionsAttended > 0 && `${plural(l.sessionsAttended, "class", "classes")} attended`].filter(Boolean).join(" · ");
              const note = l.status === "completed" ? "Completed" : l.status === "waiting" ? "On the waiting list" : sub ? "Assignment to review" : l.ready ? "Ready to confirm" : l.lastActiveAt ? `Last active ${dayOf(l.lastActiveAt)}` : "Not started";
              return <Row key={l.personId} icon="people" title={l.fullName} sub={[progress, note].filter(Boolean).join(" · ")} tag={l.status === "completed" ? "Done" : null} href={sub ? `${T}/${id}/submissions/${sub.lessonId}/${sub.personId}` : l.ready ? `${T}/${id}/complete` : undefined} />;
            })}
            {m.learners.length === 0 && <Box>Nobody has enrolled yet.</Box>}
            <div className="rs-sm">Instructors see course progress only. They never see private Journal entries.</div>
          </Sub>
        );
      }}
    </WithManage>
  );
}

export function Submission({ id, lessonId, personId }: { id: string; lessonId: string; personId: string }) {
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const msg = useMsg();
  return (
    <WithManage id={id} title="Submission">
      {(m) => {
        const s = m.submissions.find((x) => x.lessonId === lessonId && x.personId === personId);
        const next = m.submissions.find((x) => x !== s);
        if (!s) return <Sub back={`${T}/${id}`} title="Submission"><Box>This submission has already been reviewed.</Box></Sub>;
        const review = (accept: boolean) => {
          if (!accept && !note.trim()) return msg.say("Write a comment so the learner knows what to change.", true);
          void msg.run(async () => {
            await api(`/teach/submissions/${lessonId}/${personId}`, { method: "POST", body: { accept, comment: note } });
            setSent(true);
            return accept ? "Accepted. The learner is told." : "Sent back with your comment.";
          });
        };
        return (
          <Sub back={`${T}/${id}`} eyebrow={s.lessonTitle} title={s.fullName}>
            <Box>
              <div className="rs-eye">Submission</div>
              <div className="rs-text">{s.body}</div>
              {s.submittedAt && <div className="rs-sm">Submitted {when(s.submittedAt)}</div>}
            </Box>
            {!sent && <Area label="Comment to learner" rows={4} maxLength={2000} value={note} onChange={(e) => (setNote(e.target.value), msg.say(""))} />}
            {msg.view}
            {sent ? (
              next ? <Go href={`${T}/${id}/submissions/${next.lessonId}/${next.personId}`}>Next submission</Go> : <Go href={`${T}/${id}`}>Back to the course</Go>
            ) : (
              <div className="rs-g2">
                <Btn disabled={msg.busy} onClick={() => review(true)}>Accept</Btn>
                <Btn kind="line" disabled={msg.busy} onClick={() => review(false)}>Ask for changes</Btn>
              </div>
            )}
          </Sub>
        );
      }}
    </WithManage>
  );
}

export function Sessions({ id }: { id: string }) {
  const msg = useMsg();
  return (
    <WithManage id={id} title="Sessions and attendance">
      {(m) => {
        const line = (s: CourseManageDto["sessions"][number]) => {
          const today = new Date(s.startsAt).toDateString() === new Date().toDateString();
          return <Row key={s.id} icon={s.online ? "live" : "calendar"} title={s.title} sub={[when(s.startsAt), s.intakeName, s.marked > 0 && `${s.marked} marked`].filter(Boolean).join(" · ")} tag={today ? "Today" : null} tone="wn" href={`${T}/${id}/session/${s.id}`} />;
        };
        const online = m.sessions.filter((s) => s.online);
        const person = m.sessions.filter((s) => !s.online);
        const csv = () =>
          void msg.run(async () => {
            const regs = await Promise.all(m.sessions.map((s) => api<ClassRegisterDto>(`/classes/${s.id}`)));
            // A leading apostrophe stops spreadsheets running a name as a formula.
            const cell = (v: string) => `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
            const rows = regs.flatMap((r) => r.people.map((p) => [r.title, r.startsAt, p.fullName, p.present === null ? "Not marked" : p.present ? "Present" : "Absent", p.method === "code" ? "Checked in" : p.method ? "Instructor" : ""]));
            saveBlob(new Blob(["﻿" + [["Session", "Starts", "Name", "Attendance", "Method"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }), "attendance.csv");
            return "Attendance downloaded.";
          });
        return (
          <Sub back={`${T}/${id}`} eyebrow={m.title} title="Sessions and attendance">
            {online.length > 0 && <><h2>Online</h2>{online.map(line)}</>}
            {person.length > 0 && <><h2>In person</h2>{person.map(line)}</>}
            {m.sessions.length === 0 ? <Box>No sessions yet. Add a live session or an in-person intake to the course.</Box> : <Btn kind="line" disabled={msg.busy} onClick={csv}>Export attendance</Btn>}
            {msg.view}
          </Sub>
        );
      }}
    </WithManage>
  );
}

const MARKS: [string, boolean | null, string][] = [["Present", true, "#34D399"], ["Absent", false, "#FBBF24"], ["Not marked", null, "#B4C2E8"]];

export function Register({ id, sessionId }: { id: string; sessionId: string }) {
  const res = useApi<ClassRegisterDto>(`/classes/${sessionId}`);
  const [edits, setEdits] = useState<Record<string, boolean | null>>({});
  const m = useMsg();
  const back = `${T}/${id}/sessions`;
  const r = res.data;
  if (!r) return <Sub back={back} title="Attendance"><Pending error={res.error} retry={res.reload} /></Sub>;
  const val = (p: ClassRegisterDto["people"][number]) => (p.personId in edits ? edits[p.personId]! : p.present);
  const marks = r.people.filter((p) => val(p) !== p.present).map((p) => ({ personId: p.personId, present: val(p) }));
  const count = (v: boolean | null) => r.people.filter((p) => val(p) === v).length;
  const save = () => {
    if (!marks.length) return m.say("No changes to save.");
    void m.run(async () => {
      await api(`/classes/${sessionId}/attendance`, { method: "PUT", body: { marks } });
      await res.reload();
      setEdits({});
      return "Saved with your name and the time.";
    });
  };
  return (
    <Sub back={back} eyebrow={`${r.title} · ${when(r.startsAt)}`} title={r.online ? "Online attendance" : "In-person attendance"}>
      {r.selfCheckin && <Go href={`${T}/${id}/code/${sessionId}`}>Show check-in QR code</Go>}
      <div className="rs-mut">{r.selfCheckin ? "Or mark people yourself. " : ""}Not marked is not the same as absent.</div>
      {r.people.map((p) => (
        <div key={p.personId} className="rs-card" style={{ borderRadius: 14, padding: 10, gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 14, fontWeight: 800 }}>
            <span>{p.fullName}</span>
            <span className="rs-sm">{p.method === "code" ? "Checked in" : ""}</span>
          </div>
          <div className="rs-g3" style={{ gap: 6 }}>
            {MARKS.map(([label, v, colour]) => (
              <button key={label} type="button" className="rs-mark" style={{ "--mk": colour } as React.CSSProperties} aria-pressed={val(p) === v} aria-label={`${p.fullName}: ${label}`} onClick={() => (setEdits({ ...edits, [p.personId]: v }), m.say(""))}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {r.people.length === 0 && <Box>Nobody is enrolled in this {r.online ? "course" : "intake"} yet.</Box>}
      <div style={{ fontSize: 13, fontWeight: 700 }}>{count(true)} present · {count(false)} absent · {count(null)} not marked</div>
      {m.view}
      <Btn disabled={m.busy || r.people.length === 0} onClick={save}>Save attendance</Btn>
    </Sub>
  );
}

/** The host's screen: a QR code and six digits that change every 30 seconds. */
export function HostCode({ id, sessionId }: { id: string; sessionId: string }) {
  const back = `${T}/${id}/session/${sessionId}`;
  return (
    <Sub back={back} eyebrow="Show this to the class" title="Check-in code">
      <HostCodeView read={`/classes/${sessionId}/code`} write={`/classes/${sessionId}/check-in-window`} page={`/resources/academy/check-in/${sessionId}`} />
      <TextLink href={back}>Mark someone manually</TextLink>
    </Sub>
  );
}

export function Complete({ id }: { id: string }) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const msg = useMsg();
  return (
    <WithManage id={id} title="Confirm completion">
      {(m, reload) => {
        const ready = m.learners.filter((l) => l.ready);
        const not = m.learners.filter((l) => l.status === "enrolled" && !l.ready);
        const undo = m.learners.filter((l) => l.undoUntil);
        const chosen = ready.filter((l) => !off.has(l.personId));
        const act = (path: "complete" | "undo", ids: string[], done: string) =>
          void msg.run(async () => {
            await api(`/teach/courses/${id}/${path}`, { method: "POST", body: { personIds: ids } });
            await reload();
            return done;
          });
        return (
          <Sub back={`${T}/${id}`} eyebrow={m.title} title="Confirm completion">
            <h2>Met every rule</h2>
            {ready.map((l) => (
              <Check key={l.personId} on={!off.has(l.personId)} set={(on) => setOff((s) => { const n = new Set(s); if (on) n.delete(l.personId); else n.add(l.personId); return n; })}>{l.fullName}</Check>
            ))}
            {ready.length === 0 && <div className="rs-mut">Nobody is waiting to be confirmed.</div>}
            {msg.view}
            {ready.length > 0 && <Btn disabled={msg.busy || !chosen.length} onClick={() => act("complete", chosen.map((l) => l.personId), `${plural(chosen.length, "learner")} confirmed.`)}>Confirm {plural(chosen.length, "learner")}</Btn>}
            {undo.length > 0 && (
              <>
                <h2>Completed in the last day</h2>
                {undo.map((l) => (
                  <div key={l.personId} className="rs-row">
                    <span className="mid"><b>{l.fullName}</b><span>Can be undone until {when(l.undoUntil!)}</span></span>
                    <button type="button" className="rs-link" disabled={msg.busy} onClick={() => act("undo", [l.personId], "Undone. Any certificate is withdrawn.")}>Undo</button>
                  </div>
                ))}
              </>
            )}
            {not.length > 0 && (
              <>
                <h2>Not yet eligible</h2>
                {not.map((l) => <Row key={l.personId} icon="people" title={l.fullName} sub={l.missing} />)}
              </>
            )}
          </Sub>
        );
      }}
    </WithManage>
  );
}

export function CloseCourse({ id }: { id: string }) {
  const router = useRouter();
  const [sure, setSure] = useState<"archive" | "delete" | null>(null);
  const m = useMsg();
  return (
    <WithCourse id={id} title="Close course">
      {(c, set) => {
        const act = (action: string, done: string) => void m.run(async () => (set(await api<CourseDto>(`/training/${id}/action`, { method: "POST", body: { action } })), setSure(null), done));
        const draft = ["draft", "returned", "pending"].includes(c.state);
        return (
          <Sub back={`${T}/${id}`} eyebrow={c.title} title="Close course">
            {!draft && c.state !== "archived" && (
              <Box>
                <div className="rs-eye">Close enrolment</div>
                <div>No new learners. Current learners continue.</div>
                {c.state === "closed" ? <Btn kind="line" disabled={m.busy} onClick={() => act("reopen", "Enrolment is open again.")}>Open enrolment again</Btn> : <Btn kind="line" disabled={m.busy} onClick={() => act("close", "Enrolment closed.")}>Close enrolment</Btn>}
              </Box>
            )}
            <Box>
              <div className="rs-eye">Archive</div>
              <div>Hidden from Explore. Records and certificates stay valid.</div>
              {c.state === "archived" ? (
                <Btn kind="line" disabled={m.busy} onClick={() => act("restore", "Course restored.")}>Restore course</Btn>
              ) : sure === "archive" ? (
                <div className="rs-g2"><Btn disabled={m.busy} onClick={() => act("archive", "Course archived.")}>Yes, archive it</Btn><Btn kind="line" onClick={() => setSure(null)}>Keep it</Btn></div>
              ) : (
                <Btn kind="line" onClick={() => setSure("archive")}>Archive course</Btn>
              )}
            </Box>
            {m.view}
            {sure === "delete" ? (
              <Box>
                <div style={{ fontWeight: 800, color: "var(--er)" }}>Delete {c.title} for good?</div>
                <div>Its lessons, enrolments and attendance are deleted too. Certificates already issued stay valid.</div>
                <div className="rs-g2">
                  <Btn kind="danger" disabled={m.busy} onClick={() => void m.run(async () => (await api(`/training/${id}`, { method: "DELETE" }), router.replace(T)))}>Delete for good</Btn>
                  <Btn kind="line" onClick={() => setSure(null)}>Keep it</Btn>
                </div>
              </Box>
            ) : (
              <TextBtn style={{ color: "var(--er)" }} onClick={() => setSure("delete")}>Delete course</TextBtn>
            )}
          </Sub>
        );
      }}
    </WithCourse>
  );
}

export function Instructors() {
  const res = useApi<TeachHomeDto>("/teach");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ personId: string; fullName: string }[]>([]);
  const m = useMsg();
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) return setFound([]);
    let live = true;
    const t = setTimeout(() => void api<typeof found>(`/members/search?q=${encodeURIComponent(term)}`).then((r) => live && setFound(r)).catch(() => {}), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);
  const d = res.data;
  if (!d) return <Sub back={T} title="Instructors"><Pending error={res.error} retry={res.reload} /></Sub>;
  const set = (personId: string, name: string, on: boolean) =>
    void m.run(async () => {
      await api("/teach/instructors", { method: "PUT", body: { personId, on } });
      await res.reload();
      setQ("");
      return on ? `${name} can now create courses. You approve each one before learners see it.` : `${name} can no longer create courses. Administrators still manage the ones already made.`;
    });
  const free = found.filter((p) => !d.instructors.some((i) => i.personId === p.personId));
  return (
    <Sub back={T} eyebrow="Administrator" title="Instructors">
      <h2>Courses waiting</h2>
      {d.waiting.map((c) => <Row key={c.id} icon="cap" title={c.title} sub={`From ${c.instructor} · ${plural(c.lessons, "lesson")}`} tag="Review" tone="wn" href={`${T}/${c.id}/approve`} />)}
      {d.waiting.length === 0 && <div className="rs-mut">No courses are waiting.</div>}
      <h2>Approved instructors</h2>
      {d.instructors.map((i) => (
        <div key={i.personId} className="rs-row">
          <span className="mid"><b>{i.fullName}</b><span>Teaches {plural(i.courses, "course")}</span></span>
          <button type="button" className="rs-link" disabled={m.busy} onClick={() => set(i.personId, i.fullName, false)}>Remove</button>
        </div>
      ))}
      {d.instructors.length === 0 && <div className="rs-mut">Administrators can always teach. Add members who should create courses too.</div>}
      <Input label="Add a member as instructor" type="search" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} />
      {free.map((p) => (
        <div key={p.personId} className="rs-row">
          <span className="mid"><b>{p.fullName}</b></span>
          <button type="button" className="rs-link" disabled={m.busy} onClick={() => set(p.personId, p.fullName, true)}>Approve</button>
        </div>
      ))}
      {m.view}
    </Sub>
  );
}
