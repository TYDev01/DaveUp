"use client";
// Staff console: the DaveUp Support inbox. Each person who wrote to support
// has one thread; open it to read (which marks it read) and reply. Replies
// reach the person live in the app and by email.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SUPPORT_MESSAGE_MAX, type StaffSupportDetailDto, type StaffSupportThreadDto, type SupportMessageDto } from "@daveup/shared";
import { StaffScreen } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, H1, Initials, Loading, Pill, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";
import { Linkify, shortWhen, time } from "@/components/chat/kit";

type Tab = "open" | "closed" | "all";
const POLL_MS = 20_000;

export default function StaffSupportPage() {
  return (
    <Suspense fallback={<Loading />}>
      <StaffSupport />
    </Suspense>
  );
}

function StaffSupport() {
  const { me, ready } = useStaffGuard("tickets");
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("person");
  const [tab, setTab] = useState<Tab>("open");
  const list = useApi<StaffSupportThreadDto[]>(ready ? `/staff/support?status=${tab}` : null);

  // New messages arrive without a live channel for staff: check now and then.
  useEffect(() => {
    if (!ready) return;
    const t = setInterval(() => document.visibilityState === "visible" && void list.reload(), POLL_MS);
    return () => clearInterval(t);
  }, [ready, list.reload]);

  if (!ready || !me) return <Loading />;
  const open = (personId: string | null) => router.replace(personId ? `/staff/support?person=${personId}` : "/staff/support", { scroll: false });
  const waiting = (list.data ?? []).filter((t) => t.unread > 0).length;

  return (
    <StaffScreen>
      <H1 sub="Messages people send from Support in the app. Replies reach them in their support chat and by email.">Support inbox</H1>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className={selected ? "hidden lg:block" : ""}>
          <div className="mb-3 flex gap-2" role="tablist" aria-label="Show">
            {(["open", "closed", "all"] as Tab[]).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-[40px] rounded-full px-4 text-[14px] font-bold capitalize ${tab === t ? "bg-brand text-on-brand" : "bg-card text-ink-muted shadow-sm hover:text-ink"}`}>
                {t}
                {t === "open" && waiting > 0 ? ` · ${waiting} waiting` : ""}
              </button>
            ))}
          </div>
          <Card className="!p-0">
            {list.loading && !list.data ? (
              <Loading />
            ) : list.error ? (
              <p className="p-5 text-[15px] text-danger-dark">{list.error.message}</p>
            ) : (list.data ?? []).length === 0 ? (
              <p className="p-5 text-[15px] text-ink-muted">{tab === "open" ? "No open conversations. All caught up." : "Nothing here."}</p>
            ) : (
              <ul className="divide-y divide-surface-line">
                {list.data!.map((t) => (
                  <li key={t.personId}>
                    <button onClick={() => open(t.personId)} aria-current={selected === t.personId} className={`flex w-full items-start gap-3 px-4 py-3.5 text-left ${selected === t.personId ? "bg-brand-soft" : "hover:bg-surface"}`}>
                      <Initials name={t.fullName ?? t.email ?? "?"} size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className={`truncate text-[15px] text-ink ${t.unread ? "font-extrabold" : "font-bold"}`}>{t.fullName ?? "No name"}</span>
                          <span className="ml-auto shrink-0 text-[12px] text-ink-muted">{shortWhen(t.lastMessageAt)}</span>
                        </span>
                        <span className="block truncate text-[13px] text-ink-muted">{t.organizations.length ? t.organizations.join(", ") : "Not in an organization"}</span>
                        <span className="mt-0.5 flex items-center gap-2">
                          <span className={`truncate text-[13.5px] ${t.unread ? "font-semibold text-ink" : "text-ink-muted"}`}>
                            {t.lastFromStaff ? "You: " : ""}
                            {t.lastPreview}
                          </span>
                          {t.unread > 0 && <span className="ml-auto shrink-0 rounded-full bg-brand px-2 text-[12px] font-extrabold leading-5 text-on-brand">{t.unread}</span>}
                          {t.status === "closed" && <Pill>Closed</Pill>}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {selected ? (
          <ThreadPanel key={selected} personId={selected} onBack={() => open(null)} onChanged={() => void list.reload()} />
        ) : (
          <Card className="hidden min-h-[320px] items-center justify-center text-center text-[15px] text-ink-muted lg:flex">Choose a conversation to read and reply.</Card>
        )}
      </div>
    </StaffScreen>
  );
}

function ThreadPanel({ personId, onBack, onChanged }: { personId: string; onBack: () => void; onChanged: () => void }) {
  const d = useApi<StaffSupportDetailDto>(`/staff/support/${personId}`);
  const [text, setText] = useState("");
  const { busy, error, run } = useAction();
  const scroller = useRef<HTMLDivElement>(null);

  // Opening the thread marks it read: refresh the list's counts.
  useEffect(() => {
    if (d.data) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!d.data]);
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void d.reload(), POLL_MS);
    return () => clearInterval(t);
  }, [d.reload]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [d.data?.messages.length]);

  if (d.loading && !d.data) return <Card><Loading /></Card>;
  if (d.error || !d.data) return <Card><ErrorText>{d.error?.message ?? "Could not load this conversation"}</ErrorText></Card>;
  const { thread, messages } = d.data;

  const reply = () =>
    run(async () => {
      const body = text.trim();
      if (!body) return;
      const m = await api<SupportMessageDto>(`/staff/support/${personId}/messages`, { method: "POST", body: { body } });
      setText("");
      d.setData((x) => (x ? { thread: { ...x.thread, status: "open", lastFromStaff: true, lastPreview: body }, messages: [...x.messages, m] } : x));
      onChanged();
    });
  const setStatus = (status: "open" | "closed") =>
    run(async () => {
      const t = await api<StaffSupportThreadDto>(`/staff/support/${personId}/status`, { method: "POST", body: { status } });
      d.setData((x) => (x ? { ...x, thread: t } : x));
      onChanged();
    });

  return (
    <Card className="flex min-h-[480px] flex-col !p-0">
      <div className="flex flex-wrap items-center gap-3 border-b border-surface-line px-4 py-3">
        <button onClick={onBack} className="text-[14px] font-semibold text-brand lg:hidden">
          ← Inbox
        </button>
        <Initials name={thread.fullName ?? thread.email ?? "?"} size={40} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate text-[16px] font-bold text-ink">
            {thread.fullName ?? "No name"} {thread.status === "closed" && <Pill>Closed</Pill>}
          </p>
          <p className="truncate text-[13px] text-ink-muted">{[thread.email, thread.organizations.join(", ") || "Not in an organization"].filter(Boolean).join(" · ")}</p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={() => void setStatus(thread.status === "open" ? "closed" : "open")} className="!min-h-[40px] !text-[14px]">
          {thread.status === "open" ? "Mark resolved" : "Reopen"}
        </Button>
      </div>
      <div ref={scroller} className="max-h-[60vh] min-h-0 flex-1 space-y-2 overflow-y-auto bg-surface px-4 py-4">
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.fromStaff ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-[15px] ${m.fromStaff ? "rounded-br-md bg-brand text-on-brand" : "rounded-bl-md bg-card text-ink shadow-sm"}`}>
              <p className="whitespace-pre-wrap break-words">
                <Linkify text={m.body} />
              </p>
              <p className={`mt-0.5 text-right text-[11px] ${m.fromStaff ? "text-on-brand/70" : "text-ink-faint"}`}>
                {m.fromStaff && m.staffName ? `${m.staffName} · ` : ""}
                {new Date(m.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })} {time(m.createdAt)}
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-surface-line p-3">
        <ErrorText>{error}</ErrorText>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={SUPPORT_MESSAGE_MAX} placeholder={`Reply to ${thread.fullName?.split(/\s+/)[0] ?? "them"}`} aria-label="Reply" className={`${inputClass} resize-none`} />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-[12.5px] text-ink-muted">They see your first name. We email them that you replied, without the text.</p>
          <Button disabled={busy || !text.trim()} onClick={() => void reply()} className="!min-h-[44px]">
            {busy ? "Sending…" : "Send reply"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
