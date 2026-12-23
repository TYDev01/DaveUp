"use client";
// The Academy for learners: my learning, finding courses, a course and its
// lessons, in-person classes, check-in and my attendance.
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { COURSE_FORMAT_LABEL, LESSON_KIND_LABEL, naira, type CourseDto, type CourseListDto, type CourseSummaryDto, type IntakeDto, type LessonDto, type QuizResultDto } from "@daveup/shared";
import { VideoEmbed, sizeLabel } from "@/components/library/kit";
import { api, useApi } from "@/lib/api";
import { saveBlob } from "@/lib/certificatePdf";
import { saveReminders, loadReminders } from "@/lib/reminders";
import { useSession } from "@/lib/session";
import { MyCertificates } from "./Certificate";
import { Buy, SaleLines, saleTag } from "./Buy";
import { CheckInView } from "./checkin";
import { Area, Bar, Box, Btn, Go, KIND_ICON, Pending, Root, Row, Sub, TextBtn, TextLink, dayOf, journalHref, longWhen, plural, shortDay, useMsg, when } from "./kit";

const A = "/resources/academy";
const isIn = (c: CourseSummaryDto) => c.enrolment?.status === "enrolled" || c.enrolment?.status === "completed";
/** A place that was bought, and has ended or been refunded. */
const isOver = (c: CourseSummaryDto) => c.sale?.access === "ended" && !c.canEdit;

