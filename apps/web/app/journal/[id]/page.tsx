"use client";
// One journal entry (V3 "Entry view"): what it says, its tags, folder and who
// can see it, the plan pieces for goals, tasks and projects, and the options:
// edit, pin, favourite, share, move, export, version history, delete.
import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { JOURNAL_BIN_DAYS, JOURNAL_KIND_LABEL, JOURNAL_PRIORITIES, type JournalEntryDetailDto, type JournalEntryDto, type JournalListDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen, Sheet } from "@/components/ui";
import { Badge, IconButton, Svg, kindTone, paths } from "@/components/glass";
import { RichText } from "@/components/journal/formParts";
import { aboutLabel, dueLabel } from "@/components/journal/format";
import { MoveSheet, TagEditor, accessLabel, folderPath, useJournalFolders } from "@/components/journal/organise";
import { Milestones, PRIORITY_LABEL, ProgressBar, STATUS_LABEL, TaskRows, goalProgress, setStatus, statusOf, type TaskStatus } from "@/components/journal/plans";
import { Choice, Steps } from "@/components/journal/TemplateFields";
import { Answers, PRAYER_LABEL } from "@/components/together/Answers";
import { EntryMaterials } from "@/components/together/Materials";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

function stamp(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(Date.now() - 86_400_000);
  const day = d.toDateString() === today.toDateString() ? "Today" : d.toDateString() === y.toDateString() ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export default function EntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { ready } = useGuard("person");
  const detail = useApi<JournalEntryDetailDto>(ready ? `/journal/${id}` : null);
  const folders = useJournalFolders(ready);
  // Who this person could share with.
  const list = useApi<JournalListDto>(ready ? "/journal" : null);
  const [sheet, setSheet] = useState<null | "options" | "move" | "share" | "export" | "tags" | "delete" | "forever">(null);
  const { busy, error, run } = useAction();

  if (!ready || detail.loading) return <Loading />;
  if (detail.error || !detail.data)
    return (
      <Screen narrow>
        <p className="py-16 text-center text-[15px] text-ink-muted">{detail.error?.status === 404 ? "This entry is gone. It may have been deleted for good." : "This entry could not load. Try again in a moment."}</p>
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => router.push("/journal")}>
            Back to Journal
          </Button>
        </div>
      </Screen>
    );

  const { entry: e, linked, source, versions } = detail.data;
  const set = (next: JournalEntryDto) => detail.setData({ ...detail.data!, entry: next });
  const setLinked = (next: JournalEntryDto) => detail.setData({ ...detail.data!, linked: linked.map((l) => (l.id === next.id ? next : l)) });
  const patch = (body: Record<string, unknown>) => run(async () => set(await api<JournalEntryDto>(`/journal/${e.id}`, { method: "PATCH", body })));
  const d = e.details;
  const tone = kindTone(e.kind);
  const fl = folders.data?.folders ?? [];
  const deleted = !!e.deletedAt;
  const daysLeft = deleted ? Math.max(0, JOURNAL_BIN_DAYS - Math.floor((Date.now() - new Date(e.deletedAt!).getTime()) / 86_400_000)) : 0;
  const isPlan = e.kind === "goal" || e.kind === "task" || e.kind === "project";
  const progress = e.kind === "goal" ? goalProgress(e, linked) : null;
  const tasks = linked.filter((l) => l.kind === "task");
  const goals = linked.filter((l) => l.kind === "goal");
  const nextSteps = linked.filter((l) => l.kind === "task" && !l.parent);
  const sermonLine = [d.speaker, d.scripture && `${d.scripture}${d.bibleVersion ? ` (${d.bibleVersion})` : ""}`, d.series].filter(Boolean).join(" · ");
  const targets = list.data?.shareTargets ?? [];

  const restore = () => run(async () => set(await api<JournalEntryDto>(`/journal/${e.id}/restore`, { method: "POST" })));
  const forever = () =>
    run(async () => {
      await api(`/journal/${e.id}/forever`, { method: "DELETE" });
      router.replace("/journal/view/deleted");
    });
  const toBin = () =>
    run(async () => {
      await api(`/journal/${e.id}`, { method: "DELETE" });
      router.replace("/journal?tab=entries&deleted=1");
    });
  const share = (relationshipId: string | null) => run(async () => (set(await api<JournalEntryDto>(`/journal/${e.id}/share`, { method: "PUT", body: { relationshipId } })), setSheet(null)));
  const status = (s: TaskStatus) => run(async () => set(await setStatus(e, s)));
  const doneToggle = (done: boolean) => run(async () => set(await api<JournalEntryDto>(`/journal/${e.id}/done`, { method: "PUT", body: { done } })));

  return (
    <Screen narrow>
      <div className="mb-4 flex items-center justify-between gap-3">
        <IconButton label="Back" onClick={() => (window.history.length > 1 ? router.back() : router.push("/journal"))}>
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        {!deleted && (
          <div className="flex gap-2">
            <IconButton label={e.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={e.favourite} disabled={busy} onClick={() => void patch({ favourite: !e.favourite })} className={e.favourite ? "!text-[#F5B544]" : ""}>
              <Svg size={16}>{paths.star}</Svg>
            </IconButton>
            <IconButton label="Share and options" onClick={() => setSheet("options")}>
              <Svg size={18} stroke={2.6}>
                {paths.more}
              </Svg>
            </IconButton>
          </div>
        )}
      </div>

      {deleted && (
        <div className="mb-4 rounded-card border border-danger/30 bg-danger/10 p-4">
          <p className="text-[14.5px] font-semibold text-ink">In Recently deleted · {daysLeft === 1 ? "1 day" : `${daysLeft} days`} left</p>
          <p className="mt-0.5 text-[13px] text-ink-muted">Restore returns it to its folder, or Unfiled if the folder is gone. It stays Only me until you share it again.</p>
          <div className="mt-3 flex gap-2">
            <Button disabled={busy} onClick={() => void restore()}>
              Restore
            </Button>
            <Button variant="ghost" className="!text-danger" disabled={busy} onClick={() => setSheet("forever")}>
              Delete forever
            </Button>
          </div>
        </div>
      )}

      <Badge tone={tone === "glow" ? "glow" : tone === "accent" ? "accent" : "neutral"} dot={tone === "glow"}>
        {JOURNAL_KIND_LABEL[e.kind]}
      </Badge>
      <h1 className="mt-2 font-display text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink">{e.title || (isPlan ? e.body.split("\n")[0] : JOURNAL_KIND_LABEL[e.kind])}</h1>
      <p className="mt-1 text-[13.5px] text-ink-muted">
        {stamp(e.createdAt)}
        {Math.abs(new Date(e.updatedAt).getTime() - new Date(e.createdAt).getTime()) > 60_000 && ` · Edited ${new Date(e.updatedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {aboutLabel(e)
          ?.split(", ")
          .map((a) => (
            <span key={a} className="rounded-full bg-ink/[0.08] px-2.5 py-1 text-[12.5px] font-semibold text-ink">
              {a}
            </span>
          ))}
        {e.tags.map((t) => (
          <Link key={t} href={`/journal/search?tag=${encodeURIComponent(t)}`} className="rounded-full bg-ink/[0.08] px-2.5 py-1 text-[12.5px] font-semibold text-ink-muted hover:text-ink">
            #{t}
          </Link>
        ))}
        <span className="rounded-full border border-[var(--glass-line)] px-2.5 py-1 text-[12.5px] font-semibold text-ink-muted">{accessLabel(e)}</span>
        {!deleted && (
          <button type="button" onClick={() => setSheet("move")} className="flex items-center gap-1 rounded-full border border-[var(--glass-line)] px-2.5 py-1 text-[12.5px] font-semibold text-ink-muted hover:text-ink">
            <Svg size={12}>{paths.folder}</Svg>
            {folderPath(fl, e.folderId)}
          </button>
        )}
      </div>

      {/* Tasks: status, priority, due, what it belongs to */}
      {e.kind === "task" && (
        <div className="glass-card mt-5 space-y-4 rounded-card p-4">
          <div>
            <p className="mb-2 text-[12px] font-semibold text-ink-muted">Status</p>
            <div role="radiogroup" aria-label="Status" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] p-1">
              {(["todo", "doing", "done"] as const).map((s) => (
                <button key={s} role="radio" aria-checked={statusOf(e) === s} disabled={busy || deleted} onClick={() => void status(s)} className={`min-h-[40px] flex-1 rounded-xl text-[14px] font-semibold ${statusOf(e) === s ? "bg-[#5B8CFF] text-white" : "text-ink-muted hover:text-ink"}`}>
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-[12px] font-semibold text-ink-muted">Priority</p>
            <div role="radiogroup" aria-label="Priority" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] p-1">
              {JOURNAL_PRIORITIES.map((p) => (
                <button key={p} role="radio" aria-checked={e.priority === p} disabled={busy || deleted} onClick={() => void patch({ priority: e.priority === p ? null : p })} className={`min-h-[40px] flex-1 rounded-xl text-[14px] font-semibold ${e.priority === p ? "bg-ink text-surface" : "text-ink-muted hover:text-ink"}`}>
                  {PRIORITY_LABEL[p]}
                </button>
              ))}
            </div>
          </div>
          {e.due && <p className="text-[14px] text-ink">Due {dueLabel(e.due)}</p>}
          {e.parent && (
            <p className="text-[14px] text-ink-muted">
              Part of{" "}
              <Link href={`/journal/${e.parent.id}`} className="font-semibold text-[#8FB0FF] hover:underline">
                {JOURNAL_KIND_LABEL[e.parent.kind]}: {e.parent.title || "Untitled"}
              </Link>
            </p>
          )}
        </div>
      )}

      {/* Goals: measure, why, progress, milestones */}
      {e.kind === "goal" && (
        <div className="glass-card mt-5 space-y-3 rounded-card p-4">
          {e.due && <p className="text-[13.5px] text-ink-muted">Target date · {new Date(e.due.at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</p>}
          {d.measure && (
            <div>
              <p className="text-[12px] font-semibold text-ink-muted">How will I measure it?</p>
              <p className="text-[15px] text-ink">{d.measure}</p>
            </div>
          )}
          {d.why && (
            <div>
              <p className="text-[12px] font-semibold text-ink-muted">Why it matters</p>
              <p className="text-[15px] text-ink">{d.why}</p>
            </div>
          )}
          {progress && <ProgressBar pct={progress.pct} label={progress.label} />}
          {d.progressMethod === "manual" && d.target !== undefined && !deleted && (
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-ink-muted">Current</span>
              <input
                type="number"
                min={0}
                aria-label="Current progress"
                className="w-28 rounded-xl border border-[var(--glass-line)] bg-transparent px-3 py-2 text-[15px] text-ink"
                defaultValue={d.current ?? 0}
                onBlur={(x) => Number(x.target.value) !== (d.current ?? 0) && void patch({ current: Math.max(0, Number(x.target.value) || 0) })}
              />
              <span className="text-[13px] text-ink-muted">of {d.target}</span>
            </div>
          )}
          {e.parent && (
            <p className="text-[14px] text-ink-muted">
              Part of{" "}
              <Link href={`/journal/${e.parent.id}`} className="font-semibold text-[#8FB0FF] hover:underline">
                {e.parent.title || "a project"}
              </Link>
            </p>
          )}
        </div>
      )}

      {/* What it says */}
      {sermonLine && <p className="mt-5 text-[13.5px] font-semibold text-ink-muted">{sermonLine}</p>}
      {e.body.trim() !== (e.title ?? "").trim() && (
        <div className="mt-4 whitespace-pre-wrap text-[16px] leading-relaxed text-ink/90">
          <RichText text={e.body} />
        </div>
      )}
      <div className="mt-4 space-y-3 empty:hidden">
        {e.kind === "prayer" && !deleted && (
          <>
            <Choice label="Status" value={d.prayer ?? "praying"} options={(["praying", "waiting", "answered"] as const).map((p) => [p, PRAYER_LABEL[p]] as const)} onChange={(prayer) => void patch({ prayer })} />
            {d.answeredOn && (
              <p className="text-[13.5px] text-ink-muted">
                Answered {new Date(`${d.answeredOn}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.{" "}
                {!d.fields?.testimony && <Link href={`/journal/${e.id}/edit`} className="font-semibold text-accent hover:underline">Add the testimony</Link>}
              </p>
            )}
          </>
        )}
        <Answers kind={e.kind} details={d} body={e.body} status={deleted} />
        {e.kind === "idea" && !deleted && <Steps d={d} set={(p) => p.steps && void patch({ steps: p.steps })} />}
        {e.kind === "idea" && !deleted && (
          <Link href={`/journal/new?${new URLSearchParams({ kind: "strategy", title: (e.title ?? "").slice(0, 120), body: e.body.slice(0, 1500) })}`} className="block min-h-[44px] py-2.5 text-[14px] font-semibold text-accent hover:underline">
            Develop this idea: start a strategy
          </Link>
        )}
        <EntryMaterials entryId={e.id} canAdd={!deleted} />
      </div>
      {d.takeaway && (
        <div className="glass-glow mt-4 rounded-xl p-3.5">
          <p className="mb-0.5 flex items-center gap-1.5 text-[12px] font-bold text-glow">
            <Svg size={13}>{paths.star}</Svg>Key takeaway
          </p>
          <p className="text-[15px] text-ink">{d.takeaway}</p>
        </div>
      )}
      {d.materials && d.materials.length > 0 && (
        <ul className="mt-4 space-y-1.5">
          {d.materials.map((m, i) => (
            <li key={i}>
              <a href={m.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-accent hover:underline">
                <Svg size={14}>{paths.link}</Svg>
                {m.label || new URL(m.url).hostname}
              </a>
            </li>
          ))}
        </ul>
      )}
      {source && (
        <p className="mt-4 text-[13.5px] text-ink-muted">
          From{" "}
          <Link href={`/journal/${source.id}`} className="font-semibold text-[#8FB0FF] hover:underline">
            {JOURNAL_KIND_LABEL[source.kind]}: {source.title || "Untitled"}
          </Link>
        </p>
      )}

      {e.kind === "goal" && !deleted && (
        <section className="mt-6">
          <h2 className="mb-2 font-display text-[17px] font-bold text-ink">Milestones</h2>
          <Milestones goal={e} onChange={set} />
        </section>
      )}

      {(e.kind === "goal" || e.kind === "project") && !deleted && (
        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-display text-[17px] font-bold text-ink">{e.kind === "goal" ? "Linked tasks" : "Tasks"}</h2>
            <Link href={`/journal/new?kind=task&parent=${e.id}`} className="text-[14px] font-semibold text-[#8FB0FF] hover:underline">
              + Add task
            </Link>
          </div>
          <TaskRows items={tasks} onChange={setLinked} empty="No tasks yet." hideParent />
          {e.kind === "project" && (
            <>
              <div className="mb-2 mt-5 flex items-center justify-between">
                <h2 className="font-display text-[17px] font-bold text-ink">Goals</h2>
                <Link href={`/journal/new?kind=goal&parent=${e.id}`} className="text-[14px] font-semibold text-[#8FB0FF] hover:underline">
                  + Add goal
                </Link>
              </div>
              {goals.length ? (
                <div className="space-y-2">
                  {goals.map((g) => {
                    const pr = goalProgress(g);
                    return (
                      <Link key={g.id} href={`/journal/${g.id}`} className="glass-card glass-hover block rounded-card p-3.5">
                        <p className="text-[15px] font-semibold text-ink">{g.title || g.body.split("\n")[0]}</p>
                        {pr && (
                          <div className="mt-2">
                            <ProgressBar pct={pr.pct} label={pr.label} />
                          </div>
                        )}
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <p className="glass-card rounded-card p-4 text-[14px] text-ink-muted">No goals in this project yet.</p>
              )}
            </>
          )}
        </section>
      )}

      {nextSteps.length > 0 && e.kind !== "goal" && e.kind !== "project" && (
        <section className="mt-6">
          <h2 className="mb-2 font-display text-[17px] font-bold text-ink">Next steps</h2>
          <TaskRows items={nextSteps} onChange={setLinked} />
        </section>
      )}

      {(e.kind === "goal" || e.kind === "project") && !deleted && (
        <Button variant="secondary" full className="mt-6" disabled={busy} onClick={() => void doneToggle(!e.doneAt)}>
          {e.doneAt ? (e.kind === "goal" ? "Mark as active again" : "Open the project again") : e.kind === "goal" ? "Mark goal achieved" : "Mark project done"}
        </Button>
      )}

      {!deleted && (
        <div className="glass-card mt-6 divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
          {[
            { label: "Edit entry", icon: paths.pencil, href: `/journal/${e.id}/edit` },
            { label: `Version history${versions ? ` · ${versions}` : ""}`, icon: paths.history, href: `/journal/${e.id}/versions` },
            { label: "Move to folder", icon: paths.folder, onClick: () => setSheet("move") },
            { label: "Move to Recently deleted", icon: paths.trash, onClick: () => setSheet("delete"), danger: true },
          ].map((r) => {
            const cls = `flex min-h-[54px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold hover:bg-[var(--glass-fill-hover)] ${r.danger ? "text-danger" : "text-ink"}`;
            const inner = (
              <>
                <Svg size={17}>{r.icon}</Svg>
                <span className="flex-1">{r.label}</span>
                <Svg size={15} className="text-ink-muted">
                  {paths.chevron}
                </Svg>
              </>
            );
            return r.href ? (
              <Link key={r.label} href={r.href} className={cls}>
                {inner}
              </Link>
            ) : (
              <button key={r.label} type="button" onClick={r.onClick} className={cls}>
                {inner}
              </button>
            );
          })}
        </div>
      )}
      <ErrorText>{error}</ErrorText>

      {sheet === "options" && (
        <Sheet title="Entry options" onClose={() => setSheet(null)}>
          <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
            {[
              { label: e.pinned ? "Unpin" : "Pin to the top", icon: paths.pin, run: () => void patch({ pinned: !e.pinned }).then(() => setSheet(null)) },
              { label: e.favourite ? "Remove from favourites" : "Add to favourites", icon: paths.star, run: () => void patch({ favourite: !e.favourite }).then(() => setSheet(null)) },
              { label: "Who can see this?", icon: paths.users, run: () => setSheet("share") },
              { label: `Share with people or a Space${e.others ? ` · ${e.others}` : ""}`, icon: paths.users, run: () => router.push(`/journal/share/entries/${e.id}`) },
              { label: "Tags", icon: paths.tag, run: () => setSheet("tags") },
              { label: "Move to folder", icon: paths.folder, run: () => setSheet("move") },
              { label: "Export or send a copy", icon: paths.download, run: () => setSheet("export") },
            ].map((o) => (
              <button key={o.label} type="button" onClick={o.run} className="flex min-h-[54px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold text-ink hover:bg-[var(--glass-fill-hover)]">
                <Svg size={17}>{o.icon}</Svg>
                {o.label}
              </button>
            ))}
          </div>
          <Link href="/journal/lock" className="mt-4 block text-center text-[14px] font-semibold text-ink-muted hover:text-ink">
            Journal lock settings
          </Link>
        </Sheet>
      )}

      {sheet === "share" && (
        <Sheet title="Who can see this?" onClose={() => setSheet(null)}>
          <p className="-mt-3 mb-4 text-[13px] font-semibold text-ink-muted">This entry only</p>
          <div role="radiogroup" className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
            {[{ id: null as string | null, label: e.others ? "No discipler" : "Only me", sub: e.others ? "People below still have access" : "Default for every new entry" }, ...targets.map((t) => ({ id: t.relationshipId as string | null, label: `My discipler: ${t.disciplerName}`, sub: `${t.churchName} · sees this entry, not its folder` }))].map((o) => {
              const on = (e.sharedWith?.relationshipId ?? null) === o.id;
              return (
                <button key={o.id ?? "me"} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => void share(o.id)} className="flex min-h-[60px] w-full items-center gap-3 px-4 text-left hover:bg-[var(--glass-fill-hover)]">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-ink">{o.label}</span>
                    <span className="block text-[13px] text-ink-muted">{o.sub}</span>
                  </span>
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${on ? "border-[#5B8CFF] bg-[#5B8CFF]" : "border-ink-faint"}`}>{on && <span className="h-2 w-2 rounded-full bg-white" />}</span>
                </button>
              );
            })}
          </div>
          <Link href={`/journal/share/entries/${e.id}`} className="glass-card glass-hover mt-3 flex min-h-[60px] items-center justify-between gap-3 rounded-card px-4">
            <span>
              <span className="block text-[15px] font-semibold text-ink">People or a Space</span>
              <span className="block text-[13px] text-ink-muted">{e.others ? `Shared with ${e.others} now` : "Choose who, and whether they can comment or edit"}</span>
            </span>
            <Svg size={15}>{paths.chevron}</Svg>
          </Link>
          {targets.length === 0 && <p className="mt-3 text-[13.5px] text-ink-muted">Once you have a discipler, you can share one entry at a time with them.</p>}
          <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-ink-muted">
            <li>Moving an entry never changes who can see it.</li>
            <li>Sharing a task does not share the entry it came from.</li>
            <li>You can stop sharing at any time.</li>
            <li>Your journal belongs to you. Organizations see only what you share.</li>
          </ul>
        </Sheet>
      )}

      {sheet === "tags" && <TagsSheet e={e} suggestions={(folders.data?.tags ?? []).map((t) => t.tag)} onSaved={set} onClose={() => setSheet(null)} />}
      {sheet === "move" && <MoveSheet entry={e} onMoved={(x) => (set(x), folders.reload())} onClose={() => setSheet(null)} />}
      {sheet === "export" && <ExportSheet e={e} onClose={() => setSheet(null)} />}
      {sheet === "delete" && (
        <Sheet title="Move to Recently deleted?" onClose={() => setSheet(null)}>
          <p className="text-[15px] leading-relaxed text-ink-muted">It stays there for {JOURNAL_BIN_DAYS} days, then is deleted for good. {e.sharedWith || e.others ? "It also stops being shared." : ""}</p>
          <Button full variant="danger" className="mt-5" disabled={busy} onClick={() => void toBin()}>
            Move to Recently deleted
          </Button>
          <Button full variant="ghost" className="mt-2" onClick={() => setSheet(null)}>
            Cancel
          </Button>
        </Sheet>
      )}
      {sheet === "forever" && (
        <Sheet title="Delete forever?" onClose={() => setSheet(null)}>
          <p className="text-[15px] leading-relaxed text-ink-muted">This cannot be undone. Its versions go too.</p>
          <Button full variant="danger" className="mt-5" disabled={busy} onClick={() => void forever()}>
            Delete forever
          </Button>
          <Button full variant="ghost" className="mt-2" onClick={() => setSheet(null)}>
            Cancel
          </Button>
        </Sheet>
      )}
    </Screen>
  );
}

function TagsSheet({ e, suggestions, onSaved, onClose }: { e: JournalEntryDto; suggestions: string[]; onSaved: (e: JournalEntryDto) => void; onClose: () => void }) {
  const [tags, setTags] = useState(e.tags);
  const { busy, error, run } = useAction();
  return (
    <Sheet title="Tags" onClose={onClose}>
      <TagEditor tags={tags} onChange={setTags} suggestions={suggestions} />
      <ErrorText>{error}</ErrorText>
      <Button full className="mt-5" disabled={busy} onClick={() => void run(async () => (onSaved(await api<JournalEntryDto>(`/journal/${e.id}`, { method: "PATCH", body: { tags } })), onClose()))}>
        Save tags
      </Button>
    </Sheet>
  );
}

/** Text, Word or print to PDF. A copy leaves DaveUp: it cannot be recalled. */
function ExportSheet({ e, onClose }: { e: JournalEntryDto; onClose: () => void }) {
  const [format, setFormat] = useState<"txt" | "doc" | "pdf">("txt");
  const go = () => {
    if (format === "pdf") {
      onClose();
      // The browser's print dialog offers "Save as PDF".
      setTimeout(() => window.print(), 300);
      return;
    }
    const a = document.createElement("a");
    a.href = `/api/journal/${e.id}/export?format=${format}`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    onClose();
  };
  return (
    <Sheet title="Export" onClose={onClose}>
      <p className="-mt-3 mb-4 truncate text-[14px] text-ink-muted">{e.title || e.body.split("\n")[0]}</p>
      <p className="mb-2 text-[14px] font-semibold text-ink">Format</p>
      <div role="radiogroup" aria-label="Format" className="flex gap-1 rounded-2xl border border-[var(--glass-line)] p-1">
        {(
          [
            ["pdf", "PDF"],
            ["txt", "Text"],
            ["doc", "Word"],
          ] as const
        ).map(([v, l]) => (
          <button key={v} role="radio" aria-checked={format === v} onClick={() => setFormat(v)} className={`min-h-[42px] flex-1 rounded-xl text-[14px] font-semibold ${format === v ? "bg-[#5B8CFF] text-white" : "text-ink-muted hover:text-ink"}`}>
            {l}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[13px] text-ink-muted">{format === "pdf" ? "Opens your browser's print window: choose “Save as PDF”." : format === "doc" ? "A document Word, Pages and Google Docs can open." : "Plain text you can paste anywhere."}</p>
      <div className="mt-4 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-3.5">
        <p className="text-[14px] font-semibold text-ink">Before you send</p>
        <p className="mt-0.5 text-[13px] text-ink-muted">A copy leaves DaveUp. You cannot recall or update it.</p>
      </div>
      <Button full className="mt-5" onClick={go}>
        {format === "pdf" ? "Print or save as PDF" : "Save a copy"}
      </Button>
    </Sheet>
  );
}
