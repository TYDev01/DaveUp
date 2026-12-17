"use client";
// What you can do with a message: touch it and this slides up.
import { useState } from "react";
import { QUICK_REACTIONS, REACTIONS, REPORT_REASON_LABEL, type ConversationDetailDto, type MessageDetailsDto, type MessageDto, type PersonRefDto, type ReportReason } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { time } from "../chat/kit";
import { shortDay } from "./Bubble";
import { replyIn } from "./Composer";
import { ConvAv, nameOf, placeOf } from "./faces";
import { isLive } from "./Home";
import { Av, Btn, DoneNote, Empty, Err, Grp, Ic, Li, Row, Sec, Set, Sheet, Skel, useClose, useConfirm, useLayers } from "./kit";
import { useDirect, useSpaces } from "./live";
import { PersonPanel } from "./People";
import { useRouter } from "next/navigation";

/** Short answers that fit what was said. */
function quickReplies(text: string): string[] {
  const t = text.toLowerCase().trim();
  if (/\?$/.test(t)) return ["Yes", "No", "Let me check"];
  if (/meeting|call|join|service|rehears/.test(t)) return ["I will be there", "I cannot make it", "Running late"];
  if (/thank|well done|great|congrat/.test(t)) return ["Amen 🙏", "Glory to God", "You are welcome"];
  return ["Amen 🙏", "Noted", "Thank you"];
}
const words = (m: MessageDto) => m.body || (m.voiceSeconds ? "Voice note" : (m.file?.name ?? "Attachment"));
const DAY_MS = 24 * 3_600_000;

export function MessageSheet({ m, c, mine, inThread, onApply, onReact, onReply, onEdit, onQuick }: { m: MessageDto; c: ConversationDetailDto; mine: boolean; inThread?: boolean; onApply: (m: MessageDto) => void; onReact: (emoji: string) => void; onReply: () => void; onEdit: () => void; onQuick: (text: string) => void }) {
  const close = useClose();
  const { open } = useLayers();
  const confirm = useConfirm();
  const router = useRouter();
  const direct = useDirect();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const space = c.kind !== "direct" && c.kind !== "group";
  const many = c.kind !== "direct";
  const text = m.kind === "text" && !!m.body && !m.card;
  const writable = inThread ? !c.threadGate : !c.gate;
  const first = (m.senderName ?? "Member").split(" ")[0]!;

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  };
  const then = (el: React.ReactNode) => () => {
    close();
    open(() => el);
  };
  const react = (e: string) => {
    onReact(e);
    close();
  };
  return (
    <Sheet title="Message">
      <Err onClose={() => setError(null)}>{error}</Err>
      {!mine && text && writable && (
        <>
          <p className="sp-lbl" style={{ margin: "0 4px 6px" }}>Quick reply</p>
          <div className="sp-qrow">
            {quickReplies(m.body!).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  onQuick(t);
                  close();
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      {c.reactions && !c.archived && !c.blocked && (
        <div className="sp-ep" style={{ padding: "4px 2px 14px" }}>
          {QUICK_REACTIONS.map((e) => (
            <button key={e} type="button" className={m.reactions.some((r) => r.emoji === e && r.mine) ? "on" : ""} aria-label={`React ${e}`} onClick={() => react(e)}>
              {e}
            </button>
          ))}
          <button type="button" aria-label="More reactions" style={{ color: "var(--t2)" }} onClick={then(<ReactSheet onReact={onReact} />)}>
            <Ic n="plus" s={22} />
          </button>
        </div>
      )}
      <Set>
        {writable && (
          <Li
            icon="reply"
            title="Reply"
            onClick={() => {
              close();
              onReply();
            }}
          />
        )}
        {!mine && many && m.senderId && (
          <Li
            icon="lock"
            title="Reply privately"
            sub={`Only ${first} will see it`}
            onClick={() =>
              act(async () => {
                const chat = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: m.senderId } });
                replyIn(chat.id, { id: m.id, name: first, text: words(m), source: nameOf(c) });
                await direct(m.senderId!);
              })
            }
          />
        )}
        {!inThread && c.threads && <Li icon="thread" title="Reply in thread" href={`/messages/${c.id}/thread/${m.id}`} onClick={close} />}
        <Li icon="info" title={mine ? "Delivery details" : "Message info"} sub={m.status ? { read: "Read", delivered: "Delivered", sent: "Sent" }[m.status] : undefined} onClick={then(<DetailsSheet m={m} mine={mine} />)} />
        {!inThread && c.canPin && !c.archived && <Li icon="pin" title={m.pinned ? "Unpin" : "Pin"} onClick={() => act(async () => onApply(await api<MessageDto>(`/messages/${m.id}/pin`, { method: "POST" })))} />}
        <Li icon="mark" title={m.saved ? "Remove from favourites" : "Add to favourites"} onClick={() => act(async () => onApply({ ...m, saved: (await api<{ saved: boolean }>(`/messages/${m.id}/save`, { method: "POST" })).saved }))} />
        {m.card?.type !== "question" && m.card?.type !== "agenda" && <Li icon="fwd" title="Forward" onClick={then(<ForwardSheet m={m} />)} />}
        {text && (
          <Li
            icon="share2"
            title="Share outside the app"
            onClick={() =>
              act(async () => {
                if (navigator.share) await navigator.share({ text: m.body! }).catch(() => {});
                else await navigator.clipboard.writeText(m.body!);
              })
            }
          />
        )}
        {!!m.body && (
          <Li
            icon="copy"
            title={copied ? "Copied" : "Copy text"}
            onClick={() =>
              void navigator.clipboard
                ?.writeText(m.body!)
                .then(() => {
                  setCopied(true);
                  setTimeout(close, 600);
                })
                .catch(() => setError("Could not copy"))
            }
          />
        )}
        {mine && text && writable && Date.now() - Date.parse(m.createdAt) < DAY_MS && (
          <Li
            icon="edit"
            title="Edit"
            onClick={() => {
              close();
              onEdit();
            }}
          />
        )}
        {(mine || (space && c.canManage)) && (
          <Li
            icon="trash"
            danger
            title="Delete"
            onClick={() => {
              close();
              confirm("Delete message?", "This removes the message for everyone in the conversation.", "Delete message", async () => {
                await api(`/messages/${m.id}`, { method: "DELETE" });
                onApply(await api<MessageDto>(`/messages/${m.id}`).catch(() => ({ ...m, deleted: true, body: null, file: null, card: null, reactions: [], pinned: false })));
                router.refresh();
              });
            }}
          />
        )}
        {!mine && m.senderId && <Li icon="flag" danger title="Report" onClick={then(<ReportSheet title="Report message" aboutId={m.senderId} targetType="message" targetId={m.id} />)} />}
      </Set>
    </Sheet>
  );
}

