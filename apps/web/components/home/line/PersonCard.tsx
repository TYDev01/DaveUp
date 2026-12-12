"use client";
// The card under the orbit when you tap a face: who they are to you, their
// Faith and Impact scores when you walk together, and Message, Growth plan and
// Favourite. Deeper in the line only the name shows: growth details stay
// between each disciple and their discipler.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ConversationDetailDto, RelationshipProgressDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { deltas } from "@/components/rel/Growth";
import { Avatar, type OrbitPerson } from "./model";

const ROLE_STATUS: Record<string, string> = {
  active: "Walking together",
  paused: "Paused",
  accepted_baseline_pending: "Getting started",
};

export type CardSubject =
  | { kind: "person"; p: OrbitPerson; generation?: number; by?: string }
  | { kind: "me"; name: string; seed: string; myRelationshipId: string | null };

export function PersonCard({
  subject,
  favorite,
  onFavorite,
  onDrill,
  onClose,
}: {
  subject: CardSubject;
  favorite?: boolean;
  onFavorite?: () => void;
  onDrill?: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const me = subject.kind === "me";
  const p = subject.kind === "person" ? subject.p : null;
  const relId = me ? subject.myRelationshipId : p?.relationshipId ?? null;
  const showsScores = me ? !!relId : !!p?.relationshipId && p.status === "active";
  const progress = useApi<RelationshipProgressDto>(showsScores && relId ? `/relationships/${relId}/progress` : null);
  const points = progress.data?.points ?? [];
  const growth = points.length ? deltas(points) : null;
  const now = growth?.now ?? null;

  const name = me ? subject.name : p!.name;
  const first = name.split(/\s+/)[0] ?? name;
  const role = me
    ? "You"
    : p!.role === "discipler"
      ? "Your discipler"
      : p!.role === "line"
        ? `In your line · ${ROLE_STATUS[p!.status ?? ""] ?? "In your line"}`
        : `Generation ${(subject.kind === "person" && subject.generation) || 2}${subject.kind === "person" && subject.by ? ` · discipled by ${subject.by.split(/\s+/)[0]}` : ""}`;

  const message = async () => {
    if (!p || busy) return;
    setBusy(true);
    setError(null);
    try {
      const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: p.personId } });
      router.push(`/messages/${c.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the chat");
      setBusy(false);
    }
  };

  const planHref = relId ? `/relationships/${relId}#plan` : me ? "/assessments" : null;

  const scoresOrNote =
    showsScores && now ? (
      <div className="space-y-1" aria-label="Assessment scores">
        <Bar label="Faith" value={now.faith} delta={growth?.faithDelta ?? null} />
        <Bar label="Impact" value={now.impact} delta={growth?.impactDelta ?? null} delay={160} />
      </div>
    ) : (
      <p className="flex items-center gap-1.5 text-[12px] text-ink-faint">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        {p?.role === "branch"
          ? "Growth details are private"
          : showsScores
            ? progress.loading
              ? "Loading scores"
              : "Scores appear after the first assessment"
            : me
              ? "Your scores appear when you walk with a discipler"
              : "Scores appear once you walk together"}
      </p>
    );

  return (
    <div className="glass-card relative rounded-card p-3.5" role="region" aria-label={`${name}, ${role}`}>
      <button onClick={onClose} aria-label="Close" className="absolute -top-2.5 right-3 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--glass-line)] bg-[var(--sheet-bg)] text-ink-muted hover:text-ink">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-full bg-white/80 p-[2px]">
          <Avatar name={name} seed={me ? subject.seed : p!.personId} size={46} />
        </span>
        <div className="min-w-0 flex-1">
          <b className="block truncate font-display text-[16px] font-bold text-ink">{me ? "You" : name}</b>
          <p className="truncate text-[12.5px] text-ink-muted">{role}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {p && (
            <CardButton label={`Message ${first}`} onClick={message} disabled={busy}>
              <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />
            </CardButton>
          )}
          {planHref && p?.role !== "branch" && (
            <CardButton label={me ? "Your growth" : "Growth plan"} href={planHref}>
              <path d="M3 17l6-6 4 4 8-8" />
              <path d="M15 7h6v6" />
            </CardButton>
          )}
          {p && p.disciples > 0 && onDrill && (
            <CardButton label={`Open ${first}'s line`} onClick={onDrill}>
              <circle cx="12" cy="12" r="2.4" />
              <circle cx="12" cy="12" r="8.5" strokeDasharray="2.2 3.2" />
            </CardButton>
          )}
          {onFavorite && (
            <CardButton label={favorite ? `Remove ${first} from favourites` : `Add ${first} to favourites`} onClick={onFavorite} pressed={favorite}>
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill={favorite ? "currentColor" : "none"} />
            </CardButton>
          )}
        </div>
      </div>
      <div className="mt-2.5 border-t border-[var(--glass-line)] pt-2.5">{scoresOrNote}</div>
      {error && <p className="mt-1.5 text-[12px] font-medium text-danger">{error}</p>}
    </div>
  );
}

const FILL_MS = 1100;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * A number that glides to `target` (from 0 the first time, then from wherever
 * it was), after `delay` ms. Jumps straight there when reduced motion is on.
 * Returns the value now and whether it has arrived.
 */
function useGlide(target: number, delay: number): { value: number; done: boolean } {
  const [value, setValue] = useState(0);
  const [done, setDone] = useState(false);
  const shown = useRef(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      shown.current = target;
      setValue(target);
      setDone(true);
      return;
    }
    setDone(false);
    const from = shown.current;
    let raf = 0;
    let start = 0;
    const step = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, Math.max(0, (t - start - delay) / FILL_MS));
      shown.current = from + (target - from) * easeOut(k);
      setValue(shown.current);
      if (k < 1) raf = requestAnimationFrame(step);
      else setDone(true);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, delay]);
  return { value, done };
}

