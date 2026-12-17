"use client";
// One conversation, and a thread inside it (Dv.html "chat" and "thread").
// Messages arrive live; what you send shows at once and can be tried again if
// it did not go out.
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ConversationDetailDto, MessageDto, MessagesPageDto } from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { dayLabel, fileSize, uploadFile } from "../chat/kit";
import { useCalls } from "../call/CallProvider";
import { Bubble, CallRow, useFlash } from "./Bubble";
import { Composer, takeReply, type Reply } from "./Composer";
import { HeadAv, kindLine, nameOf } from "./faces";
import { Av, Btn, Empty, Err, Ic, IconBtn, Panel, Row, Skel, useLayers, members } from "./kit";
import { useSeen, useSpaces } from "./live";
import { MessageSheet } from "./MessageSheet";
import { GroupPanel, PersonPanel } from "./People";
import { SpacePanel } from "./Space";

const merge = (list: MessageDto[], more: MessageDto[]) => {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of more) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
};

interface Waiting {
  key: string;
  body: string;
  reply: Reply | null;
  file?: File;
  voiceSeconds?: number;
  progress?: number;
  failed: boolean;
}

/** Sending into a conversation or a thread: shown at once, kept if it fails. */
export function useSending(id: string, conv: ConversationDetailDto | null, threadId: string | null, onSent: (m: MessageDto) => void) {
  const { features } = useRealtime();
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setWaiting([]), [id, threadId]);
  const put = (w: Waiting) => setWaiting((l) => (l.some((x) => x.key === w.key) ? l.map((x) => (x.key === w.key ? w : x)) : [...l, w]));
  const run = async (w: Waiting) => {
    put({ ...w, failed: false, progress: w.file ? 0 : undefined });
    try {
      const m = w.file
        ? await uploadFile(id, w.file, (progress) => put({ ...w, failed: false, progress }), { caption: w.body || undefined, threadId, voiceSeconds: w.voiceSeconds })
        : await api<MessageDto>(`/conversations/${id}/messages`, {
            method: "POST",
            body: { body: w.body, clientId: w.key, threadId, replyTo: w.reply?.id ?? null, mentions: (conv?.members ?? []).filter((p) => w.body.includes(`@${p.fullName}`)).map((p) => p.personId).slice(0, 50) },
          });
      setWaiting((l) => l.filter((x) => x.key !== w.key));
      onSent(m);
    } catch (e) {
      put({ ...w, failed: true, progress: undefined });
      if (e instanceof ApiError && e.status !== 0) setError(e.message);
    }
  };
  const text = (body: string, reply: Reply | null = null) => void run({ key: crypto.randomUUID(), body, reply, failed: false });
  const files = async (list: File[], voiceSeconds?: number) => {
    if (features && !features.files) return setError("File sharing is not set up yet. Please ask your administrator.");
    for (const file of list) {
      if (features && file.size > features.fileMaxBytes) setError(`${file.name} is too large. Files can be up to ${fileSize(features.fileMaxBytes)}.`);
      else await run({ key: crypto.randomUUID(), body: "", reply: null, file, voiceSeconds, failed: false });
    }
  };
  return { waiting, text, files, error, setError, retry: (w: Waiting) => void run(w), drop: (key: string) => setWaiting((l) => l.filter((x) => x.key !== key)) };
}

function WaitingRow({ w, onRetry, onDrop }: { w: Waiting; onRetry: () => void; onDrop: () => void }) {
  return (
    <div className="sp-m me">
      <div className={`sp-b${w.failed ? " fail" : ""}`} style={{ cursor: "default", opacity: w.failed ? 1 : 0.75 }}>
        {w.reply && (
          <div className="sp-qt">
            <b>{w.reply.name}</b>
            <span>{w.reply.text}</span>
          </div>
        )}
        {w.file ? (
          <div className="sp-file">
            <span className="fi">
              <Ic n={w.voiceSeconds ? "mic" : w.file.type.startsWith("image/") ? "image" : "file"} />
            </span>
            <span style={{ minWidth: 120 }}>
              <b>{w.voiceSeconds ? "Voice note" : w.file.name}</b>
              <small>{fileSize(w.file.size)}</small>
              {w.progress !== undefined && (
                <span className="bar" style={{ display: "block", marginTop: 6, background: "rgba(255,255,255,.25)" }}>
                  <i style={{ width: `${Math.round(w.progress * 100)}%`, background: "#fff" }} />
                </span>
              )}
            </span>
          </div>
        ) : (
          <div className="words">{w.body}</div>
        )}
      </div>
      {w.failed ? (
        <div className="sp-fl">
          Not sent
          <button type="button" onClick={onRetry} style={{ minHeight: 44, padding: "0 10px", color: "var(--ac)", fontWeight: 700 }}>Retry</button>
          <button type="button" onClick={onDrop} style={{ minHeight: 44, padding: "0 10px", color: "var(--dg)", fontWeight: 700 }}>Delete</button>
        </div>
      ) : (
        <div className="sp-fl" style={{ color: "var(--t2)" }} role="status">Sending…</div>
      )}
    </div>
  );
}

