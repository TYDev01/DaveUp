"use client";
// An announcement from DaveUp as a card: the one on Home, each item on the
// Announcements page, and the preview in the staff composer. Info is blue,
// Important amber, Critical red. Critical notices close with Got it, the rest
// with ×.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ANNOUNCEMENT_LEVEL_LABEL, type AnnouncementDto, type AnnouncementLevel } from "@daveup/shared";
import { api } from "@/lib/api";

export const LEVEL_COLOR: Record<AnnouncementLevel, string> = { info: "#5B8CFF", important: "#E5B96B", critical: "#E5484D" };

export function UpdateCard({
  a,
  onOpen,
  onClose,
  busy,
  showLevel,
  meta,
}: {
  a: Pick<AnnouncementDto, "title" | "body" | "level">;
  /** Tapping the text (Home: opens the Announcements page). */
  onOpen?: () => void;
  /** × for Info and Important, Got it for Critical. Leave out for no button. */
  onClose?: () => void;
  busy?: boolean;
  showLevel?: boolean;
  meta?: string;
}) {
  const color = LEVEL_COLOR[a.level];
  const critical = a.level === "critical";
  const text = (
    <>
      {showLevel && (
        <span className="mb-0.5 block text-[12px] font-bold uppercase tracking-[0.08em]" style={{ color }}>
          {ANNOUNCEMENT_LEVEL_LABEL[a.level]}
        </span>
      )}
      <b className="block text-[15px] font-bold leading-snug text-ink">{a.title}</b>
      <span className="block text-[14px] leading-snug text-ink-muted">{a.body}</span>
      {meta && <span className="mt-1 block text-[12px] text-ink-muted">{meta}</span>}
    </>
  );
  return (
    <div
      role="region"
      aria-label="Update from DaveUp"
      className="flex min-h-[56px] items-center gap-3 rounded-2xl border py-2 pl-4 pr-2 backdrop-blur-md"
      style={{ borderColor: color, background: `color-mix(in srgb, ${color} 14%, var(--sheet-bg, transparent))` }}
    >
      <span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: color }} />
      {onOpen ? (
        <button type="button" onClick={onOpen} className="min-h-[44px] min-w-0 flex-1 text-left">
          {text}
        </button>
      ) : (
        <div className="min-w-0 flex-1 py-1">{text}</div>
      )}
      {onClose &&
        (critical ? (
          <button type="button" disabled={busy} onClick={onClose} className="min-h-[40px] flex-none rounded-full px-4 text-[14px] font-bold text-white disabled:opacity-50" style={{ background: color }}>
            Got it
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={onClose} aria-label="Dismiss" className="flex h-11 w-11 flex-none items-center justify-center rounded-full text-ink-muted hover:text-ink disabled:opacity-50">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        ))}
    </div>
  );
}

/** The Home card: the one announcement for Home, if any. */
export function HomeUpdate({ a, onDone }: { a: AnnouncementDto; onDone: () => void }) {
  return <HomeUpdateInner key={a.id} a={a} onDone={onDone} />;
}

function HomeUpdateInner({ a, onDone }: { a: AnnouncementDto; onDone: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const close = async () => {
    setBusy(true);
    try {
      await api(`/announcements/${a.id}/${a.level === "critical" ? "acknowledge" : "dismiss"}`, { method: "POST" });
    } catch {
      // Closing again on the next visit is harmless.
    }
    setBusy(false);
    onDone();
  };
  return <UpdateCard a={a} busy={busy} onOpen={() => router.push("/announcements")} onClose={() => void close()} />;
}
