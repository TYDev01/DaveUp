"use client";
// Plans (V3): tasks with priority and status (a list or a board), goals with
// milestones and progress, and projects with the tasks that belong to them.
import Link from "next/link";
import { useMemo, useState } from "react";
import { JOURNAL_KIND_LABEL, type JournalEntryDto, type JournalMilestone, type JournalPriority } from "@daveup/shared";
import { Button, ErrorText, Sheet, inputClass } from "@/components/ui";
import { Check, Svg, paths } from "@/components/glass";
import { api, useAction } from "@/lib/api";
import { AssignedToMe, ProjectsList } from "@/components/together/Projects";
import { dueLabel, todayIso } from "./format";

export const PRIORITY_LABEL: Record<JournalPriority, string> = { low: "Low", medium: "Medium", high: "High" };
const PRIORITY_CLASS: Record<JournalPriority, string> = { low: "text-ink-muted", medium: "text-[#F5B544]", high: "text-[#F87171]" };

export type TaskStatus = "todo" | "doing" | "done";
export const statusOf = (e: JournalEntryDto): TaskStatus => (e.doneAt ? "done" : e.doing ? "doing" : "todo");
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", doing: "Doing", done: "Done" };

/** Move a task to a status: doing and to-do are flags, done is ticked off. */
export async function setStatus(e: JournalEntryDto, s: TaskStatus): Promise<JournalEntryDto> {
  if (s === "done") return api<JournalEntryDto>(`/journal/${e.id}/done`, { method: "PUT", body: { done: true } });
  if (e.doneAt && s === "todo") {
    const opened = await api<JournalEntryDto>(`/journal/${e.id}/done`, { method: "PUT", body: { done: false } });
    return opened.doing ? api<JournalEntryDto>(`/journal/${e.id}`, { method: "PATCH", body: { doing: false } }) : opened;
  }
  return api<JournalEntryDto>(`/journal/${e.id}`, { method: "PATCH", body: { doing: s === "doing" } });
}

/** How far along a goal is, by its chosen method. */
export function goalProgress(g: JournalEntryDto, linked: JournalEntryDto[] = []): { pct: number; label: string } | null {
  const d = g.details;
  const method = d.progressMethod ?? (d.milestones?.length ? "milestones" : linked.length ? "tasks" : d.target ? "manual" : null);
  if (method === "milestones") {
    const ms = d.milestones ?? [];
    if (!ms.length) return { pct: 0, label: "No milestones yet" };
    const done = ms.filter((m) => m.doneOn).length;
    return { pct: Math.round((done / ms.length) * 100), label: `${done} of ${ms.length} milestones` };
  }
  if (method === "tasks") {
    const tasks = linked.filter((t) => t.kind === "task");
    if (!tasks.length) return { pct: 0, label: "No linked tasks yet" };
    const done = tasks.filter((t) => t.doneAt).length;
    return { pct: Math.round((done / tasks.length) * 100), label: `${done} of ${tasks.length} tasks` };
  }
  if (method === "manual" && d.target) {
    const cur = d.current ?? 0;
    return { pct: Math.min(100, Math.round((cur / d.target) * 100)), label: `${cur.toLocaleString()} of ${d.target.toLocaleString()}` };
  }
  return null;
}

export function ProgressBar({ pct, label }: { pct: number; label?: string }) {
  return (
    <div>
      <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label ?? "Progress"} className="h-2 overflow-hidden rounded-full bg-ink/10">
        <div className="h-full rounded-full bg-[#5B8CFF] transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      {label && <p className="mt-1.5 text-[12.5px] font-semibold text-ink-muted">{label} · {pct}%</p>}
    </div>
  );
}

