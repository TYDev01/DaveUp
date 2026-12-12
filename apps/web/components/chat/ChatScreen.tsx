"use client";
import { Loading, Screen } from "../ui";
import { useGuard } from "@/lib/session";
import { SpacesHome } from "../spaces/SpacesHome";
import { Thread } from "./Thread";

/**
 * Messages and cells. Desktop and tablet: the list beside the open
 * conversation. Mobile: the list, or the conversation full screen.
 */
export function ChatScreen({ selectedId }: { selectedId: string | null }) {
  const { ready } = useGuard();
  if (!ready) return <Loading />;
  return (
    <Screen fill nav={!selectedId}>
      <div className="flex h-full">
        <div className={`h-full w-full border-r border-[var(--glass-line)] md:w-[380px] md:shrink-0 lg:w-[440px] ${selectedId ? "hidden md:block" : "block"}`}>
          <SpacesHome selectedId={selectedId} />
        </div>
        <div className={`h-full min-w-0 flex-1 ${selectedId ? "block" : "hidden md:block"}`}>
          {selectedId ? (
            <Thread id={selectedId} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
              <span className="mb-2 flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink-muted" aria-hidden>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                </svg>
              </span>
              <p className="font-display text-[18px] font-bold text-ink">Choose a conversation</p>
              <p className="max-w-sm text-[15px] text-ink-muted">Chat one to one with anyone in your organization, or with your cell. Share files and start voice or video calls from any conversation.</p>
            </div>
          )}
        </div>
      </div>
    </Screen>
  );
}
