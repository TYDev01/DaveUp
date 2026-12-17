"use client";
// Where you write: grows with the words, names people with @, and turns into
// a microphone when empty. The plus opens everything else you can share.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MESSAGE_MAX_CHARS, type ConversationDetailDto, type MessageDto } from "@daveup/shared";
import { useSession } from "@/lib/session";
import { Av, Ic, IconBtn, useLayers } from "./kit";
import { readDraft, writeDraft } from "./drafts";
import { ShareSheet, VoiceSheet } from "./Attach";

export interface Reply {
  id: string | null;
  name: string;
  text: string;
  /** "Reply privately": where it was said. */
  source?: string;
}
// "Reply privately" opens another conversation: what is being answered waits here for it.
const waiting = new Map<string, Reply>();
export const replyIn = (conversationId: string, r: Reply) => void waiting.set(conversationId, r);
export const takeReply = (conversationId: string) => {
  const r = waiting.get(conversationId) ?? null;
  // Kept for a moment: React mounts twice while developing.
  setTimeout(() => waiting.delete(conversationId), 1000);
  return r;
};

export function Composer({ conv, threadId, placeholder, editing, reply, onSend, onFiles, onCancel, onTyping }: { conv: ConversationDetailDto; threadId?: string; placeholder: string; editing: MessageDto | null; reply: Reply | null; onSend: (body: string) => void | Promise<void>; onFiles: (files: File[], voiceSeconds?: number) => void; onCancel: () => void; onTyping?: () => void }) {
  const { me } = useSession();
  const { open } = useLayers();
  const key = threadId ? `${conv.id}.${threadId}` : conv.id;
  const [text, setText] = useState(() => readDraft(key));
  const [caret, setCaret] = useState(0);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const typed = useRef(0);

  useEffect(() => {
    if (editing) setText(editing.body ?? "");
    else setText(readDraft(key));
    if (editing || reply) area.current?.focus();
  }, [editing, reply, key]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, el.scrollHeight + 2)}px`;
  }, [text]);

  const change = (v: string) => {
    setText(v);
    if (!editing) writeDraft(key, v);
    if (v && Date.now() - typed.current > 2500) {
      typed.current = Date.now();
      onTyping?.();
    }
  };
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    if (!editing) {
      change("");
      void onSend(body);
      return;
    }
    setBusy(true);
    await onSend(body);
    setBusy(false);
  };

  // "@Ad" just before the cursor offers the people here.
  const at = /(^|\s)@([\p{L} .'-]{0,24})$/u.exec(text.slice(0, caret));
  const people = useMemo(() => {
    if (!at) return [];
    const q = at[2]!.toLowerCase();
    return conv.members.filter((p) => p.personId !== me?.person.id && p.fullName.toLowerCase().includes(q)).slice(0, 6);
  }, [at?.[2], conv.members, me?.person.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (name: string) => {
    const start = caret - at![2]!.length;
    change(`${text.slice(0, start)}${name} ${text.slice(caret)}`);
    requestAnimationFrame(() => {
      const p = start + name.length + 1;
      area.current?.focus();
      area.current?.setSelectionRange(p, p);
      setCaret(p);
    });
  };

  return (
    <div
      style={{ position: "relative", flex: "none", ...(drag ? { boxShadow: "inset 0 0 0 2px var(--ac)" } : {}) }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]);
      }}
    >
      {people.length > 0 && (
        <div className="sp-ment" style={{ bottom: "calc(100% + 6px)" }}>
          {people.map((p) => (
            <button key={p.personId} type="button" className="sp-row" style={{ minHeight: 52 }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p.fullName)}>
              <Av id={p.personId} name={p.fullName} s={36} />
              <span className="mid">
                <span className="t1">
                  <span className="n">{p.fullName}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {reply && !editing && (
        <div className="sp-edit">
          <Ic n="reply" s={16} />
          <span>
            {reply.source ? "Replying privately to " : "Replying to "}
            <b>{reply.name}</b>: {reply.text}
          </span>
          <IconBtn n="x" s={20} label="Cancel reply" onClick={onCancel} />
        </div>
      )}
      {editing && (
        <div className="sp-edit">
          <Ic n="edit" s={16} />
          <span>Editing message</span>
          <IconBtn n="x" s={20} label="Cancel edit" onClick={onCancel} />
        </div>
      )}
      <div className="sp-comp">
        <IconBtn n="plus" s={24} label="Share something" disabled={!!editing} onClick={() => open(() => <ShareSheet conv={conv} threadId={threadId} onFiles={onFiles} onLink={() => area.current?.focus()} />)} />
        <textarea
          ref={area}
          rows={1}
          value={text}
          maxLength={MESSAGE_MAX_CHARS}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            change(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.length || editing) return;
            e.preventDefault();
            onFiles(files);
          }}
          onKeyDown={(e) => {
            // On phones the return key adds a line, as people expect there.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
              e.preventDefault();
              void send();
            }
            if (e.key === "Escape" && (editing || reply)) onCancel();
          }}
        />
        {text.trim() || editing ? (
          <button type="button" className="sp-send" aria-label={editing ? "Save" : "Send"} disabled={busy || !text.trim()} onClick={() => void send()}>
            <Ic n={editing ? "check" : "send"} s={22} />
          </button>
        ) : (
          <button type="button" className="sp-send" aria-label="Record voice note" onClick={() => open(() => <VoiceSheet onDone={(f, s) => onFiles([f], s)} />)}>
            <Ic n="mic" s={22} />
          </button>
        )}
      </div>
    </div>
  );
}
