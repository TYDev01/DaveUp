"use client";
// Making a course: basics, lessons, rules, certificate and review.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { naira, COURSE_FORMATS, COURSE_FORMAT_LABEL, LESSON_KINDS, LESSON_KIND_LABEL, type CertDesignDto, type CourseDto, type CourseFormat, type CourseListDto, type LessonDto, type LessonKind, type LibraryFileDto, type LibraryScope, type QuizQuestion, type ResourceListDto, type TeachHomeDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { Details, byModule, finishRule } from "../Academy";
import { Area, Box, Btn, Check, Go, Input, KIND_ICON, Row, Select, Sub, TextBtn, TextLink, plural, useMsg } from "../kit";
import { FileBtn, Save, SaleFields, useSale, T, WithCourse, dayPart, localIso, timePart } from "./common";

const put = (id: string, body: object) => api<CourseDto>(`/training/${id}`, { method: "PUT", body });

// ---- Step 1: basics ----

export function Basics({ id }: { id: string | null }) {
  if (!id) return <BasicsForm c={null} />;
  return <WithCourse id={id} title="Basics">{(c) => <BasicsForm c={c} />}</WithCourse>;
}
function BasicsForm({ c }: { c: CourseDto | null }) {
  const router = useRouter();
  const home = useApi<TeachHomeDto>(c ? null : "/teach");
  const list = useApi<CourseListDto>(c ? null : "/training");
  const [title, setTitle] = useState(c?.title ?? "");
  const [summary, setSummary] = useState(c?.summary ?? "");
  const [outcomes, setOutcomes] = useState(c?.outcomes ?? "");
  const [format, setFormat] = useState<CourseFormat>(c?.format ?? "online");
  const [scope, setScope] = useState<LibraryScope>("org");
  const m = useMsg();
  useEffect(() => {
    if (home.data) setScope(home.data.scope);
  }, [home.data]);
  const both = list.data?.rights.daveup && home.data?.scope === "org";
  const ready = !!title.trim() && !!summary.trim();
  const save = (then: boolean) =>
    m.run(async () => {
      const id = c?.id ?? (await api<CourseDto>("/training", { method: "POST", body: { title, summary, scope } })).id;
      await put(id, { title, summary, outcomes, format });
      if (then) router.push(`${T}/${id}/lessons`);
      else if (!c) router.replace(`${T}/${id}/basics`);
      return "Draft saved.";
    });
  return (
    <Sub back={c ? `${T}/${c.id}` : T} eyebrow="Step 1 of 6 · Basics" title={c ? "Basics" : "New course"}>
      {both && <Select label="Who is it for" value={scope} options={[["org", home.data!.orgName ?? "My organization"], ["daveup", "Every organization on DaveUp"]]} onChange={(e) => setScope(e.target.value as LibraryScope)} />}
      <Input label="Course title" maxLength={160} placeholder="e.g. Prayer for Leaders" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Area label="Short description" rows={3} maxLength={2000} placeholder="What is this course about?" value={summary} onChange={(e) => setSummary(e.target.value)} />
      <Area label="What learners will be able to do" rows={3} maxLength={1000} placeholder="One outcome per line" value={outcomes} onChange={(e) => setOutcomes(e.target.value)} />
      <Select label="Format" value={format} options={COURSE_FORMATS.map((f) => [f, COURSE_FORMAT_LABEL[f]])} onChange={(e) => setFormat(e.target.value as CourseFormat)} />
      <Btn kind="line" disabled={m.busy || !title.trim()} onClick={() => void save(false)}>Save draft</Btn>
      {m.view}
      <Save ready={ready} busy={m.busy} need="Add a title and short description to continue." onClick={() => void save(true)}>Continue to lessons</Save>
    </Sub>
  );
}

// ---- Step 2: lessons ----

const stateLine = (l: LessonDto) =>
  l.kind === "quiz" ? `Quiz · ${plural(l.quiz?.questions.length ?? 0, "question")}` : `${LESSON_KIND_LABEL[l.kind]}${l.kind === "video" || l.kind === "reading" ? ` · ${l.body || l.videoUrl || l.file ? "Ready" : "Empty"}` : ""}`;