function SubTabs({ on }: { on: "mine" | "explore" | "certificates" }) {
  const t = [["mine", "My learning", A], ["explore", "Explore", `${A}/explore`], ["certificates", "Certificates", `${A}/certificates`]] as const;
  return (
    <nav className="rs-subtabs" aria-label="Academy sections">
      {t.map(([id, label, href]) => (
        <Link key={id} href={href} aria-current={on === id ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}

export function AcademyCertificates() {
  return (
    <Root tab="academy">
      <SubTabs on="certificates" />
      <MyCertificates />
    </Root>
  );
}

export function MyLearning() {
  const list = useApi<CourseListDto>("/training");
  const d = list.data;
  if (!d) return <Root tab="academy">{list.error?.status === 403 ? null : <SubTabs on="mine" />}<Pending error={list.error} retry={list.reload} /></Root>;
  const mine = d.courses.filter((c) => c.enrolment?.status === "enrolled" && !isOver(c));
  const over = d.courses.filter((c) => c.enrolment?.status === "enrolled" && isOver(c));
  const online = mine.filter((c) => c.format !== "in_person");
  const classes = mine.filter((c) => c.format === "in_person");
  const waiting = d.courses.filter((c) => c.enrolment?.status === "requested" || c.enrolment?.status === "waiting");
  const done = d.courses.filter((c) => c.enrolment?.status === "completed");
  // The course already under way comes first.
  const current = [...online].sort((a, b) => Number(b.completedCount > 0) - Number(a.completedCount > 0))[0];
  return (
    <Root tab="academy">
      <SubTabs on="mine" />
      {current && <Continue c={current} />}
      {online.length > 1 && (
        <>
          <h2>Online</h2>
          {online.filter((c) => c !== current).map((c) => <Row key={c.id} icon="cap" title={c.title} sub={`${c.completedCount} of ${plural(c.lessonCount, "step")} done`} href={`${A}/${c.id}`} />)}
        </>
      )}
      {classes.length > 0 && (
        <>
          <h2>In person</h2>
          {classes.map((c) => <Row key={c.id} icon="cap" title={c.title} sub={plural(c.sessionCount, "session")} href={`${A}/${c.id}`} />)}
        </>
      )}
      {waiting.length > 0 && (
        <>
          <h2>Waiting</h2>
          {waiting.map((c) => <Row key={c.id} icon="cap" title={c.title} sub={c.enrolment!.status === "requested" ? "Waiting for an instructor to approve you" : "On the waiting list"} href={`${A}/${c.id}`} />)}
        </>
      )}
      {over.length > 0 && (
        <>
          <h2>Access ended</h2>
          {over.map((c) => <Row key={c.id} icon="lock" title={c.title} sub="Your progress is kept" href={`${A}/${c.id}`} />)}
        </>
      )}
      {done.length > 0 && (
        <>
          <h2>Completed</h2>
          {done.map((c) => (
            <Row key={c.id} icon="cap" title={c.title} sub={`${c.enrolment!.completedAt ? dayOf(c.enrolment!.completedAt) : ""}${c.enrolment!.certificateCode ? ". Certificate ready" : ""}`} tag="Done" href={c.enrolment!.certificateCode ? `/resources/certificates/${c.enrolment!.certificateCode}` : `${A}/${c.id}`} />
          ))}
        </>
      )}
      {mine.length + waiting.length + over.length + done.length === 0 && (
        <>
          <Box>
            <div className="rs-lead">Nothing started yet</div>
            <div className="rs-mut">{d.courses.length ? "Choose a course and it appears here with your progress." : "Courses from your organization appear here once they are published."}</div>
          </Box>
          {d.courses.length > 0 && <Go href={`${A}/explore`}>Explore courses</Go>}
        </>
      )}
      {d.canTeach && (
        <>
          <h2>Instructors and admins only</h2>
          <Row icon="teach" title="Teaching" sub="Create and manage courses" href="/resources/teach" />
        </>
      )}
    </Root>
  );
}

function Continue({ c }: { c: CourseSummaryDto }) {
  const full = useApi<CourseDto>(`/training/${c.id}`);
  const next = full.data?.lessons.find((l) => !l.completed);
  return (
    <Box>
      <div className="rs-eye ac">Continue learning · {COURSE_FORMAT_LABEL[c.format]}</div>
      <div className="rs-lead">{c.title}</div>
      <div className="rs-mut">
        {c.completedCount} of {plural(c.lessonCount, "step")} done.{next ? ` Next: ${next.title}${next.minutes ? `, ${next.minutes} min` : ""}` : ""}
      </div>
      <Bar value={c.completedCount} max={c.lessonCount} label="Course progress" />
      <Go href={`${A}/${c.id}`}>{c.completedCount ? "Resume" : "Start"}</Go>
    </Box>
  );
}

export function Explore() {
  const list = useApi<CourseListDto>("/training");
  const d = list.data;
  const section = (title: string, items: CourseSummaryDto[]) =>
    items.length > 0 && (
      <>
        <div className="rs-mut">{title}</div>
        {items.map((c) => (
          <Row
            key={c.id}
            icon="cap"
            title={c.title}
            sub={`${COURSE_FORMAT_LABEL[c.format]} · ${isIn(c) ? "Enrolled" : c.format === "in_person" ? plural(c.sessionCount, "session") : plural(c.lessonCount, "lesson")}`}
            tag={c.state === "live" ? (saleTag(c.sale, false) ?? "Free") : c.state === "closed" ? "Closed" : "Draft"}
            tone={c.state === "live" ? "ok" : "wn"}
            href={`${A}/${c.id}`}
          />
        ))}
      </>
    );
  const open = d?.courses.filter((c) => c.state !== "archived" && (c.published || c.canEdit)) ?? [];
  return (
    <Root tab="academy">
      <SubTabs on="explore" />
      {!d ? (
        <Pending error={list.error} retry={list.reload} />
      ) : (
        <>
          {section(`Courses from ${d.rights.orgName ?? "your organization"}`, open.filter((c) => c.scope === "org"))}
          {section("Courses from DaveUp", open.filter((c) => c.scope === "daveup"))}
          {open.length === 0 && (
            <Box>
              <div className="rs-lead">No courses yet</div>
              <div className="rs-mut">Courses from your organization and DaveUp appear here once they are published.</div>
            </Box>
          )}
        </>
      )}
    </Root>
  );
}

// ---- One course ----

/** Loads a course for a screen, showing the loading and error states. */
function WithCourse({ id, back, title, children }: { id: string; back: string; title: string; children: (c: CourseDto, set: (c: CourseDto) => void, reload: () => Promise<void>) => ReactNode }) {
  const res = useApi<CourseDto>(`/training/${id}`);
  if (!res.data) return <Sub back={back} title={title}><Pending error={res.error} retry={res.reload} /></Sub>;
  return <>{children(res.data, res.setData, res.reload)}</>;
}

/** Details before enrolling, or the course's home once you are in. */
export function CoursePage({ id }: { id: string }) {
  return (
    <WithCourse id={id} back={A} title="Course">
      {(c, set) => {
        const st = c.enrolment?.status;
        if (st === "completed") return <Finished c={c} />;
        if (isOver(c)) return <Ended c={c} />;
        if (st === "enrolled") return <CourseHome c={c} />;
        return <Details c={c} set={set} />;
      }}
    </WithCourse>
  );
}

/** Bought before, and now over. */
function Ended({ c }: { c: CourseDto }) {
  const placed = c.enrolment?.status === "enrolled" || c.enrolment?.status === "completed";
  const [again, setAgain] = useState(false);
  // Without a place, they choose a class again like anyone else.
  if (again) return <Details c={c} />;
  return (
    <Sub back={A} eyebrow={COURSE_FORMAT_LABEL[c.format]} title={c.title}>
      <EndedNote />
      {c.sale!.onSale && (placed ? <><SaleLines sale={c.sale!} org={c.sellerName} /><Buy kind="course" id={c.id} sale={c.sale!} label="Buy again" /></> : <Btn onClick={() => setAgain(true)}>See the course</Btn>)}
      <Go href="/purchases" kind="line">My purchases</Go>
    </Sub>
  );
}
const EndedNote = () => (
  <Box>
    <div className="rs-lead">Your access has ended</div>
    <div className="rs-mut">Your access period ended, or the payment was refunded. Your own notes and any certificate you earned are kept.</div>
  </Box>
);

/** What finishing takes, in words. */
export function finishRule(c: Pick<CourseDto, "rules" | "lessons" | "intakes">): string {
  const r = c.rules;
  const has = (...k: LessonDto["kind"][]) => c.lessons.some((l) => k.includes(l.kind));
  const need = [
    r.lessons && has("video", "reading") && "finish all lessons",
    r.quiz && has("quiz") && "pass the quiz",
    r.live && has("live") && "attend the live session",
    r.assignment && has("assignment") && "have your assignment accepted",
    r.sessions > 0 && `attend ${plural(r.sessions, "class", "classes")}`,
    r.confirm && "be confirmed by your instructor",
  ].filter(Boolean) as string[];
  if (!need.length) return "";
  const text = need.length > 1 ? `${need.slice(0, -1).join(", ")} and ${need.at(-1)}` : need[0]!;
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`;
}

export const minutesOf = (ls: LessonDto[]) => ls.reduce((n, l) => n + (l.minutes ?? 0), 0);
const about = (min: number) => (min ? `About ${min < 60 ? plural(min, "minute") : plural(Math.round(min / 60), "hour")}` : "");

export function Details({ c, set, preview }: { c: CourseDto; set?: (c: CourseDto) => void; preview?: string }) {
  const m = useMsg();
  const [intake, setIntake] = useState<string | null>(c.intakes.find((i) => i.open && i.placesLeft > 0)?.id ?? null);
  const st = c.enrolment?.status;
  const classes = c.format !== "online" && c.intakes.length > 0;
  const blocked = !!c.requires && !c.requires.done;
  const chosen = c.intakes.find((i) => i.id === intake);
  const enrol = (intakeId: string | null) =>
    m.run(async () => {
      const x = await api<CourseDto>(`/training/${c.id}/enrol`, { method: "POST", body: { intakeId } });
      set?.(x);
    });
  const rule = finishRule(c);
  return (
    <Sub back={preview ?? `${A}/explore`} eyebrow={preview ? "Preview: what learners see" : `${COURSE_FORMAT_LABEL[c.format]} · ${c.sale ? naira(c.sale.amountKobo) : "Free"}`} title={c.title}>
      <Box>
        <div className="rs-lead" style={{ fontSize: 16 }}>
          {[c.format !== "in_person" && plural(c.lessonCount, "lesson"), c.format !== "online" && c.sessionCount > 0 && plural(c.sessionCount, "session"), about(minutesOf(c.lessons))].filter(Boolean).join(" · ")}
        </div>
        {c.summary && <div className="rs-mut" style={{ whiteSpace: "pre-wrap" }}>{c.summary}</div>}
        {c.instructor && <div className="rs-sm">Instructor: {c.instructor}</div>}
      </Box>
      {c.outcomes && (
        <Box>
          <div className="rs-eye">You will learn</div>
          {c.outcomes.split("\n").filter((l) => l.trim()).map((l) => <div key={l}>{l}</div>)}
        </Box>
      )}
      {c.requires && (
        <>
          <h2>Before you start</h2>
          <Row icon="cap" title={c.requires.title} sub="Required for this class" tag={c.requires.done ? "Done" : "Not done"} tone={c.requires.done ? "ok" : "wn"} href={c.requires.done ? undefined : `${A}/${c.requires.id}`} />
        </>
      )}
      {(rule || c.certificate) && (
        <Box>
          <div className="rs-eye">To finish</div>
          {rule && <div>{rule}</div>}
          {c.certificate && <div className="rs-mut">Certificate on completion</div>}
        </Box>
      )}
      {c.lessons.length > 0 && (
        <>
          <h2>Lessons</h2>
          {c.lessons.map((l) => <Row key={l.id} icon={KIND_ICON[l.kind]} title={l.title} sub={lessonLine(l)} tag={l.preview && c.sale ? "Free preview" : null} locked={!preview && !(l.preview && c.sale)} href={l.preview && c.sale && !preview ? `${A}/${c.id}/lesson/${l.id}` : undefined} />)}
        </>
      )}
      {st === "requested" ? (
        <Box>
          <div className="rs-lead">Request sent</div>
          <div className="rs-mut">You are told when an instructor answers.</div>
        </Box>
      ) : st === "waiting" ? (
        <Box>
          <div className="rs-lead">You are on the waiting list</div>
          <div className="rs-mut">This does not enrol you. You get a place, and an email, as soon as one opens.</div>
        </Box>
      ) : preview ? null : c.state !== "live" ? (
        <Box><div>{c.state === "closed" ? "Enrolment is closed for now." : "This course is not open to learners yet."}</div></Box>
      ) : (
        <>
          {st === "declined" && <Box><div>Your last request was not approved. You can ask again, or speak with your instructor.</div></Box>}
          {classes && (
            <>
              <h2>Choose an intake</h2>
              {c.intakes.map((i) => <Intake key={i.id} i={i} on={i.id === intake} pick={() => setIntake(i.id)} />)}
            </>
          )}
          {c.format === "in_person" && !classes && <Box><div>No intake is open yet. Check again soon.</div></Box>}
          {c.sale && c.sale.access !== "active" ? (
            <>
              <SaleLines sale={c.sale} org={c.sellerName} />
              <Buy kind="course" id={c.id} sale={c.sale} intakeId={classes ? intake : null} label="Buy course" blocked={blocked ? `Finish ${c.requires!.title} first` : classes ? (!chosen ? "Choose an intake" : chosen.placesLeft === 0 ? "This class is full" : null) : c.format === "in_person" ? "No intake is open" : null} />
            </>
          ) : (
          <>
          {c.sale && <Box><div>You have already paid for this course.</div></Box>}
          {m.view}
          <Btn disabled={m.busy || blocked || (classes ? !chosen : c.format === "in_person")} onClick={() => void enrol(classes ? intake : null)}>
            {blocked ? `Finish ${c.requires!.title} first` : chosen && chosen.placesLeft === 0 ? "Join waiting list" : c.rules.approve ? "Ask to enrol" : classes || c.sale ? "Enrol" : "Enrol free"}
          </Btn>
          </>
          )}
        </>
      )}
      {(st === "requested" || st === "waiting") && <Leave c={c} label={st === "waiting" ? "Leave the waiting list" : "Withdraw my request"} />}
      {c.canEdit && !preview && <TextLink href={`/resources/teach/${c.id}`}>Manage this course</TextLink>}
    </Sub>
  );
}

function Intake({ i, on, pick }: { i: IntakeDto; on: boolean; pick: () => void }) {
  return (
    <button type="button" className="rs-card" style={{ textAlign: "left", borderWidth: 2, borderColor: on ? "var(--rac)" : undefined }} aria-pressed={on} disabled={!i.open} onClick={pick}>
      <span style={{ fontSize: 16, fontWeight: 800 }}>{i.name}</span>
      <span className="rs-mut">{i.startsAt ? `${plural(i.sessions.length, "session")} from ${longWhen(i.startsAt)}` : ""}</span>
      <span className="rs-mut">{i.venue}</span>
      <span style={{ fontWeight: 700, color: !i.open || i.placesLeft === 0 ? "var(--wn)" : "var(--ok)" }}>
        {!i.open ? "Enrolment has closed" : i.placesLeft === 0 ? "Full. You can join the waiting list" : `${plural(i.placesLeft, "place")} left`}
        {on && i.open ? " · Selected" : ""}
      </span>
    </button>
  );
}

function Leave({ c, label }: { c: CourseDto; label: string }) {
  const m = useMsg();
  const router = useRouter();
  return (
    <>
      {m.view}
      <TextBtn disabled={m.busy} onClick={() => void m.run(async () => (await api(`/training/${c.id}/leave`, { method: "POST" }), router.push(A)))}>{label}</TextBtn>
    </>
  );
}

const lessonLine = (l: LessonDto) =>
  [
    l.kind !== "live" && LESSON_KIND_LABEL[l.kind],
    l.kind === "quiz" && l.quiz ? `Pass mark ${l.quiz.passMark} of ${l.quiz.questions.length}` : null,
    l.kind === "live" && l.live ? when(l.live.startsAt) : null,
    l.kind === "assignment" && l.assignment?.due ? `Due ${dayOf(l.assignment.due)}` : null,
    l.minutes ? `${l.minutes} min` : null,
  ].filter(Boolean).join(" · ");

/** Lessons grouped by module, keeping their order. */
export function byModule(ls: LessonDto[]): [string, LessonDto[]][] {
  const out: [string, LessonDto[]][] = [];
  for (const l of ls) {
    const last = out.at(-1);
    if (last && last[0] === l.module) last[1].push(l);
    else out.push([l.module, [l]]);
  }
  return out;
}

function LessonList({ c }: { c: CourseDto }) {
  const next = c.lessons.find((l) => !l.completed);
  return (
    <>
      {byModule(c.lessons).map(([name, ls], i) => (
        <div key={i} style={{ display: "contents" }}>
          <h2>{name || "Lessons"}</h2>
          {ls.map((l) => {
            const asg = l.assignment?.status;
            const tag = l.completed ? "Done" : asg === "changes" ? "Changes" : asg === "submitted" ? "In review" : l === next ? "Next" : l.kind === "live" ? "Live" : null;
            return <Row key={l.id} icon={KIND_ICON[l.kind]} title={l.title} sub={lessonLine(l)} tag={tag} tone={l.completed ? "ok" : asg === "changes" || l.kind === "live" ? "wn" : "t2"} href={`${A}/${c.id}/lesson/${l.id}`} />;
          })}
        </div>
      ))}
    </>
  );
}

function Classes({ c }: { c: CourseDto }) {
  const i = c.intakes.find((x) => x.id === c.enrolment?.intakeId);
  if (!i) return null;
  const went = i.sessions.filter((s) => s.present).length;
  const next = i.sessions.find((s) => s.present === null && new Date(s.startsAt).getTime() > Date.now() - 4 * 3_600_000);
  const open = i.sessions.find((s) => s.checkinOpen && !s.present);
  return (
    <>
      <Box>
        <div className="rs-lead" style={{ fontSize: 17 }}>{went} of {plural(i.sessions.length, "session")} attended</div>
        <Bar value={went} max={i.sessions.length} label="Sessions attended" />
        <div className="rs-sm">{i.name} · {i.venue}</div>
      </Box>
      <h2>Sessions</h2>
      {i.sessions.map((s) => (
        <Row key={s.id} icon="calendar" title={s.title} sub={s.present === null ? when(s.startsAt) : `${shortDay(s.startsAt)}. ${s.present ? "Attended" : "Absent"}`} tag={s.present ? "Done" : s.present === false ? "Absent" : s === next ? "Next" : null} tone={s.present ? "ok" : s.present === false ? "wn" : "t2"} />
      ))}
      {(open ?? (i.selfCheckin ? next : undefined)) && <Go href={`${A}/check-in/${(open ?? next)!.id}`}>{open ? "Check in now" : "Check in to the next class"}</Go>}
    </>
  );
}

function CourseHome({ c }: { c: CourseDto }) {
  const next = c.lessons.find((l) => !l.completed && l.assignment?.status !== "submitted");
  const left = minutesOf(c.lessons.filter((l) => !l.completed));
  const attends = c.format !== "online" || c.lessons.some((l) => l.kind === "live");
  const rule = finishRule(c);
  return (
    <Sub back={A} eyebrow={c.format === "in_person" ? "My progress" : "Online course"} title={c.title}>
      {c.lessons.length > 0 && (
        <>
          <Box>
            <div className="rs-mut">{c.completedCount} of {plural(c.lessonCount, "step")}{left ? ` · About ${plural(left, "minute")} left` : ""}</div>
            <Bar value={c.completedCount} max={c.lessonCount} label="Course progress" />
            {c.instructor && <div className="rs-sm">Instructor: {c.instructor}</div>}
          </Box>
          {next && <Go href={`${A}/${c.id}/lesson/${next.id}`}>{c.completedCount ? "Resume" : "Start"}: {next.title}</Go>}
        </>
      )}
      {c.sale?.until && <div className="rs-sm">Access until {dayOf(c.sale.until)}</div>}
      <Classes c={c} />
      <LessonList c={c} />
      {rule && (
        <>
          <h2>{c.certificate ? "To earn your certificate" : "To finish"}</h2>
          <div className="rs-mut">{rule}</div>
        </>
      )}
      {attends && <Go href={`${A}/${c.id}/attendance`} kind="line">My attendance</Go>}
      <TextLink href={`${A}/${c.id}/leave`}>Leave this {c.format === "in_person" ? "class" : "course"}</TextLink>
      {c.canEdit && <TextLink href={`/resources/teach/${c.id}`}>Manage this course</TextLink>}
    </Sub>
  );
}

function Finished({ c }: { c: CourseDto }) {
  const { me } = useSession();
  const first = me?.person.fullName?.split(/\s+/)[0] ?? "";
  return (
    <Sub back={A} eyebrow={c.title} title="Course completed">
      <Box>
        <div className="rs-lead">Well done{first ? `, ${first}` : ""}</div>
        <div className="rs-mut">You finished {c.title}{c.enrolment?.completedAt ? ` on ${dayOf(c.enrolment.completedAt)}` : ""}.</div>
        {c.lessonCount > 0 && <Bar value={c.completedCount} max={c.lessonCount} label="Course progress" />}
        {c.enrolment?.certificateCode && <div>Your certificate is ready.</div>}
      </Box>
      {c.enrolment?.certificateCode && <Go href={`/resources/certificates/${c.enrolment.certificateCode}`}>View certificate</Go>}
      <Go href={`${A}/explore`} kind="line">Explore more courses</Go>
      {isOver(c) ? (
        <>
          <EndedNote />
          {c.sale!.onSale && <><SaleLines sale={c.sale!} org={c.sellerName} /><Buy kind="course" id={c.id} sale={c.sale!} label="Buy again" /></>}
        </>
      ) : (
        <>
          <Classes c={c} />
          <LessonList c={c} />
        </>
      )}
      {c.canEdit && <TextLink href={`/resources/teach/${c.id}`}>Manage this course</TextLink>}
    </Sub>
  );
}

export function LeaveCourse({ id }: { id: string }) {
  const m = useMsg();
  const [left, setLeft] = useState(false);
  const back = `${A}/${id}`;
  return (
    <WithCourse id={id} back={back} title="Leave">
      {(c) => {
        const word = c.format === "in_person" ? "class" : "course";
        if (left)
          return (
            <Sub back={A} eyebrow={c.title} title={`Left the ${word}`}>
              <Box>
                <div className="rs-lead">You left this {word}.</div>
                <div className="rs-mut">{c.sale ? "What you paid for still counts: you can enrol again without paying until it ends." : "You can enrol again when places are open."}</div>
              </Box>
              <Go href={A}>Back to Academy</Go>
            </Sub>
          );
        return (
          <Sub back={back} eyebrow={c.title} title={`Leave this ${word}?`}>
            <Box>
              <div>{c.enrolment?.intakeId ? "You will lose your place. Your instructor is told." : "Your instructor is told."}</div>
              <div className="rs-mut">Your progress and attendance are kept in case you come back.</div>
            </Box>
            {m.view}
            <Go href={back}>Keep my place</Go>
            <Btn kind="danger" disabled={m.busy} onClick={() => void m.run(async () => (await api(`/training/${id}/leave`, { method: "POST" }), setLeft(true)))}>Leave {word}</Btn>
          </Sub>
        );
      }}
    </WithCourse>
  );
}

// ---- Lessons ----

export function LessonPage({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  return (
    <WithCourse id={courseId} back={`${A}/${courseId}`} title="Lesson">
      {(c, _set, reload) => {
        const i = c.lessons.findIndex((l) => l.id === lessonId);
        const l = c.lessons[i];
        const back = `${A}/${courseId}`;
        if (l?.preview && c.sale && (!isIn(c) || isOver(c)))
          return (
            <Sub back={back} eyebrow="Free preview" title={l.title}>
              <Player url={l.videoUrl} file={l.file} title={l.title} />
              {l.body && <Box><div className="rs-text">{l.body}</div></Box>}
              {l.file && !l.file.mime.startsWith("video/") && <FileRow file={l.file} />}
              {l.transcript && <Box><div className="rs-eye">Transcript</div><div className="rs-text" style={{ fontSize: 13 }}>{l.transcript}</div></Box>}
              <div className="rs-sm">Preview only. Buy the course to open the other lessons.</div>
              <Go href={back}>Back to course details</Go>
            </Sub>
          );
        if (l && isOver(c)) return <Sub back={back} title={l.title}><EndedNote /><Go href={back}>Back to the course</Go></Sub>;
        if (!l || !isIn(c)) return <Sub back={back} title={l?.title ?? "Lesson"}><Box>{l ? c.sale ? "Buy this course to open its lessons." : "Enrol in this course to open its lessons." : "This lesson is no longer in the course."}</Box><Go href={back}>Back to the course</Go></Sub>;
        const prev = c.lessons[i - 1];
        const next = c.lessons[i + 1];
        const nextHref = next ? `${A}/${courseId}/lesson/${next.id}` : back;
        const p = { c, l, reload, nextHref, last: !next };
        return (
          <Sub back={back} eyebrow={`Step ${i + 1} of ${c.lessons.length} · ${LESSON_KIND_LABEL[l.kind]}`} title={l.title}>
            {l.kind === "quiz" ? <Quiz {...p} prev={prev} /> : l.kind === "assignment" ? <Assignment {...p} /> : l.kind === "live" ? <Live {...p} /> : <ReadOrWatch {...p} />}
            {prev && l.kind === "reading" && <TextLink href={`${A}/${courseId}/lesson/${prev.id}`}>Previous lesson</TextLink>}
          </Sub>
        );
      }}
    </WithCourse>
  );
}
type L = { c: CourseDto; l: LessonDto; reload: () => Promise<void>; nextHref: string; last: boolean };

/** A video: our own player for uploads, or the site's player for links. */
export function Player({ url, file, title }: { url: string | null; file: { url: string; mime: string } | null; title: string }) {
  if (file?.mime.startsWith("video/")) return <div className="rs-video"><video src={`${file.url}?inline=1`} controls playsInline preload="metadata" aria-label={title} /></div>;
  return url ? <VideoEmbed url={url} title={title} /> : null;
}

export function FileRow({ file }: { file: { url: string; name: string; size: number } }) {
  return (
    <a href={`${file.url}?inline=1`} target="_blank" rel="noopener" style={{ display: "contents" }}>
      <Row icon="folder" title={file.name} sub={`Open the file · ${sizeLabel(file.size)}`} />
    </a>
  );
}

function ReadOrWatch({ c, l, nextHref, last }: L) {
  const m = useMsg();
  const router = useRouter();
  const go = () =>
    m.run(async () => {
      if (!l.completed) await api(`/lessons/${l.id}/progress`, { method: "PUT", body: { done: true } });
      router.push(nextHref);
    });
  const isVideo = !!l.file?.mime.startsWith("video/");
  return (
    <>
      <Player url={l.videoUrl} file={l.file} title={l.title} />
      {l.body && <Box><div className="rs-text">{l.body}</div></Box>}
      {l.file && !isVideo && <FileRow file={l.file} />}
      {l.transcript && (
        <Box>
          <div className="rs-eye">Transcript</div>
          <div className="rs-text" style={{ fontSize: 13 }}>{l.transcript}</div>
        </Box>
      )}
      <Go href={journalHref("note", `${c.title}: ${l.title}`)} kind="line">Take notes in Journal</Go>
      {m.view}
      <Btn disabled={m.busy} onClick={() => void go()}>{l.completed ? (last ? "Back to the course" : "Next lesson") : last ? "Mark complete" : "Mark complete and continue"}</Btn>
      {l.completed && (
        <TextBtn disabled={m.busy} onClick={() => void m.run(async () => (await api(`/lessons/${l.id}/progress`, { method: "PUT", body: { done: false } }), router.push(`${A}/${c.id}`)))}>Mark as not done</TextBtn>
      )}
    </>
  );
}

function Quiz({ c, l, nextHref, prev, reload }: L & { prev?: LessonDto }) {
  const qs = l.quiz?.questions ?? [];
  const tries = l.quiz?.tries ?? 0;
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [res, setRes] = useState<QuizResultDto | null>(null);
  const m = useMsg();
  const q = qs[i];
  const spent = !l.completed && tries > 0 && (l.quiz?.triesUsed ?? 0) >= tries && !res;
  const go = () => {
    if (answers[i] === undefined) return m.say("Choose an answer first.", true);
    if (i < qs.length - 1) return void (setI(i + 1), m.say(""));
    void m.run(async () => {
      setRes(await api<QuizResultDto>(`/lessons/${l.id}/quiz`, { method: "POST", body: { answers } }));
      void reload();
    });
  };
  const again = () => (setRes(null), setAnswers([]), setI(0), m.say(""));
  const review = prev && <TextLink href={`${A}/${c.id}/lesson/${prev.id}`}>Review the lesson</TextLink>;
  if (res)
    return (
      <>
        <Box>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{res.passed ? "Passed" : "Not passed yet"}</div>
          <div style={{ fontSize: 15 }}>{res.correct} of {res.total} correct. Pass mark: {res.passMark}.</div>
          <div className="rs-mut">
            {res.passed ? "Your result is saved." : res.triesLeft === 0 ? "You have used every try. Ask your instructor for help." : `Review the lesson, then try again.${res.triesLeft ? ` ${plural(res.triesLeft, "try", "tries")} left.` : ""}`}
          </div>
        </Box>
        {res.review.map((r, k) => (
          <Box key={k}>
            <div style={{ fontWeight: 800 }}>{qs[k]?.text}</div>
            <div style={{ fontWeight: 700, color: r.right ? "var(--ok)" : "var(--wn)" }}>{r.right ? "Correct" : "Not correct"}</div>
            {r.why && <div className="rs-mut">{r.why}</div>}
          </Box>
        ))}
        {res.passed ? <Go href={nextHref}>Continue</Go> : res.triesLeft !== 0 && <Btn onClick={again}>Try again</Btn>}
        {review}
      </>
    );
  if (l.completed || spent)
    return (
      <>
        <Box>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{l.completed ? "Passed" : "No tries left"}</div>
          <div className="rs-mut">{l.completed ? "Your result is saved." : "You have used every try. Ask your instructor for help."}</div>
        </Box>
        <Go href={nextHref}>Continue</Go>
        {review}
      </>
    );
  if (!q) return <Box>This quiz has no questions yet.</Box>;
  return (
    <>
      <Box>
        <div className="rs-eye ac">Question {i + 1} of {qs.length}</div>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{q.text}</div>
      </Box>
      {q.options.map((o, k) => (
        <button key={k} type="button" className="rs-opt" aria-pressed={answers[i] === k} onClick={() => (setAnswers((a) => Object.assign([...a], { [i]: k })), m.say(""))}>{o}</button>
      ))}
      {m.view}
      <Btn disabled={m.busy} onClick={go}>{i === qs.length - 1 ? "Submit quiz" : "Next question"}</Btn>
      {review}
    </>
  );
}

function Assignment({ l, nextHref, reload }: L) {
  const a = l.assignment!;
  const m = useMsg();
  const [text, setText] = useState(a.body);
  const send = (submit: boolean) => {
    if (submit && !text.trim()) return m.say("Write your answer before you submit.", true);
    void m.run(async () => {
      await api(`/lessons/${l.id}/submission`, { method: "PUT", body: { body: text, submit } });
      await reload();
      return submit ? "Waiting for instructor review." : "Draft saved.";
    });
  };
  return (
    <>
      {a.status === "changes" && a.comment && (
        <Box>
          <div className="rs-eye" style={{ color: "var(--wn)" }}>From your instructor</div>
          <div className="rs-text">{a.comment}</div>
        </Box>
      )}
      <Box>
        <div className="rs-text">{l.body}</div>
        {a.due && <div className="rs-mut">Due {dayOf(a.due)}</div>}
        <div className="rs-sm">Only you and your instructors can read this.</div>
      </Box>
      {a.status === "accepted" ? (
        <>
          <Box>
            <div className="rs-eye" style={{ color: "var(--ok)" }}>Accepted</div>
            <div className="rs-text">{a.body}</div>
            {a.comment && <div className="rs-mut">Your instructor: {a.comment}</div>}
          </Box>
          <Go href={nextHref}>Continue</Go>
        </>
      ) : (
        <>
          <Area label="My answer" rows={7} maxLength={20000} placeholder="Start writing" value={text} onChange={(e) => (setText(e.target.value), m.say(""))} />
          {m.view}
          <div className="rs-g2">
            <Btn kind="line" disabled={m.busy} onClick={() => send(false)}>Save draft</Btn>
            <Btn disabled={m.busy || (a.status === "submitted" && text === a.body)} onClick={() => send(true)}>{a.status === "submitted" && text === a.body ? "Submitted" : a.status === "changes" ? "Resubmit" : "Submit to instructor"}</Btn>
          </div>
        </>
      )}
    </>
  );
}

function Live({ c, l, nextHref }: L) {
  const s = l.live;
  const m = useMsg();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  if (!s) return <Box>No time is set for this session yet.</Box>;
  const start = new Date(s.startsAt).getTime();
  const end = start + s.minutes * 60_000;
  const open = now >= start - 10 * 60_000 && now < end + 30 * 60_000;
  const calendar = () => {
    const t = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
    const esc = (x: string) => x.replace(/([\\,;])/g, "\\$1").replace(/\n/g, "\\n");
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DaveUp//Academy//EN", "BEGIN:VEVENT", `UID:${s.sessionId}@daveup.app`, `DTSTAMP:${t(Date.now())}`, `DTSTART:${t(start)}`, `DTEND:${t(end)}`, `SUMMARY:${esc(l.title)}`, `DESCRIPTION:${esc(`${c.title}\n${window.location.href}`)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    saveBlob(new Blob([ics], { type: "text/calendar" }), "daveup-session.ics");
    m.say("Open the downloaded file to add it to your calendar.");
  };
  const remind = () => {
    const at = new Date(start - 15 * 60_000);
    if (at.getTime() < Date.now()) return m.say("The session is about to start.", true);
    const pad = (n: number) => String(n).padStart(2, "0");
    saveReminders([...loadReminders(), { id: crypto.randomUUID(), title: `${l.title} starts in 15 minutes`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, repeat: "once", type: "notification", snoozeMinutes: 5, sound: true, link: "none", on: true, date: at.toLocaleDateString("en-CA") }]);
    m.say("Reminder set on this device, 15 minutes before.");
  };
  return (
    <>
      <Box>
        <div className="rs-lead" style={{ fontSize: 16 }}>{longWhen(s.startsAt)}</div>
        <div className="rs-mut">{s.minutes} minutes · Host: {s.host} · Online</div>
        {l.body && <div className="rs-text">{l.body}</div>}
      </Box>
      {s.present ? (
        <Box><div style={{ fontWeight: 800, color: "var(--ok)" }}>You attended this session</div></Box>
      ) : now > end + 30 * 60_000 ? (
        <Box>
          <div className="rs-lead">This session has ended</div>
          <div className="rs-mut">If you were there, ask your instructor to mark you present.</div>
        </Box>
      ) : (
        <>
          {s.link ? open ? <Go href={s.link}>Join the session</Go> : <div className="rs-mut">The join button opens 10 minutes before the start.</div> : <div className="rs-mut">Your instructor will share how to join.</div>}
          {open && <Go href={`${A}/check-in/${s.sessionId}`} kind="line">Check in with a code</Go>}
          {now < start && (
            <div className="rs-g2">
              <Btn kind="line" onClick={calendar}>Add to calendar</Btn>
              <Btn kind="line" onClick={remind}>Set a reminder</Btn>
            </div>
          )}
        </>
      )}
      {m.view}
      <TextLink href={`${A}/${c.id}/attendance`}>My attendance</TextLink>
      {s.present && <Go href={nextHref}>Continue</Go>}
    </>
  );
}

// ---- Attendance and check-in ----

export function MyAttendance({ id }: { id: string }) {
  const back = `${A}/${id}`;
  const m = useMsg();
  const [note, setNote] = useState("");
  return (
    <WithCourse id={id} back={back} title="My attendance">
      {(c) => {
        const classes = c.intakes.find((i) => i.id === c.enrolment?.intakeId)?.sessions ?? [];
        const live = c.lessons.filter((l) => l.live);
        const tag = (p: boolean | null) => ({ tag: p ? "Present" : p === false ? "Absent" : "Not marked", tone: p ? ("ok" as const) : p === false ? ("wn" as const) : ("t2" as const) });
        const send = () => {
          if (!note.trim()) return m.say("Describe what is wrong.", true);
          void m.run(async () => {
            const conv = await api<{ id: string }>("/conversations/direct", { method: "POST", body: { personId: c.instructorId } });
            await api(`/conversations/${conv.id}/messages`, { method: "POST", body: { body: `About my attendance in ${c.title}: ${note.trim()}` } });
            setNote("");
            return "Sent to the instructor as a message in Spaces.";
          });
        };
        return (
          <Sub back={back} eyebrow={c.title} title="My attendance">
            {classes.map((s) => <Row key={s.id} icon="calendar" title={s.title} sub={`${shortDay(s.startsAt)}${s.method ? ` · ${s.method === "code" ? "Checked in with the code" : "Marked by instructor"}` : ""}`} {...tag(s.present)} />)}
            {live.map((l) => <Row key={l.id} icon="live" title={l.title} sub={`Online · ${shortDay(l.live!.startsAt)}`} {...tag(l.live!.present)} />)}
            {classes.length + live.length === 0 && <Box>This course has no sessions to attend.</Box>}
            <div className="rs-sm">Only you, and the instructors allowed to manage attendance, see your record.</div>
            {c.instructorId && !c.canEdit && (
              <>
                <Area label="Something wrong? Tell the instructor" maxLength={1000} value={note} onChange={(e) => (setNote(e.target.value), m.say(""))} />
                <Btn kind="line" disabled={m.busy} onClick={send}>Report a mistake</Btn>
                {m.view}
              </>
            )}
          </Sub>
        );
      }}
    </WithCourse>
  );
}

export function CheckIn({ sessionId }: { sessionId: string }) {
  const [done, setDone] = useState<{ at: string; title: string; courseId: string } | null>(null);
  if (done)
    return (
      <Sub back={`${A}/${done.courseId}`} eyebrow={done.title} title="Checked in">
        <Box>
          <div className="rs-lead" style={{ color: "var(--ok)" }}>You are checked in</div>
          <div>{longWhen(done.at)}</div>
          <div className="rs-mut">Scanning again does not add a second record.</div>
        </Box>
        <Go href={`${A}/${done.courseId}/attendance`} kind="line">My attendance</Go>
        <Go href={`${A}/${done.courseId}`}>Done</Go>
      </Sub>
    );
  return (
    <Sub back={A} title="Check in">
      <CheckInView sessionId={sessionId} url={`/classes/${sessionId}/check-in`} who="instructor" onDone={setDone} />
    </Sub>
  );
}
