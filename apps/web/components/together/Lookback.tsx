"use client";
// The monthly look-back: what happened, up to five highlights I choose, three
// questions, and a copy with only the parts I want to share.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { JOURNAL_KIND_LABEL, type HighlightDto, type LookbackDto, type LookbackMonthDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { loadReminders, saveReminders, useReminders } from "@/lib/reminders";
import { Area, Bar, Box, Btn, Check, Go, Input, Row, TextLink, journalHref, plural, useMsg } from "../resources/kit";
import { Chips, IconGo, Named, Page, Seg, Wait } from "./kit";

const L = "/journal/lookback";
export const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const step = (m: string, by: number) => { const d = new Date(`${m}-15T12:00:00`); d.setMonth(d.getMonth() + by); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const TYPE: Record<HighlightDto["type"], string> = { win: "Win", prayer: "Answered prayer", milestone: "Milestone", gratitude: "Gratitude", task: "Task", card: "Vision" };
const useMonth = (m: string) => useApi<LookbackDto>(`/lookbacks/${m}`);

/** Answers in progress are kept on this device until they are saved. */
interface Draft { highlights: HighlightDto[]; well: string; learned: string; next: string }
const keyOf = (m: string) => `daveup.lookback.${m}`;
const keep = (m: string, d: Draft) => { try { localStorage.setItem(keyOf(m), JSON.stringify(d)); } catch { /* Still saved with the button. */ } };
function draftOf(m: string, b: LookbackDto): Draft {
  try { const d = JSON.parse(localStorage.getItem(keyOf(m)) ?? "null"); if (d && Array.isArray(d.highlights)) return d; } catch { /* Fall through. */ }
  return b.saved ? { highlights: b.saved.highlights, well: b.saved.well, learned: b.saved.learned, next: b.saved.next } : { highlights: [], well: "", learned: "", next: "" };
}

export function Lookback({ month = thisMonth() }: { month?: string }) {
  const res = useMonth(month);
  const b = res.data?.month === month ? res.data : null;
  if (!b) return <Page back="/journal" title="Your month"><Wait error={res.error} retry={res.reload} /></Page>;
  const n = (x: number | string, label: string) => <Box><div style={{ fontSize: 26, fontWeight: 800 }}>{x}</div><div className="rs-sm">{label}</div></Box>;
  const quiet = !b.entries && !b.tasks && !b.milestones.done && !b.prayers;
  return (
    <Page back="/journal" eyebrow="Monthly look-back · Only me" title="Your month" big>
      <div className="jr-line">
        <IconGo href={`${L}/${step(month, -1)}`} label="Previous month" d="M15 6l-6 6 6 6" />
        <b className="mid" style={{ textAlign: "center", fontSize: 16 }}>{monthName(month)}</b>
        {month < thisMonth() ? <IconGo href={`${L}/${step(month, 1)}`} label="Next month" d="M9 6l6 6-6 6" /> : <span style={{ width: 44 }} />}
      </div>
      {quiet ? (
        <Box><b>A quiet month is still your month</b><div className="rs-mut">Nothing was recorded. You can still reflect.</div></Box>
      ) : (
        <div className="rs-g2">
          {n(b.tasks, b.tasks === 1 ? "Task completed" : "Tasks completed")}
          {n(b.milestones.total ? `${b.milestones.done} of ${b.milestones.total}` : 0, "Milestones reached")}
          {n(b.wins, b.wins === 1 ? "Win saved" : "Wins saved")}
          {n(b.prayers, b.prayers === 1 ? "Prayer answered" : "Prayers answered")}
        </div>
      )}
      {b.goals.length > 0 && <h2>Goal progress</h2>}
      {b.goals.map((g) => <Box key={g.id}><b>{g.title}</b><Bar value={g.done} max={g.total} label={g.title} /><div className="rs-sm">{g.done} of {plural(g.total, "milestone")}</div></Box>)}
      {b.memories.length > 0 && <h2>Memories</h2>}
      {b.memories.map((e) => <Row key={e.id} icon="book" title={e.title} sub={JOURNAL_KIND_LABEL[e.kind]} href={`/journal/${e.id}`} />)}
      {b.saved && <Go href={`${L}/${month}/saved`} kind="line">See my saved look-back</Go>}
      {b.choices.length ? <Go href={`${L}/${month}/highlights`}>Choose highlights</Go> : <Go href={`${L}/${month}/reflect`}>Write a reflection</Go>}
      <TextLink href={`${L}/past`}>Past look-backs</TextLink>
    </Page>
  );
}

const GROUPS = { all: null, wins: ["win"], prayers: ["prayer"], goals: ["milestone", "task", "card"], memories: ["gratitude"] } as const;
export function Highlights({ month }: { month: string }) {
  const res = useMonth(month);
  const router = useRouter();
  const [show, setShow] = useState<keyof typeof GROUPS>("all");
  const [d, setD] = useState<Draft | null>(null);
  const b = res.data;
  useEffect(() => { if (b && !d) setD(draftOf(month, b)); }, [b, d, month]);
  if (!b || !d) return <Page close={`${L}/${month}`} title="Choose highlights"><Wait error={res.error} retry={res.reload} /></Page>;
  // Keep a highlight chosen earlier even if its source has since gone.
  const all = [...b.choices, ...d.highlights.filter((h) => !b.choices.some((c) => c.id === h.id))];
  const on = (h: HighlightDto) => d.highlights.some((x) => x.id === h.id);
  const set = (highlights: HighlightDto[]) => { const next = { ...d, highlights }; setD(next); keep(month, next); };
  const rows = all.filter((h) => !GROUPS[show] || (GROUPS[show] as readonly string[]).includes(h.type));
  return (
    <Page close={`${L}/${month}`} eyebrow={`${monthName(month)} · Pick up to 5`} title="Choose highlights">
      <Chips label="Show" value={show} options={[["all", "All"], ["wins", "Wins"], ["prayers", "Prayers"], ["goals", "Goals"], ["memories", "Memories"]]} onChange={setShow} />
      {rows.map((h) => <Box key={`${h.type}-${h.id}`}><Check on={on(h)} disabled={!on(h) && d.highlights.length >= 5} set={(v) => set(v ? [...d.highlights, h] : d.highlights.filter((x) => x.id !== h.id))}>{TYPE[h.type]}: {h.title}</Check></Box>)}
      {!rows.length && <div className="jr-empty">Nothing of this kind this month.</div>}
      <div className="rs-mut" role="status">{d.highlights.length} of 5 selected. You choose; nothing is ranked.</div>
      <Btn onClick={() => (keep(month, d), router.push(`${L}/${month}/reflect`))}>Continue</Btn>
    </Page>
  );
}

export function Reflect({ month }: { month: string }) {
  const res = useMonth(month);
  const router = useRouter();
  const [d, setD] = useState<Draft | null>(null);
  const m = useMsg();
  const b = res.data;
  useEffect(() => { if (b && !d) setD(draftOf(month, b)); }, [b, d, month]);
  const back = b && !b.choices.length ? `${L}/${month}` : `${L}/${month}/highlights`;
  if (!b || !d) return <Page close={back} title="Reflect"><Wait error={res.error} retry={res.reload} /></Page>;
  const set = (p: Partial<Draft>) => { const next = { ...d, ...p }; setD(next); keep(month, next); };
  const save = () => m.run(async () => {
    await api(`/lookbacks/${month}`, { method: "PUT", body: d });
    localStorage.removeItem(keyOf(month));
    router.push(`${L}/${month}/saved`);
  });
  return (
    <Page close={back} eyebrow={monthName(month)} title="Reflect">
      <Area label="What went well?" placeholder="Write your answer" maxLength={4000} value={d.well} onChange={(e) => set({ well: e.target.value })} />
      <Area label="What did I learn?" placeholder="Write your answer" maxLength={4000} value={d.learned} onChange={(e) => set({ learned: e.target.value })} />
      <Area label="What’s next?" placeholder="Write your answer" maxLength={4000} value={d.next} onChange={(e) => set({ next: e.target.value })} />
      <Row icon="check" title="Add a next step" sub="Create a task" href={journalHref("task", d.next.split("\n")[0] ?? "")} />
      <div className="rs-mut">All answers are optional. Your draft saves on this device as you type.</div>
      {m.view}
      <Btn disabled={m.busy} onClick={() => void save()}>Save look-back</Btn>
    </Page>
  );
}

const PARTS = [["highlights", "Highlights"], ["well", "What went well?"], ["learned", "What did I learn?"], ["next", "What’s next?"]] as const;
export function LookbackSaved({ month }: { month: string }) {
  const res = useMonth(month);
  const router = useRouter();
  const [parts, setParts] = useState<string[]>(["highlights"]);
  const m = useMsg();
  const b = res.data;
  if (!b) return <Page back={`${L}/${month}`} title="Look-back"><Wait error={res.error} retry={res.reload} /></Page>;
  const s = b.saved;
  if (!s) return <Page back={`${L}/${month}`} title={monthName(month)}><div className="jr-empty">Not reflected yet.</div><Go href={`${L}/${month}/reflect`}>Write a reflection</Go></Page>;
  const has = (p: string) => (p === "highlights" ? s.highlights.length > 0 : !!s[p as "well"]);
  const chosen = parts.filter(has);
  return (
    <Page back={`${L}/${month}`} eyebrow="Saved · Only me" title={`${monthName(month)} look-back`} big>
      {s.highlights.length > 0 && <Box><div className="rs-eye ac">My highlights</div>{s.highlights.map((h) => <div key={h.id} className="rs-text">{h.title}</div>)}</Box>}
      {PARTS.slice(1).map(([p, label]) => has(p) && <Box key={p}><b>{label}</b><div className="jr-pre">{s[p as "well"]}</div></Box>)}
      <Go href={`${L}/${month}/${b.choices.length ? "highlights" : "reflect"}`} kind="line">Change it</Go>
      {PARTS.some(([p]) => has(p)) && (
        <>
          <h2>Share (optional)</h2>
          <div className="rs-mut">Choose what the person will see.</div>
          <Box>{PARTS.filter(([p]) => has(p)).map(([p, label]) => <Check key={p} on={parts.includes(p)} set={(v) => setParts(v ? [...parts, p] : parts.filter((x) => x !== p))}>{label}</Check>)}</Box>
          <div className="rs-mut">Task and prayer totals are never shared. This makes a copy in your Journal with only these parts, and you choose who sees it.</div>
          {m.view}
          <Btn kind="line" disabled={m.busy || !chosen.length} onClick={() => void m.run(async () => { const { entryId } = await api<{ entryId: string }>(`/lookbacks/${month}/copy`, { method: "POST", body: { parts: chosen } }); router.push(`/journal/share/entries/${entryId}/add`); })}>Make a copy and choose people</Btn>
        </>
      )}
      <Go href="/journal">Done</Go>
    </Page>
  );
}

const REMIND = "lookback";
export function PastLookbacks() {
  const res = useApi<LookbackMonthDto[]>("/lookbacks");
  const [list] = useReminders();
  const r = list.find((x) => x.id === REMIND);
  const now = thisMonth();
  // Device reminders cannot repeat monthly, so this sets the next month end only, and the label says so.
  const set = (on: boolean, time: string) => {
    const d = new Date();
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    if (end.toDateString() === d.toDateString()) end.setMonth(end.getMonth() + 2, 0);
    const rest = loadReminders().filter((x) => x.id !== REMIND);
    saveReminders(on ? [...rest, { id: REMIND, title: "Your monthly look-back is ready", time, repeat: "once", type: "notification", snoozeMinutes: 10, sound: true, link: "journal", on: true, date: end.toLocaleDateString("en-CA") }] : rest);
  };
  return (
    <Page close={L} eyebrow="Only me" title="Past look-backs">
      {!res.data ? <Wait error={res.error} retry={res.reload} /> : res.data.filter((x) => x.month < now || x.saved).map((x) => <Row key={x.month} icon="calendar" title={monthName(x.month)} sub={x.saved ? `Saved · ${plural(x.highlights, "highlight")}` : `Not reflected yet · ${plural(x.entries, "entry", "entries")}`} href={`${L}/${x.month}${x.saved ? "/saved" : ""}`} />)}
      {res.data && !res.data.some((x) => x.month < now || x.saved) && <div className="jr-empty">Your look-backs will gather here, month by month.</div>}
      <Named label="Reminder"><Seg label="Reminder" value={r ? "on" : "off"} options={[["off", "Off"], ["on", "Next month end"]]} onChange={(v) => set(v === "on", r?.time ?? "19:00")} /></Named>
      {r && <Input label="Reminder time" type="time" value={r.time} onChange={(e) => e.target.value && set(true, e.target.value)} />}
      <div className="rs-sm">Reminders ring on this device while DaveUp is open.</div>
    </Page>
  );
}
