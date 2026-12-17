"use client";
// One message as the design draws it: words, a quote, a picture, a file, a
// voice note or a card, with reactions, ticks and the thread under it.
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageDto, QuestionDto, SpaceMeetingDto } from "@daveup/shared";
import { useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { duration, fileSize, isImage, Linkify, shortWhen, time } from "../chat/kit";
import { Btn, Ic, Sheet, useLayers, type IcName } from "./kit";
import { AnswerSheet, AnswersPanel } from "./Questions";
import { MeetingSheet, agendaRows } from "./Meetings";

const WAVE = [10, 18, 12, 24, 16, 28, 20, 12, 22, 14, 26, 18, 10, 20, 14];
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;

/** Words with web links, and the people named in them picked out. */
function Words({ m, mine }: { m: Pick<MessageDto, "body" | "mentions">; mine: boolean }) {
  let parts: (string | { name: string })[] = [m.body ?? ""];
  for (const p of m.mentions) {
    const tag = `@${p.name}`;
    parts = parts.flatMap((x) => (typeof x === "string" ? x.split(tag).flatMap((t, i) => (i ? [{ name: tag }, t] : [t])) : [x]));
  }
  return (
    <div className="words">
      {parts.map((p, i) => (typeof p === "string" ? <Linkify key={i} text={p} /> : <b key={i} style={mine ? { color: "#fff", textDecoration: "underline" } : { color: "var(--ac)" }}>{p.name}</b>))}
    </div>
  );
}

function Voice({ url, seconds }: { url: string; seconds: number }) {
  const el = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [bad, setBad] = useState(false);
  const part = at === null ? 1 : at / Math.max(seconds, 1);
  return (
    <div className="sp-wave">
      <button
        type="button"
        className="pp"
        aria-label={playing ? "Pause voice note" : `Play voice note, ${clock(seconds)}`}
        onClick={(e) => {
          e.stopPropagation();
          const a = el.current!;
          if (playing) a.pause();
          else void a.play().catch(() => setBad(true));
        }}
      >
        {playing ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="4" width="4" height="16" rx="1.5" /><rect x="14" y="4" width="4" height="16" rx="1.5" /></svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15a1 1 0 0 0 1.5.87l12-7.5a1 1 0 0 0 0-1.74l-12-7.5A1 1 0 0 0 7 4.5z" /></svg>
        )}
      </button>
      {WAVE.map((h, i) => (
        <i key={i} style={{ height: h, opacity: i / WAVE.length < part ? 0.85 : 0.3 }} />
      ))}
      <small style={{ fontSize: 12, opacity: 0.8, marginLeft: 4, fontVariantNumeric: "tabular-nums" }}>{bad ? "Cannot play" : clock(playing || at ? (at ?? 0) : seconds)}</small>
      <audio
        ref={el}
        src={`${url}?inline=1`}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onEnded={() => setAt(null)}
        onError={() => setBad(true)}
      />
    </div>
  );
}

