"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  JOURNAL_BODY_MAX,
  JOURNAL_KIND_LABEL,
  JOURNAL_KIND_PROMPT,
  JOURNAL_PLAN_KINDS,
  JOURNAL_PRIORITIES,
  JOURNAL_TITLE_MAX,
  bodyFrom,
  templateOf,
  type JournalDetails,
  type JournalEntryDto,
  type JournalKind,
  type JournalListDto,
  type JournalMilestone,
  type JournalPriority,
  type JournalProgressMethod,
} from "@daveup/shared";
import { ErrorText } from "@/components/ui";
import { GlassField, IconButton, IconTile, PrimaryCta, ScreenHeader, StickyFooter, Svg, bareInput, kindPaths, kindTone, paths } from "@/components/glass";
import { api, useAction, useApi } from "@/lib/api";
import { loadDraft, saveDraft } from "@/lib/drafts";
import { loadReminders, saveReminders, type Repeat } from "@/lib/reminders";
import { useSession } from "@/lib/session";
import { rememberKind, todayIso } from "./format";
import { AboutChips, DueFields, NotesArea, WhoCanSee } from "./formParts";
import { TagEditor, orderedFolders, useJournalFolders } from "./organise";
import { Blocks, Choice, Options, Photo, PrayerStatus, Questions, Sessions, Steps, Voice, tidy } from "./TemplateFields";
import { PRIORITY_LABEL, STATUS_LABEL, type TaskStatus } from "./plans";

/** Kinds that start as Faith entries. */
const FAITH_KINDS: JournalKind[] = ["prayer", "song", "god_said", "gratitude", "reflection"];
const METHOD_LABEL: Record<JournalProgressMethod, string> = { manual: "Manual", milestones: "Milestones", tasks: "Linked tasks" };

