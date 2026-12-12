"use client";
// What each answer to "How will you use DaveUp?" gives you, shown beside the
// choices on wide screens. Only features that exist today are listed.
import type { ReactNode } from "react";
import { EyebrowLabel, IconTile, Svg, paths } from "@/components/glass";

export type Mode = "me" | "join" | "setup";

type Point = { icon: ReactNode; title: string; sub: string; tone?: "accent" | "glow" | "neutral" };

const icons = {
  sermon: paths.book,
  due: paths.checkSquare,
  lookback: paths.sparkle,
  lock: paths.lock,
  pair: paths.users,
  assess: (
    <>
      <path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </>
  ),
  plan: (
    <>
      <path d="M3 17l6-6 4 4 8-8" />
      <path d="M15 7h6v6" />
    </>
  ),
  chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />,
  approve: paths.shield,
  cells: paths.building,
};

const CONTENT: Record<Mode, { eyebrow: string; title: string; lead: string; points: Point[]; note: string }> = {
  me: {
    eyebrow: "Just me",
    title: "A journal that grows with you",
    lead: "Write in fifteen ways, from a quick note to a sermon, and see what changed each month.",
    points: [
      { icon: icons.sermon, title: "Sermon notes", sub: "Speaker, scripture and the one key takeaway", tone: "accent" },
      { icon: icons.due, title: "Due today and plans", sub: "Turn what you heard into a step with a date" },
      { icon: icons.lookback, title: "Monthly look-back", sub: "Your entries, wins and takeaways at month end", tone: "glow" },
      { icon: icons.lock, title: "Private by default", sub: "Only you can read it unless you share an entry" },
    ],
    note: "Join an organization any time. Your journal comes with you.",
  },
  join: {
    eyebrow: "Join an organization",
    title: "Grow with someone who has your back",
    lead: "Walk with a discipler through a baseline, a growth plan, weekly practice and a monthly check.",
    points: [
      { icon: icons.pair, title: "A discipler beside you", sub: "Choose one, or accept an invitation", tone: "accent" },
      { icon: icons.assess, title: "Baseline assessment", sub: "Twelve areas, answered alone and revealed together" },
      { icon: icons.plan, title: "Growth plan", sub: "Focus areas and weekly practices you both confirm", tone: "glow" },
      { icon: icons.chat, title: "Spaces", sub: "Chats, cells, shared files and calls" },
    ],
    note: "Use the code, link or QR code from your leaders. They approve you before you start.",
  },
  setup: {
    eyebrow: "Set up an organization",
    title: "Lead discipleship you can see",
    lead: "Register your organization, share its code, and watch discipleship take root.",
    points: [
      { icon: icons.approve, title: "Approve members and disciplers", sub: "You decide who joins and who leads", tone: "accent" },
      { icon: icons.pair, title: "Discipleship coverage", sub: "See who still needs a discipler and suggest one" },
      { icon: icons.cells, title: "Cells", sub: "Small groups with their own leaders and chat", tone: "glow" },
      { icon: icons.lock, title: "Private by design", sub: "The console shows counts and roles, never answers or reflections" },
    ],
    note: "You become its administrator. Your organization's data is kept apart from every other.",
  },
};

export function ModePreview({ mode }: { mode: Mode }) {
  const c = CONTENT[mode];
  return (
    // key: a fresh fade each time the choice changes.
    <div key={mode} className="glass-card rounded-sheet p-7 motion-safe:animate-[sheet-up_.35s_ease-out] xl:p-8">
      <EyebrowLabel>{c.eyebrow}</EyebrowLabel>
      <h2 className="mt-2 font-display text-[26px] font-bold leading-tight tracking-[-0.025em] text-ink">{c.title}</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{c.lead}</p>
      <ul className="mt-6 space-y-3">
        {c.points.map((p) => (
          <li key={p.title} className="flex items-center gap-3.5 rounded-2xl border border-[var(--glass-line)] bg-ink/[0.02] p-3">
            <IconTile tone={p.tone ?? "neutral"} size={40} radius="rounded-xl">
              <Svg size={18}>{p.icon}</Svg>
            </IconTile>
            <span className="min-w-0">
              <span className="block font-display text-[15px] font-semibold text-ink">{p.title}</span>
              <span className="block text-[13px] text-ink-muted">{p.sub}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-5 flex items-start gap-2 text-[13px] leading-relaxed text-ink-muted">
        <Svg size={16} className="mt-0.5 shrink-0 text-glow">
          {paths.shield}
        </Svg>
        {c.note}
      </p>
    </div>
  );
}
