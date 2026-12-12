"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { JOURNAL_BODY_MAX, JOURNAL_KIND_LABEL, JOURNAL_KIND_PROMPT, JOURNAL_PLAN_KINDS, JOURNAL_TITLE_MAX, type JournalKind, type JournalListDto } from "@daveup/shared";
import { ErrorText } from "@/components/ui";
import { GlassField, IconButton, IconTile, PrimaryCta, ScreenHeader, StickyFooter, Svg, bareInput, kindPaths, kindTone, paths } from "@/components/glass";
import { api, useAction } from "@/lib/api";
import { rememberKind, todayIso } from "./format";
import { AboutChips, DueFields, NotesArea, WhoCanSee } from "./formParts";

/** Kinds that start as Faith entries. */
const FAITH_KINDS: JournalKind[] = ["prayer", "song", "god_said", "gratitude", "reflection"];

/**
 * Any entry type except sermon notes: an optional title, the words, what it is
 * about, a due date for goals, tasks and projects, and who can see it.
 */
export function EntryForm({ kind, targets }: { kind: JournalKind; targets: JournalListDto["shareTargets"] }) {
  const router = useRouter();
  const plan = JOURNAL_PLAN_KINDS.includes(kind);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [faith, setFaith] = useState(FAITH_KINDS.includes(kind));
  const [impact, setImpact] = useState(kind === "work_win" || kind === "strategy" || kind === "project");
  const [dueOn, setDueOn] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [shareWith, setShareWith] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  // A task can be just its title; the words then repeat it.
  const words = body.trim() || (plan ? title.trim() : "");
  const save = () =>
    run(async () => {
      if (!words) throw new Error(plan ? "Give it a name first" : "Write something first");
      await api("/journal", {
        method: "POST",
        body: { kind, title: title.trim() || null, body: words, aboutFaith: faith, aboutImpact: impact, shareWith, due: dueOn ? { on: dueOn, at: dueAt || null } : undefined },
      });
      rememberKind(kind);
      router.push("/journal?saved=1");
    });

  const tone = kindTone(kind);
  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader
        size="md"
        eyebrow="New entry"
        eyebrowTone="accent"
        title={JOURNAL_KIND_LABEL[kind]}
        back={
          <IconButton label="Back" href="/journal/new">
            <Svg size={16} stroke={2.2}>
              {paths.back}
            </Svg>
          </IconButton>
        }
        actions={
          <IconTile tone={tone === "neutral" ? "neutral" : tone} size={40} radius="rounded-full">
            <Svg size={18}>{kindPaths[kind]}</Svg>
          </IconTile>
        }
      />

      <div className="space-y-2.5">
        <GlassField label={plan ? "Name" : "Title (optional)"} htmlFor="e-title">
          <input id="e-title" className={bareInput} placeholder={plan ? `Name this ${JOURNAL_KIND_LABEL[kind].toLowerCase()}` : "Add title"} maxLength={JOURNAL_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={plan} />
        </GlassField>
        <NotesArea id="e-body" label={plan ? "Details (optional)" : JOURNAL_KIND_PROMPT[kind]} value={body} onChange={setBody} placeholder={plan ? JOURNAL_KIND_PROMPT[kind] : "Write freely. Only you can read this."} rows={plan ? 4 : 8} maxLength={JOURNAL_BODY_MAX} />
        {(plan || dueOn) && <DueFields on={dueOn} at={dueAt} onOn={setDueOn} onAt={setDueAt} />}
        {!plan && !dueOn && (
          <button type="button" onClick={() => setDueOn(todayIso())} className="min-h-[40px] px-1 text-[13px] font-semibold text-accent hover:underline">
            + Add a due date
          </button>
        )}
        <div className="space-y-5 pt-3">
          <AboutChips faith={faith} impact={impact} onFaith={setFaith} onImpact={setImpact} />
          <WhoCanSee targets={targets} value={shareWith} onChange={setShareWith} />
        </div>
      </div>

      <StickyFooter>
        <ErrorText>{error}</ErrorText>
        <PrimaryCta onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save entry"}
        </PrimaryCta>
      </StickyFooter>
    </div>
  );
}