export function Lessons({ id }: { id: string }) {
  const m = useMsg();
  const [module, setModule] = useState("");
  const [adding, setAdding] = useState(false);
  return (
    <WithCourse id={id} title="Lessons">
      {(c) => (
        <Sub back={`${T}/${id}`} eyebrow="Step 2 of 6 · Curriculum" title="Lessons">
          {byModule(c.lessons).map(([name, ls], i) => (
            <div key={i} style={{ display: "contents" }}>
              <h2>{name || "Lessons"}</h2>
              {ls.map((l) => <Row key={l.id} icon={KIND_ICON[l.kind]} title={l.title} sub={stateLine(l)} href={`${T}/${id}/lesson/${l.id}`} />)}
            </div>
          ))}
          {c.lessons.length === 0 && c.format !== "in_person" && <Box>Add the first lesson: a video, some reading, a quiz, a live session or an assignment.</Box>}
          {c.intakes.length > 0 && (
            <>
              <h2>In-person intakes</h2>
              {c.intakes.map((i) => <Row key={i.id} icon="calendar" title={i.name} sub={`${plural(i.sessions.length, "session")} · ${i.venue} · ${i.placesLeft} of ${plural(i.places, "place")} left`} />)}
            </>
          )}
          <Go href={`${T}/${id}/lesson/new`}>Add lesson</Go>
          <div className="rs-g2">
            <Go href={`${T}/${id}/reorder`} kind="line">Reorder</Go>
            <Go href={`${T}/${id}/intake`} kind="line">Add in-person intake</Go>
          </div>
          {adding ? (
            <>
              <Input label="Module name" autoFocus maxLength={120} placeholder="e.g. Module 2: Practise" value={module} onChange={(e) => setModule(e.target.value)} />
              <Go href={`${T}/${id}/lesson/new?module=${encodeURIComponent(module.trim())}`} kind="line">Add its first lesson</Go>
            </>
          ) : (
            <TextBtn onClick={() => setAdding(true)}>Add module</TextBtn>
          )}
          {m.view}
          <Go href={`${T}/${id}/rules`}>Continue to rules</Go>
        </Sub>
      )}
    </WithCourse>
  );
}

export function Reorder({ id }: { id: string }) {
  const m = useMsg();
  return (
    <WithCourse id={id} title="Reorder lessons" back={`${T}/${id}/lessons`}>
      {(c, set) => {
        const move = (l: LessonDto, direction: "up" | "down") => void m.run(async () => set(await api<CourseDto>(`/lessons/${l.id}/move`, { method: "POST", body: { direction } })));
        return (
          <Sub back={`${T}/${id}/lessons`} eyebrow={c.title} title="Reorder lessons">
            {c.lessons.map((l, i) => (
              <div key={l.id} className="rs-row">
                <span className="mid">
                  <b>{i + 1}. {l.title}</b>
                  {l.module && <span>{l.module}</span>}
                </span>
                <button type="button" className="rs-cell" style={{ width: 52 }} disabled={m.busy || i === 0} aria-label={`Move ${l.title} up`} onClick={() => move(l, "up")}>Up</button>
                <button type="button" className="rs-cell" style={{ width: 60 }} disabled={m.busy || i === c.lessons.length - 1} aria-label={`Move ${l.title} down`} onClick={() => move(l, "down")}>Down</button>
              </div>
            ))}
            {m.view}
            <Go href={`${T}/${id}/lessons`}>Done</Go>
          </Sub>
        );
      }}
    </WithCourse>
  );
}

const KIND_HINT: Record<LessonKind, string> = { video: "Upload, pick from Library, or link", reading: "Text with optional file", quiz: "Marked automatically", live: "Online meeting at a set time", assignment: "Reviewed by an instructor" };

export function LessonEdit({ id, lessonId, module }: { id: string; lessonId: string; module: string | null }) {
  const [kind, setKind] = useState<LessonKind | null>(null);
  const back = `${T}/${id}/lessons`;
  return (
    <WithCourse id={id} title="Lesson" back={back}>
      {(c) => {
        const l = c.lessons.find((x) => x.id === lessonId) ?? null;
        const k = l?.kind ?? kind;
        if (lessonId !== "new" && !l) return <Sub back={back} title="Lesson"><Box>This lesson is no longer in the course.</Box></Sub>;
        if (!k)
          return (
            <Sub back={back} eyebrow={module || "Choose a type"} title="Add lesson">
              {LESSON_KINDS.map((x) => <Row key={x} icon={KIND_ICON[x]} title={LESSON_KIND_LABEL[x]} sub={KIND_HINT[x]} onClick={() => setKind(x)} />)}
            </Sub>
          );
        return <LessonForm key={k} c={c} l={l} kind={k} module={module} />;
      }}
    </WithCourse>
  );
}

