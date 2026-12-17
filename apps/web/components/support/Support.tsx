"use client";
// DaveUp Support (V3): the quick-action sheet, and the private thread with
// the DaveUp team. Replies arrive live, and by email.
import Link from "next/link";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SUPPORT_MESSAGE_MAX, SUPPORT_SHEET_MAX, type SupportMessageDto, type SupportThreadDto } from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { Sheet } from "@/components/ui";
import { dayLabel, Linkify, time } from "@/components/chat/kit";
import { Err, Ic, IconBtn, Skel, SupportAv } from "@/components/spaces/kit";

const DRAFT = "daveup.support.draft";
const readDraft = () => {
  try {
    return localStorage.getItem(DRAFT) ?? "";
  } catch {
    return "";
  }
};
const writeDraft = (v: string) => {
  try {
    if (v) localStorage.setItem(DRAFT, v);
    else localStorage.removeItem(DRAFT);
  } catch {
    /* private mode */
  }
};

/** Your support thread, refreshed when DaveUp Support replies. */
export function useSupport(enabled = true) {
  const t = useApi<SupportThreadDto>(enabled ? "/support" : null);
  useRealtimeEvent((e) => {
    if (e.type === "support") void t.reload().catch(() => {});
  });
  return t;
}

export function SupportGlyph({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
      <rect x="3" y="13" width="4" height="6" rx="1.5" />
      <rect x="17" y="13" width="4" height="6" rx="1.5" />
      <path d="M19 19c0 1.5-2 2-5 2" />
    </svg>
  );
}

