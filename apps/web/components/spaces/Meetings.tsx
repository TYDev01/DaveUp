"use client";
// Meetings of your spaces: the list, scheduling (once or repeating), one
// meeting with your reminders, its agenda
// and who is coming, and check-in with a code.
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { MEETING_REPEATS, REMIND_LABEL, REMIND_MINUTES, REPEAT_LABEL, type AgendaItemDto, type InvitationDto, type MeetingDateDto, type MeetingInvitationsDto, type MeetingRepeat, type RemindMinutes, type SpaceDto, type SpaceMeetingDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { useCalls } from "../call/CallProvider";
import { time } from "../chat/kit";
import { clock, shortDay } from "./Bubble";
import { ConvAv, nameOf } from "./faces";
import { Av, Btn, Empty, Err, Grp, Ic, IconBtn, Lbl, Li, Panel, Row, Sec, Set, Sheet, Skel, Tabs, Toggle, View, useClose, useConfirm, useLayers, members } from "./kit";
import { useDirect, useSpaces } from "./live";
import { replyIn } from "./Composer";
import { PersonPanel } from "./People";

type Meeting = SpaceMeetingDto & { canManage?: boolean };
const dayOf = (iso: string) => {
  const days = Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : shortDay(iso);
};
const length = (min: number) => (min % 60 ? `${min} min` : `${min / 60} hr`);
const whenOf = (m: SpaceMeetingDto) => `${dayOf(m.startsAt)} · ${time(m.startsAt)} · ${length(m.minutes)}`;
/** "Every week, 5 times", or nothing when it happens once. */
const repeatOf = (m: SpaceMeetingDto) => (m.series ? `${REPEAT_LABEL[m.series.repeat]}${m.series.endsAfter ? `, ${m.series.endsAfter} times` : ""}` : "");
const inWords = (repeat: MeetingRepeat, d: Date) => {
  const day = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-GB", o);
  if (repeat === "daily") return "Repeats every day at the same time.";
  if (repeat === "weekly") return `Repeats every ${day({ weekday: "long" })}.`;
  if (repeat === "yearly") return `Repeats every year on ${day({ day: "numeric", month: "long" })}.`;
  return `Repeats on day ${d.getDate()} of each month${d.getDate() > 28 ? ", or the last day of a shorter month" : ""}.`;
};
/** Each item with the minute it starts on. */
export const agendaRows = (a: AgendaItemDto[]) => {
  let t = 0;
  return a.map((x) => {
    const row = { ...x, at: clock(t) };
    t += x.minutes;
    return row;
  });
};
const planned = (a: { minutes: number }[]) => a.reduce((n, x) => n + x.minutes, 0);

export function MeetingRow({ m }: { m: SpaceMeetingDto }) {
  const { open } = useLayers();
  return (
    <Row
      lead={<span className="sp-av sq s1" style={{ width: 48, height: 48, color: "var(--ac)" }}><Ic n={m.past ? "clock" : "video"} s={22} /></span>}
      title={m.title}
      sub={`${whenOf(m)} · ${m.spaceName}`}
      sub2={
        m.series && !m.past ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Ic n="repeat" s={13} /> {repeatOf(m)}
          </span>
        ) : undefined
      }
      end={m.past && m.checkin && <span className="end"><span className="when">{m.presentCount} checked in</span></span>}
      onClick={() => open(() => <MeetingSheet id={m.id} />)}
    />
  );
}

