"use client";
// Shared pieces of DaveUp Community: the rules people agree to before they
// post, the ⋯ menu on everything (report, hide, delete your own, and remove
// for moderators), status pills and times.
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { COMMUNITY_RULES, IDEA_STATUS_LABEL, REPORT_REASON_LABEL, communityReportType, type CommunityAuthor, type CommunityKind, type CommunityMeDto, type IdeaStatus, type ReportReason } from "@daveup/shared";
import { Button, ErrorText, Pill, Sheet } from "@/components/ui";
import { api, useApi } from "@/lib/api";

export function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  if (d === 1) return "Yesterday";
  if (d < 14) return `${d} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: d > 300 ? "numeric" : undefined });
}

const STATUS_TONE: Record<IdeaStatus, "grey" | "amber" | "green" | "red"> = { under_review: "grey", planned: "amber", in_progress: "amber", shipped: "green", declined: "grey" };
export const StatusPill = ({ status }: { status: IdeaStatus }) => <Pill tone={STATUS_TONE[status]}>{IDEA_STATUS_LABEL[status]}</Pill>;

export function Byline({ author, at, extra }: { author: CommunityAuthor | null; at: string; extra?: ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-muted">
      <span className={author?.staff ? "font-semibold text-brand" : "font-semibold text-ink"}>{author?.name ?? "Former member"}</span>
      {author?.staff && <Pill tone="green">DaveUp</Pill>}
      <span>{ago(at)}</span>
      {extra}
    </p>
  );
}

// ---- Who I am in the Community, and the rules ----

type Ctx = { me: CommunityMeDto | null; gate: (fn: () => void) => void; reload: () => void };
const CommunityCtx = createContext<Ctx>({ me: null, gate: (fn) => fn(), reload: () => undefined });
export const useCommunity = () => useContext(CommunityCtx);

/** Wrap Community pages: `gate(fn)` runs fn at once, or after the person agrees to the rules. */
export function CommunityProvider({ children }: { children: ReactNode }) {
  const me = useApi<CommunityMeDto>("/community/me");
  const [pending, setPending] = useState<(() => void) | null>(null);
  const gate = useCallback(
    (fn: () => void) => {
      if (me.data?.agreed) return fn();
      setPending(() => fn);
    },
    [me.data?.agreed],
  );
  return (
    <CommunityCtx.Provider value={{ me: me.data, gate, reload: () => void me.reload() }}>
      {children}
      {pending && (
        <RulesSheet
          onClose={() => setPending(null)}
          onAgreed={async () => {
            await api("/community/agree", { method: "POST" });
            await me.reload();
            const fn = pending;
            setPending(null);
            fn();
          }}
        />
      )}
    </CommunityCtx.Provider>
  );
}

function RulesSheet({ onClose, onAgreed }: { onClose: () => void; onAgreed: () => Promise<void> }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Before you join in" onClose={onClose}>
      <p className="mb-3 text-[15px] text-ink">The Community is a place for everyone on DaveUp to help each other.</p>
      <ul className="mb-4 list-disc space-y-1 pl-5 text-[15px] text-ink">
        {COMMUNITY_RULES.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mb-4 text-[14px] text-ink-muted">DaveUp moderators remove posts that break the rules. Your first name and initial show on what you post.</p>
      <label className="mb-4 flex items-center gap-3 text-[15px] font-semibold text-ink">
        <input type="checkbox" className="h-5 w-5 accent-brand" checked={on} onChange={(e) => setOn(e.target.checked)} />I agree to the community rules
      </label>
      <Button
        full
        disabled={!on || busy}
        onClick={async () => {
          setBusy(true);
          await onAgreed().catch(() => setBusy(false));
        }}
      >
        Continue
      </Button>
    </Sheet>
  );
}

// ---- The ⋯ menu ----

export function ItemMenu({ kind, id, mine, onGone, label }: { kind: CommunityKind; id: string; mine: boolean; onGone: () => void; label: string }) {
  const { me } = useCommunity();
  const [open, setOpen] = useState<null | "menu" | "report" | "sent">(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, after: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
    setBusy(false);
  };
  const close = () => (setOpen(null), setError(null));
  const row = "flex min-h-[48px] w-full items-center rounded-2xl px-4 text-left text-[15px] font-semibold hover:bg-surface";
  return (
    <>
      <button type="button" aria-label={`More options for ${label}`} onClick={() => setOpen("menu")} className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-ink-muted hover:bg-surface hover:text-ink">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open === "menu" && (
        <Sheet title="Options" onClose={close}>
          <ErrorText>{error}</ErrorText>
          <div className="space-y-1">
            {!mine && (
              <button type="button" className={`${row} text-danger`} onClick={() => setOpen("report")}>
                Report
              </button>
            )}
            {!mine && (
              <button type="button" className={`${row} text-ink`} disabled={busy} onClick={() => void run(() => api("/community/hide", { method: "POST", body: { kind, id } }), () => (close(), onGone()))}>
                Hide for me
              </button>
            )}
            {mine && (
              <button type="button" className={`${row} text-danger`} disabled={busy} onClick={() => confirm("Delete this? It can't be undone.") && void run(() => api(`/community/${kind}/${id}`, { method: "DELETE" }), () => (close(), onGone()))}>
                Delete
              </button>
            )}
            {me?.canModerate && !mine && (
              <button type="button" className={`${row} text-danger`} disabled={busy} onClick={() => confirm("Remove this for everyone?") && void run(() => api(`/staff/community/${kind}/${id}/removed`, { method: "PUT", body: { removed: true } }), () => (close(), onGone()))}>
                Remove for everyone (moderator)
              </button>
            )}
            <button type="button" className={`${row} text-ink-muted`} onClick={close}>
              Cancel
            </button>
          </div>
        </Sheet>
      )}
      {open === "report" && (
        <Sheet title="Report" onClose={close}>
          <p className="mb-3 text-[15px] text-ink-muted">Tell us what is wrong. DaveUp moderators will review it. The person is not told it was you.</p>
          <ErrorText>{error}</ErrorText>
          <div className="space-y-1">
            {(Object.entries(REPORT_REASON_LABEL) as [ReportReason, string][]).map(([reason, text]) => (
              <button
                key={reason}
                type="button"
                className={`${row} text-ink`}
                disabled={busy}
                onClick={() => void run(() => api("/reports", { method: "POST", body: { reason, targetType: communityReportType(kind), targetId: id, aboutId: null } }), () => setOpen("sent"))}
              >
                {text}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {open === "sent" && (
        <Sheet title="Report sent" onClose={close}>
          <p className="mb-4 text-[15px] text-ink">Thanks for telling us. We will review it.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={close}>Done</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void run(() => api("/community/hide", { method: "POST", body: { kind, id } }), () => (close(), onGone()))}>
              Hide it for me
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