/** The quick-action sheet: write, send, done. */
export function SupportSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(() => (typeof window === "undefined" ? "" : readDraft().slice(0, SUPPORT_SHEET_MAX)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);
  useEffect(() => writeDraft(text), [text]);

  const send = async () => {
    const body = text.trim();
    if (!body) return area.current?.focus();
    setBusy(true);
    setError(null);
    try {
      await api("/support/messages", { method: "POST", body: { body } });
      setText("");
      writeDraft("");
      setSent(true);
    } catch (e) {
      // The text stays (and is kept on this device) so nothing is lost offline.
      setError(e instanceof ApiError && e.status !== 0 ? e.message : "You seem to be offline. Your message is saved here; send it when you are back online.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Support" onClose={onClose}>
      {sent ? (
        <div className="pb-2 text-center" role="status">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-ok/15 text-ok">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
          <p className="font-display text-[18px] font-bold text-ink">Message sent</p>
          <p className="mx-auto mt-1 max-w-xs text-[14px] text-ink-muted">A member of the DaveUp team will reply in your support chat. We will email you when they do.</p>
          <div className="mt-5 flex flex-col gap-2">
            <Link href="/support" onClick={onClose} className="flex min-h-[48px] items-center justify-center rounded-2xl bg-brand px-4 text-[15px] font-bold text-on-brand">
              Open support chat
            </Link>
            <button onClick={onClose} className="min-h-[44px] text-[15px] font-semibold text-ink-muted">
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="-mt-3 mb-4 text-[14px] text-ink-muted">Tell us what you need. A member of the DaveUp team will reply in your support chat, and we will email you when they do.</p>
          <textarea
            ref={area}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            maxLength={SUPPORT_SHEET_MAX}
            placeholder="How can we help?"
            aria-label="Message to DaveUp support"
            className="glass-input w-full resize-none rounded-2xl px-4 py-3 text-[16px] text-ink outline-none placeholder:text-ink-faint"
          />
          <div className="mb-3 mt-1 flex items-center justify-between gap-3 px-1 text-[12.5px] text-ink-muted">
            <Link href="/support" onClick={onClose} className="font-semibold text-ink hover:underline">
              See your support chat
            </Link>
            <span aria-live="polite">{text.length > SUPPORT_SHEET_MAX - 100 ? `${SUPPORT_SHEET_MAX - text.length} left` : ""}</span>
          </div>
          {error && (
            <p className="mb-3 rounded-xl bg-danger-soft px-3 py-2 text-[14px] text-danger-dark" role="alert">
              {error}
            </p>
          )}
          <button onClick={() => void send()} disabled={busy || !text.trim()} className="flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-brand text-[16px] font-bold text-on-brand shadow-fab transition-opacity disabled:opacity-50 disabled:shadow-none">
            {busy ? "Sending…" : "Send to support"}
          </button>
        </>
      )}
    </Sheet>
  );
}

/** The whole conversation with DaveUp Support. */
export function SupportThread({ backHref }: { backHref: string }) {
  const t = useSupport();
  const [pending, setPending] = useState<{ key: string; body: string; failed: boolean }[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const messages = t.data?.messages ?? [];
  const unread = t.data?.unread ?? 0;

  // Seeing the thread marks replies as read.
  useEffect(() => {
    if (!unread) return;
    void api("/support/read", { method: "POST", body: {} })
      .then(() => t.setData((d) => (d ? { ...d, unread: 0 } : d)))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending.length]);

  const send = async (body: string, key = crypto.randomUUID()) => {
    setPending((p) => [...p.filter((x) => x.key !== key), { key, body, failed: false }]);
    try {
      const m = await api<SupportMessageDto>("/support/messages", { method: "POST", body: { body } });
      t.setData((d) => ({ started: true, status: "open", unread: d?.unread ?? 0, messages: [...(d?.messages ?? []), m] }));
      setPending((p) => p.filter((x) => x.key !== key));
    } catch {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: true } : x)));
    }
  };

  return (
    <div className="sp">
      <div className="sp-view">
        <div className="sp-pad" />
        <div className="sp-top">
          <IconBtn n="back" s={24} label="Back" href={backHref} />
          <span style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
            <SupportAv s={38} />
            <span style={{ minWidth: 0 }}>
              <b style={{ display: "block", fontSize: 17 }}>DaveUp Support</b>
              <small style={{ display: "block", fontSize: 13, color: "var(--t2)" }}>Only you and the DaveUp team can see this chat</small>
            </span>
          </span>
        </div>
        <div ref={scroller} className="sp-scroll">
          <div className="sp-msgs sp-wide">
            <p style={{ margin: "8px auto 12px", maxWidth: 380, textAlign: "center", fontSize: 14, lineHeight: 1.45, color: "var(--t2)" }}>
              Ask anything about DaveUp: your organization, plans, assessments or your account. We usually reply within a day.
            </p>
            {t.loading && !t.data && <Skel />}
            <Err>{t.error?.message}</Err>
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
              const named = m.fromStaff && (newDay || !prev?.fromStaff);
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="sp-date">{dayLabel(m.createdAt)}</div>}
                  <div className={`sp-m${m.fromStaff ? "" : " me"}`}>
                    {named && <span className="nm">{m.staffName ? `${m.staffName} from DaveUp` : "DaveUp Support"}</span>}
                    <div className="sp-b" style={{ cursor: "default" }}>
                      <div className="words">
                        <Linkify text={m.body} />
                      </div>
                      <span className="ts">{time(m.createdAt)}</span>
                    </div>
                  </div>
                </Fragment>
              );
            })}
            {pending.map((p) => (
              <div key={p.key} className="sp-m me">
                <div className="sp-b" style={{ cursor: "default", opacity: p.failed ? 1 : 0.6 }}>
                  <div className="words">{p.body}</div>
                  {!p.failed && <span className="ts">Sending…</span>}
                </div>
                {p.failed && (
                  <button type="button" style={{ color: "var(--dg)", fontSize: 13, fontWeight: 600, minHeight: 44 }} onClick={() => void send(p.body, p.key)}>
                    Not sent. Tap to try again
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
        <Composer onSend={(b) => void send(b)} />
      </div>
    </div>
  );
}

function Composer({ onSend }: { onSend: (body: string) => void }) {
  const [text, setText] = useState(() => (typeof window === "undefined" ? "" : readDraft()));
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => writeDraft(text), [text]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 160)}px`;
  }, [text]);
  const submit = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    onSend(body);
  };
  return (
    <div className="sp-comp">
      <textarea
        ref={area}
        rows={1}
        value={text}
        maxLength={SUPPORT_MESSAGE_MAX}
        placeholder="Message"
        aria-label="Message DaveUp Support"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <button type="button" className="sp-send" aria-label="Send" disabled={!text.trim()} onClick={submit}>
        <Ic n="send" s={22} />
      </button>
    </div>
  );
}
