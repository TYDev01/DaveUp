"use client";
// The "+" on Home and its sheet of quick actions. Tapping + turns it into an
// × that stays above the sheet; the orbit blurs behind. Inviting people and
// choosing a discipler live on the orbit's empty seats, and focus mode on a
// double-tap of empty space, so the sheet keeps to four everyday actions.
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Layer } from "@/components/ui";
import { SupportGlyph, SupportSheet } from "@/components/support/Support";

const I = ({ d }: { d: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const FAB_POS = "fixed bottom-[calc(96px+env(safe-area-inset-bottom))] right-5 md:bottom-8 md:right-8";

function Plus({ turned }: { turned: boolean }) {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden className={`transition-transform duration-300 ease-out ${turned ? "rotate-45" : "rotate-0"}`}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function QuickActions({ hidden = false }: { /** Hide the button (the sheet stays usable if open). */ hidden?: boolean }) {
  const [open, setOpen] = useState(false);
  // The × turns in just after the sheet opens, so the turn is seen.
  const [turned, setTurned] = useState(false);
  const [shared, setShared] = useState<string | null>(null);
  const [support, setSupport] = useState(false);

  useEffect(() => {
    if (!open) return setTurned(false);
    const t = window.setTimeout(() => setTurned(true), 40);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const share = async () => {
    const url = window.location.origin;
    const text = "Grow in faith with the people who walk with you. Join me on DaveUp.";
    try {
      if (navigator.share) await navigator.share({ title: "DaveUp", text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setShared("Link copied. Paste it to a friend.");
      }
    } catch {
      // Closing the share sheet is not an error.
    }
  };

  return (
    <>
      {!hidden && !open && (
        <button onClick={() => setOpen(true)} aria-label="Quick actions" aria-haspopup="dialog" className={`${FAB_POS} z-20 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-on-brand shadow-fab transition-transform active:scale-95`}>
          <Plus turned={false} />
        </button>
      )}
      {open && (
        <Layer>
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgb(3_6_16/0.55)] backdrop-blur-[6px] motion-safe:animate-[fade-in_.2s_ease-out]" onClick={() => setOpen(false)}>
            <div
              role="dialog"
              aria-modal
              aria-label="Quick actions"
              onClick={(e) => e.stopPropagation()}
              className="sheet-surface w-full rounded-t-sheet px-4 pb-[calc(96px+72px+env(safe-area-inset-bottom))] pt-3 shadow-2xl motion-safe:animate-[sheet-up_.28s_ease-out] md:mb-6 md:max-w-lg md:rounded-sheet md:border md:pb-24"
            >
              <button onClick={() => setOpen(false)} aria-label="Close" className="mx-auto mb-4 block h-1 w-10 rounded-full bg-ink-faint/50" />
              <h2 className="mb-4 px-1 font-display text-[21px] font-bold leading-tight tracking-[-0.02em] text-ink">Quick actions</h2>
              <div className="space-y-2.5">
                <Row href="/journal/new" icon={<I d="M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 3v18" />} title="New journal entry" sub="Quick note" />
                <Row onClick={() => void share()} icon={<I d="M18 2.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM6 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM18 16.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8.2 10.8l7.6-4.6M8.2 13.2l7.6 4.6" />} title="Share DaveUp" sub={shared ?? "Invite friends from your contacts"} />
                <Row
                  onClick={() => {
                    setOpen(false);
                    setSupport(true);
                  }}
                  icon={<SupportGlyph />}
                  title="Support"
                  sub="Get help from our support team"
                />
                <Row href="/messages" icon={<I d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />} title="New chat" sub="Message anyone in your team" />
              </div>
            </div>
          </div>
          {/* The + turned into ×, above the sheet, in the same place. */}
          <button onClick={() => setOpen(false)} aria-label="Close quick actions" className={`${FAB_POS} z-[51] flex h-14 w-14 items-center justify-center rounded-full bg-brand text-on-brand shadow-fab transition-transform active:scale-95`}>
            <Plus turned={turned} />
          </button>
        </Layer>
      )}
      {support && <SupportSheet onClose={() => setSupport(false)} />}
    </>
  );
}

function Row({ href, onClick, icon, title, sub }: { href?: string; onClick?: () => void; icon: ReactNode; title: string; sub: string }) {
  const cls = "glass-card glass-hover flex w-full items-center gap-3.5 rounded-2xl px-3 py-2.5 text-left";
  const body = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--glass-line)] bg-ink/[0.08] text-ink">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-display text-[15px] font-bold text-ink">{title}</span>
        <span className="block truncate text-[12.5px] text-ink-muted">{sub}</span>
      </span>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted" aria-hidden>
        <path d="M9 18l6-6-6-6" />
      </svg>
    </>
  );
  return href ? (
    <Link href={href} className={cls}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  );
}
