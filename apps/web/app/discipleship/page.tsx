"use client";
// How discipleship works (V3 "asrel"): one path, two people. Six steps, each
// with what the disciple and the discipler do, marked from your own
// relationship (as a disciple first, else the first person you disciple).
import Link from "next/link";
import type { PlanStateDto, RelationshipDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { ICONS, Ico, PageHead } from "@/components/care/kit";
import { useApi } from "@/lib/api";
import { OPEN_STATUSES } from "@/lib/labels";
import { useGuard } from "@/lib/session";

const STEPS: { title: string; text: string; disciple: string; discipler: string }[] = [
  { title: "Pair up", text: "You ask to be paired, or your discipler invites you. Only the two of you see your answers.", disciple: "Ask or accept", discipler: "Invite or accept" },
  { title: "Baseline", text: "Each of you completes the 12 areas. It saves as you go, so you can stop and come back.", disciple: "Answer about yourself", discipler: "Answer about the person" },
  { title: "Compare", text: "See your two views side by side. Differences are conversation starters, not verdicts.", disciple: "Review the gaps", discipler: "Review the gaps" },
  { title: "Choose a focus", text: "The lowest areas are suggested. Together you pick the focus and the practices for the plan.", disciple: "Pick the focus and practices", discipler: "Talk it through together" },
  { title: "Agree the plan", text: "One of you proposes the plan and the other confirms it. Nothing starts until you both agree.", disciple: "Propose or confirm", discipler: "Confirm or suggest changes" },
  { title: "Weekly check-in", text: "The disciple ticks practices and writes what they actually did. The discipler reads and encourages.", disciple: "Tick, reflect, share", discipler: "Read and encourage" },
];

export default function HowDiscipleshipWorks() {
  const { me, ready } = useGuard("member");
  const rels = useApi<RelationshipDto[]>(ready ? "/relationships" : null);
  const open = (rels.data ?? []).filter((r) => OPEN_STATUSES.includes(r.status));
  const rel = open.find((r) => r.myRole === "disciple") ?? open[0] ?? null;
  const plan = useApi<PlanStateDto>(rel?.status === "active" || rel?.status === "paused" ? `/relationships/${rel.id}/plan` : null);
  if (!ready || !me || rels.loading) return <Loading />;

  // The step you are on (0 to 5); earlier ones are done.
  const current = !rel || rel.status === "requested" ? 0 : rel.status === "accepted_baseline_pending" ? 1 : plan.data?.active ? 5 : plan.data?.draft ? 4 : 3;
  const base = rel ? `/relationships/${rel.id}` : null;
  const hrefFor = (i: number): string => {
    if (!base) return me.disciplerStatus === "approved" ? "/home" : "/disciplers";
    if (i === 1) return "/assessments";
    if (i >= 3) return `${base}#plan`;
    return base;
  };
  const mine = rel?.myRole ?? "disciple";

  return (
    <Screen nav narrow>
      <PageHead title="How discipleship works" back="/tools" />
      <h2 className="font-display text-[24px] font-bold text-ink">One path, two people</h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-ink-muted">Each step belongs to both of you. The discipler leads, the disciple does the work, and every plan is agreed before it starts.</p>
      {rel && (
        <p className="mt-4 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3 text-[14px] text-ink">
          Showing where you are with <b>{rel.other.fullName}</b>, as their {mine}.
        </p>
      )}

      <ol className="mt-6">
        {STEPS.map((s, i) => {
          const done = i < current;
          const cur = i === current;
          return (
            <li key={s.title} className="relative flex gap-4 pb-6 last:pb-0">
              {i < STEPS.length - 1 && <span aria-hidden className={`absolute left-[17px] top-10 h-[calc(100%-2.5rem)] w-0.5 ${done ? "bg-[#5B8CFF]" : "bg-[var(--glass-line)]"}`} />}
              <span
                className={`relative z-[1] flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${
                  done ? "bg-[#5B8CFF] text-white" : cur ? "border-2 border-[#5B8CFF] bg-[#5B8CFF]/15 text-[#8FB0FF]" : "border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink-muted"
                }`}
                aria-label={done ? "Done" : cur ? "You are here" : undefined}
              >
                {done ? <Ico d={ICONS.check} size={16} /> : i + 1}
              </span>
              <div className={`min-w-0 flex-1 rounded-card p-4 ${cur ? "glass-card !border-[#5B8CFF]/45" : "glass-card"}`}>
                <p className="font-display text-[17px] font-bold text-ink">
                  {s.title}
                  {cur && <span className="ml-2 rounded-full bg-[#5B8CFF]/15 px-2 py-0.5 align-middle text-[11.5px] font-bold text-[#8FB0FF]">You are here</span>}
                </p>
                <p className="mt-1 text-[14px] leading-relaxed text-ink-muted">{s.text}</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(["disciple", "discipler"] as const).map((who) => (
                    <span key={who} className={`rounded-xl px-3 py-2 ${mine === who && rel ? "bg-ink/[0.08]" : "bg-ink/[0.03]"}`}>
                      <em className="block text-[11.5px] font-bold not-italic tracking-[0.08em] text-ink-muted">{who === "disciple" ? "DISCIPLE" : "DISCIPLER"}</em>
                      <span className="text-[13.5px] font-semibold text-ink">{s[who]}</span>
                    </span>
                  ))}
                </div>
                {(done || cur) && (
                  <Link href={hrefFor(i)} className="mt-3 inline-block text-[14.5px] font-bold text-[#8FB0FF] hover:underline">
                    {done ? "Open" : "Go to this step"}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-6 text-[14px] leading-relaxed text-ink-muted">Then repeat: a short monthly check, and the full assessment every third month. You always compare with your own last result.</p>
    </Screen>
  );
}
