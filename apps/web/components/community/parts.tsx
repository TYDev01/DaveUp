"use client";
// Pieces of DaveUp Community used on more than one page.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { CommunityQuestionDto, IdeaDto, ReleaseDto } from "@daveup/shared";
import { Card, Pill } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, useCommunity } from "./kit";

export function VoteButton({ idea, onChange }: { idea: IdeaDto; onChange: (i: IdeaDto) => void }) {
  const { gate } = useCommunity();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      aria-pressed={idea.voted}
      aria-label={`${idea.voted ? "Remove your vote for" : "Vote for"} ${idea.title}`}
      disabled={busy}
      onClick={() =>
        gate(async () => {
          setBusy(true);
          try {
            onChange(await api<IdeaDto>(`/community/ideas/${idea.id}/vote`, { method: "PUT", body: { on: !idea.voted } }));
          } finally {
            setBusy(false);
          }
        })
      }
      className={`flex min-h-[56px] w-14 flex-none flex-col items-center justify-center rounded-2xl border text-[14px] font-extrabold ${idea.voted ? "border-brand bg-brand-soft text-brand" : "border-surface-line text-ink hover:border-brand"}`}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 15l6-6 6 6" />
      </svg>
      {idea.votes}
    </button>
  );
}

export function QuestionRow({ q, href = `/community/help/${q.id}` }: { q: CommunityQuestionDto; href?: string }) {
  return (
    <Link href={href} className="block">
      <Card className="glass-hover">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-[16px] font-bold text-ink">{q.title}</p>
          {q.solved && <Pill tone="green">Solved</Pill>}
          {q.verified && !q.solved && <Pill tone="green">DaveUp answered</Pill>}
        </div>
        <p className="mt-1 text-[13px] text-ink-muted">
          {q.answers} {q.answers === 1 ? "answer" : "answers"} · {ago(q.createdAt)}
        </p>
      </Card>
    </Link>
  );
}

export function ReleaseCard({ r, action }: { r: ReleaseDto; action?: ReactNode }) {
  const groups: [string, string[], string][] = [
    ["New", r.newItems, "text-ok"],
    ["Improved", r.improvedItems, "text-brand"],
    ["Fixed", r.fixedItems, "text-warn"],
  ];
  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[17px] font-bold text-ink">{r.title}</p>
        <span className="text-[13px] text-ink-muted">{new Date(r.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>
      </div>
      {groups
        .filter(([, items]) => items.length > 0)
        .map(([label, items, tone]) => (
          <div key={label} className="mb-2">
            <p className={`text-[12px] font-bold uppercase tracking-[0.08em] ${tone}`}>{label}</p>
            <ul className="list-disc pl-5 text-[15px] text-ink">
              {items.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </div>
        ))}
      {action}
    </Card>
  );
}