function ReactSheet({ onReact }: { onReact: (e: string) => void }) {
  const close = useClose();
  return (
    <Sheet title="React">
      <div className="sp-grid3" style={{ gridTemplateColumns: "repeat(6,1fr)", padding: "4px 0 8px" }}>
        {REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            aria-label={`React ${e}`}
            style={{ minHeight: 48, fontSize: 26, borderRadius: 12, background: "var(--s2)" }}
            onClick={() => {
              onReact(e);
              close();
            }}
          >
            {e}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function People({ title, icon, people, sub }: { title: string; icon: "read" | "delivered" | "sent"; people: PersonRefDto[]; sub: string }) {
  const { open } = useLayers();
  if (!people.length) return null;
  return (
    <>
      <p className="sp-sec" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span className={`tk ${icon}`}>
          <Ic n={icon === "sent" ? "check" : "check2"} s={14} />
        </span>
        {title} · {people.length}
      </p>
      <Grp>
        {people.slice(0, 8).map((p) => (
          <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} s={40} />} title={p.fullName} sub={sub} onClick={() => open(() => <PersonPanel id={p.personId} />)} />
        ))}
        {people.length > 8 && <p style={{ margin: 0, padding: "10px 16px", color: "var(--t2)", fontSize: 13 }}>and {people.length - 8} more</p>}
      </Grp>
    </>
  );
}

function DetailsSheet({ m, mine }: { m: MessageDto; mine: boolean }) {
  const { open } = useLayers();
  const d = useApi<MessageDetailsDto>(`/messages/${m.id}/details`);
  return (
    <Sheet title={mine ? "Message details" : "Message info"}>
      <div className="sp-minfo">
        <div className={`sp-b${mine ? " me" : ""}`} style={{ maxWidth: "none" }}>
          {words(m)}
          <span className="ts">{time(m.createdAt)}</span>
        </div>
      </div>
      {d.error ? (
        <Err>{d.error.message}</Err>
      ) : !d.data ? (
        <Skel n={2} />
      ) : (
        <>
          {mine ? (
            <>
              {d.data.read === null ? (
                <p style={{ margin: "10px 4px 0", color: "var(--t2)", fontSize: 13, lineHeight: 1.4 }}>You turned read receipts off, so you cannot see who has read this.</p>
              ) : (
                <People title="Read by" icon="read" people={d.data.read} sub="Read" />
              )}
              <People title="Delivered to" icon="delivered" people={d.data.delivered} sub="Delivered" />
              <People title="Not delivered yet" icon="sent" people={d.data.waiting} sub="Waiting" />
            </>
          ) : (
            <Set style={{ marginTop: 12 }}>
              <Li icon="users" title="Sent by" sub={m.senderName} onClick={m.senderId ? () => open(() => <PersonPanel id={m.senderId!} />) : undefined} />
              <Li icon="clock" title="Sent" sub={`${shortDay(m.createdAt)}, ${time(m.createdAt)}`} />
              {m.pinned && <Li icon="pin" title="Pinned" />}
            </Set>
          )}
          {d.data.reactions.length > 0 && (
            <>
              <Sec>Reactions</Sec>
              <Grp>
                {d.data.reactions.map((r) => (
                  <Row key={r.emoji + r.personId} small lead={<Av id={r.personId} name={r.fullName} s={36} />} title={r.fullName} end={<span style={{ fontSize: 22 }}>{r.emoji}</span>} />
                ))}
              </Grp>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

function ForwardSheet({ m }: { m: MessageDto }) {
  const { list } = useSpaces();
  const close = useClose();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = list.filter((c) => isLive(c) && !c.topicsOn);
  return (
    <Sheet title="Forward to">
      <Err>{error}</Err>
      {!rows.length && <Empty n="fwd" title="Nowhere to forward yet">Your spaces and chats will show up here.</Empty>}
      {rows.map((c) => (
        <Row
          key={c.id}
          lead={<ConvAv c={c} />}
          title={nameOf(c)}
          sub={placeOf(c, list)}
          onClick={async () => {
            if (busy) return;
            setBusy(true);
            try {
              await api(`/messages/${m.id}/forward`, { method: "POST", body: { conversationId: c.id } });
              close();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not forward");
              setBusy(false);
            }
          }}
        />
      ))}
    </Sheet>
  );
}

/** Goes to DaveUp Support, and to administrators when asked. The person is not told. */
export function ReportSheet({ title, aboutId, targetType, targetId }: { title: string; aboutId: string; targetType: "message" | "person"; targetId: string }) {
  const close = useClose();
  const [tellAdmins, setTell] = useState(true);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (reason: ReportReason) => {
    if (busy) return;
    setBusy(true);
    try {
      await api("/reports", { method: "POST", body: { reason, aboutId, targetType, targetId, tellAdmins } });
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the report");
      setBusy(false);
    }
  };
  if (sent)
    return (
      <Sheet title="Report sent">
        <DoneNote title="Thanks for telling us" onDone={close}>We will review it. The person is not told it was you.</DoneNote>
      </Sheet>
    );
  return (
    <Sheet title={title}>
      <p style={{ margin: "0 4px 12px", color: "var(--t2)", fontSize: 15, lineHeight: 1.4 }}>Tell us what is wrong. DaveUp Support will review it.</p>
      <Err>{error}</Err>
      <Set>
        {(Object.entries(REPORT_REASON_LABEL) as [ReportReason, string][]).map(([r, label]) => (
          <Li key={r} icon="flag" title={label} disabled={busy} onClick={() => void send(r)} />
        ))}
      </Set>
      <Set style={{ marginTop: 12 }}>
        <Li icon="lock" title="Also tell your administrators" pressed={tellAdmins} onClick={() => setTell(!tellAdmins)} end={<span className={`sp-sw${tellAdmins ? " on" : ""}`} aria-hidden />} />
      </Set>
      <div style={{ marginTop: 14 }}>
        <Btn alt onClick={close}>Cancel</Btn>
      </div>
    </Sheet>
  );
}