/** Reactions, shown at once and settled by the server's answer. */
export function useReact(apply: (m: MessageDto) => void, onError: (e: string) => void) {
  return async (m: MessageDto, emoji: string) => {
    const had = m.reactions.find((r) => r.emoji === emoji);
    const next = had?.mine
      ? m.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0)
      : had
        ? m.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, mine: true } : r))
        : [...m.reactions, { emoji, count: 1, mine: true }];
    apply({ ...m, reactions: next });
    try {
      apply(await api<MessageDto>(`/messages/${m.id}/reactions`, { method: "PUT", body: { emoji } }));
    } catch (e) {
      apply(m);
      onError(e instanceof Error ? e.message : "Could not react");
    }
  };
}

function GateNote({ text }: { text: string }) {
  return (
    <div className="sp-note">
      <Ic n={/archived/.test(text) ? "arch" : /blocked/.test(text) ? "block" : "lock"} s={22} />
      <span>{text}</span>
    </div>
  );
}

export function Chat({ id }: { id: string }) {
  const { me } = useSession();
  const myId = me?.person.id ?? "";
  const { features, send, epoch } = useRealtime();
  const { list, online, setCurrent, reload: reloadList } = useSpaces();
  const calls = useCalls();
  const router = useRouter();
  const wanted = useSearchParams().get("m");
  const { open } = useLayers();
  const conv = useApi<ConversationDetailDto>(`/conversations/${id}`);
  const pins = useApi<MessageDto[]>(`/conversations/${id}/pins`);
  const c = conv.data?.id === id ? conv.data : null;
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typing, setTyping] = useState<Map<string, { name: string; until: number }>>(new Map());
  const [editing, setEditing] = useState<MessageDto | null>(null);
  const [reply, setReply] = useState<Reply | null>(null);
  const [flash, setFlash] = useFlash();
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const lastRead = useRef(0);
  const seen = useSeen(c?.otherPersonId);
  const last = messages[messages.length - 1];
  const now = useRef({ last: 0, first: 0 });
  now.current = { last: last?.seq ?? 0, first: messages[0]?.seq ?? 0 };
  const apply = useCallback((m: MessageDto) => setMessages((l) => (l.some((x) => x.id === m.id) ? merge(l, [m]) : l)), []);
  const sending = useSending(id, c, null, (m) => setMessages((l) => merge(l, [m])));
  const react = useReact(apply, sending.setError);

  // ---- Loading ----
  useEffect(() => {
    let gone = false;
    setMessages([]);
    setLoading(true);
    setLoadError(null);
    setEditing(null);
    setReply(takeReply(id));
    lastRead.current = 0;
    atBottom.current = true;
    setCurrent(id);
    void (async () => {
      try {
        let page = await api<MessagesPageDto>(`/conversations/${id}/messages`);
        let all = page.messages;
        // A link to an older message: go back until it is here.
        for (let i = 0; wanted && i < 20 && page.hasMore && !all.some((m) => m.id === wanted); i++) {
          page = await api<MessagesPageDto>(`/conversations/${id}/messages?before=${all[0]!.seq}`);
          all = merge(all, page.messages);
        }
        if (gone) return;
        setMessages(all);
        setHasMore(page.hasMore);
        if (wanted && all.some((m) => m.id === wanted)) {
          atBottom.current = false;
          setFlash(wanted);
        }
      } catch (e) {
        if (!gone) setLoadError(e instanceof Error ? e.message : "Could not load messages");
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => {
      gone = true;
      setCurrent(null);
    };
  }, [id, wanted, setCurrent, setFlash]);

  const newer = useCallback(async () => {
    try {
      const page = await api<MessagesPageDto>(`/conversations/${id}/messages?after=${now.current.last}`);
      if (page.messages.length) setMessages((l) => merge(l, page.messages));
    } catch {
      /* the next event or reconnect catches up */
    }
  }, [id]);
  useEffect(() => {
    if (epoch <= 1) return;
    void newer();
    void conv.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  const older = async () => {
    const el = box.current;
    const from = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const page = await api<MessagesPageDto>(`/conversations/${id}/messages?before=${now.current.first}`);
      setMessages((l) => merge(l, page.messages));
      setHasMore(page.hasMore);
      requestAnimationFrame(() => el && (el.scrollTop = el.scrollHeight - from));
    } catch (e) {
      sending.setError(e instanceof Error ? e.message : "Could not load older messages");
    }
  };

  const ticks = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (ticks.current && clearTimeout(ticks.current)), []);
  useRealtimeEvent((e) => {
    if (!("conversationId" in e) || e.conversationId !== id) return;
    if (e.type === "message" && !e.threadId) void newer();
    if (e.type === "message.changed") {
      void api<MessageDto>(`/messages/${e.messageId}`).then(apply).catch(() => {});
      void pins.reload();
    }
    if (e.type === "conversation" || e.type.startsWith("call.")) void conv.reload();
    if ((e.type === "read" || e.type === "delivered") && e.personId !== myId) {
      // Whose message is now read or delivered is worked out on the server.
      if (ticks.current) clearTimeout(ticks.current);
      ticks.current = setTimeout(() => void api<MessagesPageDto>(`/conversations/${id}/messages`).then((p) => setMessages((l) => merge(l, p.messages))).catch(() => {}), 400);
    }
    if (e.type === "typing") setTyping((t) => new Map(t).set(e.personId, { name: e.name, until: Date.now() + 4500 }));
    if (e.type === "message" && e.senderId)
      setTyping((t) => {
        if (!t.has(e.senderId!)) return t;
        const n = new Map(t);
        n.delete(e.senderId!);
        return n;
      });
  });
  useEffect(() => {
    if (!typing.size) return;
    const t = setInterval(() => setTyping((m) => new Map([...m].filter(([, v]) => v.until > Date.now()))), 1000);
    return () => clearInterval(t);
  }, [typing.size]);

  // ---- Staying at the end, and marking what has been seen ----
  const settle = useCallback(() => {
    if (box.current && atBottom.current) box.current.scrollTop = box.current.scrollHeight;
  }, []);
  useLayoutEffect(settle, [settle, messages, sending.waiting, typing.size, c]);
  // Cards and pictures arrive after the message they are in.
  const shown = !!c;
  useEffect(() => {
    if (!box.current) return;
    const o = new MutationObserver(settle);
    o.observe(box.current, { childList: true, subtree: true });
    return () => o.disconnect();
  }, [settle, shown, id]);
  useEffect(() => {
    if (!last || last.seq <= lastRead.current) return;
    const mark = () => {
      if (document.visibilityState !== "visible" || !atBottom.current || last.seq <= lastRead.current) return;
      lastRead.current = last.seq;
      void api(`/conversations/${id}/read`, { method: "POST", body: { seq: last.seq } }).catch(() => {});
    };
    mark();
    const el = box.current;
    el?.addEventListener("scroll", mark, { passive: true });
    document.addEventListener("visibilitychange", mark);
    return () => {
      el?.removeEventListener("scroll", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [last, id]);

  if (conv.error && !c)
    return (
      <div className="sp-view">
        <div className="sp-top">
          <IconBtn n="back" s={24} label="Back" href="/messages" />
        </div>
        <Empty n="lock" title={conv.error.status === 404 ? "This chat is not available" : "Could not open this chat"} action={<Btn half href="/messages">Back to Spaces</Btn>}>
          {conv.error.status === 404 ? "You may have left it, or it was removed." : conv.error.message}
        </Empty>
      </div>
    );

  const member = !!c?.members.some((p) => p.personId === myId);
  const many = !!c && c.kind !== "direct";
  const channels = !!c?.spaceId && list.some((x) => x.parentId === c.spaceId);
  const writing = [...typing.values()].map((t) => t.name.split(" ")[0]);
  const sub = !c
    ? ""
    : writing.length
      ? `${writing.join(", ")} ${writing.length > 1 ? "are" : "is"} typing…`
      : c.kind === "topic"
        ? `${list.find((x) => x.id === c.parentId)?.title ? `#${list.find((x) => x.id === c.parentId)!.title} · ` : ""}${c.spaceName}`
        : c.kind === "channel"
          ? `#${c.title} · ${members(c.memberCount)}`
          : c.kind === "direct"
            ? c.readOnly && !c.blocked
              ? "No longer in your organization"
              : [seen, c.members.find((p) => p.personId === c.otherPersonId)?.department ?? "Member"].filter(Boolean).join(" · ")
            : c.kind === "group"
              ? `${c.memberCount} people`
              : `${channels ? "#general" : kindLine(c)} · ${members(c.memberCount)}${c.archived ? " · Archived" : ""}`;
  const info = () => {
    if (!c) return;
    if (c.kind === "direct") c.otherPersonId && open(() => <PersonPanel id={c.otherPersonId!} />);
    else if (c.kind === "group") open(() => <GroupPanel c={c} />);
    else if (channels) router.push(`/messages/spaces/${c.spaceId}`);
    else open(() => <SpacePanel id={c.spaceId!} />);
  };
  const callable = !!features?.calls && !!c?.canStartCall && member && !c.gate?.includes("no longer");
  const inThis = calls.active?.conversationId === id;
  const lastPin = pins.data?.[0];

  return (
    <div className="sp-view" key={id}>
      <div className="sp-pad" />
      <div className="sp-ch">
        <IconBtn n="back" s={24} label="Back" href="/messages" />
        <button type="button" className="who" onClick={info} disabled={!c}>
          {c && <HeadAv c={c} />}
          <div>
            <b>{c ? (c.kind === "topic" ? c.title : nameOf(c)) : " "}</b>
            <small style={writing.length ? { color: "var(--ac)", fontWeight: 600 } : undefined}>{sub}</small>
          </div>
        </button>
        {callable && !c!.activeCall && (
          <>
            <IconBtn n="video" label="Video call" onClick={() => calls.request(id, "video", nameOf(c!), c!.kind === "direct")} />
            <IconBtn n="phone" label="Voice call" onClick={() => calls.request(id, "audio", nameOf(c!), c!.kind === "direct")} />
          </>
        )}
      </div>
      {!online && (
        <div className="sp-banner" style={{ margin: "8px 14px 0" }} role="status">
          <Ic n="wifi" />
          <span>
            <b>Offline.</b> Messages will wait to send.
          </span>
        </div>
      )}
      {c?.activeCall && !inThis && member && features?.calls && (
        <div className="sp-live">
          <i />
          <span>
            {c.activeCall.media === "video" ? "Video" : "Voice"} call · {c.activeCall.participantCount} in call
          </span>
          <button type="button" onClick={() => void calls.join(c.activeCall!.id, nameOf(c))}>Join</button>
        </div>
      )}
      {lastPin && (
        <button type="button" className="sp-hud" style={{ width: "calc(100% - 28px)", textAlign: "left" }} onClick={() => open(() => <PinsPanel id={id} canPin={!!c?.canPin} />)}>
          <Ic n="pin" s={18} />
          <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{lastPin.body || lastPin.file?.name || "Pinned message"}</span>
          <small style={{ color: "var(--t2)", fontWeight: 700 }}>{pins.data!.length}</small>
        </button>
      )}
      <div className="sp-msgs" ref={box} onLoadCapture={settle} onScroll={(e) => (atBottom.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 140)}>
        {c && !member ? (
          <Empty n="lock" title="You manage this space but are not in it">
            Messages are only for its members. Add yourself from its details to take part.
          </Empty>
        ) : loading || !c ? (
          <Skel n={3} />
        ) : loadError ? (
          <Empty n="wifi" title="Could not load messages" action={<Btn half onClick={() => router.refresh()}>Try again</Btn>}>{loadError}</Empty>
        ) : (
          <>
            {hasMore && (
              <button type="button" className="sp-chip" style={{ alignSelf: "center" }} onClick={() => void older()}>
                Load earlier messages
              </button>
            )}
            {!messages.length && !sending.waiting.length && (
              <Empty n="thread" title="No messages yet">
                {c.gate ? "Nothing has been said here." : "Say hello to start the conversation."}
              </Empty>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const day = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
              const mine = m.senderId === myId;
              const same = !day && prev?.senderId === m.senderId && prev.kind !== "system" && prev.kind !== "call" && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
              const live = m.call && c.activeCall?.id === m.call.id;
              return (
                <Fragment key={m.id}>
                  {day && <div className="sp-date">{dayLabel(m.createdAt)}</div>}
                  {m.kind === "system" ? (
                    <div className="sp-sys">{m.body}</div>
                  ) : m.kind === "call" && m.call ? (
                    <CallRow m={m} mine={mine} live={!!live} onTap={live && features?.calls ? () => void calls.join(m.call!.id, nameOf(c)) : callable && !c.activeCall ? () => calls.request(id, m.call!.media, nameOf(c), c.kind === "direct") : undefined} />
                  ) : (
                    <Bubble
                      m={m}
                      mine={mine}
                      named={many && !same}
                      flash={flash === m.id}
                      threadHref={`/messages/${id}/thread/${m.id}`}
                      onReact={c.reactions ? (e) => void react(m, e) : undefined}
                      onOpen={() =>
                        open(() => (
                          <MessageSheet
                            m={m}
                            c={c}
                            mine={mine}
                            onApply={(x) => {
                              apply(x);
                              void pins.reload();
                            }}
                            onReact={(e) => void react(m, e)}
                            onReply={() => {
                              setEditing(null);
                              setReply({ id: m.id, name: mine ? "You" : (m.senderName ?? "Member"), text: m.body || m.file?.name || "Attachment" });
                            }}
                            onEdit={() => {
                              setReply(null);
                              setEditing(m);
                            }}
                            onQuick={(t) => sending.text(t, { id: m.id, name: m.senderName ?? "Member", text: m.body ?? "" })}
                          />
                        ))
                      }
                    />
                  )}
                </Fragment>
              );
            })}
            {sending.waiting.map((w) => (
              <WaitingRow key={w.key} w={w} onRetry={() => sending.retry(w)} onDrop={() => sending.drop(w.key)} />
            ))}
          </>
        )}
      </div>
      <Err onClose={() => sending.setError(null)}>{sending.error}</Err>
      {c &&
        (c.gate ? (
          <GateNote text={c.gate} />
        ) : (
          <Composer
            key={id}
            conv={c}
            placeholder={c.kind === "general" ? "Message the organization" : "Message"}
            editing={editing}
            reply={reply}
            onCancel={() => {
              setEditing(null);
              setReply(null);
            }}
            onTyping={() => send({ type: "typing", conversationId: id })}
            onFiles={(f, s) => {
              atBottom.current = true;
              void sending.files(f, s);
            }}
            onSend={async (body) => {
              if (editing) {
                try {
                  apply(await api<MessageDto>(`/messages/${editing.id}`, { method: "PATCH", body: { body } }));
                  setEditing(null);
                } catch (e) {
                  sending.setError(e instanceof Error ? e.message : "Could not save");
                }
                return;
              }
              atBottom.current = true;
              sending.text(body, reply);
              setReply(null);
              void reloadList();
            }}
          />
        ))}
    </div>
  );
}

function PinsPanel({ id, canPin }: { id: string; canPin: boolean }) {
  const pins = useApi<MessageDto[]>(`/conversations/${id}/pins`);
  return (
    <Panel title="Pinned messages">
      <div style={{ padding: "8px 0" }}>
        {!pins.data ? (
          <Skel n={2} />
        ) : !pins.data.length ? (
          <Empty n="pin" title="Nothing pinned">Open a message and tap Pin to keep it at the top.</Empty>
        ) : (
          <div className="sp-grp">
            {pins.data.map((m) => (
              <Row
                key={m.id}
                top
                lead={<Av id={m.senderId} name={m.senderName ?? "Member"} />}
                title={m.senderName ?? "Member"}
                sub={m.body || m.file?.name || "Attachment"}
                end={canPin && <IconBtn n="x" s={20} label="Unpin" onClick={() => void api(`/messages/${m.id}/pin`, { method: "POST" }).then(() => pins.reload())} />}
              />
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

export function Thread({ id, mid }: { id: string; mid: string }) {
  const { me } = useSession();
  const myId = me?.person.id ?? "";
  const { open } = useLayers();
  const { epoch } = useRealtime();
  const conv = useApi<ConversationDetailDto>(`/conversations/${id}`);
  const t = useApi<{ message: MessageDto; replies: MessageDto[] }>(`/messages/${mid}/thread`);
  const box = useRef<HTMLDivElement>(null);
  const c = conv.data;
  const [reply, setReply] = useState<Reply | null>(null);
  const [editing, setEditing] = useState<MessageDto | null>(null);
  const apply = useCallback((m: MessageDto) => t.setData((d) => (d ? (m.id === d.message.id ? { ...d, message: m } : { ...d, replies: merge(d.replies, [m]) }) : d)), [t.setData]);
  const sending = useSending(id, c, mid, (m) => apply(m));
  const react = useReact(apply, sending.setError);
  useRealtimeEvent((e) => {
    if ("conversationId" in e && e.conversationId === id && ((e.type === "message" && e.threadId === mid) || e.type === "message.changed")) void t.reload();
  });
  useEffect(() => {
    if (epoch > 1) void t.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);
  const count = t.data?.replies.length ?? 0;
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [count, sending.waiting.length]);
  const where = c ? (c.spaceName ? `${c.kind === "channel" || c.kind === "topic" ? `${c.kind === "channel" ? "#" : ""}${c.title} · ` : ""}${c.spaceName}` : c.title) : "";
  const show = (m: MessageDto) => (
    <Bubble
      key={m.id}
      m={m}
      mine={m.senderId === myId}
      named
      inThread
      onReact={c?.reactions ? (e) => void react(m, e) : undefined}
      onOpen={() =>
        c &&
        open(() => (
          <MessageSheet
            m={m}
            c={c}
            mine={m.senderId === myId}
            inThread
            onApply={apply}
            onReact={(e) => void react(m, e)}
            onReply={() => setReply({ id: m.id, name: m.senderId === myId ? "You" : (m.senderName ?? "Member"), text: m.body || m.file?.name || "Attachment" })}
            onEdit={() => setEditing(m)}
            onQuick={(x) => sending.text(x)}
          />
        ))
      }
    />
  );
  return (
    <div className="sp-view" key={mid}>
      <div className="sp-pad" />
      <div className="sp-ch">
        <IconBtn n="back" s={24} label="Back" href={`/messages/${id}?m=${mid}`} />
        <div className="who">
          <div>
            <b>Thread</b>
            <small>{where}</small>
          </div>
        </div>
      </div>
      <div className="sp-msgs" ref={box}>
        {t.error && !t.data ? (
          <Empty n="thread" title="Thread not found">This message may have been deleted.</Empty>
        ) : !t.data ? (
          <Skel n={3} />
        ) : (
          <>
            {show(t.data.message)}
            <div className="sp-date">{count ? `${count} ${count > 1 ? "replies" : "reply"}` : "No replies yet"}</div>
            {t.data.replies.map(show)}
            {sending.waiting.map((w) => (
              <WaitingRow key={w.key} w={w} onRetry={() => sending.retry(w)} onDrop={() => sending.drop(w.key)} />
            ))}
          </>
        )}
      </div>
      <Err onClose={() => sending.setError(null)}>{sending.error}</Err>
      {c &&
        t.data &&
        (c.threadGate ? (
          <GateNote text={c.threadGate} />
        ) : (
          <Composer
            conv={c}
            threadId={mid}
            placeholder="Reply in thread"
            editing={editing}
            reply={reply}
            onCancel={() => {
              setReply(null);
              setEditing(null);
            }}
            onFiles={(f, s) => void sending.files(f, s)}
            onSend={async (body) => {
              if (editing) {
                try {
                  apply(await api<MessageDto>(`/messages/${editing.id}`, { method: "PATCH", body: { body } }));
                  setEditing(null);
                } catch (e) {
                  sending.setError(e instanceof Error ? e.message : "Could not save");
                }
                return;
              }
              sending.text(body, reply);
              setReply(null);
            }}
          />
        ))}
    </div>
  );
}
