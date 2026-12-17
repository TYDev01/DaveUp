"use client";
// Team notes: several people writing together. Each section saves on its own a
// moment after you stop typing, and the screen asks for news every few
// seconds. Unsaved words stay on this device until they are safely sent.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACCESS_PHRASE,
  NOTE_TEMPLATES,
  NOTE_TEMPLATE_LABEL,
  SECTION_STATUSES,
  SECTION_STATUS_LABEL,
  type NoteSectionDto,
  type NoteTemplate,
  type NoteVersionDto,
  type ProjectCardDto,
  type SectionStatus,
  type TeamNoteCardDto,
  type TeamNoteDto,
} from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { merge3 } from "@/lib/merge";
import { useSession } from "@/lib/session";
import { RichText } from "../journal/formParts";
import { Box, Btn, Go, Input, Row, Select, Tag, TextBtn, TextLink, dayOf, journalHref, plural, useMsg } from "../resources/kit";
import { taskLine } from "./Projects";
import { SharedFooter } from "./Share";
import { Av, Chips, Comments, Confirm, Faces, IconGo, MORE, Named, Page, Seg, Wait, ago } from "./kit";

const N = "/journal/notes";
const HISTORY = "M4 12a8 8 0 1 0 3-6M4 4v5h5M12 8v5l3 2";

export function TeamNotes() {
  const { me } = useSession();
  const res = useApi<TeamNoteCardDto[]>("/team-notes");
  const [show, setShow] = useState<"all" | "mine" | "meeting" | "project">("all");
  const org = me?.membership?.status === "approved";
  const rows = (res.data ?? []).filter((n) => show === "all" || (show === "mine" ? n.mySection : show === "meeting" ? n.template === "meeting" : !!n.project || n.template === "project"));
  return (
    <Page back="/journal" title="Team notes" big>
      <Chips label="Show" value={show} options={[["all", "All"], ["mine", "My sections"], ["meeting", "Meetings"], ["project", "Projects"]]} onChange={setShow} />
      {!res.data ? <Wait error={res.error} retry={res.reload} /> : rows.map((n) => (
        <Row key={n.id} icon="reading" title={n.title} sub={[n.project ?? (n.template === "blank" ? "Team note" : NOTE_TEMPLATE_LABEL[n.template]), n.here ? `${plural(n.here, "person", "people")} here now` : `Edited ${ago(n.updatedAt)}`].join(" · ")} tag={n.here ? "Live" : undefined} href={`${N}/${n.id}`} />
      ))}
      {res.data && !rows.length && <div className="jr-empty">{show === "all" ? "No team notes yet." : "Nothing here yet."}</div>}
      <div className="rs-mut">Written together and owned by the organization. For your own notes, use Create, then Meeting. Nothing is copied automatically.</div>
      {org ? <Go href={`${N}/new`}>+ New team note</Go> : <Go href="/start?choose=1">Join or set up an organization</Go>}
    </Page>
  );
}

export function NoteNew() {
  const router = useRouter();
  const q = useSearchParams();
  const { me } = useSession();
  const projects = useApi<ProjectCardDto[]>("/projects");
  const [f, setF] = useState({ title: "", projectId: q.get("project") ?? "", template: "blank" as NoteTemplate, firstSection: "" });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const org = me?.membership?.status === "approved" ? me.membership.churchName : null;
  // Only projects I can edit; the server checks they belong to this organization.
  const mine = (projects.data ?? []).filter((p) => !p.archived && (p.mine === "owner" || p.mine === "edit"));
  if (!org) return <Page close={N} title="New team note"><div className="rs-mut">Team notes belong to an organization.</div><Go href="/start?choose=1">Join or set up an organization</Go></Page>;
  return (
    <Page close={N} eyebrow="Write together" title="New team note">
      <Input label="Note title" placeholder="Add a title" maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      {mine.length > 0 && <Select label="Project (optional)" value={f.projectId} onChange={(e) => set({ projectId: e.target.value })} options={[["", "None"], ...mine.map((p): [string, string] => [p.id, p.title])]} />}
      <Named label="Template"><Seg label="Template" value={f.template} options={NOTE_TEMPLATES.map((t) => [t, NOTE_TEMPLATE_LABEL[t]] as const)} onChange={(template) => set({ template })} /></Named>
      {f.template === "blank" && <Input label="First section name" placeholder="Updates" maxLength={80} value={f.firstSection} onChange={(e) => set({ firstSection: e.target.value })} />}
      <div className="rs-mut">Belongs to {org}. {f.projectId ? "Project members can open it." : "Only you can open it until you add people."}</div>
      {m.view}
      <Btn disabled={!f.title.trim() || m.busy} onClick={() => void m.run(async () => { const n = await api<TeamNoteDto>("/team-notes", { method: "POST", body: { title: f.title.trim(), projectId: f.projectId || null, template: f.template, ...(f.firstSection.trim() ? { firstSection: f.firstSection.trim() } : {}) } }); router.replace(`${N}/${n.id}`); })}>Create note</Btn>
    </Page>
  );
}