function Attached({ m }: { m: MessageDto }) {
  const [bad, setBad] = useState(false);
  if (m.file && m.voiceSeconds) return <Voice url={m.file.url} seconds={m.voiceSeconds} />;
  if (m.file && isImage(m.file.mime) && !bad)
    return (
      <a href={`${m.file.url}?inline=1`} target="_blank" rel="noopener" className="sp-img ph" onClick={(e) => e.stopPropagation()} style={{ display: "block" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- private, behind the session cookie */}
        <img src={`${m.file.url}?inline=1`} alt={m.file.name} loading="lazy" onError={() => setBad(true)} />
      </a>
    );
  if (m.file)
    return (
      <a href={m.file.url} className="sp-file" onClick={(e) => e.stopPropagation()} style={{ textDecoration: "none" }}>
        <span className="fi">
          <Ic n={m.file.mime.startsWith("audio/") ? "vol" : "file"} />
        </span>
        <span>
          <b>{m.file.name}</b>
          <small>{fileSize(m.file.size)}</small>
        </span>
      </a>
    );
  return null;
}

function Shared({ card }: { card: Extract<MessageDto["card"], { type: "entry" | "resource" }> }) {
  const { open } = useLayers();
  const body = (
    <>
      <span className="fi">
        <Ic n={card.type === "resource" ? "bookm" : "edit"} />
      </span>
      <span>
        <b>{card.title}</b>
        <small>
          {card.type === "resource" ? "Resource" : "Journal"} · {card.sub}
        </small>
      </span>
    </>
  );
  if (card.type === "resource")
    return (
      <Link href={card.href} className="sp-file" onClick={(e) => e.stopPropagation()} style={{ textDecoration: "none" }}>
        {body}
      </Link>
    );
  return (
    <button
      type="button"
      className="sp-file"
      onClick={(e) => {
        e.stopPropagation();
        open(() => (
          <Sheet title={card.title}>
            <p style={{ margin: "0 4px 8px", fontSize: 13, color: "var(--t2)" }}>A copy shared from a Journal · {card.sub}</p>
            <p style={{ margin: "0 4px", fontSize: 16, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{card.body || card.title}</p>
          </Sheet>
        ));
      }}
    >
      {body}
    </button>
  );
}

export function Ticks({ status }: { status: MessageDto["status"] }) {
  if (!status) return null;
  const label = { sent: "Sent", delivered: "Delivered", read: "Read" }[status];
  return (
    <span className={`tk ${status}`} role="img" aria-label={label}>
      <Ic n={status === "sent" ? "check" : "check2"} s={14} />
    </span>
  );
}

const Top = ({ n, children }: { n: IcName; children: ReactNode }) => (
  <span className="sp-pin">
    <Ic n={n} s={12} />
    {children}
  </span>
);

export function Bubble({ m, mine, named, inThread, flash, onOpen, onReact, threadHref }: { m: MessageDto; mine: boolean; named: boolean; inThread?: boolean; flash?: boolean; onOpen?: () => void; onReact?: (emoji: string) => void; threadHref?: string }) {
  const special = m.card?.type === "question" || m.card?.type === "agenda";
  return (
    <div id={`m-${m.id}`} className={`sp-m${mine ? " me" : ""}${flash ? " sp-flash" : ""}`}>
      {named && !mine && <span className="nm">{m.senderName ?? "Member"}</span>}
      {m.pinned && !inThread && !m.deleted && <Top n="pin">Pinned</Top>}
      {m.forwarded && !m.deleted && <Top n="fwd">Forwarded</Top>}
      {m.via && !m.deleted && <Top n="users">Sent to members of {m.via}</Top>}
      {m.deleted ? (
        <div className="sp-b del" style={{ cursor: "default" }}>This message was deleted</div>
      ) : special ? (
        m.card!.type === "question" ? <QuestionCard id={m.card!.id} /> : <AgendaCard id={(m.card as { id: string }).id} />
      ) : (
        <div
          className="sp-b"
          role="button"
          tabIndex={0}
          aria-label="Message options"
          onClick={() => !window.getSelection()?.toString() && onOpen?.()}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onOpen?.();
            }
          }}
        >
          {m.reply && (
            <div className="sp-qt">
              <b>
                {m.reply.name}
                {m.reply.source && ` · ${m.reply.source}`}
              </b>
              <span>{m.reply.text}</span>
            </div>
          )}
          <Attached m={m} />
          {m.card && !special && <Shared card={m.card as Extract<MessageDto["card"], { type: "entry" | "resource" }>} />}
          {m.body && !m.card && <Words m={m} mine={mine} />}
          <span className="ts">
            {m.editedAt && "edited · "}
            {time(m.createdAt)}
            {mine && <Ticks status={m.status} />}
          </span>
        </div>
      )}
      {m.reactions.length > 0 && !m.deleted && (
        <div className="sp-rx">
          {m.reactions.map((r) => (
            <button key={r.emoji} type="button" className={r.mine ? "on" : ""} disabled={!onReact} onClick={() => onReact?.(r.emoji)} aria-label={`${r.emoji} ${r.count}${r.mine ? ", you reacted" : ""}`}>
              {r.emoji}
              <small>{r.count}</small>
            </button>
          ))}
        </div>
      )}
      {m.thread && !inThread && threadHref && (
        <Link href={threadHref} className="sp-thc">
          <Ic n="thread" s={16} />
          {m.thread.count} {m.thread.count > 1 ? "replies" : "reply"} · last {shortWhen(m.thread.lastAt)}
        </Link>
      )}
    </div>
  );
}

