"use client";
// Year wrap-up (V3 "wrap"): your year in numbers as a short set of slides,
// built from your own journal and growth results. Only you see it. Sharing
// copies a short text you choose; prayer and task totals are never shared.
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { JournalEntryDto, JournalListDto, RelationshipDto, RelationshipProgressDto } from "@daveup/shared";
import { Button, Loading, Sheet } from "@/components/ui";
import { Switch } from "@/components/care/kit";
import { faithImpact } from "@/components/rel/Growth";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";

/** Up to this many journal pages are read for the year. */
const MAX_PAGES = 40;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const STOP = new Set(
  "about after again also always because been before being could didn does doing done down each even every first from going good have having here into just know like made make many more most much must need never only other over really said same should some still such take than that their them then there these they thing things think this those through time today very want well were what when where which while will with would your yours today lord jesus christ amen".split(
    " ",
  ),
);

interface Slide {
  key: string;
  eyebrow: string;
  big: string;
  sub: string;
  rows: [string, string][];
  /** Never offered for sharing. */
  private?: boolean;
  shareable?: boolean;
}

async function loadYear(year: number): Promise<JournalEntryDto[]> {
  const start = new Date(year, 0, 1).getTime();
  const out: JournalEntryDto[] = [];
  let before: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page: JournalListDto = await api<JournalListDto>(`/journal${before ? `?before=${encodeURIComponent(before)}` : ""}`);
    out.push(...page.entries);
    const last = page.entries.at(-1);
    if (!page.nextBefore || !last || new Date(last.createdAt).getTime() < start) break;
    before = page.nextBefore;
  }
  return out.filter((e) => new Date(e.createdAt).getFullYear() === year);
}