/** "YYYY-MM-DD" and "HH:MM" of a due date, on this device. */
function dueParts(due: JournalEntryDto["due"]): [string, string] {
  if (!due) return ["", ""];
  const d = new Date(due.at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, due.allDay ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`];
}

const seg = (on: boolean) => `min-h-[40px] flex-1 rounded-xl text-[13.5px] font-semibold ${on ? "bg-[#5B8CFF] text-white" : "text-ink-muted hover:text-ink"}`;

/**
 * Any entry type except new sermon notes: the questions its template asks, what
 * it is about, the folder and tags, a due date for plans, who can see it, and
 * for tasks and goals their own fields. Pass `entry` to edit one.
 */
export function EntryForm({ kind, targets, entry, parentId: initialParent = null, start }: { kind: JournalKind; targets: JournalListDto["shareTargets"]; entry?: JournalEntryDto; parentId?: string | null; /** Words to begin with, from another screen. */ start?: { title: string; body: string; format?: JournalDetails["format"] } }) {
  const router = useRouter();
  const editing = !!entry;
  const plan = JOURNAL_PLAN_KINDS.includes(kind);
  const folders = useJournalFolders();
  const plans = useApi<JournalEntryDto[]>(kind === "task" || kind === "goal" ? "/journal/plans" : null);
  const [due0, at0] = dueParts(entry?.due ?? null);
  const { me } = useSession();
  // A new entry picks up where it stopped, unless another screen sent words to start from.
  const draftKey = editing || start?.title || start?.body || initialParent ? null : `${me?.person.id}.${kind}`;
  const [draft] = useState(() => (draftKey ? loadDraft<{ title: string; body: string; d: JournalDetails }>(draftKey) : null));
  const [d, setD] = useState<JournalDetails>(entry?.details ?? draft?.d ?? (start?.format ? { format: start.format } : {}));
  const t = templateOf(kind, d);
  const set = (p: Partial<JournalDetails>) => setD((x) => ({ ...x, ...p }));
  const [title, setTitle] = useState(entry?.title ?? (start?.title || draft?.title) ?? "");
  // Words that only repeat the title or the first answer are not shown twice.
  const said = entry && entry.body.trim() !== (entry.title ?? "").trim() && !(t && bodyFrom(t, "", entry.details) === entry.body.trim());
  const [body, setBody] = useState(said ? entry.body : ((start?.body || draft?.body) ?? ""));
  const [focus, setFocus] = useState(false);
  const [remind, setRemind] = useState<Repeat | "off">("off");
  const [remindAt, setRemindAt] = useState("06:30");
  useEffect(() => {
    if (!draftKey) return;
    const h = setTimeout(() => saveDraft(draftKey, title.trim() || body.trim() || Object.keys(tidy(d)).some((k) => k !== "format" && tidy(d)[k as "why"] !== undefined) ? { title, body, d } : null), 400);
    return () => clearTimeout(h);
  }, [draftKey, title, body, d]);
  const [faith, setFaith] = useState(entry ? entry.aboutFaith : FAITH_KINDS.includes(kind));
  const [impact, setImpact] = useState(entry ? entry.aboutImpact : kind === "work_win" || kind === "strategy" || kind === "project");
  const [dueOn, setDueOn] = useState(due0);
  const [dueAt, setDueAt] = useState(at0);
  const [shareWith, setShareWith] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(entry?.folderId ?? null);
  const [tags, setTags] = useState<string[]>(entry?.tags ?? []);
  const [priority, setPriority] = useState<JournalPriority | null>(entry?.priority ?? null);
  const [status, setStatus] = useState<TaskStatus>(entry ? (entry.doneAt ? "done" : entry.doing ? "doing" : "todo") : "todo");
  const [parentId, setParentId] = useState<string | null>(entry?.parent?.id ?? initialParent);
  // Goals
  const d0 = entry?.details ?? {};
  const [measure, setMeasure] = useState(d0.measure ?? "");
  const [why, setWhy] = useState(d0.why ?? "");
  const [method, setMethod] = useState<JournalProgressMethod>(d0.progressMethod ?? "milestones");
  const [target, setTarget] = useState(d0.target !== undefined ? String(d0.target) : "");
  const [current, setCurrent] = useState(d0.current !== undefined ? String(d0.current) : "");
  const [milestones, setMilestones] = useState<JournalMilestone[]>(d0.milestones ?? []);
  const [newMs, setNewMs] = useState("");
  const { busy, error, run } = useAction();

  // A task can be just its title; the words then repeat it.
  const words = (t ? bodyFrom(t, body, tidy(d)) || title.trim() : "") || body.trim() || (plan ? title.trim() : "");
  const parents = (plans.data ?? []).filter((p) => (kind === "task" ? p.kind === "goal" || p.kind === "project" : p.kind === "project") && p.id !== entry?.id && !p.doneAt);
  const save = () =>
    run(async () => {
      if (!words) throw new Error(plan ? "Give it a name first" : "Write something first");
      const pendingMs = newMs.trim() ? [...milestones, { id: crypto.randomUUID(), title: newMs.trim() }] : milestones;
      const details: JournalDetails | undefined =
        kind === "goal"
          ? {
              ...d0,
              measure: measure.trim() || undefined,
              why: why.trim() || undefined,
              progressMethod: method,
              target: method === "manual" && target ? Number(target) : undefined,
              current: method === "manual" && current ? Number(current) : undefined,
              milestones: pendingMs,
            }
          : kind === "note" && (d.voiceId || d0.voiceId)
            ? { ...d }
          : t
            ? { ...tidy(d), ...(kind === "prayer" ? { prayer: d.prayer ?? "praying" } : {}) }
            : undefined;
      const fields = {
        kind,
        title: title.trim() || null,
        body: words,
        aboutFaith: faith,
        aboutImpact: impact,
        due: dueOn ? { on: dueOn, at: dueAt || null } : editing ? null : undefined,
        folderId,
        tags,
        ...(kind === "task" ? { priority, doing: status === "doing" } : {}),
        ...(kind === "task" || kind === "goal" ? { parentId } : {}),
        ...(details ? { details } : {}),
      };
      if (editing) {
        const saved = await api<JournalEntryDto>(`/journal/${entry!.id}`, { method: "PUT", body: fields });
        // Done is its own switch.
        if (kind === "task" && (status === "done") !== !!saved.doneAt) await api(`/journal/${saved.id}/done`, { method: "PUT", body: { done: status === "done" } });
        router.replace(`/journal/${saved.id}`);
        return;
      }
      const made = await api<JournalEntryDto>("/journal", { method: "POST", body: { ...fields, shareWith } });
      if (kind === "task" && status === "done") await api(`/journal/${made.id}/done`, { method: "PUT", body: { done: true } });
      rememberKind(kind);
      if (draftKey) saveDraft(draftKey, null);
      if (kind === "prayer" && remind !== "off" && remindAt)
        saveReminders([...loadReminders(), { id: crypto.randomUUID(), title: `Pray: ${title.trim() || words.split("\n")[0]!.slice(0, 60)}`, time: remindAt, repeat: remind, type: "notification", snoozeMinutes: 10, sound: true, link: "journal", on: true }]);
      router.push(initialParent ? `/journal/${initialParent}` : "/journal?saved=1");
    });

  const tone = kindTone(kind);
  const label = (t: string, htmlFor?: string) => (
    <label htmlFor={htmlFor} className="mb-2 block text-[12px] font-semibold text-ink-muted">
      {t}
    </label>
  );
  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader
        size="md"
        eyebrow={editing ? "Edit entry" : draftKey && (title || body) ? "New entry · Draft kept on this device" : "New entry"}
        eyebrowTone="accent"
        title={kind === "goal" && editing ? "Edit goal" : JOURNAL_KIND_LABEL[kind]}
        back={
          <IconButton label="Back" href={editing ? `/journal/${entry!.id}` : "/journal/new"}>
            <Svg size={16} stroke={2.2}>
              {paths.back}
            </Svg>
          </IconButton>
        }
        actions={
          <>
            {!plan && (
              <IconButton label={focus ? "Exit full screen" : "Full screen"} aria-pressed={focus} onClick={() => setFocus(!focus)} className={focus ? "!bg-brand !text-on-brand" : ""}>
                <Svg size={16}>{paths.focus}</Svg>
              </IconButton>
            )}
            <IconTile tone={tone === "neutral" ? "neutral" : tone} size={40} radius="rounded-full">
              <Svg size={18}>{kindPaths[kind]}</Svg>
            </IconTile>
          </>
        }
      />

      <div className="space-y-2.5">
        {kind === "vision" && !focus && (
          <nav aria-label="Vision" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
            <span aria-current="page" className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-brand text-[13px] font-semibold text-on-brand">Write</span>
            <Link href="/journal/boards" className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl text-[13px] font-semibold text-ink-muted hover:text-ink">Board</Link>
          </nav>
        )}
        {kind === "meeting" && !focus && <Choice label="Format" value={d.format ?? "meeting"} options={[["meeting", "Meeting"], ["conference", "Conference"], ["seminar", "Seminar"]]} onChange={(format) => set({ format })} />}
        {t?.photo && kind === "vision" && !focus && <Photo d={d} set={set} label={t.photo} />}
        {(!t || t.title) && (
        <GlassField label={t?.title?.label ?? (plan ? JOURNAL_KIND_LABEL[kind] : "Title (optional)")} htmlFor="e-title">
          <input id="e-title" className={bareInput} placeholder={t?.title?.placeholder ?? (plan ? `Name this ${JOURNAL_KIND_LABEL[kind].toLowerCase()}` : "Add title")} maxLength={JOURNAL_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={plan && !editing} />
        </GlassField>
        )}
        {t && !focus && <Questions fields={t.before} d={d} set={set} />}
        {t?.blocks && kind !== "song" && !focus && <Blocks t={t.blocks} d={d} set={set} />}
        {t?.blocks && kind === "song" && <Blocks t={t.blocks} d={d} set={set} />}
        {(d.format === "conference" || d.format === "seminar") && kind === "meeting" && !focus && <Sessions d={d} set={set} />}

        {kind === "goal" && (
          <>
            <GlassField label="How will I measure it?" htmlFor="g-measure">
              <input id="g-measure" className={bareInput} placeholder="Three milestones completed" maxLength={300} value={measure} onChange={(e) => setMeasure(e.target.value)} />
            </GlassField>
            <div className="pt-2">
              {label("Progress method")}
              <div role="radiogroup" aria-label="Progress method" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
                {(Object.keys(METHOD_LABEL) as JournalProgressMethod[]).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)} className={seg(method === m)}>
                    {METHOD_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
            {method === "manual" && (
              <div className="grid grid-cols-2 gap-2.5">
                <GlassField label="Current" htmlFor="g-cur">
                  <input id="g-cur" type="number" min={0} className={bareInput} placeholder="0" value={current} onChange={(e) => setCurrent(e.target.value)} />
                </GlassField>
                <GlassField label="Target" htmlFor="g-target">
                  <input id="g-target" type="number" min={0} className={bareInput} placeholder="12" value={target} onChange={(e) => setTarget(e.target.value)} />
                </GlassField>
              </div>
            )}
            {method === "milestones" && (
              <div className="glass-card rounded-card p-3">
                {label("Milestones")}
                {milestones.map((m) => (
                  <div key={m.id} className="flex items-center gap-2 py-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-ink-muted" />
                    <span className="flex-1 text-[14.5px] text-ink">{m.title}</span>
                    <button type="button" aria-label={`Remove ${m.title}`} onClick={() => setMilestones(milestones.filter((x) => x.id !== m.id))} className="flex h-8 w-8 items-center justify-center rounded-full text-ink-faint hover:text-ink">
                      <Svg size={13}>{paths.close}</Svg>
                    </button>
                  </div>
                ))}
                <div className="mt-1 flex gap-2">
                  <input
                    aria-label={milestones.length ? "Add another milestone" : "First milestone"}
                    className="min-h-[40px] flex-1 rounded-xl border border-[var(--glass-line)] bg-transparent px-3 text-[14px] text-ink placeholder:text-ink-faint"
                    placeholder={milestones.length ? "Add another milestone" : "First milestone"}
                    maxLength={120}
                    value={newMs}
                    onChange={(e) => setNewMs(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newMs.trim()) {
                        e.preventDefault();
                        setMilestones([...milestones, { id: crypto.randomUUID(), title: newMs.trim() }]);
                        setNewMs("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={!newMs.trim()}
                    onClick={() => (setMilestones([...milestones, { id: crypto.randomUUID(), title: newMs.trim() }]), setNewMs(""))}
                    className="min-h-[40px] rounded-xl bg-[#5B8CFF]/15 px-3 text-[13.5px] font-bold text-[#8FB0FF] disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
            {method === "tasks" && <p className="px-1 text-[13px] text-ink-muted">Progress comes from the tasks you link to this goal.</p>}
          </>
        )}

        <NotesArea
          id="e-body"
          label={t ? t.body.label : kind === "goal" ? "Why it matters (optional)" : plan ? "Details (optional)" : JOURNAL_KIND_PROMPT[kind]}
          value={kind === "goal" ? why : body}
          onChange={kind === "goal" ? setWhy : setBody}
          placeholder={t ? t.body.placeholder : kind === "goal" ? "A team grows better together." : plan ? (kind === "task" ? "What does done look like?" : JOURNAL_KIND_PROMPT[kind]) : "Write freely. Only you can read this."}
          rows={focus ? 18 : t ? 4 : plan ? 3 : 8}
          maxLength={kind === "goal" ? 500 : JOURNAL_BODY_MAX}
        />

        {t && !focus && (
          <>
            {kind === "strategy" && <Options d={d} set={set} />}
            <Questions fields={t.after} d={d} set={set} />
            {kind === "idea" && <Steps d={d} set={set} />}
            {kind === "prayer" && (
              <>
                <PrayerStatus d={d} set={set} />
                {!editing && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <GlassField label="Repeat reminder" htmlFor="p-repeat">
                      <select id="p-repeat" className={bareInput} value={remind} onChange={(e) => setRemind(e.target.value as Repeat | "off")}>
                        <option value="off">Off</option>
                        <option value="daily">Every day</option>
                        <option value="weekdays">Weekdays</option>
                        <option value="weekends">Weekends</option>
                      </select>
                    </GlassField>
                    <GlassField label="Reminder time" htmlFor="p-time">
                      <input id="p-time" type="time" disabled={remind === "off"} className={bareInput} value={remindAt} onChange={(e) => setRemindAt(e.target.value)} />
                    </GlassField>
                  </div>
                )}
                {d.prayer === "answered" && <Questions fields={[{ key: "testimony", label: "Testimony", placeholder: "How was it answered?", type: "text" }]} d={d} set={set} />}
              </>
            )}
            {t.photo && kind !== "vision" && <Photo d={d} set={set} label={t.photo} />}
            {t.voice && <Voice d={d} set={set} />}
          </>
        )}
        {kind === "note" && !focus && <Voice d={d} set={set} label="Voice note" hint="Record and play back" />}
        {kind === "meeting" && !focus && !editing && (
          <Link href="/journal/notes" className="glass-card glass-hover block rounded-2xl p-3.5">
            <span className="block text-[14.5px] font-semibold text-ink">Writing together? Start a team note</span>
            <span className="block text-[12.5px] text-ink-muted">Meeting notes are yours. Team notes belong to the organization.</span>
          </Link>
        )}
        {kind === "meeting" && d.format && d.format !== "meeting" && !focus && (
          <Link href="/journal/events" className="glass-card glass-hover block rounded-2xl p-3.5">
            <span className="block text-[14.5px] font-semibold text-ink">Official event?</span>
            <span className="block text-[12.5px] text-ink-muted">Join with a code or open shared materials</span>
          </Link>
        )}

        {!focus && (plan || dueOn) && <DueFields on={dueOn} at={dueAt} onOn={setDueOn} onAt={setDueAt} />}
        {!focus && !plan && !dueOn && (
          <button type="button" onClick={() => setDueOn(todayIso())} className="min-h-[40px] px-1 text-[13px] font-semibold text-accent hover:underline">
            + Add a due date
          </button>
        )}

        {kind === "task" && (
          <div className="space-y-4 pt-2">
            <div>
              {label("Priority")}
              <div role="radiogroup" aria-label="Priority" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
                {JOURNAL_PRIORITIES.map((p) => (
                  <button key={p} type="button" role="radio" aria-checked={priority === p} onClick={() => setPriority(priority === p ? null : p)} className={seg(priority === p)}>
                    {PRIORITY_LABEL[p]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              {label("Status")}
              <div role="radiogroup" aria-label="Status" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1">
                {(["todo", "doing", "done"] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(s)} className={seg(status === s)}>
                    {STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {(kind === "task" || kind === "goal") && (
          <div className="pt-2">
            {label(kind === "task" ? "Linked goal or project" : "Part of a project", "e-parent")}
            <select id="e-parent" className="glass-pill min-h-[48px] w-full rounded-2xl bg-transparent px-4 text-[15px] text-ink" value={parentId ?? ""} onChange={(e) => setParentId(e.target.value || null)}>
              <option value="">None</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {JOURNAL_KIND_LABEL[p.kind]}: {p.title || p.body.split("\n")[0]}
                </option>
              ))}
            </select>
          </div>
        )}

        {!focus && (
        <div className="space-y-5 pt-3">
          <div>
            {label("Folder", "e-folder")}
            <select id="e-folder" className="glass-pill min-h-[48px] w-full rounded-2xl bg-transparent px-4 text-[15px] text-ink" value={folderId ?? ""} onChange={(e) => setFolderId(e.target.value || null)}>
              <option value="">Unfiled</option>
              {orderedFolders(folders.data?.folders ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.depth ? "    " : ""}
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            {label("Tags")}
            <TagEditor tags={tags} onChange={setTags} suggestions={(folders.data?.tags ?? []).map((t) => t.tag)} />
          </div>
          <AboutChips faith={faith} impact={impact} onFaith={setFaith} onImpact={setImpact} />
          {!editing && <WhoCanSee targets={targets} value={shareWith} onChange={setShareWith} />}
        </div>
        )}
      </div>

      <StickyFooter>
        <ErrorText>{error}</ErrorText>
        <PrimaryCta onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : editing ? "Save changes" : kind === "task" ? "Save task" : kind === "goal" ? "Save goal" : (t?.save ?? "Save entry")}
        </PrimaryCta>
      </StickyFooter>
    </div>
  );
}