// ---- Writing together ----

/** My words for a section, and the saved words they started from. */
interface Draft { text: string; base: string; rev: number; theirs?: string; gone?: string }
const EVERY = 3000;

function useLive(id: string) {
  const key = `daveup.note.${id}`;
  const [note, setNote] = useState<TeamNoteDto | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [offline, setOffline] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const d = useRef(drafts);
  const at = useRef<{ sectionId: string | null; typed: number }>({ sectionId: null, typed: 0 });
  const saving = useRef(new Set<string>());
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const put = useCallback((next: Record<string, Draft>) => {
    d.current = next;
    setDrafts(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch { /* A full or blocked store must not stop typing. */ }
  }, [key]);
  const drop = useCallback((sid: string) => { const { [sid]: _, ...rest } = d.current; put(rest); }, [put]);

  /** Take in what the server has, without going back on a section this screen just saved. */
  const take = useCallback((n: TeamNoteDto) => {
    setNote((was) => ({ ...n, sections: n.sections.map((s) => { const w = was?.sections.find((x) => x.id === s.id); return w && w.revision > s.revision ? w : s; }) }));
    setError(null);
    setOffline(false);
    for (const [sid, x] of Object.entries(d.current)) if (!n.sections.some((s) => s.id === sid) && !x.gone) put({ ...d.current, [sid]: { ...x, gone: x.text } });
  }, [put]);
  const fail = useCallback((e: unknown) => {
    const x = e instanceof ApiError ? e : new ApiError(0, "NETWORK", "You appear to be offline.");
    if (x.status === 404 || x.status === 401) setError(x);
    else setOffline(true);
  }, []);

  const save = useCallback(async (sid: string): Promise<void> => {
    const x = d.current[sid];
    if (!x || x.theirs !== undefined || x.gone !== undefined || saving.current.has(sid)) return;
    saving.current.add(sid);
    let again = false;
    try {
      const { revision } = await api<{ revision: number }>(`/team-notes/${id}/sections/${sid}/text`, { method: "PUT", body: { body: x.text, revision: x.rev } });
      setNote((n) => n && { ...n, sections: n.sections.map((s) => (s.id === sid && s.revision <= revision ? { ...s, body: x.text, revision } : s)) });
      setOffline(false);
      const now = d.current[sid];
      if (now && now.text !== x.text) {
        put({ ...d.current, [sid]: { text: now.text, base: x.text, rev: revision } });
        again = true;
      } else drop(sid);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CHANGED") {
        try {
          const n = await api<TeamNoteDto>(`/team-notes/${id}`);
          const s = n.sections.find((y) => y.id === sid);
          const now = d.current[sid]!;
          if (s) {
            const both = merge3(now.base, now.text, s.body);
            put({ ...d.current, [sid]: both === null ? { ...now, theirs: s.body, rev: s.revision } : { text: both, base: s.body, rev: s.revision } });
            again = both !== null;
          }
          take(n);
        } catch (e2) { fail(e2); }
      } else fail(e);
    } finally {
      saving.current.delete(sid);
    }
    if (again) return save(sid);
  }, [id, put, drop, take, fail]);

  const type = useCallback((s: NoteSectionDto, text: string) => {
    const was = d.current[s.id];
    at.current = { sectionId: s.id, typed: Date.now() };
    put({ ...d.current, [s.id]: was ? { ...was, text } : { text, base: s.body, rev: s.revision } });
    clearTimeout(timers.current[s.id]);
    timers.current[s.id] = setTimeout(() => void save(s.id), 900);
  }, [put, save]);

  /** After a choice between two versions. */
  const choose = useCallback((sid: string, text: string | null) => {
    const x = d.current[sid]!;
    if (text === null || text === x.theirs) return drop(sid);
    put({ ...d.current, [sid]: { text, base: x.theirs ?? x.base, rev: x.rev } });
    void save(sid);
  }, [drop, put, save]);

  useEffect(() => {
    try { const kept = JSON.parse(localStorage.getItem(key) ?? "{}"); if (kept && typeof kept === "object") { d.current = kept; setDrafts(kept); } } catch { /* Nothing kept. */ }
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const beat = async () => {
      clearTimeout(t);
      if (document.visibilityState === "visible")
        try {
          const n = await api<TeamNoteDto>(`/team-notes/${id}/here`, { method: "POST", body: { sectionId: at.current.sectionId, editing: Date.now() - at.current.typed < 8000 } });
          if (stop) return;
          take(n);
          // Words kept while offline, or from the last visit.
          if (n.mine === "owner" || n.mine === "edit") for (const sid of Object.keys(d.current)) if (Date.now() - at.current.typed > 1500 || sid !== at.current.sectionId) void save(sid);
        } catch (e) { if (!stop) fail(e); }
      if (!stop) t = setTimeout(() => void beat(), EVERY);
    };
    void beat();
    const back = () => document.visibilityState === "visible" && void beat();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    const waiting = timers.current;
    return () => {
      stop = true;
      clearTimeout(t);
      Object.values(waiting).forEach(clearTimeout);
      for (const sid of Object.keys(d.current)) void save(sid);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      void api(`/team-notes/${id}/away`, { method: "POST" }).catch(() => {});
    };
  }, [id, key, take, fail, save]);

  return { note, setNote, error, offline, drafts, type, choose, drop, focus: (sectionId: string | null) => void (at.current = { ...at.current, sectionId }), retry: () => void Promise.all(Object.keys(d.current).map(save)) };
}