/** One score: the bar fills and the number counts up together, then a sheen passes and the change since last time appears. */
function Bar({ label, value, delta = null, delay = 0 }: { label: string; value: number | null; delta?: number | null; delay?: number }) {
  const { value: v, done } = useGlide(value ?? 0, delay);
  return (
    <div className="flex items-center gap-2 text-[11.5px]">
      <span className="w-11 text-ink-muted">{label}</span>
      <i className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--glass-line)]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        <u className="absolute inset-y-0 left-0 overflow-hidden rounded-full bg-gradient-to-r from-accent to-glow shadow-[0_0_10px_rgb(var(--c-glow)/0.45)]" style={{ width: `${v}%` }}>
          {done && value !== null && value > 0 && <span aria-hidden className="bar-sheen absolute inset-y-0 w-1/2" />}
        </u>
      </i>
      <b className="w-8 text-right font-bold tabular-nums text-ink">{value === null ? "n/a" : `${Math.round(v)}%`}</b>
      {delta !== null && (
        <span
          className={`w-7 text-right text-[10.5px] font-bold tabular-nums transition-all duration-500 ${done ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"} ${delta > 0 ? "text-ok" : "text-ink-faint"}`}
          aria-label={`${delta > 0 ? "up" : delta < 0 ? "down" : "no change"} ${Math.abs(delta)} since the last check`}
        >
          {delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : "±0"}
        </span>
      )}
    </div>
  );
}

function CardButton({ label, children, onClick, href, disabled, pressed }: { label: string; children: React.ReactNode; onClick?: () => void; href?: string; disabled?: boolean; pressed?: boolean }) {
  const cls = `flex h-10 w-10 items-center justify-center rounded-full border border-[var(--glass-line)] bg-[var(--glass-fill)] transition-colors hover:bg-[var(--glass-fill-hover)] disabled:opacity-50 ${pressed ? "text-glow" : "text-ink"}`;
  const icon = (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
  if (href)
    return (
      <Link href={href} aria-label={label} title={label} className={cls}>
        {icon}
      </Link>
    );
  return (
    <button onClick={onClick} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} className={cls}>
      {icon}
    </button>
  );
}