function longestStreak(days: string[]): number {
  const set = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of set) {
    const t = new Date(`${d}T12:00:00`).getTime();
    run = prev !== null && Math.round((t - prev) / 86_400_000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return best;
}

function wordOf(entries: JournalEntryDto[]): string | null {
  const count = new Map<string, number>();
  for (const e of entries) {
    if (e.kind === "prayer") continue; // prayers stay out of anything shareable
    for (const w of `${e.title ?? ""} ${e.body}`.toLowerCase().match(/[a-z']{4,}/g) ?? []) {
      if (STOP.has(w)) continue;
      count.set(w, (count.get(w) ?? 0) + 1);
    }
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 2 ? top[0][0]!.toUpperCase() + top[0].slice(1) : null;
}

export default function Wrap() {
  const router = useRouter();
  const { me, loading } = useSession();
  // In January, the year that just ended.
  const year = new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear();
  const [entries, setEntries] = useState<JournalEntryDto[] | null>(null);
  const [growth, setGrowth] = useState<{ faith: number | null; impact: number | null; df: number | null; di: number | null; checks: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [share, setShare] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!loading && !me) router.replace("/signin");
  }, [loading, me, router]);

  useEffect(() => {
    if (!me) return;
    loadYear(year).then(setEntries, () => setError("Your wrap-up could not load. Try again in a moment."));
    if (me.membership?.status !== "approved") return;
    api<RelationshipDto[]>("/relationships")
      .then(async (rels) => {
        const mine = rels.find((r) => r.myRole === "disciple" && (r.status === "active" || r.status === "paused"));
        if (!mine) return;
        const p = await api<RelationshipProgressDto>(`/relationships/${mine.id}/progress`);
        const thisYear = p.points.filter((x) => new Date(x.date).getFullYear() === year);
        if (!thisYear.length) return;
        const before = p.points.filter((x) => new Date(x.date).getFullYear() < year).at(-1) ?? thisYear[0];
        const a = faithImpact(before);
        const b = faithImpact(p.points.at(-1));
        const d = (x: number | null, y: number | null) => (x !== null && y !== null ? x - y : null);
        setGrowth({ faith: b.faith, impact: b.impact, df: d(b.faith, a.faith), di: d(b.impact, a.impact), checks: thisYear.length });
      })
      .catch(() => {});
  }, [me, year]);

  const slides = useMemo<Slide[] | null>(() => {
    if (!entries) return null;
    const by = (k: JournalEntryDto["kind"][]) => entries.filter((e) => k.includes(e.kind));
    const days = entries.map((e) => {
      const d = new Date(e.createdAt);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    const months = new Array(12).fill(0) as number[];
    entries.forEach((e) => months[new Date(e.createdAt).getMonth()]!++);
    const busiest = months.some((m) => m > 0) ? MONTHS[months.indexOf(Math.max(...months))]! : "–";
    const plans = by(["task", "goal", "project"]);
    const done = plans.filter((p) => p.doneAt).length;
    const wins = by(["win", "work_win"]).length;
    const grat = by(["gratitude"]).length;
    const word = wordOf(entries);
    const sign = (n: number | null) => (n === null ? "–" : `${n > 0 ? "+" : ""}${n}`);
    const out: Slide[] = [
      { key: "cover", eyebrow: "DaveUp", big: `Your ${year}`, sub: "Growth you can see. Tap to begin.", rows: [] },
      {
        key: "days",
        eyebrow: "Days you showed up",
        big: String(new Set(days).size),
        sub: "days with something in your journal.",
        rows: [
          ["Entries", String(entries.length)],
          ["Longest streak", `${longestStreak(days)} days`],
          ["Busiest month", busiest],
        ],
        shareable: true,
      },
      {
        key: "prayer",
        eyebrow: "Time with God",
        big: String(by(["prayer"]).length),
        sub: "prayers written down.",
        rows: [
          ["God said", String(by(["god_said"]).length)],
          ["Sermon notes", String(by(["sermon"]).length)],
          ["Insights", String(by(["insight", "reflection"]).length)],
        ],
        private: true,
      },
      {
        key: "wins",
        eyebrow: "Wins and gratitude",
        big: String(wins + grat),
        sub: "moments you chose to remember.",
        rows: [
          ["Wins", String(wins)],
          ["Gratitude", String(grat)],
        ],
        shareable: true,
      },
      {
        key: "plans",
        eyebrow: "Plans you finished",
        big: plans.length ? `${Math.round((done / plans.length) * 100)}%` : "–",
        sub: plans.length ? "of your tasks, goals and projects are done." : "No tasks or goals this year yet.",
        rows: [
          ["Done", String(done)],
          ["Planned", String(plans.length)],
        ],
        private: true,
      },
      growth
        ? {
            key: "grew",
            eyebrow: "How you grew",
            big: growth.df !== null ? `${sign(growth.df)}%` : `${growth.faith ?? "–"}%`,
            sub: growth.df !== null ? "Priest, since your last result before this year." : "Priest, from your results this year.",
            rows: [
              ["Priest now", growth.faith !== null ? `${growth.faith}%` : "–"],
              ["King now", growth.impact !== null ? `${growth.impact}%${growth.di !== null ? ` (${sign(growth.di)})` : ""}` : "–"],
              ["Checks this year", String(growth.checks)],
            ],
            shareable: true,
          }
        : {
            key: "grew",
            eyebrow: "How you grew",
            big: String(by(["vision", "strategy", "idea"]).length),
            sub: "ideas and visions written down. Your scores show here once you and a discipler finish an assessment.",
            rows: [],
            shareable: true,
          },
      {
        key: "word",
        eyebrow: `Your word for ${year}`,
        big: word ?? "Faithful",
        sub: word ? "The word that came up most in your journal." : "Write a little more and your own word appears here.",
        rows: [],
        shareable: true,
      },
      { key: "ahead", eyebrow: "Looking ahead", big: `Ready for ${year + 1}?`, sub: "Set your vision while this year is fresh.", rows: [] },
    ];
    return out;
  }, [entries, growth, year]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!slides) return;
      if (e.key === "ArrowRight") setI((x) => Math.min(slides.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
      if (e.key === "Escape" && !share) router.push("/journal");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides, share, router]);

  if (error)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#07090F] px-6 text-center text-white">
        <p>{error}</p>
        <Button onClick={() => router.push("/journal")}>Back to Journal</Button>
      </div>
    );
  if (!slides) return <Loading />;
  const s = slides[Math.min(i, slides.length - 1)]!;
  const last = i === slides.length - 1;

  const saveToJournal = async () => {
    const parts = slides.filter((x) => x.shareable).map((x) => `${x.eyebrow}: ${x.big} ${x.sub}`);
    await api("/journal", { method: "POST", body: { kind: "reflection", title: `My ${year} wrap-up`, body: parts.join("\n") } });
    setSaved(true);
  };

  return (
    <div className={`relative flex min-h-dvh select-none flex-col overflow-hidden text-white ${i % 2 ? "bg-[radial-gradient(120%_80%_at_80%_0%,#2B3E8F_0%,#0B1030_55%,#07090F_100%)]" : "bg-[radial-gradient(120%_80%_at_20%_0%,#4A2A86_0%,#120B30_55%,#07090F_100%)]"}`}>
      <div className="flex items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex flex-1 gap-1.5" aria-hidden>
          {slides.map((x, j) => (
            <i key={x.key} className={`h-1 flex-1 rounded-full ${j < i ? "bg-white" : j === i ? "bg-white/80" : "bg-white/25"}`} />
          ))}
        </div>
        <button onClick={() => router.push("/journal")} aria-label="Close wrap-up" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div role="group" aria-roledescription="slide" aria-label={`Slide ${i + 1} of ${slides.length}`} className="relative z-[1] mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-8 motion-safe:animate-[fade-in_.35s_ease-out]" key={s.key}>
        <p className="text-[13px] font-extrabold uppercase tracking-[0.18em] text-white/70">{s.eyebrow}</p>
        <p className={`mt-3 break-words font-display font-extrabold leading-[0.95] tracking-tight ${s.key === "cover" || s.key === "ahead" ? "text-[64px]" : "text-[88px]"}`}>{s.big}</p>
        <p className="mt-4 text-[18px] leading-snug text-white/80">{s.sub}</p>
        {s.private && <p className="mt-3 text-[13px] font-semibold text-white/60">🔒 Private. Never shared.</p>}
        {s.rows.length > 0 && (
          <div className="mt-8 divide-y divide-white/10 rounded-3xl bg-white/[0.07] px-5">
            {s.rows.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between py-3.5 text-[16px]">
                <span className="text-white/70">{k}</span>
                <b className="font-bold">{v}</b>
              </div>
            ))}
          </div>
        )}
        {last && (
          <div className="mt-10 flex flex-col gap-3">
            <button onClick={() => router.push("/journal/new?kind=vision")} className="min-h-[52px] rounded-full bg-white text-[17px] font-bold text-[#07090F]">
              Set my {year + 1} vision
            </button>
            <button onClick={() => setShare(true)} className="min-h-[52px] rounded-full border border-white/30 text-[17px] font-bold">
              Share my wrap-up
            </button>
            <button onClick={() => void saveToJournal()} disabled={saved} className="min-h-[52px] rounded-full border border-white/30 text-[17px] font-bold disabled:opacity-70">
              {saved ? "Saved to Journal" : "Save to Journal"}
            </button>
          </div>
        )}
      </div>

      {!last && (
        <>
          <button aria-label="Previous slide" onClick={() => setI((x) => Math.max(0, x - 1))} className="absolute bottom-24 left-0 top-20 w-1/3" />
          <button aria-label="Next slide" onClick={() => setI((x) => Math.min(slides.length - 1, x + 1))} className="absolute bottom-24 right-0 top-20 w-2/3" />
        </>
      )}

      <div className="relative z-[2] flex items-center justify-between px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4">
        {i > 0 ? (
          <button onClick={() => setI(i - 1)} className="min-h-[44px] rounded-full px-5 text-[15px] font-semibold text-white/80 hover:text-white">
            Back
          </button>
        ) : (
          <span />
        )}
        <span className="text-[13px] tabular-nums text-white/60">
          {i + 1} / {slides.length}
        </span>
        {!last ? (
          <button onClick={() => setI(i + 1)} className="min-h-[44px] rounded-full bg-white px-6 text-[15px] font-bold text-[#07090F]">
            Next
          </button>
        ) : (
          <span />
        )}
      </div>

      {share && <ShareSheet slides={slides.filter((x) => x.shareable)} year={year} onCopied={() => setCopied(true)} onClose={() => setShare(false)} />}
      {copied && (
        <Sheet title="Copied" onClose={() => setCopied(false)}>
          <p className="text-[15px] leading-relaxed text-ink-muted">Your wrap-up text is copied. Paste it where you want to share it.</p>
        </Sheet>
      )}
    </div>
  );
}

function ShareSheet({ slides, year, onCopied, onClose }: { slides: Slide[]; year: number; onCopied: () => void; onClose: () => void }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(slides.map((s) => [s.key, true])));
  const go = async () => {
    const text = [`My ${year} on DaveUp`, ...slides.filter((s) => on[s.key]).map((s) => `${s.eyebrow}: ${s.big} ${s.sub}`), "Growth you can see."].join("\n");
    onClose();
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch {
        // Cancelled or unavailable: fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      onCopied();
    } catch {
      // Clipboard blocked: nothing more to do.
    }
  };
  return (
    <Sheet title="Share my wrap-up" onClose={onClose}>
      <p className="mb-3 text-[13.5px] text-ink-muted">You choose what goes in. Prayer and task totals are never shared.</p>
      <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
        {slides.map((s) => (
          <div key={s.key} className="flex items-center justify-between gap-3 px-4 py-3.5">
            <span className="text-[15.5px] font-semibold text-ink">{s.eyebrow}</span>
            <Switch on={!!on[s.key]} label={s.eyebrow} onChange={(v) => setOn((x) => ({ ...x, [s.key]: v }))} />
          </div>
        ))}
      </div>
      <Button full className="mt-4" disabled={!Object.values(on).some(Boolean)} onClick={() => void go()}>
        Share
      </Button>
    </Sheet>
  );
}