const TONE = ["b", "c"];
export function LiveNote({ id }: { id: string }) {
  const live = useLive(id);
  const [who, setWho] = useState(false);
  const [add, setAdd] = useState<string | null>(null);
  const areas = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const focused = useRef<string | null>(null);
  const m = useMsg();
  const { note: n, drafts } = live;
  if (live.error && (live.error.status === 404 || !n))
    return (
      <Page back={N} title="Team note">
        {n && Object.keys(drafts).length > 0 && <Box><b>Access removed</b><div className="rs-mut">Your unsent words are still on this device.</div><Go href={journalHref("note", `${n.title}: my copy`, Object.values(drafts).map((x) => x.text).join("\n\n"))}>Keep a private copy</Go></Box>}
        <Wait error={live.error} retry={() => window.location.reload()} back={N} />
      </Page>
    );
  if (!n) return <Page back={N} title="Team note"><Wait error={live.offline ? new ApiError(0, "NETWORK", "") : null} retry={() => window.location.reload()} back={N} /></Page>;
  const can = n.mine === "owner" || n.mine === "edit";
  const waiting = Object.values(drafts).length;
  const others = n.here.filter((p) => !p.me);
  const owner = n.people.find((p) => p.level === "owner");

  /** Bold, italic and lists in the section being written. */
  const mark = (how: "**" | "_" | "• ") => {
    const s = n.sections.find((x) => x.id === focused.current);
    const t = s && areas.current[s.id];
    if (!s || !t) return m.say("Tap inside a section first.", true);
    const v = t.value;
    const [a, b] = [t.selectionStart, t.selectionEnd];
    const line = v.lastIndexOf("\n", a - 1) + 1;
    live.type(s, how === "• " ? `${v.slice(0, line)}• ${v.slice(line)}` : v.slice(0, a) + how + v.slice(a, b) + how + v.slice(b));
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(a + how.length, b + how.length); });
  };
  return (
    <Page back={N} eyebrow={live.offline ? "Offline · Saved on this device" : waiting ? "Live · Saving…" : "Live · All changes saved"} title={n.title} right={<><IconGo href={`${N}/${id}/versions`} label="Version history" d={HISTORY} />{n.mine === "owner" && <IconGo href={`/journal/share/items/${id}`} label="Who has access" d={MORE} />}</>}>
      <div className="jr-line">
        <Faces people={n.here} />
        <button type="button" className="jr-chip ac" aria-expanded={who} onClick={() => setWho(!who)}>{n.here.length} here</button>
      </div>
      {who && (
        <Box>
          {n.here.map((p) => (
            <div key={p.personId} className="jr-line"><Av id={p.personId} name={p.name} /><div className="mid"><b>{p.me ? "You" : p.name}</b><span className="s">{ACCESS_PHRASE[p.level]}{p.sectionId ? ` · ${p.editing ? "Editing" : "In"} ${n.sections.find((s) => s.id === p.sectionId)?.name ?? "this note"}` : ""}</span></div></div>
          ))}
          <div className="rs-sm">Everyone who can open this note can see who is here.</div>
        </Box>
      )}
      {live.offline && <Box><b>You can keep writing</b><div className="rs-mut">{waiting ? `${plural(waiting, "section")} waiting to send.` : "Nothing is waiting to send."} Your words stay on this device.</div><TextBtn onClick={live.retry}>Retry now</TextBtn></Box>}
      {!can && waiting > 0 && <Box><b>You now have {ACCESS_PHRASE[n.mine]}</b><div className="rs-mut">Your unsent words were not added.</div><Go href={journalHref("note", `${n.title}: my copy`, Object.values(drafts).map((x) => x.text).join("\n\n"))}>Keep a private copy</Go><TextBtn onClick={() => Object.keys(drafts).forEach(live.drop)}>Discard them</TextBtn></Box>}
      {Object.entries(drafts).filter(([, x]) => x.gone !== undefined).map(([sid, x]) => (
        <Box key={sid}><b>A section you were writing was removed</b><div className="rs-mut">It can be restored from version history.</div><div className="jr-pre">{x.text}</div><Go href={`${N}/${id}/versions`}>View history</Go><TextBtn onClick={() => live.drop(sid)}>Discard my words</TextBtn></Box>
      ))}
      {n.sections.map((s) => {
        const x = drafts[s.id];
        const here = others.filter((p) => p.sectionId === s.id && p.editing);
        const tone = here.length ? TONE[others.indexOf(here[0]!) % 2] : x ? "me" : "";
        return (
          <section key={s.id} className={`jr-sec ${tone}`} aria-label={s.name}>
            <div className="h">
              <b>{s.name}</b>
              {s.status !== "drafting" && <Tag tone={s.status === "done" ? "ok" : "wn"}>{SECTION_STATUS_LABEL[s.status]}</Tag>}
              {can ? <Link href={`${N}/${id}/section/${s.id}`} className="rs-sm" style={{ minHeight: 44, display: "flex", alignItems: "center", fontWeight: 700 }}>{s.owner ? `Owner: ${n.here.find((p) => p.me)?.personId === s.owner.personId ? "You" : s.owner.name}` : "Details"}</Link> : s.owner && <span className="rs-sm">Owner: {s.owner.name}</span>}
            </div>
            {x?.theirs !== undefined ? (
              <Clash mine={x.text} theirs={x.theirs} onPick={(t) => live.choose(s.id, t)} />
            ) : can ? (
              <textarea ref={(el) => void (areas.current[s.id] = el)} aria-label={s.name} placeholder="Write here" maxLength={20000} value={x ? x.text : s.body} rows={Math.min(24, Math.max(2, (x ? x.text : s.body).split("\n").length))} onChange={(e) => live.type(s, e.target.value)} onFocus={() => (live.focus(s.id), (focused.current = s.id))} onBlur={() => live.focus(null)} />
            ) : (
              <div className="jr-pre">{s.body ? <RichText text={s.body} /> : <span className="rs-mut">Nothing written yet</span>}</div>
            )}
            {here.map((p) => <span key={p.personId} className="jr-who">{p.name} is writing</span>)}
          </section>
        );
      })}
      {can && (add === null ? (
        <Btn kind="line" onClick={() => setAdd("")}>+ Add section</Btn>
      ) : (
        <form style={{ display: "contents" }} onSubmit={(e) => { e.preventDefault(); void m.run(async () => { live.setNote(await api<TeamNoteDto>(`/team-notes/${id}/sections`, { method: "POST", body: { name: add.trim() } })); setAdd(null); }); }}>
          <Input label="Section name" autoFocus maxLength={80} value={add} onChange={(e) => setAdd(e.target.value)} />
          <Btn type="submit" disabled={!add.trim() || m.busy}>Add section</Btn>
          <TextBtn onClick={() => setAdd(null)}>Cancel</TextBtn>
        </form>
      ))}
      {can && (
        <div className="jr-bar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" aria-label="Bold" onClick={() => mark("**")}><b>B</b></button>
          <button type="button" aria-label="Italic" onClick={() => mark("_")}><i>I</i></button>
          <button type="button" onClick={() => mark("• ")}>• List</button>
        </div>
      )}
      {m.view}
      <Row icon="people" title="Comments and tasks" sub={`${plural(n.openComments, "open comment")}${n.tasks.length ? ` · ${plural(n.tasks.filter((t) => t.status !== "done").length, "open task")}` : ""}`} href={`${N}/${id}/comments`} />
      {n.project && <TextLink href={`/journal/projects/${n.project.id}`}>Project: {n.project.title}</TextLink>}
      {owner && <SharedFooter target="items" id={id} type="note" level={n.mine} ownerId={owner.personId} ownerName={owner.name} />}
      {n.mine === "owner" && <NoteOwner n={n} onSaved={live.setNote} />}
    </Page>
  );
}