export function CallRow({ m, mine, live, onTap }: { m: MessageDto; mine: boolean; live: boolean; onTap?: () => void }) {
  const c = m.call!;
  const video = c.media === "video";
  return (
    <button type="button" className={`sp-call ${mine ? "me" : "them"}`} onClick={onTap} disabled={!onTap}>
      <span className="ci">
        <Ic n={video ? "video" : "phone"} />
      </span>
      <span style={{ textAlign: "left" }}>
        <b>{video ? "Video call" : "Voice call"}</b>
        <small>
          {mine ? "You" : (m.senderName ?? "Member").split(" ")[0]} · {live ? "Happening now. Tap to join" : c.ended && !c.answered ? "Missed" : c.durationSeconds ? duration(c.durationSeconds) : "Ended"} · {time(m.createdAt)}
        </small>
      </span>
    </button>
  );
}

// ---- Cards that stay live ----

function QuestionCard({ id }: { id: string }) {
  const q = useApi<QuestionDto>(`/questions/${id}`);
  const { open } = useLayers();
  useRealtimeEvent((e) => e.type === "message.changed" && void q.reload());
  const d = q.data;
  if (!d) return <div className="sp-card2"><span className="eb"><Ic n="heart" s={14} />Check-in</span><small>{q.error ? "This check-in is no longer here." : "Loading…"}</small></div>;
  const answer = (pick?: number) => open(() => <AnswerSheet q={d} pick={pick} onSaved={q.setData} />);
  return (
    <div className="sp-card2">
      <span className="eb">
        <Ic n="heart" s={14} />
        Check-in
      </span>
      <b className="q">{d.question}</b>
      {d.canManage ? (
        <>
          <div className="bar">
            <i style={{ width: `${Math.round(((d.answered ?? 0) / Math.max(d.asked, 1)) * 100)}%` }} />
          </div>
          <small>
            {d.answered} of {d.asked} answered{d.flagged ? ` · ${d.flagged} need follow-up` : ""}
            {d.closed && " · Closed"}
          </small>
          <Btn style={{ marginTop: 10 }} onClick={() => open(() => <AnswersPanel id={id} onChange={() => void q.reload()} />)}>View answers</Btn>
        </>
      ) : d.mine ? (
        <>
          <small>
            You answered <b style={{ display: "inline" }}>{d.options[d.mine.choice]?.text}</b>. Only leaders see this.
          </small>
          {!d.closed && <Btn alt style={{ marginTop: 10 }} onClick={() => answer()}>Change answer</Btn>}
        </>
      ) : (
        <>
          <div className="opts">
            {d.options.map((o, i) => (
              <button key={i} type="button" disabled={d.closed} onClick={() => answer(i)}>
                {o.text}
              </button>
            ))}
          </div>
          <small>{d.closed ? "This check-in is closed." : "Only leaders see your answer."}</small>
        </>
      )}
    </div>
  );
}

function AgendaCard({ id }: { id: string }) {
  const r = useApi<SpaceMeetingDto>(`/space-meetings/${id}`);
  const { open } = useLayers();
  const d = r.data;
  return (
    <div className="sp-card2">
      <span className="eb">
        <Ic n="agenda" s={14} />
        Agenda
      </span>
      {!d ? (
        <small>{r.error ? "This meeting is no longer here." : "Loading…"}</small>
      ) : (
        <>
          <b className="q">{d.title}</b>
          <small>
            {d.cancelled ? "Cancelled" : `${shortDay(d.startsAt)} · ${time(d.startsAt)} · ${d.minutes} min`}
          </small>
          <div className="ag">
            {agendaRows(d.agenda).map((a, i) => (
              <div key={i}>
                <span>{a.at}</span>
                <b>{a.title}</b>
                <small>{a.minutes} min</small>
              </div>
            ))}
          </div>
          <Btn alt style={{ marginTop: 10 }} onClick={() => open(() => <MeetingSheet id={id} />)}>Open meeting</Btn>
        </>
      )}
    </div>
  );
}
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** Scroll to a message and mark it for a moment. */
export function useFlash() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    document.getElementById(`m-${id}`)?.scrollIntoView({ block: "center" });
    const t = setTimeout(() => setId(null), 1800);
    return () => clearTimeout(t);
  }, [id]);
  return [id, setId] as const;
}
