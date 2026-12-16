"use client";
// Projects and shared tasks: the list in Plans, a project's overview, its task
// board, and one task with its assignee and comments.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type DragEvent } from "react";
import {
  JOURNAL_KIND_LABEL,
  JOURNAL_PRIORITIES,
  PROJECT_TEMPLATES,
  PROJECT_TEMPLATE_LABEL,
  type JournalEntryDto,
  type JournalFileDto,
  type JournalListDto,
  type JournalPriority,
  type MemberDto,
  type ProjectCardDto,
  type ProjectDto,
  type ProjectTemplate,
  type TeamTaskDto,
  type TeamTaskStatus,
} from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Area, Bar, Box, Btn, Check, Go, Input, Row, Select, Tag, TextBtn, TextLink, dayOf, plural, shortDay, useMsg } from "../resources/kit";
import { SharedFooter } from "./Share";
import { Av, Chips, Comments, Confirm, Faces, FilePick, IconGo, MORE, Named, Page, Seg, SegLinks, Tick, Wait } from "./kit";

const P = "/journal/projects";
export const STATUS: Record<TeamTaskStatus, string> = { todo: "To do", doing: "Doing", done: "Done" };
const PRIORITY: Record<JournalPriority, string> = { low: "Low", medium: "Medium", high: "High" };
const dueOf = (t: TeamTaskDto) => {
  if (!t.due) return "";
  const d = new Date(t.due.at);
  const late = t.status !== "done" && d.getTime() < (t.due.allDay ? new Date().setHours(0, 0, 0, 0) : Date.now());
  const today = d.toDateString() === new Date().toDateString();
  return `${late ? "Overdue · " : ""}${today ? "Today" : shortDay(t.due.at)}${t.due.allDay ? "" : `, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}`;
};
export const taskLine = (t: TeamTaskDto) => [t.mine ? "You" : (t.assignee?.name ?? "No one yet"), t.accepted === "waiting" ? "Not accepted yet" : t.accepted === "declined" ? "Declined" : "", dueOf(t)].filter(Boolean).join(" · ");

/** The Projects part of the Plans tab. */
export function ProjectsList({ children }: { children?: React.ReactNode }) {
  const res = useApi<ProjectCardDto[]>("/projects");
  const [show, setShow] = useState<"mine" | "shared" | "archived">("mine");
  const rows = (res.data ?? []).filter((p) => (show === "archived" ? p.archived : !p.archived && (show === "mine") === (p.mine === "owner")));
  return (
    <div className="rs">
      <Chips label="Show projects" value={show} options={[["mine", "Mine"], ["shared", "Shared with me"], ["archived", "Archived"]]} onChange={setShow} />
      {!res.data ? (
        <Wait error={res.error} retry={res.reload} />
      ) : (
        rows.map((p) => (
          <Link key={p.id} href={`${P}/${p.id}`} className="rs-card">
            <div className="jr-line" style={{ minHeight: 0 }}>
              <span className="rs-eye ac mid">Project</span>
              <span className="rs-sm">{p.members > 1 ? plural(p.members, "member") : "Only me"}</span>
            </div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{p.title}</div>
            <Bar value={p.done} max={p.total} label={`${p.title} progress`} />
            <div className="rs-sm">{p.total ? `${p.done} of ${p.total} tasks done` : "No tasks yet"}{p.targetOn ? ` · Due ${shortDay(p.targetOn)}` : ""}{p.mine !== "owner" ? ` · From ${p.ownerName}` : ""}</div>
          </Link>
        ))
      )}
      {show === "mine" && children}
      {res.data && !rows.length && !(show === "mine" && children) && <div className="jr-empty">{show === "mine" ? "No projects yet. A project brings tasks, notes and people together to get something done." : show === "shared" ? "Projects people share with you show here." : "Projects you archive show here."}</div>}
      <Go href={`${P}/new`}>+ New project</Go>
    </div>
  );
}

/** Tasks people gave me, for the Today and Tasks views. */
export function AssignedToMe() {
  const res = useApi<TeamTaskDto[]>("/tasks/mine");
  const m = useMsg();
  if (!res.data?.length) return null;
  const swap = (t: TeamTaskDto) => res.setData(res.data!.map((x) => (x.id === t.id ? t : x)));
  return (
    <div className="rs" style={{ animation: "none" }}>
      <h2>Assigned to you</h2>
      {res.data.map((t) => (
        <Box key={t.id}>
          <div className="jr-line">
            <Tick on={t.status === "done"} label={t.title} disabled={m.busy} onChange={(on) => void m.run(async () => swap(await api<TeamTaskDto>(`/tasks/${t.id}`, { method: "PATCH", body: { status: on ? "done" : "todo" } })))} />
            <Link href={`/journal/tasks/${t.id}`} className="mid"><b>{t.title}</b><span className="s">{[t.itemTitle, dueOf(t)].filter(Boolean).join(" · ")}</span></Link>
          </div>
          {t.accepted === "waiting" && <Answer t={t} onDone={(x) => (x.accepted === "declined" ? res.setData(res.data!.filter((y) => y.id !== x.id)) : swap(x))} />}
        </Box>
      ))}
      {m.view}
    </div>
  );
}
function Answer({ t, onDone }: { t: TeamTaskDto; onDone: (t: TeamTaskDto) => void }) {
  const m = useMsg();
  const say = (accept: boolean) => m.run(async () => onDone(await api<TeamTaskDto>(`/tasks/${t.id}/answer`, { method: "POST", body: { accept } })));
  return (
    <>
      <div className="rs-g2">
        <Btn disabled={m.busy} onClick={() => void say(true)}>Accept</Btn>
        <Btn kind="line" disabled={m.busy} onClick={() => void say(false)}>Decline</Btn>
      </div>
      {m.view}
    </>
  );
}

export function ProjectNew() {
  const router = useRouter();
  const { me } = useSession();
  const org = me?.membership?.status === "approved" ? me.membership : null;
  const [f, setF] = useState({ title: "", purpose: "", org: false, startOn: "", targetOn: "", template: "blank" as ProjectTemplate });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  return (
    <Page close="/journal?tab=plans&plans=projects" eyebrow="Bring tasks, notes and people together to get something done." title="New project">
      <Input label="Project name" placeholder="Add a name" maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      <Area label="Purpose" rows={2} maxLength={1000} placeholder="What outcome do we want?" value={f.purpose} onChange={(e) => set({ purpose: e.target.value })} />
      {org && <Select label="Belongs to" value={f.org ? "org" : "me"} onChange={(e) => set({ org: e.target.value === "org" })} options={[["me", "Me"], ["org", org.churchName]]} />}
      <div className="rs-g2">
        <Input label="Start date" type="date" value={f.startOn} onChange={(e) => set({ startOn: e.target.value })} />
        <Input label="Target date" type="date" value={f.targetOn} min={f.startOn || undefined} onChange={(e) => set({ targetOn: e.target.value })} />
      </div>
      <Named label="Start with"><Chips wrap label="Start with" value={f.template} options={PROJECT_TEMPLATES.map((t) => [t, PROJECT_TEMPLATE_LABEL[t]] as const)} onChange={(template) => set({ template })} /></Named>
      <div className="rs-mut">{f.org ? "Only you can open it until you add members." : `Access: Only me. ${org ? "To add members, choose your organization under Belongs to." : "Projects with members need an organization."}`}</div>
      {m.view}
      <Btn disabled={!f.title.trim() || m.busy} onClick={() => void m.run(async () => { const p = await api<ProjectDto>("/projects", { method: "POST", body: { ...f, startOn: f.startOn || null, targetOn: f.targetOn || null } }); router.replace(`${P}/${p.id}`); })}>Create project</Btn>
    </Page>
  );
}

const useProject = (id: string) => useApi<ProjectDto>(`/projects/${id}`);

export function Project({ id }: { id: string }) {
  const res = useProject(id);
  const router = useRouter();
  const m = useMsg();
  const p = res.data;
  if (!p) return <Page back="/journal?tab=plans&plans=projects" title="Project"><Wait error={res.error} retry={res.reload} back="/journal?tab=plans&plans=projects" /></Page>;
  const can = p.mine === "owner" || p.mine === "edit";
  const late = p.tasks.filter((t) => dueOf(t).startsWith("Overdue")).length;
  const owner = p.people[0]!;
  return (
    <Page back="/journal?tab=plans&plans=projects" eyebrow={`Project · ${p.mine === "owner" ? "You are owner" : `From ${p.ownerName}`}${p.archived ? " · Archived" : ""}`} title={p.title} right={p.mine === "owner" ? <IconGo href={`/journal/share/items/${id}`} label="Project members" d={MORE} /> : undefined}>
      <div className="jr-line">
        <Faces people={p.people} />
        {p.mine === "owner" && p.churchName && <Link className="jr-chip ac" href={`/journal/share/items/${id}`}>Members</Link>}
      </div>
      {p.purpose && <div className="rs-text">{p.purpose}</div>}
      <Bar value={p.done} max={p.total} label="Project progress" />
      <div className="rs-sm">{p.done} of {p.total} tasks done. Progress counts project tasks only.{p.targetOn ? ` Target ${dayOf(p.targetOn)}.` : ""}</div>
      <Row icon="check" title="Tasks" sub={`${plural(p.total, "task")}${late ? ` · ${late} overdue` : ""}`} href={`${P}/${id}/tasks`} />
      <h2>Notes and entries</h2>
      {p.notes.map((n) => <Row key={n.id} icon="reading" title={n.title} sub="Team note" href={`/journal/notes/${n.id}`} />)}
      {p.entries.map((e) => (
        <div key={e.id} className="jr-line">
          <div className="mid"><Row icon="book" title={e.title} sub={`${JOURNAL_KIND_LABEL[e.kind]}${e.mine ? " · Yours" : ""}`} href={`/journal/shared/${e.id}`} /></div>
          {(e.mine || p.mine === "owner") && <TextBtn aria-label={`Remove ${e.title} from the project`} onClick={() => void m.run(async () => res.setData(await api<ProjectDto>(`/projects/${id}/entries/${e.id}`, { method: "DELETE" })))}>Remove</TextBtn>}
        </div>
      ))}
      {!p.entries.length && !p.notes.length && <div className="rs-mut">Nothing shared with this project yet.</div>}
      <h2>Files and materials</h2>
      {p.files.map((f) => (
        <div key={f.id} className="jr-line">
          <div className="mid"><Row icon={f.file ? "reading" : "link"} title={f.title} sub={`${f.file ? f.file.name : new URL(f.url).hostname} · ${f.addedBy}`} onClick={() => window.open(f.url, "_blank", "noopener")} /></div>
          {f.canRemove && <TextBtn aria-label={`Remove ${f.title}`} onClick={() => void m.run(async () => res.setData(await api<ProjectDto>(`/projects/${id}/files/${f.id}`, { method: "DELETE" })))}>Remove</TextBtn>}
        </div>
      ))}
      {!p.files.length && <div className="rs-mut">No files yet.</div>}
      {m.view}
      {can && <Go href={`${P}/${id}/add`}>+ Add to project</Go>}
      {can && <TextLink href={`${P}/${id}/edit`}>Edit project</TextLink>}
      {p.mine === "owner" && (
        <>
          <TextBtn disabled={m.busy} onClick={() => void m.run(async () => res.setData(await api<ProjectDto>(`/projects/${id}`, { method: "PATCH", body: { archived: !p.archived } })))}>{p.archived ? "Bring back from archive" : "Archive project"}</TextBtn>
          <Confirm label="Delete project" title="Delete this project?" text="Its tasks, files and comments are deleted for everyone. Journal entries stay with their writers." yes="Delete for good" onYes={async () => { await api(`/together/items/${id}`, { method: "DELETE" }); router.replace("/journal?tab=plans&plans=projects"); }} />
        </>
      )}
      <SharedFooter target="items" id={id} type="project" level={p.mine} ownerId={owner.personId} ownerName={owner.name} />
    </Page>
  );
}

export function ProjectEdit({ id }: { id: string }) {
  const res = useProject(id);
  if (!res.data) return <Page back={`${P}/${id}`} title="Edit project"><Wait error={res.error} retry={res.reload} /></Page>;
  return <EditForm p={res.data} />;
}
function EditForm({ p }: { p: ProjectDto }) {
  const router = useRouter();
  const [f, setF] = useState({ title: p.title, purpose: p.purpose, startOn: p.startOn ?? "", targetOn: p.targetOn ?? "" });
  const m = useMsg();
  return (
    <Page close={`${P}/${p.id}`} eyebrow={p.title} title="Edit project">
      <Input label="Project name" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <Area label="Purpose" rows={2} maxLength={1000} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} />
      <div className="rs-g2">
        <Input label="Start date" type="date" value={f.startOn} onChange={(e) => setF({ ...f, startOn: e.target.value })} />
        <Input label="Target date" type="date" value={f.targetOn} onChange={(e) => setF({ ...f, targetOn: e.target.value })} />
      </div>
      {m.view}
      <Btn disabled={!f.title.trim() || m.busy} onClick={() => void m.run(async () => { await api(`/projects/${p.id}`, { method: "PATCH", body: { ...f, startOn: f.startOn || null, targetOn: f.targetOn || null } }); router.push(`${P}/${p.id}`); })}>Save project</Btn>
    </Page>
  );
}

export function ProjectAdd({ id }: { id: string }) {
  const router = useRouter();
  const res = useProject(id);
  const mine = useApi<JournalListDto>("/journal");
  const [picked, setPicked] = useState<string[]>([]);
  const [file, setFile] = useState<JournalFileDto | null>(null);
  const [link, setLink] = useState({ title: "", url: "" });
  const m = useMsg();
  const p = res.data;
  const home = `${P}/${id}`;
  if (!p) return <Page back={home} title="Add to project"><Wait error={res.error} retry={res.reload} /></Page>;
  const there = new Set(p.entries.map((e) => e.id));
  const choices = (mine.data?.entries ?? []).filter((e: JournalEntryDto) => !there.has(e.id));
  const others = p.people.length - 1;
  const addFile = () => m.run(async () => { await api(`/projects/${id}/files`, { method: "POST", body: file ? { title: link.title.trim() || file.name.slice(0, 120), fileId: file.id } : { title: link.title.trim(), url: link.url.trim() } }); router.push(home); });
  return (
    <Page close={home} eyebrow={p.title} title="Add to project">
      <Row icon="check" title="New task" sub={others ? "Visible to project members" : "For this project"} href={`/journal/tasks/new?item=${id}&back=${home}/tasks`} />
      {p.churchName && <Row icon="reading" title="New team note" sub="Write together" href={`/journal/notes/new?project=${id}`} />}
      <h2>Add an existing entry</h2>
      {choices.slice(0, 20).map((e) => <Box key={e.id}><Check on={picked.includes(e.id)} set={(on) => setPicked(on ? [...picked, e.id] : picked.filter((x) => x !== e.id))}>{e.title || e.body.split("\n")[0]!.slice(0, 80)} · {JOURNAL_KIND_LABEL[e.kind]}</Check></Box>)}
      {mine.data && !choices.length && <div className="rs-mut">You have no other entries to add.</div>}
      {picked.length > 0 && others > 0 && <Box><b>This changes who can see it</b><div className="rs-mut">{plural(picked.length, "entry", "entries")} will be shared with {plural(others, "other member")} as View. Entries you do not select stay private.</div></Box>}
      {picked.length > 0 && <Btn disabled={m.busy} onClick={() => void m.run(async () => { await api(`/projects/${id}/entries`, { method: "POST", body: { entryIds: picked } }); router.push(home); })}>{others ? "Share and add" : "Add"}</Btn>}
      <h2>Add a file or link</h2>
      {!link.url && <FilePick file={file} set={setFile}>Choose file</FilePick>}
      {!file && <Input label="Or web address" type="url" placeholder="https://" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} />}
      {(file || link.url) && <Input label={file ? "Title (optional)" : "Title"} maxLength={120} value={link.title} onChange={(e) => setLink({ ...link, title: e.target.value })} />}
      {(file || link.url) && <Btn disabled={m.busy || (!file && !link.title.trim())} onClick={() => void addFile()}>Add to project</Btn>}
      {m.view}
    </Page>
  );
}

const COLS: TeamTaskStatus[] = ["todo", "doing", "done"];
/** To do, Doing, Done. Drag a card on a computer, or use Move anywhere. */
export function TaskBoard({ id }: { id: string }) {
  const res = useProject(id);
  const [who, setWho] = useState<"all" | "mine" | "open">("all");
  const [layout, setLayout] = useState<"list" | "board">("board");
  const [over, setOver] = useState<TeamTaskStatus | null>(null);
  const m = useMsg();
  const p = res.data;
  if (!p) return <Page back={`${P}/${id}`} title="Tasks"><Wait error={res.error} retry={res.reload} /></Page>;
  const can = p.mine === "owner" || p.mine === "edit";
  const tasks = p.tasks.filter((t) => who === "all" || (who === "mine" ? t.mine : !t.assignee));
  const move = (t: TeamTaskDto, status: TeamTaskStatus) => {
    if (t.status === status) return;
    const put = (x: TeamTaskDto) => res.setData({ ...p, tasks: p.tasks.map((y) => (y.id === x.id ? x : y)) });
    put({ ...t, status });
    void m.run(async () => put(await api<TeamTaskDto>(`/tasks/${t.id}`, { method: "PATCH", body: { status } }))).then((ok) => !ok && put(t));
  };
  const drop = (s: TeamTaskStatus) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    const t = p.tasks.find((x) => x.id === e.dataTransfer.getData("text/plain"));
    if (t && (can || t.mine)) move(t, s);
  };
  return (
    <Page back={`${P}/${id}`} eyebrow={p.title} title="Tasks">
      <SegLinks label="Plans" value="board" options={[["home", "Overview", `${P}/${id}`], ["board", "Tasks", `${P}/${id}/tasks`]]} />
      <div className="jr-line">
        <select className="mid" aria-label="Show tasks" value={who} onChange={(e) => setWho(e.target.value as typeof who)}>
          <option value="all">Show: All tasks</option>
          <option value="mine">Show: Mine</option>
          <option value="open">Show: Not assigned</option>
        </select>
        <div style={{ width: 150 }}><Seg label="Layout" value={layout} options={[["list", "List"], ["board", "Board"]]} onChange={setLayout} /></div>
      </div>
      {layout === "list" ? (
        tasks.map((t) => (
          <Box key={t.id}>
            <div className="jr-line">
              <Tick on={t.status === "done"} label={t.title} disabled={!can && !t.mine} onChange={(on) => move(t, on ? "done" : "todo")} />
              <Link href={`/journal/tasks/${t.id}`} className="mid"><b>{t.title}</b><span className="s">{taskLine(t)}</span></Link>
              {t.status === "doing" && <Tag tone="wn">Doing</Tag>}
            </div>
          </Box>
        ))
      ) : (
        <div className="jr-cols">
          {COLS.map((c) => {
            const list = tasks.filter((t) => t.status === c);
            return (
              <section key={c} className={`jr-col ${over === c ? "over" : ""}`} aria-label={STATUS[c]} onDragOver={(e) => (e.preventDefault(), setOver(c))} onDragLeave={() => setOver(null)} onDrop={drop(c)}>
                <b>{STATUS[c].toUpperCase()} · {list.length}</b>
                {list.map((t) => (
                  <div key={t.id} className="rs-card" draggable={can || t.mine} onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}>
                    <Link href={`/journal/tasks/${t.id}`}><b style={{ fontSize: 14 }}>{t.title}</b></Link>
                    <div className="rs-sm">{taskLine(t)}</div>
                    {(can || t.mine) && (
                      <select aria-label={`Move ${t.title}`} value={t.status} onChange={(e) => move(t, e.target.value as TeamTaskStatus)}>
                        {COLS.map((s) => <option key={s} value={s}>{s === t.status ? `Move · ${STATUS[s]}` : STATUS[s]}</option>)}
                      </select>
                    )}
                  </div>
                ))}
                {!list.length && <div className="jr-empty">Nothing here</div>}
              </section>
            );
          })}
        </div>
      )}
      {layout === "list" && !tasks.length && <div className="jr-empty">No tasks here yet.</div>}
      {layout === "board" && <div className="rs-sm">Swipe sideways. Drag a card or use Move.</div>}
      {m.view}
      {can && <Go href={`/journal/tasks/new?item=${id}&back=${P}/${id}/tasks`}>+ New task</Go>}
    </Page>
  );
}

// ---- One task ----

const parts = (t: TeamTaskDto) => {
  if (!t.due) return { on: "", at: "" };
  const d = new Date(t.due.at);
  const two = (n: number) => String(n).padStart(2, "0");
  return { on: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, at: t.due.allDay ? "" : `${two(d.getHours())}:${two(d.getMinutes())}` };
};

function Assignee({ people, value, onChange }: { people: MemberDto[]; value: string | null; onChange: (id: string | null) => void }) {
  const { me } = useSession();
  return (
    <Box>
      {people.map((p) => (
        <div key={p.personId} className="jr-line">
          <Av id={p.personId} name={p.name} />
          <div className="mid"><b>{p.personId === me?.person.id ? "You" : p.name}</b><span className="s">{p.level === "owner" ? "Owner" : `Can ${p.level}`}</span></div>
          <button type="button" className="jr-chip" aria-pressed={value === p.personId} aria-label={`${value === p.personId ? "Unassign" : "Assign"} ${p.name}`} onClick={() => onChange(value === p.personId ? null : p.personId)}>{value === p.personId ? "Assigned" : "Assign"}</button>
        </div>
      ))}
      <div className="rs-mut">One assignee per task. They are notified and can accept or decline. They can move the task, but only change its details if they can edit.</div>
    </Box>
  );
}

/** Title, details, assignee, due and priority: for a new task and an existing one. */
function TaskForm({ task, people, save, onSave, onCancel }: { onCancel?: () => void; task?: TeamTaskDto; people: MemberDto[]; save: string; onSave: (body: object) => Promise<string | void> }) {
  const q = useSearchParams();
  const [f, setF] = useState({ title: task?.title ?? q.get("title") ?? "", description: task?.description ?? "", assigneeId: task?.assignee?.personId ?? null, priority: task?.priority ?? null, ...(task ? parts(task) : { on: "", at: "" }) });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  return (
    <>
      <Input label="Task" placeholder="What needs doing?" maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      {people.length > 1 && <Named label="Assignee"><Assignee people={people} value={f.assigneeId} onChange={(assigneeId) => set({ assigneeId })} /></Named>}
      <div className="rs-g2">
        <Input label="Due date" type="date" value={f.on} onChange={(e) => set({ on: e.target.value })} />
        <Input label="Due time" type="time" disabled={!f.on} value={f.at} onChange={(e) => set({ at: e.target.value })} />
      </div>
      <Named label="Priority"><Seg label="Priority" value={f.priority} options={JOURNAL_PRIORITIES.map((p) => [p, PRIORITY[p]] as const)} onChange={(p) => set({ priority: f.priority === p ? null : p })} /></Named>
      <Area label="Description" rows={3} maxLength={2000} placeholder="What does done look like?" value={f.description} onChange={(e) => set({ description: e.target.value })} />
      {m.view}
      <Btn disabled={!f.title.trim() || m.busy} onClick={() => void m.run(() => onSave({ title: f.title.trim(), description: f.description.trim(), assigneeId: f.assigneeId, priority: f.priority, due: f.on ? { on: f.on, at: f.at || null } : null }))}>{save}</Btn>
      {onCancel && <TextBtn onClick={onCancel}>Cancel</TextBtn>}
    </>
  );
}

export function TaskNew() {
  const q = useSearchParams();
  const router = useRouter();
  const item = q.get("item") ?? "";
  const back = /^\/(?!\/)/.test(q.get("back") ?? "") ? q.get("back")! : "/journal";
  const res = useApi<MemberDto[]>(`/together/items/${item}/people`);
  if (!res.data) return <Page close={back} title="New task"><Wait error={res.error} retry={res.reload} back={back} /></Page>;
  return (
    <Page close={back} title="New task">
      <TaskForm people={res.data} save="Save task" onSave={async (b) => { await api(`/together/items/${item}/tasks`, { method: "POST", body: { ...b, cardId: q.get("card") } }); router.replace(back); }} />
    </Page>
  );
}

export function TaskPage({ id }: { id: string }) {
  const router = useRouter();
  const { me } = useSession();
  const res = useApi<{ task: TeamTaskDto; people: MemberDto[]; mine: "owner" | "edit" | "comment" | "view"; path: string }>(`/tasks/${id}`);
  const [edit, setEdit] = useState(false);
  const m = useMsg();
  const d = res.data;
  if (!d) return <Page back="/journal" title="Task"><Wait error={res.error} retry={res.reload} /></Page>;
  const t = d.task;
  const back = t.itemType === "project" ? `${d.path}/tasks` : d.path;
  const put = (task: TeamTaskDto) => res.setData({ ...d, task });
  const patch = async (body: object) => put(await api<TeamTaskDto>(`/tasks/${id}`, { method: "PATCH", body }));
  return (
    <Page back={back} eyebrow={`${t.itemTitle} · Task`} title={t.title}>
      {t.mine && t.accepted === "waiting" && <Box><b>This was assigned to you</b><Answer t={t} onDone={put} /></Box>}
      {edit ? (
        <TaskForm task={t} people={d.people} save="Save task" onSave={async (b) => { await patch(b); setEdit(false); }} onCancel={() => setEdit(false)} />
      ) : (
        <Box>
          <div className="jr-line">
            {t.assignee && <Av id={t.assignee.personId} name={t.assignee.name} />}
            <div className="mid"><span className="s">Assignee</span><b>{t.mine ? "You" : (t.assignee?.name ?? "No one yet")}{t.accepted === "accepted" ? " · Accepted" : t.accepted === "declined" ? " · Declined" : t.accepted === "waiting" ? " · Waiting" : ""}</b></div>
            {t.priority && <Tag tone={t.priority === "high" ? "er" : t.priority === "medium" ? "wn" : "t2"}>{PRIORITY[t.priority]}</Tag>}
          </div>
          {t.due && <div className="rs-mut">Due {dueOf(t)}</div>}
          {t.description && <div className="jr-pre">{t.description}</div>}
        </Box>
      )}
      {!edit && <Named label="Status"><Seg label="Status" value={t.status} disabled={m.busy || !(t.canEdit || t.mine)} options={COLS.map((s) => [s, STATUS[s]] as const)} onChange={(status) => void m.run(() => patch({ status }))} /></Named>}
      {m.view}
      {t.canEdit && !edit && <Btn kind="line" onClick={() => setEdit(true)}>Edit task</Btn>}
      {!edit && <Comments target="items" id={t.itemId} within={{ taskId: id }} people={d.people.filter((p) => p.personId !== me?.person.id)} can={d.mine !== "view"} owner={d.mine === "owner"} />}
      {t.canEdit && !edit && <Confirm label="Delete task" title="Delete this task?" text="Its comments are deleted too." yes="Delete" onYes={async () => { await api(`/tasks/${id}`, { method: "DELETE" }); router.replace(back); }} />}
    </Page>
  );
}