function NoteOwner({ n, onSaved }: { n: TeamNoteDto; onSaved: (n: TeamNoteDto) => void }) {
  const router = useRouter();
  const [name, setName] = useState<string | null>(null);
  const m = useMsg();
  return (
    <>
      {name === null ? <TextBtn onClick={() => setName(n.title)}>Rename note</TextBtn> : (
        <>
          <Input label="Note title" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          {m.view}
          <Btn disabled={!name.trim() || m.busy} onClick={() => void m.run(async () => { onSaved(await api<TeamNoteDto>(`/team-notes/${n.id}`, { method: "PATCH", body: { title: name.trim() } })); setName(null); })}>Save title</Btn>
        </>
      )}
      <Confirm label="Delete note" title="Delete this team note?" text="Its sections, comments, tasks and versions are deleted for everyone." yes="Delete for good" onYes={async () => { await api(`/together/items/${n.id}`, { method: "DELETE" }); router.replace(N); }} />
    </>
  );
}

/** Two people changed the same words: both are kept until someone chooses. */
function Clash({ mine, theirs, onPick }: { mine: string; theirs: string; onPick: (text: string | null) => void }) {
  const [pick, setPick] = useState<"mine" | "theirs" | "both" | null>(null);
  return (
    <div role="alert" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="rs-mut">You and a teammate changed the same words.</div>
      <Box><div className="rs-eye ac">Your version</div><div className="jr-pre">{mine || "Empty"}</div></Box>
      <Box><div className="rs-eye">Team version</div><div className="jr-pre">{theirs || "Empty"}</div></Box>
      <Seg label="Keep" value={pick} options={[["mine", "Keep mine"], ["theirs", "Keep team’s"], ["both", "Keep both"]]} onChange={setPick} />
      <Btn disabled={!pick} onClick={() => onPick(pick === "theirs" ? null : pick === "mine" ? mine : `${theirs}\n${mine}`)}>Apply choice</Btn>
    </div>
  );
}