export function PriorityMark({ p }: { p: JournalPriority | null }) {
  if (!p) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[12px] font-bold ${PRIORITY_CLASS[p]}`}>
      <Svg size={11} stroke={2.4}>
        {paths.flag}
      </Svg>
      {PRIORITY_LABEL[p]}
    </span>
  );
}

/** One task with a tick box, its priority, due and status. */
function TaskRow({ e, onChange, hideParent }: { e: JournalEntryDto; onChange: (e: JournalEntryDto) => void; hideParent?: boolean }) {
  const [busy, setBusy] = useState(false);
  const done = !!e.doneAt;
  const tick = async (v: boolean) => {
    setBusy(true);
    onChange({ ...e, doneAt: v ? new Date().toISOString() : null, doing: false });
    try {
      onChange(await api<JournalEntryDto>(`/journal/${e.id}/done`, { method: "PUT", body: { done: v } }));
    } catch {
      onChange(e);
    } finally {
      setBusy(false);
    }
  };
  const title = e.title || e.body.split("\n")[0];
  const due = e.due && !done ? dueLabel(e.due) : null;
  return (
    <li className="flex items-center gap-3.5 p-3.5">
      <Check checked={done} onChange={(v) => void tick(v)} label={`${done ? "Mark not done" : "Mark done"}: ${title}`} tone="brand" disabled={busy} />
      <Link href={`/journal/${e.id}`} className="min-w-0 flex-1">
        <p className={`truncate text-[14.5px] font-semibold ${done ? "text-ink-faint line-through" : "text-ink"}`}>{title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-muted">
          <PriorityMark p={e.priority} />
          {done ? <span>Completed</span> : e.doing ? <span className="font-semibold text-[#8FB0FF]">Doing</span> : null}
          {due && <span className={due.startsWith("Overdue") ? "font-semibold text-due" : ""}>{due}</span>}
          {e.parent && !hideParent && <span className="truncate">· {e.parent.title || JOURNAL_KIND_LABEL[e.parent.kind]}</span>}
        </p>
      </Link>
    </li>
  );
}

export function TaskRows({ items, onChange, empty, hideParent }: { items: JournalEntryDto[]; onChange: (e: JournalEntryDto) => void; empty?: string; hideParent?: boolean }) {
  if (!items.length) return empty ? <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">{empty}</p> : null;
  return (
    <ul className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
      {items.map((e) => (
        <TaskRow key={e.id} e={e} onChange={onChange} hideParent={hideParent} />
      ))}
    </ul>
  );
}

/** To do, Doing, Done: three columns; each card moves left or right. */
function Board({ items, onChange }: { items: JournalEntryDto[]; onChange: (e: JournalEntryDto) => void }) {
  const [error, setError] = useState<string | null>(null);
  const order: TaskStatus[] = ["todo", "doing", "done"];
  const move = async (e: JournalEntryDto, s: TaskStatus) => {
    setError(null);
    try {
      onChange(await setStatus(e, s));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not move it. Try again.");
    }
  };
  return (
    <>
      <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
        {order.map((col, ci) => {
          const list = items.filter((e) => statusOf(e) === col);
          return (
            <section key={col} aria-label={STATUS_LABEL[col]} className="w-[78%] shrink-0 snap-start rounded-card border border-[var(--glass-line)] bg-[var(--glass-fill)] p-2.5 sm:w-[calc((100%-1.5rem)/3)]">
              <p className="mb-2 flex items-center justify-between px-1.5 text-[13px] font-extrabold tracking-[0.08em] text-ink-muted">
                {STATUS_LABEL[col].toUpperCase()} <span className="font-semibold">{list.length}</span>
              </p>
              <div className="space-y-2">
                {list.map((e) => (
                  <div key={e.id} className="glass-card rounded-2xl p-3">
                    <Link href={`/journal/${e.id}`} className={`block text-[14px] font-semibold ${col === "done" ? "text-ink-faint line-through" : "text-ink"}`}>
                      {e.title || e.body.split("\n")[0]}
                    </Link>
                    <p className="mt-1 flex flex-wrap gap-x-2 text-[12px] text-ink-muted">
                      <PriorityMark p={e.priority} />
                      {e.due && col !== "done" && <span>{dueLabel(e.due)}</span>}
                    </p>
                    <div className="mt-2 flex justify-between">
                      {ci > 0 ? (
                        <button type="button" onClick={() => void move(e, order[ci - 1]!)} className="min-h-[36px] rounded-full px-2.5 text-[12.5px] font-semibold text-ink-muted hover:text-ink" aria-label={`Move to ${STATUS_LABEL[order[ci - 1]!]}`}>
                          ← {STATUS_LABEL[order[ci - 1]!]}
                        </button>
                      ) : (
                        <span />
                      )}
                      {ci < order.length - 1 && (
                        <button type="button" onClick={() => void move(e, order[ci + 1]!)} className="min-h-[36px] rounded-full bg-[#5B8CFF]/15 px-2.5 text-[12.5px] font-bold text-[#8FB0FF]" aria-label={`Move to ${STATUS_LABEL[order[ci + 1]!]}`}>
                          {STATUS_LABEL[order[ci + 1]!]} →
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {!list.length && <p className="px-1.5 py-3 text-[13px] text-ink-faint">Nothing here.</p>}
              </div>
            </section>
          );
        })}
      </div>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

type Show = "today" | "upcoming" | "open" | "done";
const SHOW_LABEL: Record<Show, string> = { today: "Today", upcoming: "Upcoming", open: "All open", done: "Completed" };

function endOfToday() {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

const chip = (on: boolean) => `min-h-[38px] shrink-0 rounded-full px-3.5 text-[13.5px] font-semibold ${on ? "bg-ink text-surface" : "glass-pill text-ink-muted hover:text-ink"}`;

/** The Plans tab: Tasks, Goals, Projects. */
export function PlansTab({ plans, onChange, initial }: { /** Open on this part ("projects"). */ initial?: string | null; plans: JournalEntryDto[]; onChange: (e: JournalEntryDto) => void }) {
  const [sub, setSub] = useState<"tasks" | "goals" | "projects">(initial === "projects" || initial === "goals" ? initial : "tasks");
  const [show, setShow] = useState<Show>("open");
  const [layout, setLayout] = useState<"list" | "board">("list");
  const [goalTab, setGoalTab] = useState<"active" | "achieved">("active");

  const tasks = plans.filter((p) => p.kind === "task");
  const goals = plans.filter((p) => p.kind === "goal");
  const projects = plans.filter((p) => p.kind === "project");
  const shownTasks = useMemo(() => {
    const end = endOfToday();
    if (layout === "board") return tasks;
    if (show === "done") return tasks.filter((t) => t.doneAt);
    const open = tasks.filter((t) => !t.doneAt);
    if (show === "today") return open.filter((t) => t.due && new Date(t.due.at).getTime() < end);
    if (show === "upcoming") return open.filter((t) => t.due && new Date(t.due.at).getTime() >= end);
    return open;
  }, [tasks, show, layout]);
  const childrenOf = (id: string) => plans.filter((p) => p.parent?.id === id);

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Plans" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
        {(["tasks", "goals", "projects"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={sub === t} onClick={() => setSub(t)} className={`min-h-[40px] flex-1 rounded-xl text-[14px] font-semibold capitalize ${sub === t ? "bg-ink text-surface" : "text-ink-muted hover:text-ink"}`}>
            {t}
          </button>
        ))}
      </div>

      {sub === "tasks" && (
        <>
          <AssignedToMe />
          <div className="flex items-center justify-between gap-2">
            {layout === "list" ? (
              <label className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-muted">
                Show
                <select aria-label="Show tasks" className="glass-pill min-h-[38px] rounded-full bg-transparent px-3 text-[13.5px] font-semibold text-ink" value={show} onChange={(e) => setShow(e.target.value as Show)}>
                  {(Object.keys(SHOW_LABEL) as Show[]).map((k) => (
                    <option key={k} value={k}>
                      {SHOW_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="text-[13.5px] font-semibold text-ink-muted">{tasks.length} tasks</span>
            )}
            <div role="radiogroup" aria-label="Layout" className="flex gap-1 rounded-full border border-[var(--glass-line)] p-1">
              {(["list", "board"] as const).map((l) => (
                <button key={l} role="radio" aria-checked={layout === l} aria-label={l === "list" ? "List" : "Board"} onClick={() => setLayout(l)} className={`flex h-8 w-9 items-center justify-center rounded-full ${layout === l ? "bg-ink text-surface" : "text-ink-muted"}`}>
                  <Svg size={15}>{l === "list" ? paths.list : paths.board}</Svg>
                </button>
              ))}
            </div>
          </div>
          {layout === "board" ? (
            <Board items={tasks} onChange={onChange} />
          ) : (
            <TaskRows items={shownTasks} onChange={onChange} empty={show === "done" ? "No completed tasks yet." : show === "today" ? "Nothing due today." : "No open tasks. Add one below."} />
          )}
          <NewButtons kinds={["task"]} />
        </>
      )}

      {sub === "goals" && (
        <>
          <div className="flex gap-2">
            {(["active", "achieved"] as const).map((g) => (
              <button key={g} onClick={() => setGoalTab(g)} aria-pressed={goalTab === g} className={chip(goalTab === g)}>
                {g === "active" ? "Active" : "Achieved"} · {goals.filter((x) => (g === "active" ? !x.doneAt : !!x.doneAt)).length}
              </button>
            ))}
          </div>
          {goals.filter((x) => (goalTab === "active" ? !x.doneAt : !!x.doneAt)).length === 0 ? (
            <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">{goalTab === "active" ? "No active goals. Set one: what you want to reach, and how you will measure it." : "Goals you achieve show here."}</p>
          ) : (
            <div className="space-y-3">
              {goals
                .filter((x) => (goalTab === "active" ? !x.doneAt : !!x.doneAt))
                .map((g) => {
                  const pr = goalProgress(g, childrenOf(g.id));
                  return (
                    <Link key={g.id} href={`/journal/${g.id}`} className="glass-card glass-hover block rounded-card p-4">
                      <p className="flex items-center justify-between text-[12px] font-extrabold tracking-[0.1em] text-ink-muted">
                        GOAL {g.due && <span className="font-semibold tracking-normal">Due {new Date(g.due.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>}
                      </p>
                      <p className="mt-1 font-display text-[17px] font-bold text-ink">{g.title || g.body.split("\n")[0]}</p>
                      {pr && (
                        <div className="mt-3">
                          <ProgressBar pct={pr.pct} label={pr.label} />
                        </div>
                      )}
                    </Link>
                  );
                })}
            </div>
          )}
          <NewButtons kinds={["goal"]} />
        </>
      )}

      {sub === "projects" && (
        // Projects written as Journal entries before shared projects stay where they were.
        <ProjectsList>
          {projects.length > 0 && (
            <div className="space-y-3">
              {projects.map((p) => {
                const kids = childrenOf(p.id);
                const t = kids.filter((k) => k.kind === "task");
                const done = t.filter((k) => k.doneAt).length;
                return (
                  <Link key={p.id} href={`/journal/${p.id}`} className="glass-card glass-hover block rounded-card p-4">
                    <p className="flex items-center justify-between text-[12px] font-extrabold tracking-[0.1em] text-ink-muted">
                      PROJECT {p.doneAt && <span className="font-semibold tracking-normal text-ok">Done</span>}
                    </p>
                    <p className="mt-1 font-display text-[17px] font-bold text-ink">{p.title || p.body.split("\n")[0]}</p>
                    <div className="mt-3">
                      <ProgressBar pct={t.length ? Math.round((done / t.length) * 100) : 0} label={t.length ? `${done} of ${t.length} tasks` : "No tasks yet"} />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </ProjectsList>
      )}
    </div>
  );
}

function NewButtons({ kinds }: { kinds: ("goal" | "task" | "project")[] }) {
  return (
    <div className="flex gap-2">
      {kinds.map((k) => (
        <Link key={k} href={`/journal/new?kind=${k}`} className="glass-pill flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-2xl text-[14px] font-semibold text-ink">
          <Svg size={14} stroke={2.4}>
            {paths.plus}
          </Svg>
          New {JOURNAL_KIND_LABEL[k].toLowerCase()}
        </Link>
      ))}
    </div>
  );
}

/** A goal's milestones: tick when done, add, remove. Finishing tasks does not complete one: you confirm it. */
export function Milestones({ goal, onChange }: { goal: JournalEntryDto; onChange: (e: JournalEntryDto) => void }) {
  const ms = goal.details.milestones ?? [];
  const [adding, setAdding] = useState(false);
  const { busy, error, run } = useAction();
  const save = (next: JournalMilestone[]) => run(async () => onChange(await api<JournalEntryDto>(`/journal/${goal.id}`, { method: "PATCH", body: { milestones: next } })));
  return (
    <section>
      <ul className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
        {ms.map((m) => (
          <li key={m.id} className="flex items-center gap-3.5 p-3.5">
            <Check checked={!!m.doneOn} disabled={busy} label={`${m.doneOn ? "Mark not done" : "Mark done"}: ${m.title}`} onChange={(v) => void save(ms.map((x) => (x.id === m.id ? { ...x, doneOn: v ? todayIso() : undefined } : x)))} />
            <span className="min-w-0 flex-1">
              <span className={`block text-[14.5px] font-semibold ${m.doneOn ? "text-ink-faint line-through" : "text-ink"}`}>{m.title}</span>
              <span className="block text-[12px] text-ink-muted">
                {m.doneOn ? `Done ${new Date(`${m.doneOn}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : m.due ? `Due ${new Date(`${m.due}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "No date"}
                {m.notes ? ` · ${m.notes}` : ""}
              </span>
            </span>
            <button type="button" aria-label={`Remove ${m.title}`} disabled={busy} onClick={() => void save(ms.filter((x) => x.id !== m.id))} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-ink/[0.06] hover:text-ink">
              <Svg size={14}>{paths.close}</Svg>
            </button>
          </li>
        ))}
        <li>
          <button type="button" onClick={() => setAdding(true)} className="flex min-h-[52px] w-full items-center gap-2 px-4 text-[14.5px] font-semibold text-[#8FB0FF] hover:bg-[var(--glass-fill-hover)]">
            <Svg size={15}>{paths.plus}</Svg> Add milestone
          </button>
        </li>
      </ul>
      <ErrorText>{error}</ErrorText>
      {adding && <MilestoneSheet goalTitle={goal.title || goal.body} onSave={(m) => void save([...ms, m]).then(() => setAdding(false))} onClose={() => setAdding(false)} />}
    </section>
  );
}

function MilestoneSheet({ goalTitle, onSave, onClose }: { goalTitle: string; onSave: (m: JournalMilestone) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <Sheet title="Milestone" onClose={onClose}>
      <p className="-mt-3 mb-4 truncate text-[14px] text-ink-muted">{goalTitle}</p>
      <form onSubmit={(e) => (e.preventDefault(), title.trim() && onSave({ id: crypto.randomUUID(), title: title.trim(), due: due || undefined, notes: notes.trim() || undefined }))}>
        <label htmlFor="ms-title" className="mb-1.5 block text-[14px] font-semibold text-ink">
          Milestone title
        </label>
        <input id="ms-title" className={`${inputClass} mb-4`} placeholder="Add a title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <label htmlFor="ms-due" className="mb-1.5 block text-[14px] font-semibold text-ink">
          Target date
        </label>
        <input id="ms-due" type="date" className={`${inputClass} mb-4`} value={due} onChange={(e) => setDue(e.target.value)} />
        <label htmlFor="ms-notes" className="mb-1.5 block text-[14px] font-semibold text-ink">
          Notes (optional)
        </label>
        <input id="ms-notes" className={`${inputClass} mb-3`} placeholder="What counts as complete?" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <p className="mb-4 text-[13px] text-ink-muted">Finishing linked tasks does not complete a milestone. You confirm it.</p>
        <Button type="submit" full disabled={!title.trim()}>
          Save milestone
        </Button>
      </form>
    </Sheet>
  );
}