export function MeetingsView({ openId }: { openId?: string }) {
  const l = useApi<{ upcoming: SpaceMeetingDto[]; past: SpaceMeetingDto[] }>("/space-meetings");
  const { can } = useSpaces();
  const { features } = useRealtime();
  const { open } = useLayers();
  const params = useSearchParams();
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");
  useRealtimeEvent((e) => e.type === "conversation" && void l.reload());
  useEffect(() => {
    if (!openId) return;
    const code = params.get("code");
    // After the layers have closed for this screen.
    const t = setTimeout(() => open(() => (code ? <CheckInPanel id={openId} code={code} /> : <MeetingSheet id={openId} onChange={() => void l.reload()} />)), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const schedule = () => open(() => <ScheduleMeeting onMade={() => void l.reload()} />);
  const rows = l.data?.[tab];
  return (
    <View title="Meetings" right={can.lead && <IconBtn fill n="plus" label="Schedule a meeting" onClick={schedule} />}>
      {can.lead && features?.calls && (
        <Grp style={{ marginBottom: 6 }}>
          <Row lead={<span className="sp-av" style={{ width: 48, height: 48, background: "var(--br)", color: "#fff" }}><Ic n="video" s={22} /></span>} title="Start an instant meeting" sub="Choose a space. Its members are invited" onClick={() => open(() => <StartNow />)} />
        </Grp>
      )}
      <Tabs items={[["upcoming", "Upcoming"], ["past", "Past"]]} value={tab} onChange={setTab} />
      {!rows ? (
        l.error ? <Empty n="wifi" title="Could not load meetings">{l.error.message}</Empty> : <Skel />
      ) : !rows.length ? (
        <Empty n="cal" title={tab === "upcoming" ? "No meetings coming up" : "No past meetings"} action={can.lead && tab === "upcoming" ? <Btn half onClick={schedule}>Schedule a meeting</Btn> : undefined}>
          {can.lead ? "Schedule one for a space and it will show up here." : "Meetings you are invited to will show up here."}
        </Empty>
      ) : (
        <Grp>
          {rows.map((m) => (
            <MeetingRow key={m.id} m={m} />
          ))}
        </Grp>
      )}
    </View>
  );
}

function useLeadable() {
  const { list } = useSpaces();
  return list.filter((c) => (c.kind === "cell" || c.kind === "dept" || c.kind === "general") && !c.archived);
}

function StartNow() {
  const spaces = useLeadable();
  const calls = useCalls();
  const { closeAll } = useLayers();
  return (
    <Sheet title="Meet with">
      {spaces.map((c) => (
        <Row
          key={c.id}
          lead={<ConvAv c={c} />}
          title={nameOf(c)}
          sub={`${members(c.memberCount)}`}
          onClick={() => {
            closeAll();
            calls.request(c.id, "video", nameOf(c), false);
          }}
        />
      ))}
    </Sheet>
  );
}

const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
export function ScheduleMeeting({ onMade, on }: { onMade?: () => void; /** Start from this day (YYYY-MM-DD). */ on?: string } = {}) {
  const spaces = useLeadable();
  const { open } = useLayers();
  const close = useClose();
  const { busy, error, run } = useAction();
  const [title, setTitle] = useState("");
  const [spaceId, setSpace] = useState("");
  // This evening, or tomorrow's once that has passed.
  const [day, setDay] = useState(() => (on && on > isoDay(new Date()) ? on : isoDay(new Date(Date.now() + (new Date().getHours() >= 18 ? 864e5 : 0)))));
  const [hour, setHour] = useState("18:00");
  const [minutes, setMin] = useState(45);
  const [checkin, setCheckin] = useState(true);
  const [repeat, setRepeat] = useState<MeetingRepeat | "">("");
  const [ends, setEnds] = useState("");
  const [remind, setRemind] = useState("10");
  const space = spaceId || spaces[0]?.id || "";
  return (
    <Sheet title="Schedule a meeting">
      <Lbl htmlFor="sm-t" first>Title</Lbl>
      <input id="sm-t" placeholder="e.g. Sunday prep call" maxLength={80} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Lbl htmlFor="sm-s">Space</Lbl>
      <select id="sm-s" value={space} onChange={(e) => setSpace(e.target.value)}>
        {spaces.map((c) => (
          <option key={c.id} value={c.id}>{c.title}</option>
        ))}
      </select>
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Lbl htmlFor="sm-d">Day</Lbl>
          <input id="sm-d" type="date" min={isoDay(new Date())} value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Lbl htmlFor="sm-h">Time</Lbl>
          <input id="sm-h" type="time" value={hour} onChange={(e) => setHour(e.target.value)} />
        </div>
      </div>
      <Lbl htmlFor="sm-u">Length</Lbl>
      <select id="sm-u" value={minutes} onChange={(e) => setMin(Number(e.target.value))}>
        {[15, 30, 45, 60, 90, 120].map((n) => (
          <option key={n} value={n}>{length(n)}</option>
        ))}
      </select>
      <Lbl htmlFor="sm-r">Repeat</Lbl>
      <select id="sm-r" value={repeat} onChange={(e) => setRepeat(e.target.value as MeetingRepeat | "")}>
        <option value="">Does not repeat</option>
        {MEETING_REPEATS.map((r) => (
          <option key={r} value={r}>{REPEAT_LABEL[r]}</option>
        ))}
      </select>
      {repeat && (
        <>
          {day && <p style={{ margin: "6px 4px 0", color: "var(--t2)", fontSize: 13 }}>{inWords(repeat, new Date(`${day}T12:00`))}</p>}
          <Lbl htmlFor="sm-e">Ends</Lbl>
          <select id="sm-e" value={ends} onChange={(e) => setEnds(e.target.value)}>
            <option value="">Never</option>
            {[5, 10, 26, 52].map((n) => (
              <option key={n} value={n}>After {n} meetings</option>
            ))}
          </select>
        </>
      )}
      <Lbl htmlFor="sm-m">Remind everyone</Lbl>
      <select id="sm-m" value={remind} onChange={(e) => setRemind(e.target.value)}>
        {REMIND_MINUTES.map((n) => (
          <option key={n} value={n}>{REMIND_LABEL[n]}</option>
        ))}
        <option value="">No reminder</option>
      </select>
      <p style={{ margin: "6px 4px 0", color: "var(--t2)", fontSize: 13 }}>Each person can change their own reminders.</p>
      <Set style={{ margin: "14px 0 0" }}>
        <Toggle icon="qr" title="QR check-in" sub="Members scan to mark attendance" on={checkin} onChange={setCheckin} />
      </Set>
      <div style={{ height: 16 }} />
      <Err>{error}</Err>
      <Btn
        disabled={busy || !title.trim() || !space || !day || !hour}
        onClick={() =>
          void run(async () => {
            const m = await api<SpaceMeetingDto>("/space-meetings", { method: "POST", body: { spaceId: space, title, startsAt: new Date(`${day}T${hour}`).toISOString(), minutes, checkin, repeat: repeat || null, endsAfter: repeat && ends ? Number(ends) : null, remind: remind ? Number(remind) : null } });
            onMade?.();
            close();
            open(() => <MeetingSheet id={m.id} onChange={onMade} />);
          })
        }
      >
        {busy ? "Scheduling…" : "Schedule"}
      </Btn>
    </Sheet>
  );
}

const ANSWERS = [["going", "Going"], ["maybe", "Maybe"], ["no", "Cannot"]] as const;

export function MeetingSheet({ id, onChange }: { id: string; onChange?: () => void }) {
  const r = useApi<Meeting>(`/space-meetings/${id}`);
  const m = r.data;
  const { me } = useSession();
  const { features } = useRealtime();
  const { list } = useSpaces();
  const { open, closeAll } = useLayers();
  const close = useClose();
  const calls = useCalls();
  const direct = useDirect();
  const confirm = useConfirm();
  const { busy, error, run } = useAction();
  const [said, setSaid] = useState<string | null>(null);
  const inv = useApi<MeetingInvitationsDto>(m?.canManage ? `/space-meetings/${id}/invitations` : null);
  if (!m) return <Sheet title="Meeting">{r.error ? <Empty n="cal" title="Meeting not found">It may have been removed, or you are not in its space.</Empty> : <Skel n={3} />}</Sheet>;
  const manages = !!m.canManage;
  const total = planned(m.agenda);
  const over = total - m.minutes;
  const conv = list.find((c) => c.id === m.conversationId);
  const count = (s: InvitationDto["state"][]) => inv.data?.people.filter((p) => s.includes(p.state)).length ?? 0;
  const set = (x: SpaceMeetingDto) => r.setData((d) => ({ ...x, canManage: d?.canManage }));
  const say = (t: string) => {
    setSaid(t);
    setTimeout(() => setSaid(null), 1800);
  };
  const first = m.hostName.split(" ")[0]!;
  const early = Date.parse(m.startsAt) - Date.now() > 30 * 60_000;
  return (
    <Sheet title="Meeting">
      <div className="sp-hero" style={{ paddingTop: 2 }}>
        <span className="sp-av" style={{ width: 64, height: 64, background: "var(--br)", color: "#fff" }}>
          <Ic n={m.past ? "clock" : "video"} s={28} />
        </span>
        <h2 style={{ fontSize: 21 }}>{m.title}</h2>
        <p>{m.cancelled ? "Cancelled" : whenOf(m)}</p>
        <p>
          {m.spaceName} · Hosted by {m.isHost ? "you" : m.hostName}
        </p>
        {m.series && (
          <p style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, color: "var(--ac)", fontWeight: 600 }}>
            <Ic n="repeat" s={15} /> {repeatOf(m)}
          </p>
        )}
      </div>
      <div style={{ height: 12 }} />
      <Err>{error}</Err>
      {!m.past && !m.cancelled && (
        <>
          {features?.calls && conv && (
            <Btn
              onClick={() => {
                closeAll();
                if (conv.activeCall) void calls.join(conv.activeCall.id, nameOf(conv));
                else calls.request(m.conversationId, "video", nameOf(conv), conv.kind === "direct");
              }}
            >
              Join meeting
            </Btn>
          )}
          {m.checkin && (
            <>
              <div style={{ height: 10 }} />
              <Btn alt onClick={() => open(() => (manages ? <CodePanel id={id} title={m.title} /> : <CheckInPanel id={id} onDone={set} />))}>
                <Ic n={m.present ? "check" : "qr"} s={18} />
                {manages ? "Show check-in code" : m.present ? "Checked in" : "Check in with QR"}
              </Btn>
              {early && !manages && <p style={{ margin: "8px 4px 0", color: "var(--t2)", fontSize: 13, textAlign: "center" }}>Check-in opens 30 minutes before the start.</p>}
            </>
          )}
          {!m.isHost && (
            <>
              <Sec style={{ marginTop: 16 }}>Are you coming?</Sec>
              <div className="sp-seg3">
                {ANSWERS.map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={m.answer === v}
                    className={m.answer === v ? "on" : ""}
                    onClick={() =>
                      void run(async () => {
                        set(await api<SpaceMeetingDto>(`/space-meetings/${id}/answer`, { method: "PUT", body: { answer: v } }));
                        onChange?.();
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {!m.past && !m.cancelled && conv && <Reminders m={m} onSaved={set} />}
      {m.series && !m.series.cancelled && (
        <Set style={{ marginTop: 16 }}>
          <Li icon="cal" title="Coming dates" sub="Each date has its own answers and agenda" onClick={() => open(() => <DatesPanel m={m} />)} />
        </Set>
      )}
      <p className="sp-sec" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 16 }}>
        Agenda
        {manages && !m.past && !m.cancelled && (
          <button type="button" style={{ minHeight: 44, padding: "0 4px", color: "var(--ac)", fontWeight: 700 }} onClick={() => open(() => <AgendaPanel m={m} onSaved={set} />)}>
            {m.agenda.length ? "Edit" : "Add"}
          </button>
        )}
      </p>
      {m.agenda.length ? (
        <>
          <Grp style={{ margin: 0 }}>
            {agendaRows(m.agenda).map((a, i) => (
              <Row key={i} top lead={<span className="sp-ag-t">{a.at}</span>} title={a.title} sub={`${a.minutes} min${a.personName ? ` · ${a.personId === me?.person.id ? "You" : a.personName}` : ""}`} />
            ))}
          </Grp>
          <p style={{ margin: "8px 6px 0", fontSize: 13, color: over > 0 ? "var(--dg)" : "var(--t2)" }}>
            {total} of {m.minutes} min planned{over > 0 && `. ${over} min over the meeting length.`}
          </p>
        </>
      ) : (
        <p style={{ margin: "0 6px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45 }}>{manages && !m.past ? "Add an agenda so everyone arrives prepared." : "No agenda has been shared."}</p>
      )}
      {manages && inv.data && (
        <>
          <Sec style={{ marginTop: 16 }}>Invitations</Sec>
          <Set>
            <Li icon="users" title={`${inv.data.people.length} invited`} sub={`${count(["going"])} going · ${count(["maybe"])} maybe · ${count(["no"])} cannot come`} onClick={() => open(() => <InvitationsPanel m={m} />)} />
          </Set>
        </>
      )}
      <Sec style={{ marginTop: 16 }}>Actions</Sec>
      <Set>
        {manages && m.agenda.length > 0 && !m.cancelled && (
          <Li
            icon="agenda"
            title={said === "agenda" ? `Shared in ${m.spaceName}` : `Share agenda in ${m.spaceName}`}
            sub="Posts it in the chat"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api(`/space-meetings/${id}/agenda/share`, { method: "POST" });
                say("agenda");
              })
            }
          />
        )}
        <Li icon="share2" title={said === "link" ? "Link copied" : "Share meeting link"} sub="Anyone invited can open it" onClick={() => void navigator.clipboard?.writeText(`${location.origin}/messages/meetings/${id}`).then(() => say("link"))} />
        {!m.isHost && (
          <Li
            icon="lock"
            title={`Reply privately to ${first}`}
            sub="About this meeting"
            onClick={() =>
              void run(async () => {
                const c = await api<{ id: string }>("/conversations/direct", { method: "POST", body: { personId: m.hostId } });
                replyIn(c.id, { id: null, name: first, text: `About ${m.title}`, source: "Meeting" });
                await direct(m.hostId);
                closeAll();
              })
            }
          />
        )}
        {manages && !m.past && !m.cancelled && (
          <Li
            icon="x"
            danger
            title={m.series ? "Cancel this date" : "Cancel meeting"}
            sub={m.series ? dayOf(m.startsAt) : undefined}
            onClick={() =>
              confirm(m.series ? `Cancel ${m.title} on this date?` : `Cancel ${m.title}?`, `${m.series ? "The other dates stay. " : ""}Everyone in ${m.spaceName} is told in the chat.`, m.series ? "Cancel this date" : "Cancel meeting", async () => {
                await api(`/space-meetings/${id}/cancel`, { method: "POST" });
                onChange?.();
                close();
              })
            }
          />
        )}
        {manages && m.series && !m.series.cancelled && (
          <Li
            icon="x"
            danger
            title="Cancel every coming date"
            sub="It stops repeating"
            onClick={() =>
              confirm(`Cancel every coming ${m.title}?`, `It stops repeating, and everyone in ${m.spaceName} is told in the chat. Past dates are kept.`, "Cancel every date", async () => {
                await api(`/space-meetings/${id}/cancel`, { method: "POST", body: { series: true } });
                onChange?.();
                close();
              })
            }
          />
        )}
      </Set>
      {m.past && m.checkin && (
        <Set style={{ marginTop: 12 }}>
          <Li icon="users" title={`${m.presentCount} checked in`} sub={m.present ? "You were there" : undefined} />
        </Set>
      )}
    </Sheet>
  );
}

/** When you are reminded. Only you get these. */
function Reminders({ m, onSaved }: { m: SpaceMeetingDto; onSaved: (m: SpaceMeetingDto) => void }) {
  const { prefs, showReminder } = useSpaces();
  const { busy, error, run } = useAction();
  const flip = (n: RemindMinutes) =>
    void run(async () => {
      const minutes = m.reminders.includes(n) ? m.reminders.filter((x) => x !== n) : [...m.reminders, n];
      onSaved(await api<SpaceMeetingDto>(`/space-meetings/${m.id}/reminders`, { method: "PUT", body: { minutes } }));
    });
  return (
    <>
      <Sec style={{ marginTop: 16 }}>My reminders</Sec>
      <div role="group" aria-label="My reminders" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {REMIND_MINUTES.map((n) => {
          const on = m.reminders.includes(n);
          return (
            <button key={n} type="button" role="checkbox" aria-checked={on} disabled={busy} className={`sp-chip${on ? " on" : ""}`} onClick={() => flip(n)}>
              {on && <Ic n="check" s={15} />}
              {REMIND_LABEL[n]}
            </button>
          );
        })}
      </div>
      <Err>{error}</Err>
      <p style={{ margin: "8px 6px 0", color: "var(--t2)", fontSize: 13, lineHeight: 1.45 }}>
        {!prefs.meetings
          ? "Meeting reminders are off in your notification settings, so none of these come."
          : `${m.series ? "These are for every date of this meeting. " : ""}Only you get them${m.reminders.length ? "" : ", and none are chosen"}.${m.answer === "no" ? " You said you cannot come, so you are not reminded." : ""}`}
      </p>
      <button type="button" style={{ minHeight: 44, padding: "0 6px", color: "var(--ac)", fontWeight: 700, fontSize: 14 }} onClick={() => showReminder({ meetingId: m.id, title: m.title, startsAt: m.startsAt, minutes: m.reminders[0] ?? 10, preview: true })}>
        Preview a reminder
      </button>
    </>
  );
}

const SAID = { going: "You are going", maybe: "You said maybe", no: "You cannot come" } as const;
function DatesPanel({ m }: { m: SpaceMeetingDto }) {
  const r = useApi<MeetingDateDto[]>(`/space-meetings/${m.id}/dates`);
  const { open } = useLayers();
  return (
    <Panel title="Coming dates">
      <Err>{r.error?.message}</Err>
      {!r.data ? (
        !r.error && <Skel />
      ) : (
        <Grp style={{ marginTop: 8 }}>
          {r.data.map((d) => (
            <Row
              key={d.id}
              lead={null}
              title={<span style={d.cancelled ? { textDecoration: "line-through", color: "var(--t2)" } : undefined}>{new Date(d.startsAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" })}</span>}
              sub={d.cancelled ? "Cancelled" : `${time(d.startsAt)}${d.answer ? ` · ${SAID[d.answer]}` : ""}`}
              onClick={d.cancelled ? undefined : () => open(() => <MeetingSheet id={d.id} onChange={() => void r.reload()} />)}
            />
          ))}
        </Grp>
      )}
      <p style={{ margin: "10px 20px 30px", color: "var(--t2)", fontSize: 13 }}>{m.series?.endsAfter ? `It ends after ${m.series.endsAfter} meetings.` : "It has no end date. More dates are added as time goes by."}</p>
    </Panel>
  );
}

const GROUPS = [["going", "Going"], ["maybe", "Maybe"], ["no", "Cannot come"], ["seen", "Seen, no reply"], ["delivered", "Delivered, not seen"], ["waiting", "Not delivered"]] as const;
function InvitationsPanel({ m }: { m: SpaceMeetingDto }) {
  const r = useApi<MeetingInvitationsDto>(`/space-meetings/${m.id}/invitations`);
  const { open } = useLayers();
  const { me } = useSession();
  const { busy, error, run } = useAction();
  const [told, setTold] = useState<number | null>(null);
  const waiting = r.data?.people.filter((p) => p.personId !== me?.person.id && (p.state === "seen" || p.state === "delivered" || p.state === "waiting")).length ?? 0;
  return (
    <Panel title="Invitations">
      <Err>{error ?? r.error?.message}</Err>
      {!r.data ? (
        !r.error && <Skel />
      ) : (
        <>
          {!m.past && waiting > 0 && (
            <div style={{ padding: "6px 16px 0" }}>
              {told !== null ? (
                <Btn alt disabled>Reminder sent to {told} {told === 1 ? "person" : "people"}</Btn>
              ) : (
                <Btn disabled={busy} onClick={() => void run(async () => setTold((await api<{ told: number }>(`/space-meetings/${m.id}/nudge`, { method: "POST" })).told))}>
                  Remind {waiting} {waiting === 1 ? "person" : "people"}
                </Btn>
              )}
            </div>
          )}
          {GROUPS.map(([state, label]) => {
            const l = r.data!.people.filter((p) => p.state === state);
            return (
              l.length > 0 && (
                <div key={state}>
                  <Sec>
                    {label} · {l.length}
                  </Sec>
                  <Grp>
                    {l.map((p) => (
                      <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} s={40} />} title={p.fullName} sub={p.present ? "Checked in" : undefined} onClick={() => open(() => <PersonPanel id={p.personId} />)} />
                    ))}
                  </Grp>
                </div>
              )
            );
          })}
        </>
      )}
      <div style={{ height: 30 }} />
    </Panel>
  );
}

function AgendaPanel({ m, onSaved }: { m: SpaceMeetingDto; onSaved: (m: SpaceMeetingDto) => void }) {
  const close = useClose();
  const space = useApi<SpaceDto>(`/spaces/${m.spaceId}`);
  const people = space.data?.members ?? [];
  const { busy, error, run } = useAction();
  const [items, setItems] = useState(m.agenda);
  const [title, setTitle] = useState("");
  const [minutes, setMin] = useState(10);
  const [who, setWho] = useState(m.hostId);
  const total = planned(items);
  const save = (next: AgendaItemDto[]) => {
    setItems(next);
    void run(async () => {
      const x = await api<SpaceMeetingDto>(`/space-meetings/${m.id}/agenda`, { method: "PUT", body: { items: next.map(({ title, minutes, personId }) => ({ title, minutes, personId })) } });
      onSaved(x);
    });
  };
  const move = (i: number, d: number) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    save(next);
  };
  return (
    <Panel title="Agenda">
      <div style={{ padding: "4px 16px 0" }}>
        <p style={{ margin: "0 0 8px", fontSize: 13, color: total > m.minutes ? "var(--dg)" : "var(--t2)" }}>
          {total} of {m.minutes} min planned
        </p>
      </div>
      <Grp>
        {items.length ? (
          items.map((x, i) => (
            <Row
              key={i}
              lead={null}
              title={`${i + 1}. ${x.title}`}
              sub={`${x.minutes} min${x.personName ? ` · ${x.personName}` : ""}`}
              end={
                <span style={{ display: "flex" }}>
                  <button type="button" className="sp-ib" aria-label="Move up" disabled={!i || busy} onClick={() => move(i, -1)}><Ic n="back" style={{ transform: "rotate(90deg)" }} /></button>
                  <button type="button" className="sp-ib" aria-label="Move down" disabled={i === items.length - 1 || busy} onClick={() => move(i, 1)}><Ic n="back" style={{ transform: "rotate(-90deg)" }} /></button>
                  <IconBtn n="trash" s={20} label={`Remove ${x.title}`} disabled={busy} onClick={() => save(items.filter((_, j) => j !== i))} />
                </span>
              }
            />
          ))
        ) : (
          <p style={{ margin: 0, padding: 16, color: "var(--t2)", fontSize: 14 }}>No items yet.</p>
        )}
      </Grp>
      <form
        style={{ padding: "0 16px 30px" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          const p = people.find((x) => x.personId === who);
          save([...items, { title: title.trim(), minutes, personId: p?.personId ?? null, personName: p?.fullName ?? null }]);
          setTitle("");
        }}
      >
        <Lbl htmlFor="ag-t">New item</Lbl>
        <input id="ag-t" maxLength={60} placeholder="For example Prayer points" autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}>
            <Lbl htmlFor="ag-m">Minutes</Lbl>
            <select id="ag-m" value={minutes} onChange={(e) => setMin(Number(e.target.value))}>
              {[5, 10, 15, 20, 30, 45].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
          <div style={{ flex: 1.4, minWidth: 0 }}>
            <Lbl htmlFor="ag-w">Led by</Lbl>
            <select id="ag-w" value={who} onChange={(e) => setWho(e.target.value)}>
              {people.map((p) => (
                <option key={p.personId} value={p.personId}>{p.fullName}</option>
              ))}
            </select>
          </div>
        </div>
        <Err>{error}</Err>
        <Btn type="submit" style={{ marginTop: 14 }} disabled={busy || !title.trim() || items.length >= 20}>Add item</Btn>
        <Btn alt style={{ marginTop: 10 }} onClick={close}>Done</Btn>
      </form>
    </Panel>
  );
}

// ---- Check in ----

function CodePanel({ id, title }: { id: string; title: string }) {
  const [c, setC] = useState<{ code: string; secondsLeft: number; present: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<{ code: string; secondsLeft: number; present: number }>(`/space-meetings/${id}/code`).then((x) => (setC(x), setError(null))).catch((e: Error) => setError(e.message)), [id]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!c) return;
    const t = setTimeout(() => void load(), Math.min(5, c.secondsLeft) * 1000 + 150);
    return () => clearTimeout(t);
  }, [c, load]);
  let svg = "";
  if (c) {
    const qr = qrcode(0, "M");
    qr.addData(`${window.location.origin}/messages/meetings/${id}?code=${c.code}`);
    qr.make();
    svg = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  return (
    <Panel title="Check in">
      <div style={{ padding: "18px 20px 30px", textAlign: "center" }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 22 }}>{title}</h2>
        {error && !c ? (
          <Empty n="qr" title="Check-in is not open">{error}</Empty>
        ) : !c ? (
          <Skel n={2} />
        ) : (
          <>
            <p style={{ margin: "0 0 12px", color: "var(--t2)", fontSize: 14 }}>Show this code. Members scan it to check in.</p>
            <div className="sp-qr" role="img" aria-label="QR code for check-in" dangerouslySetInnerHTML={{ __html: svg }} />
            <p style={{ margin: "12px 0 0", fontSize: 34, fontWeight: 800, letterSpacing: 4, fontVariantNumeric: "tabular-nums" }}>
              {c.code.slice(0, 3)} {c.code.slice(3)}
            </p>
            <p style={{ margin: "2px 0 0", color: "var(--t2)", fontSize: 13 }}>The code changes every 30 seconds.</p>
            <p style={{ margin: "10px 0 0", fontWeight: 700 }} aria-live="polite">{c.present} checked in so far</p>
          </>
        )}
      </div>
    </Panel>
  );
}

type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
function CheckInPanel({ id, code: first, onDone }: { id: string; code?: string; onDone?: (m: SpaceMeetingDto) => void }) {
  const m = useApi<SpaceMeetingDto>(`/space-meetings/${id}`);
  const { busy, error, run } = useAction();
  const [code, setCode] = useState(first ?? "");
  const [cam, setCam] = useState<"idle" | "on" | "off">("idle");
  const [bad, setBad] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef(() => {});
  const present = m.data?.present;
  const go = (v: string) =>
    void run(async () => {
      const x = await api<SpaceMeetingDto>(`/space-meetings/${id}/check-in`, { method: "POST", body: { code: v.replace(/\s/g, "") } });
      stop.current();
      m.setData(x);
      onDone?.(x);
    });
  useEffect(() => {
    if (first) go(first);
    return () => stop.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened from the QR code
  }, []);
  const scan = async () => {
    setBad(null);
    const BD = (window as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) return setBad("This browser cannot scan here. Use your phone's camera app on the code, or type the six digits.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      let live = true;
      stop.current = () => {
        live = false;
        stream.getTracks().forEach((t) => t.stop());
        setCam("idle");
      };
      setCam("on");
      await new Promise(requestAnimationFrame);
      if (!video.current) return stop.current();
      video.current.srcObject = stream;
      await video.current.play();
      const detector = new BD({ formats: ["qr_code"] });
      while (live) {
        const hit = (await detector.detect(video.current).catch(() => [])).map((f) => /meetings\/([\w-]+)\?code=(\d{6})/.exec(f.rawValue)).find(Boolean);
        if (hit) {
          stop.current();
          if (hit[1] !== id) return setBad("That code is for another meeting.");
          return go(hit[2]!);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch {
      setBad("The camera is off. Allow it in your browser's settings, or type the six digits.");
    }
  };
  return (
    <Panel title="Check in">
      <div style={{ padding: "18px 20px 30px", textAlign: "center" }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 22 }}>{m.data?.title ?? " "}</h2>
        {!present && <p style={{ margin: "0 0 12px", color: "var(--t2)", fontSize: 14 }}>Scan the host&apos;s code to mark yourself present.</p>}
        <div className="sp-qr" style={{ background: "var(--s1)", border: "1px dashed var(--ln)", display: "flex", alignItems: "center", justifyContent: "center", color: present ? "var(--ac)" : "var(--t2)", overflow: "hidden" }}>
          {cam === "on" ? <video ref={video} playsInline muted aria-label="Camera view" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Ic n={present ? "check" : "qr"} s={64} />}
        </div>
        <Err>{error ?? bad ?? m.error?.message}</Err>
        {present ? (
          <p style={{ margin: "10px 0 0", fontWeight: 700 }} role="status">You are checked in</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(code);
            }}
          >
            <div style={{ height: 14 }} />
            {cam !== "on" && <Btn onClick={() => void scan()}>Scan code</Btn>}
            <Lbl htmlFor="ci-c">Or type the six digits</Lbl>
            <input id="ci-c" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000 000" value={code} onChange={(e) => setCode(e.target.value)} style={{ textAlign: "center", fontSize: 22, letterSpacing: 3 }} />
            <div style={{ height: 12 }} />
            <Btn alt type="submit" disabled={busy || code.replace(/\s/g, "").length !== 6}>{busy ? "Checking in…" : "Check in"}</Btn>
          </form>
        )}
      </div>
    </Panel>
  );
}