const useNote = (id: string) => useApi<TeamNoteDto>(`/team-notes/${id}`);

export function SectionPage({ id, sectionId }: { id: string; sectionId: string }) {
  const res = useNote(id);
  const s = res.data?.sections.find((x) => x.id === sectionId);
  if (!res.data) return <Page close={`${N}/${id}`} title="Section details"><Wait error={res.error} retry={res.reload} back={N} /></Page>;
  if (!s) return <Page close={`${N}/${id}`} title="Section details"><Box><b>This section was removed</b><div className="rs-mut">It can be restored from version history.</div></Box><Go href={`${N}/${id}/versions`}>View history</Go></Page>;
  return <SectionForm n={res.data} s={s} />;
}
function SectionForm({ n, s }: { n: TeamNoteDto; s: NoteSectionDto }) {
  const router = useRouter();
  const { me } = useSession();
  const [f, setF] = useState({ name: s.name, ownerId: s.owner?.personId ?? null, status: s.status as SectionStatus, reviewOn: s.reviewOn ?? "" });
  const m = useMsg();
  const back = `${N}/${n.id}`;
  return (
    <Page close={back} eyebrow={n.title} title="Section details">
      <Input label="Section name" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Named label="Section owner">
        <Box>
          {n.people.map((p) => (
            <div key={p.personId} className="jr-line">
              <Av id={p.personId} name={p.name} />
              <div className="mid"><b>{p.personId === me?.person.id ? "You" : p.name}</b><span className="s">{ACCESS_PHRASE[p.level]}</span></div>
              <button type="button" className="jr-chip" aria-pressed={f.ownerId === p.personId} aria-label={`${f.ownerId === p.personId ? "Owner" : "Choose"}: ${p.name}`} onClick={() => setF({ ...f, ownerId: f.ownerId === p.personId ? null : p.personId })}>{f.ownerId === p.personId ? "Owner" : "Choose"}</button>
            </div>
          ))}
        </Box>
      </Named>
      <Named label="Status"><Seg label="Status" value={f.status} options={SECTION_STATUSES.map((x) => [x, SECTION_STATUS_LABEL[x]] as const)} onChange={(status) => setF({ ...f, status })} /></Named>
      <Input label="Review date" type="date" value={f.reviewOn} onChange={(e) => setF({ ...f, reviewOn: e.target.value })} />
      <div className="rs-mut">Ownership shows who is responsible. Other editors can still edit. It does not change access.</div>
      {m.view}
      <Btn disabled={!f.name.trim() || m.busy} onClick={() => void m.run(async () => { await api(`/team-notes/${n.id}/sections/${s.id}`, { method: "PATCH", body: { ...f, name: f.name.trim(), reviewOn: f.reviewOn || null } }); router.push(back); })}>Save section</Btn>
      {n.sections.length > 1 && <Confirm label="Remove section" title="Remove this section?" text="Its words stay in version history, so it can be restored." yes="Remove" onYes={async () => { await api(`/team-notes/${n.id}/sections/${s.id}`, { method: "DELETE" }); router.replace(back); }} />}
    </Page>
  );
}

