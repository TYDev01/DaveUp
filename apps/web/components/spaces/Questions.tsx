"use client";
// Check-ins: a leader asks, each person answers privately, and answers that
// need someone come first.
import { useState } from "react";
import { QUESTION_TEMPLATES, mergeForAll, type QuestionDto, type QuestionResultsDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { shortWhen } from "../chat/kit";
import { Av, Btn, Choice, DoneNote, Empty, Err, Grp, IconBtn, Lbl, Panel, Pick, Picks, Row, Sec, Set, Sheet, Skel, Tile, View, useClose, useLayers } from "./kit";
import { useDirect } from "./live";
import { PersonPanel } from "./People";

const there = (q: string) => mergeForAll(q).replace(/\beveryone\b/g, "there");

export function AnswerSheet({ q, pick, onSaved }: { q: QuestionDto; pick?: number; onSaved: (q: QuestionDto) => void }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const [choice, setChoice] = useState(pick ?? q.mine?.choice ?? -1);
  const [note, setNote] = useState(q.mine?.note ?? "");
  return (
    <Sheet title="Your answer">
      <p style={{ margin: "0 4px 12px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45 }}>Only the leaders of {q.spaceName} see this.</p>
      <Set>
        {q.options.map((o, i) => (
          <Choice key={i} title={o.text} on={choice === i} onPick={() => setChoice(i)} />
        ))}
      </Set>
      <Lbl htmlFor="an-n">Add a note (optional)</Lbl>
      <textarea id="an-n" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} style={{ borderRadius: 16 }} />
      <Err>{error}</Err>
      <Btn
        style={{ marginTop: 14 }}
        disabled={busy || choice < 0}
        onClick={() =>
          void run(async () => {
            onSaved(await api<QuestionDto>(`/questions/${q.id}/answer`, { method: "PUT", body: { choice, note } }));
            close();
          })
        }
      >
        {busy ? "Sending…" : "Send privately"}
      </Btn>
    </Sheet>
  );
}

export function AnswersPanel({ id, onChange }: { id: string; onChange?: () => void }) {
  const r = useApi<QuestionResultsDto>(`/questions/${id}/results`);
  const { open, closeAll } = useLayers();
  const direct = useDirect();
  const { busy, error, run } = useAction();
  const [told, setTold] = useState<number | null>(null);
  useRealtimeEvent((e) => e.type === "message.changed" && void r.reload());
  const d = r.data;
  const flagged = d?.answers.filter((a) => d.options[a.choice]?.flag) ?? [];
  const fine = d?.answers.filter((a) => !d.options[a.choice]?.flag) ?? [];
  const pct = d ? Math.round((d.answers.length / Math.max(d.answers.length + d.waiting.length, 1)) * 100) : 0;
  const profile = (p: string) => () => open(() => <PersonPanel id={p} />);
  return (
    <Panel title="Answers">
      <Err>{error ?? r.error?.message}</Err>
      {!d ? (
        !r.error && <Skel />
      ) : (
        <>
          <div style={{ padding: "6px 16px 0" }}>
            <b style={{ fontSize: 17 }}>{there(d.question)}</b>
            <div className="bar" style={{ marginTop: 10, height: 6, borderRadius: 3, background: "var(--s2)", overflow: "hidden" }}>
              <i style={{ display: "block", height: "100%", width: `${pct}%`, background: "var(--br)" }} />
            </div>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--t2)" }}>
              {d.answers.length} of {d.answers.length + d.waiting.length} answered{d.closed && " · Closed"}
            </p>
          </div>
          {flagged.length > 0 && (
            <>
              <Sec>Needs follow-up · {flagged.length}</Sec>
              <Grp>
                {flagged.map((a) => (
                  <div key={a.personId} style={{ display: "flex", alignItems: "center" }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <Row
                        top
                        lead={<Av id={a.personId} name={a.fullName} s={40} />}
                        title={a.fullName}
                        sub={
                          <>
                            <b>{d.options[a.choice]?.text}</b>
                            {a.note && ` · ${a.note}`} · {shortWhen(a.at)}
                          </>
                        }
                        onClick={profile(a.personId)}
                      />
                    </span>
                    <IconBtn
                      n="thread"
                      s={20}
                      label={`Message ${a.fullName}`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await direct(a.personId);
                          closeAll();
                        })
                      }
                    />
                  </div>
                ))}
              </Grp>
            </>
          )}
          {fine.length > 0 && (
            <>
              <Sec>Answered · {fine.length}</Sec>
              <Grp>
                {fine.map((a) => (
                  <Row key={a.personId} top lead={<Av id={a.personId} name={a.fullName} s={40} />} title={a.fullName} sub={`${d.options[a.choice]?.text}${a.note ? ` · ${a.note}` : ""} · ${shortWhen(a.at)}`} onClick={profile(a.personId)} />
                ))}
              </Grp>
            </>
          )}
          {d.waiting.length > 0 && (
            <>
              <Sec>Not answered · {d.waiting.length}</Sec>
              <Grp>
                {d.waiting.map((a) => (
                  <Row key={a.personId} lead={<Av id={a.personId} name={a.fullName} s={40} />} title={a.fullName} sub="No answer yet" onClick={profile(a.personId)} />
                ))}
              </Grp>
            </>
          )}
          {!d.closed && (
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              {d.waiting.length > 0 &&
                (told !== null ? (
                  <Btn alt disabled>Reminder sent to {told} {told === 1 ? "person" : "people"}</Btn>
                ) : (
                  <Btn disabled={busy} onClick={() => void run(async () => setTold((await api<{ told: number }>(`/questions/${id}/nudge`, { method: "POST" })).told))}>
                    Remind {d.waiting.length} {d.waiting.length === 1 ? "person" : "people"}
                  </Btn>
                ))}
              <Btn
                alt
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api(`/questions/${id}/close`, { method: "POST" });
                    await r.reload();
                    onChange?.();
                  })
                }
              >
                Close check-in
              </Btn>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

type Opt = { text: string; flag: boolean };
export function AskPanel({ id, name }: { id: string; name: string }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const [tpl, setTpl] = useState(0);
  const [question, setQ] = useState<string>(QUESTION_TEMPLATES[0].question);
  const [options, setO] = useState<Opt[]>(QUESTION_TEMPLATES[0].options.map((o) => ({ ...o })));
  const [extra, setExtra] = useState("");
  const [sent, setSent] = useState(false);
  const add = () => {
    if (!extra.trim()) return;
    setO((l) => [...l, { text: extra.trim(), flag: false }]);
    setExtra("");
  };
  if (sent)
    return (
      <Panel title="Check in">
        <DoneNote title="Asked" onDone={close}>Your question is in {name}. Answers come to the leaders privately.</DoneNote>
      </Panel>
    );
  return (
    <Panel title="Check in">
      <div style={{ padding: "4px 16px 30px" }}>
        <p style={{ margin: "0 0 12px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45 }}>Ask everyone in {name} how they are. Answers come to the leaders privately. Other members do not see them.</p>
        <p className="sp-lbl" style={{ marginTop: 0 }}>Start from</p>
        <Picks>
          {QUESTION_TEMPLATES.map((t, i) => (
            <Pick
              key={t.name}
              on={tpl === i}
              onClick={() => {
                setTpl(i);
                setQ(t.question);
                setO(t.options.map((o) => ({ ...o })));
              }}
            >
              {t.name}
            </Pick>
          ))}
        </Picks>
        <Lbl htmlFor="ck-q">Question</Lbl>
        <textarea id="ck-q" rows={3} maxLength={160} value={question} onChange={(e) => setQ(e.target.value)} style={{ borderRadius: 16 }} />
        <p className="sp-lbl">Answers · {options.length} of 4</p>
        <Grp style={{ margin: 0 }}>
          {options.map((o, i) => (
            <Row
              key={i}
              lead={null}
              title={o.text}
              sub={o.flag ? "Flagged for follow-up" : undefined}
              end={
                <>
                  <Btn small alt onClick={() => setO((l) => l.map((x, j) => (j === i ? { ...x, flag: !x.flag } : x)))}>{o.flag ? "Unflag" : "Flag"}</Btn>
                  <IconBtn n="x" s={20} label={`Remove ${o.text}`} disabled={options.length < 3} onClick={() => setO((l) => l.filter((_, j) => j !== i))} />
                </>
              }
            />
          ))}
        </Grp>
        {options.length < 4 && (
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <input maxLength={30} placeholder="Add an answer" aria-label="Add an answer" autoComplete="off" style={{ flex: 1 }} value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} />
            <Btn alt small style={{ minHeight: 48 }} onClick={add}>Add</Btn>
          </div>
        )}
        <Err>{error}</Err>
        <Btn
          style={{ marginTop: 18 }}
          disabled={busy || !question.trim()}
          onClick={() =>
            void run(async () => {
              await api(`/conversations/${id}/questions`, { method: "POST", body: { question, options } });
              setSent(true);
            })
          }
        >
          {busy ? "Sending…" : `Ask everyone in ${name}`}
        </Btn>
        <p style={{ margin: "10px 4px 0", color: "var(--t2)", fontSize: 13, textAlign: "center" }}>Flagged answers appear first so you can follow up.</p>
      </div>
    </Panel>
  );
}

export function CheckInsView() {
  const l = useApi<QuestionDto[]>("/questions");
  const { open } = useLayers();
  return (
    <View title="Check-ins">
      {!l.data ? (
        l.error ? <Empty n="wifi" title="Could not load check-ins">{l.error.message}</Empty> : <Skel />
      ) : !l.data.length ? (
        <Empty n="heart" title="No check-ins yet">Leaders can ask a space how everyone is doing. Answers stay private.</Empty>
      ) : (
        <Grp>
          {l.data.map((q) => (
            <Row
              key={q.id}
              lead={<Tile n="heart" s={48} />}
              title={there(q.question)}
              sub={`${q.spaceName} · ${q.canManage ? `${q.answered ?? 0} of ${q.asked} answered` : q.mine ? "You answered" : q.closed ? "Not answered" : "Waiting for you"}${q.closed ? " · Closed" : ""}`}
              unread={!q.canManage && !q.mine && !q.closed}
              onClick={q.canManage ? () => open(() => <AnswersPanel id={q.id} onChange={() => void l.reload()} />) : q.closed ? undefined : () => open(() => <AnswerSheet q={q} onSaved={() => void l.reload()} />)}
            />
          ))}
        </Grp>
      )}
    </View>
  );
}