const TITLES: Record<LessonKind, string> = { video: "Video lesson", reading: "Reading lesson", quiz: "Quiz", live: "Live session", assignment: "Assignment" };
type Source = "upload" | "library" | "link";

function LessonForm({ c, l, kind, module }: { c: CourseDto; l: LessonDto | null; kind: LessonKind; module: string | null }) {
  const router = useRouter();
  const back = `${T}/${c.id}/lessons`;
  const m = useMsg();
  const lib = useApi<ResourceListDto>(kind === "video" ? "/resources" : null);
  const videos = lib.data?.resources.filter((r) => !r.locked && r.scope === c.scope && r.type === "Video") ?? [];
  const [title, setTitle] = useState(l?.title ?? "");
  const [body, setBody] = useState(l?.body ?? "");
  const [mod, setMod] = useState(l?.module ?? module ?? c.lessons.at(-1)?.module ?? "");
  const [minutes, setMinutes] = useState(String(l?.minutes ?? ""));
  const [transcript, setTranscript] = useState(l?.transcript ?? "");
  const [file, setFile] = useState<LibraryFileDto | null>(l?.file ?? null);
  const [url, setUrl] = useState(l?.videoUrl ?? "");
  const [source, setSource] = useState<Source>(l?.videoUrl ? "link" : "upload");
  const [rights, setRights] = useState(!!l);
  const [preview, setPreview] = useState(l?.preview ?? false);
  const [due, setDue] = useState(l?.assignment?.due ?? "");
  const [live, setLive] = useState({ on: l?.live ? dayPart(l.live.startsAt) : "", at: l?.live ? timePart(l.live.startsAt) : "", minutes: String(l?.live?.minutes ?? 45), host: l?.live?.host ?? "", link: l?.live?.link ?? "" });
  const [qs, setQs] = useState<QuizQuestion[]>((l?.quiz?.questions ?? []).map((q) => ({ text: q.text, options: q.options, correct: q.correct ?? 0, why: q.why ?? "" })));
  const [pass, setPass] = useState(l?.quiz?.passMark ?? 0);
  const [tries, setTries] = useState(String(l?.quiz?.tries ?? 0));

  const named = !!title.trim();
  const state: Record<LessonKind, [boolean, string]> = {
    video: [named && rights && (source === "link" ? /^https?:\/\/\S+\.\S+/.test(url) : !!file), "Needs a title, a video and your rights confirmation."],
    reading: [named && rights && (!!body.trim() || !!file), "Needs a title, text and your rights confirmation."],
    quiz: [named && qs.length > 0, "Add a title and at least one question."],
    live: [named && !!live.on && !!live.at && Number(live.minutes) >= 5 && !!live.host.trim(), "Needs title, date, time, length and host."],
    assignment: [named && !!body.trim(), "Add a title and instructions."],
  };
  const save = () =>
    m.run(async () => {
      const payload = {
        kind, title, body, module: mod.trim(), transcript, preview,
        minutes: Number(minutes) > 0 ? Math.round(Number(minutes)) : null,
        videoUrl: kind === "video" && source === "link" ? url.trim() : null,
        fileId: (kind === "video" && source !== "link") || kind === "reading" ? (file?.id ?? null) : null,
        ...(kind === "quiz" ? { quiz: { questions: qs, passMark: Math.min(pass || Math.ceil(qs.length * (2 / 3)), qs.length), tries: Number(tries) } } : {}),
        ...(kind === "live" ? { live: { startsAt: localIso(live.on, live.at), minutes: Math.round(Number(live.minutes)), host: live.host, link: live.link.trim() || null } } : {}),
        ...(kind === "assignment" ? { assignment: { due: due || null } } : {}),
      };
      await (l ? api(`/lessons/${l.id}`, { method: "PUT", body: payload }) : api(`/training/${c.id}/lessons`, { method: "POST", body: payload }));
      router.push(back);
    });
  const remove = () => {
    if (window.confirm(`Delete "${l!.title}"? Learners lose their progress on it.`)) void m.run(async () => (await api(`/lessons/${l!.id}`, { method: "DELETE" }), router.push(back)));
  };
  const rightsBox = <Check on={rights} set={setRights}>I have the right to use and share this material</Check>;
  return (
    <Sub back={back} eyebrow="Lesson editor" title={TITLES[kind]}>
      <Input label={kind === "live" ? "Session title" : kind === "assignment" ? "Assignment title" : kind === "quiz" ? "Quiz title" : "Lesson title"} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Input label="Module (optional)" maxLength={120} list="rs-modules" placeholder="e.g. Module 1: Start" value={mod} onChange={(e) => setMod(e.target.value)} />
      <datalist id="rs-modules">{[...new Set(c.lessons.map((x) => x.module).filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>

      {kind === "video" && (
        <>
          <Select label="Video source" value={source} options={[["upload", "Upload a file"], ["library", "From Library"], ["link", "Web link"]]} onChange={(e) => setSource(e.target.value as Source)} />
          {source === "upload" && <FileBtn scope={c.scope} file={file} set={setFile} accept="video/*">Choose video (up to 50 MB)</FileBtn>}
          {source === "library" && (
            <Select
              label="Video from the Library"
              value={file?.id ?? ""}
              options={[["", videos.length ? "Choose a video" : "No videos in the Library yet"], ...videos.map((v): [string, string] => [v.file?.id ?? v.url!, v.title])]}
              onChange={(e) => {
                const v = videos.find((x) => (x.file?.id ?? x.url) === e.target.value);
                if (v?.file) setFile(v.file);
                else if (v) (setUrl(v.url!), setSource("link"));
                if (v && !title) setTitle(v.title);
              }}
            />
          )}
          {source === "link" && <Input label="Web address" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}
          <Input label="Length in minutes (optional)" type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <Area label="About this video (optional)" maxLength={50000} value={body} onChange={(e) => setBody(e.target.value)} />
          <Area label="Transcript (optional)" maxLength={50000} value={transcript} onChange={(e) => setTranscript(e.target.value)} />
          {rightsBox}
        </>
      )}
      {kind === "reading" && (
        <>
          <Area label="Lesson text" rows={10} maxLength={50000} value={body} onChange={(e) => setBody(e.target.value)} />
          <Input label="Reading time in minutes" type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <FileBtn scope={c.scope} file={file} set={setFile}>Attach a file (optional)</FileBtn>
          {rightsBox}
        </>
      )}
      {kind === "quiz" && (
        <>
          <QuizBuilder qs={qs} set={setQs} />
          <div className="rs-g2">
            <Select label="Pass mark" value={String(Math.min(pass || Math.ceil(qs.length * (2 / 3)), qs.length) || 1)} options={Array.from({ length: Math.max(1, qs.length) }, (_, i): [string, string] => [String(i + 1), `${i + 1} of ${Math.max(1, qs.length)}`])} onChange={(e) => setPass(Number(e.target.value))} />
            <Select label="Tries allowed" value={tries} options={[["0", "Unlimited"], "1", "2", "3", "5"]} onChange={(e) => setTries(e.target.value)} />
          </div>
        </>
      )}
      {kind === "live" && (
        <>
          <div className="rs-g2">
            <Input label="Date" type="date" value={live.on} onChange={(e) => setLive({ ...live, on: e.target.value })} />
            <Input label="Start time" type="time" value={live.at} onChange={(e) => setLive({ ...live, at: e.target.value })} />
          </div>
          <div className="rs-sm">In your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Learners see it in theirs.</div>
          <Input label="Length in minutes" type="number" min={5} max={600} value={live.minutes} onChange={(e) => setLive({ ...live, minutes: e.target.value })} />
          <Input label="Host name" maxLength={120} value={live.host} onChange={(e) => setLive({ ...live, host: e.target.value })} />
          <Input label="Meeting link (Zoom, Google Meet or another)" type="url" placeholder="https://" value={live.link} onChange={(e) => setLive({ ...live, link: e.target.value })} />
          <Area label="What to prepare (optional)" maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
        </>
      )}
      {kind === "assignment" && (
        <>
          <Area label="Instructions" rows={5} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
          <Input label="Due date (optional)" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          <div className="rs-sm">Only the learner and the course instructors can read submissions.</div>
        </>
      )}
      {c.sale && (kind === "video" || kind === "reading") && <Check on={preview} set={setPreview}>Free preview for people who have not bought the course</Check>}
      {m.view}
      <Save ready={state[kind][0]} busy={m.busy} need={state[kind][1]} onClick={() => void save()}>{l ? "Save changes" : kind === "quiz" ? "Save quiz" : kind === "live" ? "Save session" : kind === "assignment" ? "Save assignment" : "Add lesson"}</Save>
      {l && <TextBtn disabled={m.busy} style={{ color: "var(--er)" }} onClick={remove}>Delete lesson</TextBtn>}
    </Sub>
  );
}

const BLANK = { q: "", a: ["", "", ""], why: "", correct: -1 };
function QuizBuilder({ qs, set }: { qs: QuizQuestion[]; set: (q: QuizQuestion[]) => void }) {
  const [f, setF] = useState(BLANK);
  const [at, setAt] = useState<number | null>(null);
  const m = useMsg();
  const add = () => {
    const options = f.a.map((x) => x.trim()).filter(Boolean);
    const right = f.a[f.correct]?.trim();
    if (!f.q.trim() || options.length < 2 || !right) return m.say("Add a question, two answers and mark the correct one.", true);
    const q = { text: f.q.trim(), options, correct: options.indexOf(right), why: f.why.trim() };
    set(at === null ? [...qs, q] : qs.map((x, i) => (i === at ? q : x)));
    setF(BLANK);
    setAt(null);
    m.say(at === null ? "Question added." : "Question changed.");
  };
  const edit = (i: number) => {
    const q = qs[i]!;
    setAt(i);
    setF({ q: q.text, a: [...q.options, "", "", ""].slice(0, Math.max(3, q.options.length)), why: q.why, correct: q.correct });
  };
  return (
    <>
      {qs.map((q, i) => i !== at && <Row key={i} icon="quiz" title={`${i + 1}. ${q.text}`} sub={`Correct: ${q.options[q.correct]}`} onClick={() => edit(i)} />)}
      <div className="rs-eye ac">Question {(at ?? qs.length) + 1} · {qs.length} added</div>
      <Area label="Question" rows={2} maxLength={500} value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      {f.a.map((a, i) => (
        <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}><Input label={`Answer ${i + 1}`} maxLength={300} value={a} onChange={(e) => setF({ ...f, a: f.a.map((x, k) => (k === i ? e.target.value : x)) })} /></div>
          <button type="button" className="rs-cell" style={{ height: 48, width: 108, borderWidth: 2, borderColor: f.correct === i ? "var(--ok)" : undefined, color: f.correct === i ? "var(--ok)" : undefined }} aria-pressed={f.correct === i} aria-label={`Mark answer ${i + 1} as correct`} onClick={() => setF({ ...f, correct: i })}>
            {f.correct === i ? "Correct" : "Mark correct"}
          </button>
        </div>
      ))}
      {f.a.length < 6 && <TextBtn onClick={() => setF({ ...f, a: [...f.a, ""] })}>Add another answer</TextBtn>}
      <Area label="Explanation shown after answering" rows={2} maxLength={500} value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} />
      {m.view}
      <Btn kind="line" onClick={add}>{at === null ? "Add question" : "Save question"}</Btn>
      {at !== null && <TextBtn style={{ color: "var(--er)" }} onClick={() => (set(qs.filter((_, i) => i !== at)), setAt(null), setF(BLANK))}>Remove this question</TextBtn>}
    </>
  );
}

// ---- In-person intake ----

export function IntakeForm({ id }: { id: string }) {
  const router = useRouter();
  const back = `${T}/${id}/lessons`;
  const m = useMsg();
  const [f, setF] = useState({ name: "", start: "", time: "", venue: "", places: "20", last: "", qr: true, sessions: "Session 1" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const names = f.sessions.split("\n").map((x) => x.trim()).filter(Boolean);
  const day = f.start && new Date(`${f.start}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long" });
  const save = () =>
    m.run(async () => {
      await api(`/training/${id}/intakes`, { method: "POST", body: { name: f.name, venue: f.venue, places: Math.round(Number(f.places)), enrolBy: f.last || null, selfCheckin: f.qr, startsAt: localIso(f.start, f.time), sessions: names } });
      router.push(back);
    });
  return (
    <Sub back={back} eyebrow="In-person classes" title="New intake">
      <Input label="Intake name" maxLength={80} placeholder="e.g. January intake" value={f.name} onChange={set("name")} />
      <div className="rs-g2">
        <Input label="Start date" type="date" value={f.start} onChange={set("start")} />
        <Input label="Start time" type="time" value={f.time} onChange={set("time")} />
      </div>
      <Area label="Sessions, one per line" rows={4} placeholder={"What baptism means\nYour testimony"} value={f.sessions} onChange={set("sessions")} />
      <div className="rs-sm">{names.length > 1 && day ? `${plural(names.length, "session")}, every ${day}.` : "Sessions follow weekly from the start date."}</div>
      <Input label="Venue" maxLength={160} value={f.venue} onChange={set("venue")} />
      <div className="rs-g2">
        <Input label="Places" type="number" min={1} max={2000} value={f.places} onChange={set("places")} />
        <Input label="Last day to enrol (optional)" type="date" value={f.last} onChange={set("last")} />
      </div>
      <Check on={f.qr} set={(qr) => setF({ ...f, qr })}>Use QR self check-in for these classes</Check>
      <div className="rs-sm">When full, people can join a waiting list.</div>
      {m.view}
      <Save ready={!!(f.name.trim() && f.start && f.time && f.venue.trim() && Number(f.places) > 0 && names.length)} busy={m.busy} need="Needs name, date, time, venue, places and a session." onClick={() => void save()}>Save intake</Save>
    </Sub>
  );
}

// ---- Step 3: rules ----

export function Rules({ id }: { id: string }) {
  return <WithCourse id={id} title="Rules">{(c) => <RulesForm c={c} />}</WithCourse>;
}
function RulesForm({ c }: { c: CourseDto }) {
  const router = useRouter();
  const list = useApi<CourseListDto>("/training");
  const m = useMsg();
  const [r, setR] = useState(c.rules);
  const [pre, setPre] = useState(c.requires?.id ?? "");
  const on = (k: "approve" | "lessons" | "quiz" | "live" | "assignment" | "confirm", text: string) => <Check on={r[k]} set={(v) => setR({ ...r, [k]: v })}>{text}</Check>;
  const save = (then: boolean) =>
    m.run(async () => {
      await put(c.id, { rules: r, requiresId: pre || null });
      if (then) router.push(`${T}/${c.id}/price`);
      return "Draft saved.";
    });
  const others = (list.data?.courses ?? []).filter((x) => x.id !== c.id && x.state !== "archived");
  return (
    <Sub back={`${T}/${c.id}/lessons`} eyebrow="Step 3 of 6 · Enrolment and completion" title="Rules">
      <div className="rs-sm">{c.scope === "org" ? "Members of your organization can enrol." : "Members of every organization can enrol."}</div>
      <Select label="Required first" value={pre} options={[["", "None"], ...others.map((x): [string, string] => [x.id, x.title])]} onChange={(e) => setPre(e.target.value)} />
      {on("approve", "Approve each request to enrol")}
      <h2>To finish, a learner must</h2>
      {on("lessons", "Complete all lessons")}
      {on("quiz", "Pass required quizzes")}
      {on("live", "Attend live sessions")}
      {on("assignment", "Have required assignments accepted")}
      {on("confirm", "Be confirmed by an instructor")}
      <Input label="In-person sessions needed (if any)" type="number" min={0} max={200} value={String(r.sessions || "")} onChange={(e) => setR({ ...r, sessions: Math.max(0, Math.min(200, Math.round(Number(e.target.value)) || 0)) })} />
      <div className="rs-sm">A course requirement never stops someone joining a group or serving.</div>
      <Btn kind="line" disabled={m.busy} onClick={() => void save(false)}>Save draft</Btn>
      {m.view}
      <Save ready={r.lessons || r.quiz || r.live || r.assignment || r.sessions > 0} busy={m.busy} need="Choose at least one thing to complete." onClick={() => void save(true)}>Continue to price</Save>
    </Sub>
  );
}

// ---- Step 4: price ----

export function CoursePrice({ id }: { id: string }) {
  return <WithCourse id={id} title="Price">{(c) => <PriceForm c={c} />}</WithCourse>;
}
function PriceForm({ c }: { c: CourseDto }) {
  const router = useRouter();
  const m = useMsg();
  const p = useSale(c.sale);
  const save = (then: boolean) =>
    m.run(async () => {
      // An untouched price is not sent, so saving works even when the organization cannot charge any more.
      if (p.changed) await put(c.id, { sale: p.value });
      if (then) router.push(`${T}/${c.id}/certificate`);
      return "Draft saved.";
    });
  return (
    <Sub back={`${T}/${c.id}/rules`} eyebrow="Step 4 of 6 · Free or paid" title="Price">
      {c.scope === "daveup" ? <Box>DaveUp courses are free for every organization.</Box> : <SaleFields s={p} label="Course access" />}
      {p.paid && c.rules.approve && <Box>People who buy a course are enrolled straight away. Turn off “Approve each request to enrol” under Rules first.</Box>}
      <Btn kind="line" disabled={m.busy || !p.ready} onClick={() => void save(false)}>Save draft</Btn>
      {m.view}
      <Save ready={p.ready && !(p.paid && c.rules.approve)} busy={m.busy} need={p.need} onClick={() => void save(true)}>Continue to certificate</Save>
    </Sub>
  );
}

// ---- Step 5: certificate ----

export function CourseCertificate({ id }: { id: string }) {
  return <WithCourse id={id} title="Certificate">{(c) => <CertForm c={c} />}</WithCourse>;
}
function CertForm({ c }: { c: CourseDto }) {
  const router = useRouter();
  const designs = useApi<CertDesignDto[]>("/teach/designs");
  const m = useMsg();
  const [give, setGive] = useState(c.certificate);
  const [design, setDesign] = useState(c.designId ?? "");
  const save = (then: boolean) =>
    m.run(async () => {
      await put(c.id, { certificate: give, designId: design || null });
      if (then) router.push(`${T}/${c.id}/review`);
      return "Draft saved.";
    });
  const def = designs.data?.find((d) => d.isDefault);
  return (
    <Sub back={`${T}/${c.id}/price`} eyebrow="Step 5 of 6 · Certificate" title="Certificate">
      <Check on={give} set={setGive}>Give a certificate on completion</Check>
      {give && (
        <>
          <Select label="Design" value={design} options={[["", def ? `Default: ${def.name}` : "DaveUp classic"], ...(designs.data ?? []).map((d): [string, string] => [d.id, d.name])]} onChange={(e) => setDesign(e.target.value)} />
          <Row icon="award" title="Edit certificate designs" sub="Layout, colour, wording and signers" href={`${T}/designs`} />
        </>
      )}
      <Btn kind="line" disabled={m.busy} onClick={() => void save(false)}>Save draft</Btn>
      {m.view}
      <Btn disabled={m.busy} onClick={() => void save(true)}>Continue to review</Btn>
    </Sub>
  );
}

// ---- Step 6: review ----

export function Review({ id }: { id: string }) {
  const home = useApi<TeachHomeDto>("/teach");
  const [rights, setRights] = useState(false);
  const [done, setDone] = useState<CourseDto | null>(null);
  const m = useMsg();
  if (done)
    return (
      <Sub back={T} eyebrow={done.title} title={done.state === "pending" ? "Sent for approval" : "Published"}>
        <Box>
          <div className="rs-lead">{done.state === "pending" ? "Waiting for an administrator" : "Your course is live"}</div>
          <div className="rs-mut">{done.state === "pending" ? "Learners cannot see the course until it is approved." : "Learners can find it under Explore in the Academy."}</div>
        </Box>
        {done.state !== "pending" && <Go href={`${T}/${id}`}>Manage course</Go>}
        <Go href={T} kind="line">Back to my courses</Go>
      </Sub>
    );
  return (
    <WithCourse id={id} title="Review">
      {(c) => {
        const live = c.state === "live" || c.state === "closed";
        const has = c.lessons.length > 0 || c.intakes.length > 0;
        const row = (ok: boolean) => ({ tag: ok ? "OK" : "To do", tone: ok ? ("ok" as const) : ("wn" as const) });
        const publish = () => m.run(async () => setDone(await api<CourseDto>(`/training/${id}/action`, { method: "POST", body: { action: "publish" } })));
        return (
          <Sub back={`${T}/${id}/certificate`} eyebrow="Step 6 of 6 · Check and publish" title="Review">
            {c.state === "returned" && c.reviewNote && (
              <Box>
                <div className="rs-eye" style={{ color: "var(--wn)" }}>From the administrator</div>
                <div className="rs-text">{c.reviewNote}</div>
              </Box>
            )}
            <Row icon="reading" title="Basics" sub={c.summary ? "Title and description added" : "Add a short description"} {...row(!!c.summary)} href={`${T}/${id}/basics`} />
            <Row icon="cap" title="Lessons" sub={has ? [c.lessons.length > 0 && plural(c.lessons.length, "lesson"), c.intakes.length > 0 && plural(c.intakes.length, "intake")].filter(Boolean).join(" · ") : "Add a lesson or an intake"} {...row(has)} href={`${T}/${id}/lessons`} />
            <Row icon="rules" title="Rules" sub={finishRule(c) || "Nothing in this course counts towards finishing yet"} {...row(!!finishRule(c))} href={`${T}/${id}/rules`} />
            <Row icon="lock" title="Price" sub={c.sale ? `${naira(c.sale.amountKobo)} · ${c.sale.accessMonths ? `Access for ${c.sale.accessMonths} months` : "No end date"}` : "Free"} {...row(true)} href={`${T}/${id}/price`} />
            <Row icon="award" title="Certificate" sub={c.certificate ? "Given on completion" : "No certificate"} {...row(true)} href={`${T}/${id}/certificate`} />
            <Go href={`${T}/${id}/preview`} kind="line">Preview as a learner</Go>
            {live ? (
              <Box>This course is live. Changes you save show to learners straight away.</Box>
            ) : c.state === "pending" ? (
              <Box>This course is waiting for an administrator.</Box>
            ) : (
              <>
                <Check on={rights} set={setRights}>We have the right to use all materials in this course</Check>
                {m.view}
                <Save ready={rights && has} busy={m.busy} need={has ? "Confirm your rights to publish." : "Add a lesson or an intake first."} onClick={() => void publish()}>{home.data && !home.data.admin ? "Send for approval" : "Publish course"}</Save>
              </>
            )}
          </Sub>
        );
      }}
    </WithCourse>
  );
}

export function Preview({ id }: { id: string }) {
  return <WithCourse id={id} title="Preview">{(c) => <Details c={{ ...c, enrolment: null }} preview={c.state === "pending" ? `${T}/${id}/approve` : `${T}/${id}/review`} />}</WithCourse>;
}

/** An administrator's decision on an instructor's course. */
export function Approve({ id }: { id: string }) {
  const [note, setNote] = useState("");
  const m = useMsg();
  return (
    <WithCourse id={id} title="Course approval" back={`${T}/instructors`}>
      {(c, set) => {
        const act = (action: "publish" | "return") => {
          if (action === "return" && !note.trim()) return m.say("Write a comment before returning it.", true);
          void m.run(async () => {
            set(await api<CourseDto>(`/training/${id}/action`, { method: "POST", body: { action, note: note.trim() || undefined } }));
            return action === "publish" ? "Approved and published." : "Returned to the instructor with your comment.";
          });
        };
        return (
          <Sub back={`${T}/instructors`} eyebrow="Administrator" title="Course approval">
            <Box>
              <div className="rs-lead">{c.title}</div>
              <div>Instructor: {c.instructor} · {plural(c.lessonCount, "lesson")} · {c.sale ? naira(c.sale.amountKobo) : "Free"}</div>
              <div className="rs-mut">Rights confirmed by the instructor</div>
            </Box>
            <Go href={`${T}/${id}/preview`} kind="line">Preview course</Go>
            <Go href={`${T}/${id}/lessons`} kind="line">Read the lessons</Go>
            {c.state === "pending" && <Area label="Comment to instructor" maxLength={1000} value={note} onChange={(e) => (setNote(e.target.value), m.say(""))} />}
            {m.view}
            {c.state === "pending" ? (
              <>
                <Btn disabled={m.busy} onClick={() => act("publish")}>Approve and publish</Btn>
                <Btn kind="line" disabled={m.busy} onClick={() => act("return")}>Return for changes</Btn>
              </>
            ) : (
              <TextLink href={`${T}/instructors`}>Back to approvals</TextLink>
            )}
          </Sub>
        );
      }}
    </WithCourse>
  );
}