export function NoteTalk({ id }: { id: string }) {
  const res = useNote(id);
  const { me } = useSession();
  const back = `${N}/${id}`;
  const n = res.data;
  if (!n) return <Page close={back} title="Comments and tasks"><Wait error={res.error} retry={res.reload} back={N} /></Page>;
  const can = n.mine === "owner" || n.mine === "edit";
  return (
    <Page close={back} eyebrow={n.title} title="Comments and tasks">
      <Comments target="items" id={id} people={n.people.filter((p) => p.personId !== me?.person.id)} can={n.mine !== "view"} owner={n.mine === "owner"} quotes />
      <h2>Tasks from this note</h2>
      {n.tasks.map((t) => <Row key={t.id} icon="check" title={t.title} sub={t.status === "done" ? "Done" : taskLine(t)} href={`/journal/tasks/${t.id}`} />)}
      {!n.tasks.length && <div className="rs-mut">No tasks yet.</div>}
      {can && <Go href={`/journal/tasks/new?${new URLSearchParams({ item: id, back: `${back}/comments` })}`} kind="line">+ New task</Go>}
    </Page>
  );
}

export function Versions({ id }: { id: string }) {
  const res = useApi<NoteVersionDto[]>(`/team-notes/${id}/versions`);
  const note = useNote(id);
  const [name, setName] = useState("");
  const m = useMsg();
  const back = `${N}/${id}`;
  const n = note.data;
  if (!res.data || !n) return <Page close={back} title="Version history"><Wait error={res.error ?? note.error} retry={() => (res.reload(), note.reload())} back={N} /></Page>;
  const last = [...n.sections].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return (
    <Page close={back} eyebrow={n.title} title="Version history">
      <Box><b>Current version</b><div className="rs-sm">{last ? `${ago(last.updatedAt)}${last.updatedBy ? ` · ${last.updatedBy}` : ""}` : ""}</div></Box>
      {res.data.map((v) => <Row key={v.id} icon="reading" title={v.name ? `Saved version: ${v.name}` : `Before ${v.by} changed ${v.sections[0]?.name ?? "a section"}`} sub={`${ago(v.createdAt)}${v.name ? ` · ${v.by}` : ""}`} href={`${back}/versions/${v.id}`} />)}
      {!res.data.length && <div className="rs-mut">Earlier versions show here once someone changes a section.</div>}
      {(n.mine === "owner" || n.mine === "edit") && (
        <>
          <Input label="Name this version" placeholder="Add a name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Btn disabled={!name.trim() || m.busy} onClick={() => void m.run(async () => { res.setData(await api<NoteVersionDto[]>(`/team-notes/${id}/versions`, { method: "POST", body: { name: name.trim() } })); setName(""); return "Version saved"; })}>Save named version</Btn>
        </>
      )}
      {m.view}
      <div className="rs-sm">Named versions are kept. Others are kept for 90 days.</div>
    </Page>
  );
}

