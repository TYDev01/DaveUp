"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BIBLE_VERSIONS, JOURNAL_BODY_MAX, JOURNAL_TITLE_MAX, type JournalDetails, type JournalListDto } from "@daveup/shared";
import { ErrorText } from "@/components/ui";
import { GlassAction, GlassField, IconButton, IconTile, PrimaryCta, ScreenHeader, StickyFooter, Svg, bareInput, paths } from "@/components/glass";
import { api, useAction } from "@/lib/api";
import { rememberKind, todayIso } from "./format";
import { DueFields, NotesArea, WhoCanSee } from "./formParts";

type Material = { label: string; url: string };

/**
 * Sermon notes (V3 "Editorial Sermon Form"): title, speaker, date, series,
 * scripture and version, materials, notes, the key takeaway, and "I will act on
 * it", which saves a task with a due date alongside the notes.
 */
export function SermonForm({ targets }: { targets: JournalListDto["shareTargets"] }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [preachedOn, setPreachedOn] = useState(todayIso());
  const [series, setSeries] = useState("");
  const [scripture, setScripture] = useState("");
  const [version, setVersion] = useState<string>("KJV");
  const [materials, setMaterials] = useState<Material[]>([]);
  const [showMaterials, setShowMaterials] = useState(false);
  const [notes, setNotes] = useState("");
  const [takeaway, setTakeaway] = useState("");
  const [acting, setActing] = useState(false);
  const [action, setAction] = useState("");
  const [actOn, setActOn] = useState(todayIso(1));
  const [actAt, setActAt] = useState("");
  const [shareWith, setShareWith] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);
  const { busy, error, run } = useAction();

  const body = notes.trim() || takeaway.trim() || title.trim();
  const save = () =>
    run(async () => {
      if (!body) throw new Error("Add a title, notes or a key takeaway first");
      if (acting && !action.trim()) throw new Error("Write the action, or turn off “I will act on it”");
      const links = materials.filter((m) => m.url.trim());
      const details: JournalDetails = {
        speaker: speaker.trim() || undefined,
        preachedOn: preachedOn || undefined,
        series: series.trim() || undefined,
        scripture: scripture.trim() || undefined,
        bibleVersion: scripture.trim() ? version : undefined,
        takeaway: takeaway.trim() || undefined,
        materials: links.length ? links.map((m) => ({ label: m.label.trim() || undefined, url: m.url.trim() })) : undefined,
      };
      await api("/journal", {
        method: "POST",
        body: {
          kind: "sermon",
          title: title.trim() || null,
          body,
          aboutFaith: true,
          details,
          shareWith,
          action: acting ? { text: action.trim(), due: { on: actOn, at: actAt || null } } : undefined,
        },
      });
      rememberKind("sermon");
      router.push("/journal?saved=sermon");
    });

  return (
    <div className="mx-auto max-w-lg">
      <ScreenHeader
        size="md"
        eyebrow="New entry"
        eyebrowTone="accent"
        title="Sermon notes"
        back={
          <IconButton label="Back" href="/journal/new">
            <Svg size={16} stroke={2.2}>
              {paths.back}
            </Svg>
          </IconButton>
        }
        actions={
          <IconButton label={focus ? "Show all fields" : "Focus mode"} aria-pressed={focus} onClick={() => setFocus((v) => !v)} className={focus ? "!bg-brand !text-on-brand" : ""}>
            <Svg size={16}>{paths.focus}</Svg>
          </IconButton>
        }
      />

      <div className="space-y-2.5">
        {!focus && (
          <>
            <GlassField label="Message title" htmlFor="s-title">
              <input id="s-title" className={bareInput} placeholder="Add title" maxLength={JOURNAL_TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} />
            </GlassField>
            <GlassField label="Speaker" htmlFor="s-speaker">
              <input id="s-speaker" className={bareInput} placeholder="Add speaker name" maxLength={120} value={speaker} onChange={(e) => setSpeaker(e.target.value)} />
            </GlassField>
            <div className="grid grid-cols-2 gap-2.5">
              <GlassField label="Date" htmlFor="s-date">
                <input id="s-date" type="date" className={`${bareInput} text-[14px]`} value={preachedOn} onChange={(e) => setPreachedOn(e.target.value)} />
              </GlassField>
              <GlassField label="Series (optional)" htmlFor="s-series">
                <input id="s-series" className={`${bareInput} text-[14px]`} placeholder="Series name" maxLength={120} value={series} onChange={(e) => setSeries(e.target.value)} />
              </GlassField>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <GlassField label="Scripture" htmlFor="s-scripture">
                <div className="flex items-center gap-1.5">
                  <Svg size={14} className="shrink-0 text-ink-muted">
                    {paths.book}
                  </Svg>
                  <input id="s-scripture" className={`${bareInput} text-[14px]`} placeholder="1 Chronicles 4:10" maxLength={160} value={scripture} onChange={(e) => setScripture(e.target.value)} />
                </div>
              </GlassField>
              <GlassField label="Bible version" htmlFor="s-version">
                <select id="s-version" className={`${bareInput} cursor-pointer appearance-none text-[14px] font-semibold`} value={version} onChange={(e) => setVersion(e.target.value)}>
                  {BIBLE_VERSIONS.map((v) => (
                    <option key={v} value={v} className="bg-[var(--sheet-bg)]">
                      {v}
                    </option>
                  ))}
                </select>
              </GlassField>
            </div>

            {/* Materials: slides, audio, video or link */}
            <GlassAction onClick={() => (setShowMaterials(true), materials.length === 0 && setMaterials([{ label: "", url: "" }]))} className="flex items-center justify-between rounded-2xl p-3.5" aria-label="Add materials">
              <span className="flex items-center gap-3">
                <IconTile tone="accent" size={32} radius="rounded-xl">
                  <Svg size={16} stroke={2.4}>
                    {paths.plus}
                  </Svg>
                </IconTile>
                <span>
                  <span className="block text-[14px] font-bold text-accent">Materials{materials.filter((m) => m.url).length ? ` · ${materials.filter((m) => m.url).length}` : ""}</span>
                  <span className="block text-[12px] text-ink-muted">Slides, audio, video or link</span>
                </span>
              </span>
              <Svg size={16} className="text-ink-muted">
                {paths.chevron}
              </Svg>
            </GlassAction>
            {showMaterials &&
              materials.map((m, i) => (
                <div key={i} className="grid grid-cols-[1fr_1.6fr_auto] items-end gap-2">
                  <GlassField label="Label" htmlFor={`m-l-${i}`}>
                    <input id={`m-l-${i}`} className={`${bareInput} text-[14px]`} placeholder="Slides" maxLength={120} value={m.label} onChange={(e) => setMaterials((ms) => ms.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  </GlassField>
                  <GlassField label="Link" htmlFor={`m-u-${i}`}>
                    <input id={`m-u-${i}`} type="url" inputMode="url" className={`${bareInput} text-[14px]`} placeholder="https://" maxLength={1000} value={m.url} onChange={(e) => setMaterials((ms) => ms.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                  </GlassField>
                  <IconButton label="Remove this link" onClick={() => setMaterials((ms) => ms.filter((_, j) => j !== i))} className="mb-1.5">
                    <Svg size={16}>{paths.trash}</Svg>
                  </IconButton>
                </div>
              ))}
            {showMaterials && materials.length < 10 && (
              <button type="button" onClick={() => setMaterials((ms) => [...ms, { label: "", url: "" }])} className="min-h-[40px] px-1 text-[13px] font-semibold text-accent hover:underline">
                + Add another link
              </button>
            )}
          </>
        )}

        <NotesArea id="s-notes" label="Notes" value={notes} onChange={setNotes} placeholder="Capture key points as you listen." rows={focus ? 14 : 4} maxLength={JOURNAL_BODY_MAX} />

        {/* Key takeaway: the one cyan card */}
        <div className="glass-glow rounded-2xl p-3.5">
          <label htmlFor="s-takeaway" className="mb-1 flex items-center gap-1.5 text-[12px] font-bold text-glow">
            <Svg size={14} stroke={2.2}>
              {paths.star}
            </Svg>
            Key takeaway
          </label>
          <input id="s-takeaway" className={`${bareInput} text-[14px]`} placeholder="The one thing I want to remember" maxLength={500} value={takeaway} onChange={(e) => setTakeaway(e.target.value)} />
        </div>

        {!focus && (
          <>
            {/* I will act on it */}
            <GlassAction onClick={() => setActing((v) => !v)} className={`flex items-center justify-between rounded-2xl p-3.5 ${acting ? "!border-brand/40" : ""}`} aria-label="I will act on it">
              <span className="flex items-center gap-3">
                <IconTile tone={acting ? "brand" : "neutral"} size={32} radius="rounded-xl">
                  <Svg size={16} stroke={2.2}>
                    {paths.checkSquare}
                  </Svg>
                </IconTile>
                <span>
                  <span className="block text-[14px] font-bold text-ink">I will act on it</span>
                  <span className="block text-[12px] text-ink-muted">{acting ? "Saved as a task, due on the day you choose" : "Add an action with a due date"}</span>
                </span>
              </span>
              <Svg size={16} className={`text-ink-muted transition-transform ${acting ? "rotate-90" : ""}`}>
                {paths.chevron}
              </Svg>
            </GlassAction>
            {acting && (
              <div className="space-y-2.5">
                <GlassField label="Action" htmlFor="s-action">
                  <input id="s-action" className={bareInput} placeholder="What will you do?" maxLength={JOURNAL_TITLE_MAX} value={action} onChange={(e) => setAction(e.target.value)} autoFocus />
                </GlassField>
                <DueFields on={actOn} at={actAt} onOn={setActOn} onAt={setActAt} />
              </div>
            )}
            {targets.length > 0 && (
              <div className="pt-2">
                <WhoCanSee targets={targets} value={shareWith} onChange={setShareWith} />
              </div>
            )}
          </>
        )}
      </div>

      <StickyFooter>
        <ErrorText>{error}</ErrorText>
        <PrimaryCta onClick={() => void save()} disabled={busy}>
          {busy ? "Saving…" : "Save notes"}
        </PrimaryCta>
      </StickyFooter>
    </div>
  );
}