/** Mark the words that changed, between the part both begin with and the part both end with. */
function Diff({ from, to }: { from: string; to: string }) {
  const [a, b] = [from.split(/(\s+)/), to.split(/(\s+)/)];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const mid = b.slice(i, b.length - j).join("");
  return <>{b.slice(0, i).join("")}{mid && <mark>{mid}</mark>}{b.slice(b.length - j).join("")}</>;
}

export function Compare({ id, versionId }: { id: string; versionId: string }) {
  const router = useRouter();
  const res = useApi<NoteVersionDto[]>(`/team-notes/${id}/versions`);
  const note = useNote(id);
  const m = useMsg();
  const back = `${N}/${id}/versions`;
  const n = note.data;
  const v = res.data?.find((x) => x.id === versionId);
  if (!res.data || !n) return <Page close={back} title="Compare versions"><Wait error={res.error ?? note.error} retry={() => (res.reload(), note.reload())} back={N} /></Page>;
  if (!v) return <Page close={back} title="Compare versions"><div className="jr-empty">This version is no longer kept.</div></Page>;
  const can = n.mine === "owner" || n.mine === "edit";
  const restore = (sectionId?: string) => m.run(async () => { await api(`/team-notes/${id}/versions/${versionId}/restore`, { method: "POST", body: { sectionId } }); router.replace(`${N}/${id}`); });
  const changed = v.sections.filter((s) => n.sections.find((x) => x.id === s.id)?.body !== s.body);
  return (
    <Page close={back} eyebrow={v.name ?? `${v.sections[0]?.name ?? "Section"} section`} title="Compare versions">
      <div className="rs-sm">{dayOf(v.createdAt)} · {v.by}</div>
      {changed.map((s) => {
        const now = n.sections.find((x) => x.id === s.id);
        return (
          <div key={s.id} style={{ display: "contents" }}>
            {v.sections.length > 1 && <h2>{s.name}</h2>}
            <Box><div className="rs-eye">Then</div><div className="jr-pre">{s.body ? <Diff from={now?.body ?? ""} to={s.body} /> : "Empty"}</div></Box>
            <Box><div className="rs-eye ac">Now</div><div className="jr-pre">{now ? now.body ? <Diff from={s.body} to={now.body} /> : "Empty" : "This section was removed"}</div></Box>
            {can && <Btn kind={v.sections.length > 1 ? "line" : "primary"} disabled={m.busy} onClick={() => void restore(s.id)}>Restore this section</Btn>}
          </div>
        );
      })}
      {!changed.length && <div className="jr-empty">This version is the same as the note now.</div>}
      {can && changed.length > 1 && <Btn disabled={m.busy} onClick={() => void restore()}>Restore all {changed.length} sections</Btn>}
      {m.view}
      <div className="rs-mut">Restoring adds a new version. Later history is kept. Access, comments and task status stay as they are.</div>
    </Page>
  );
}
