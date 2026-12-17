"use client";
// Writing one message to several places: spaces, people, or a space's members
// one by one, with each person's name filled in. Now, or later.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MERGE_FIELDS, MESSAGE_MAX_CHARS, firstNameOf, hasFields, mergeFor, type BroadcastInput, type BroadcastResultDto, type CalledDto, type ConversationSummaryDto, type DirectoryPersonDto, type SpaceDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { writeDraft } from "./drafts";
import { ConvAv, nameOf } from "./faces";
import { time } from "../chat/kit";
import { shortDay } from "./Bubble";
import { Av, Btn, DoneNote, Empty, Err, Grp, Ic, Lbl, Li, Panel, Pick, Picks, Rad, Row, SPACE_ICON, Sec, Set, Sheet, Skel, Toggle, useClose, useLayers, members } from "./kit";
import { useSpaces } from "./live";
import { NamesPanel } from "./People";

type Person = { personId: string; fullName: string };
const body: React.CSSProperties = { padding: "12px 16px 28px" };
const link: React.CSSProperties = { minHeight: 44, padding: "0 10px", color: "var(--ac)", fontWeight: 700, fontSize: 14 };
const initial = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
function resultWords(r: BroadcastResultDto, posted: string) {
  const parts = [r.posted ? posted : "", r.groupId ? "started a group chat" : "", r.sent ? `sent privately to ${people(r.sent)}` : ""].filter(Boolean);
  return `${initial(parts.join(" and "))}.${r.skipped ? ` ${people(r.skipped)} could not be messaged.` : ""}`;
}

/** How each of these people is addressed; leaders see titles, everyone else first names. */
function useCalled(ids: string[], known: Person[]): CalledDto[] {
  const key = [...ids].sort().join();
  const [named, setNamed] = useState<Map<string, CalledDto>>(new Map());
  useEffect(() => {
    if (!key) return;
    let gone = false;
    const t = setTimeout(() => void api<CalledDto[]>("/people/names", { method: "POST", body: { personIds: key.split(",").slice(0, 200) } }).then((l) => !gone && setNamed(new Map(l.map((p) => [p.personId, p])))).catch(() => {}), 300);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [key]);
  return ids.map((id) => named.get(id) ?? { personId: id, fullName: known.find((p) => p.personId === id)?.fullName ?? "Member", title: null, name: null });
}

/** The words, the name fields to put in them, and how it will read for each person. */
function Words({ id, text, setText, placeholder, to, reviewId }: { id: string; text: string; setText: (v: string) => void; placeholder: string; to: CalledDto[]; reviewId?: string | null }) {
  const { open } = useLayers();
  const area = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState(0);
  const i = Math.min(at, Math.max(to.length - 1, 0));
  const missing = to.filter((p) => !p.title && !p.name).length;
  const insert = (field: string) => {
    const el = area.current!;
    const tag = `{${field}}`;
    const s = el.selectionStart ?? text.length;
    setText(text.slice(0, s) + tag + text.slice(el.selectionEnd ?? s));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + tag.length, s + tag.length);
    });
  };
  const step = (d: number) => setAt((i + d + to.length) % Math.max(to.length, 1));
  return (
    <>
      <Lbl htmlFor={id}>Message</Lbl>
      <textarea ref={area} id={id} rows={4} maxLength={MESSAGE_MAX_CHARS} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} style={{ borderRadius: 16 }} />
      <div className="sp-mg">
        <p className="sp-lbl">Personalize</p>
        <Picks>
          {MERGE_FIELDS.map(([f, label]) => (
            <Pick key={f} onClick={() => insert(f)}>+ {label}</Pick>
          ))}
        </Picks>
        <div className="sp-mv">
          {!hasFields(text) ? (
            <span style={{ color: "var(--t2)" }}>Tap a field to greet each person by name, for example Dear {"{title_name}"},</span>
          ) : !to.length ? (
            <span style={{ color: "var(--t2)" }}>Fields only work in private messages. In the space post they read as &quot;everyone&quot;.</span>
          ) : (
            <>
              <small style={{ color: "var(--t2)", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                Preview for {to[i]!.fullName}
                {to.length > 1 && (
                  <span>
                    <button type="button" aria-label="Previous" style={{ minHeight: 44, minWidth: 44, fontSize: 18 }} onClick={() => step(-1)}>‹</button>
                    <button type="button" aria-label="Next" style={{ minHeight: 44, minWidth: 44, fontSize: 18 }} onClick={() => step(1)}>›</button>
                  </span>
                )}
              </small>
              <div style={{ whiteSpace: "pre-wrap", marginTop: 2 }}>{mergeFor(text, to[i]!)}</div>
              {missing > 0 && (
                <small style={{ color: "var(--t2)", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
                  {missing} of {to.length} have no title or preferred name. They get their first name.
                  {reviewId && <button type="button" style={link} onClick={() => open(() => <NamesPanel s={{ id: reviewId }} />)}>Review</button>}
                </small>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ---- Send later ----

const at = (days: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d;
};
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
export const sendsAt = (iso: string) => {
  const d = new Date(iso);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return `${days === 0 ? "today" : days === 1 ? "tomorrow" : shortDay(iso)} at ${time(iso)}`;
};

function LaterSheet({ message, onDone }: { message: BroadcastInput; onDone: (iso: string) => void }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const [when, setWhen] = useState("");
  const monday = ((8 - new Date().getDay()) % 7) || 7;
  const picks: [string, Date][] = [["Today, 6:00 PM", at(0, 18)], ["Tomorrow, 8:00 AM", at(1, 8)], ["Monday, 8:00 AM", at(monday, 8)]];
  const go = (d: Date) =>
    void run(async () => {
      await api("/scheduled", { method: "POST", body: { sendAt: d.toISOString(), message } });
      onDone(d.toISOString());
      close();
    });
  return (
    <Sheet title="Send later">
      <Set>
        {picks
          .filter(([, d]) => d.getTime() > Date.now() + 5 * 60_000)
          .map(([label, d]) => (
            <Li key={label} icon="clock" title={label} disabled={busy} onClick={() => go(d)} />
          ))}
      </Set>
      <Lbl htmlFor="sl-at">Or pick a time</Lbl>
      <input id="sl-at" type="datetime-local" min={local(new Date())} value={when} onChange={(e) => setWhen(e.target.value)} />
      <div style={{ height: 14 }} />
      <Err>{error}</Err>
      <Btn disabled={busy || !when} onClick={() => go(new Date(when))}>{busy ? "Scheduling…" : "Schedule"}</Btn>
    </Sheet>
  );
}

type Outcome = { icon: "check" | "clock"; title: string; text: string };
function Actions({ message, ok, posted, onDone }: { message: () => BroadcastInput; ok: boolean; posted: string; onDone: (o: Outcome) => void }) {
  const { open } = useLayers();
  const { reload } = useSpaces();
  const { busy, error, run } = useAction();
  return (
    <>
      <div style={{ height: 16 }} />
      <Err>{error}</Err>
      <Btn
        disabled={!ok || busy}
        onClick={() =>
          void run(async () => {
            const r = await api<BroadcastResultDto>("/broadcast", { method: "POST", body: message() });
            void reload();
            onDone({ icon: "check", title: "Sent", text: resultWords(r, posted) });
          })
        }
      >
        {busy ? "Sending…" : "Send"}
      </Btn>
      <Btn alt disabled={!ok || busy} style={{ marginTop: 10 }} onClick={() => open(() => <LaterSheet message={message()} onDone={(iso) => onDone({ icon: "clock", title: "Scheduled", text: `It sends ${sendsAt(iso)}. Find it under Drafts and scheduled.` })} />)}>
        Send later
      </Btn>
    </>
  );
}

// ---- New message: spaces and people, then the words ----

const isOpen = (c: ConversationSummaryDto) => (c.kind === "cell" || c.kind === "dept" || c.kind === "general") && !c.archived && !c.shelf;

export function NewMessage() {
  const { me } = useSession();
  const close = useClose();
  const { list } = useSpaces();
  const dir = useApi<DirectoryPersonDto[]>("/people/directory");
  const [step, setStep] = useState<1 | 2>(1);
  const [q, setQ] = useState("");
  const [spaceIds, setSpaces] = useState<string[]>([]);
  const [peopleIds, setPeople] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [group, setGroup] = useState(false);
  /** Spaces whose members also get it privately, and who is left out. */
  const [out, setOut] = useState<Record<string, string[]>>({});
  const [info, setInfo] = useState<Record<string, SpaceDto>>({});
  const [done, setDone] = useState<Outcome | null>(null);
  const others = useMemo(() => (dir.data ?? []).filter((p) => p.personId !== me?.person.id), [dir.data, me?.person.id]);
  const spaces = list.filter(isOpen);
  const flip = (l: string[], id: string) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]);
  const total = spaceIds.length + peopleIds.length;
  useEffect(() => {
    for (const id of spaceIds) if (!info[id]) void api<SpaceDto>(`/spaces/${id}`).then((s) => setInfo((m) => ({ ...m, [id]: s }))).catch(() => {});
  }, [spaceIds, info]);

  const picked = (id: string) => (out[id] ? (info[id]?.members ?? []).filter((m) => m.personId !== me?.person.id && !out[id]!.includes(m.personId)).map((m) => m.personId) : []);
  const direct = [...new globalThis.Set([...peopleIds, ...spaceIds.flatMap(picked)])];
  const asGroup = group && !spaceIds.length && peopleIds.length > 1;
  const to = useCalled(asGroup ? [] : direct, others);
  // Only one place, and not sent: the words stay there as a draft.
  const leave = useRef({ text, spaceIds, peopleIds, done: false });
  leave.current = { text, spaceIds, peopleIds, done: !!done };
  useEffect(
    () => () => {
      const l = leave.current;
      if (l.done || !l.text.trim() || l.spaceIds.length + l.peopleIds.length !== 1) return;
      const c = l.spaceIds[0] ?? listNow.current.find((x) => x.kind === "direct" && x.otherPersonId === l.peopleIds[0])?.id;
      if (c) writeDraft(c, l.text);
    },
    [],
  );
  const listNow = useRef(list);
  listNow.current = list;

  if (done)
    return (
      <Panel title="New message">
        <DoneNote n={done.icon} title={done.title} onDone={close}>{done.text}</DoneNote>
      </Panel>
    );
  if (step === 1) {
    const s = q.trim().toLowerCase();
    const sp = spaces.filter((c) => c.title.toLowerCase().includes(s));
    const pp = others.filter((p) => p.fullName.toLowerCase().includes(s));
    return (
      <Panel title="New message" right={total > 0 && <Btn small style={{ marginRight: 6 }} onClick={() => setStep(2)}>Next</Btn>}>
        <div style={{ padding: "10px 16px 0" }}>
          <input type="search" placeholder="Search spaces and people" aria-label="Search spaces and people" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Err>{dir.error?.message}</Err>
        {sp.length > 0 && (
          <>
            <Sec>Spaces</Sec>
            <Grp style={{ margin: "0 16px 4px" }}>
              {sp.map((c) => (
                <Row key={c.id} lead={<ConvAv c={c} />} title={c.title} sub={`${members(c.memberCount)}`} end={<Rad on={spaceIds.includes(c.id)} />} onClick={() => setSpaces((l) => flip(l, c.id))} />
              ))}
            </Grp>
          </>
        )}
        {pp.length > 0 && (
          <>
            <Sec>People</Sec>
            <Grp style={{ margin: "0 16px 4px" }}>
              {pp.map((p) => (
                <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} />} title={p.fullName} sub={p.department ?? "Member"} end={<Rad on={peopleIds.includes(p.personId)} />} onClick={() => setPeople((l) => flip(l, p.personId))} />
              ))}
            </Grp>
          </>
        )}
        {!dir.data && !dir.error && <Skel />}
        {dir.data && !sp.length && !pp.length && (s ? <Empty n="search" title="No results">Try another name.</Empty> : <Empty n="users" title="Nobody here yet">When people join your organization you can message them from here.</Empty>)}
        <div style={{ height: 30 }} />
      </Panel>
    );
  }
  return (
    <Panel title="New message">
      <div className="sp-fm" style={body}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <p className="sp-lbl" style={{ margin: 0 }}>To</p>
          <button type="button" style={link} onClick={() => setStep(1)}>Edit</button>
        </div>
        <div className="sp-dept" style={{ justifyContent: "flex-start", margin: "0 0 6px" }}>
          {spaces
            .filter((c) => spaceIds.includes(c.id))
            .map((c) => (
              <span key={c.id} className="sp-tag" style={{ height: 32, padding: "0 12px", fontSize: 13, color: "var(--tx)" }}>
                <Ic n={SPACE_ICON[c.spaceKind ?? "cell"]} s={13} />
                {c.title}
              </span>
            ))}
          {others
            .filter((p) => peopleIds.includes(p.personId))
            .map((p) => (
              <span key={p.personId} className="sp-tag" style={{ height: 32, padding: "0 12px", fontSize: 13, color: "var(--tx)" }}>
                {p.fullName}
              </span>
            ))}
        </div>
        {spaces
          .filter((c) => spaceIds.includes(c.id))
          .map((c) => {
            const s = info[c.id];
            const mem = (s?.members ?? []).filter((m) => m.personId !== me?.person.id);
            const ex = out[c.id];
            return (
              <div key={c.id}>
                <Set style={{ marginTop: 10 }}>
                  <Li icon="hash" title={`Post in ${c.title}`} sub={s && s.channels.length > 1 ? "#general" : "Everyone in the space can see it"} end={<Ic n="check" s={18} />} />
                  {s?.canManage && mem.length > 0 && (
                    <Toggle icon="thread" title="Also message members privately" sub={ex ? `${mem.length - ex.length} of ${mem.length} will get it` : "Each person gets a direct message"} on={!!ex} onChange={(on) => setOut(({ [c.id]: _, ...rest }) => (on ? { ...rest, [c.id]: [] } : rest))} />
                  )}
                </Set>
                {ex && s && <Members label="Include or exclude" mem={mem} on={(p) => !ex.includes(p)} flip={(p) => setOut((o) => ({ ...o, [c.id]: flip(ex, p) }))} all={() => setOut((o) => ({ ...o, [c.id]: [] }))} none={() => setOut((o) => ({ ...o, [c.id]: mem.map((m) => m.personId) }))} />}
              </div>
            );
          })}
        {!spaceIds.length && peopleIds.length > 1 && (
          <Set style={{ marginTop: 10 }}>
            <Toggle icon="users" title="Create a group chat" sub="Off sends each person a separate message" on={group} onChange={setGroup} />
          </Set>
        )}
        <Words id="sp-nt" text={text} setText={setText} placeholder="Write your message" to={to} reviewId={spaceIds.length === 1 && info[spaceIds[0]!]?.canManage ? spaceIds[0] : null} />
        <Actions
          ok={!!text.trim()}
          posted={`posted in ${spaceIds.length} ${spaceIds.length === 1 ? "space" : "spaces"}`}
          message={() => ({ body: text.trim(), spaceIds, peopleIds, members: spaceIds.map((spaceId) => ({ spaceId, personIds: picked(spaceId) })).filter((m) => m.personIds.length), group: asGroup })}
          onDone={setDone}
        />
      </div>
    </Panel>
  );
}

function Members({ label, mem, on, flip, all, none }: { label: ReactNode; mem: (Person & { department?: string | null })[]; on: (id: string) => boolean; flip: (id: string) => void; all: () => void; none: () => void }) {
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
        <p className="sp-lbl" style={{ margin: "10px 0 0" }}>{label}</p>
        <span style={{ display: "flex", gap: 4 }}>
          <button type="button" style={link} onClick={all}>All</button>
          <button type="button" style={link} onClick={none}>None</button>
        </span>
      </div>
      <Grp style={{ margin: 0 }}>
        {mem.map((p) => (
          <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} />} title={p.fullName} sub={p.department} end={<Rad on={on(p.personId)} />} onClick={() => flip(p.personId)} />
        ))}
      </Grp>
    </>
  );
}

// ---- Message members of one space ----

export function MessageMembers({ spaceId }: { spaceId: string }) {
  const { me } = useSession();
  const close = useClose();
  const s = useApi<SpaceDto>(`/spaces/${spaceId}`);
  const mem = useMemo(() => (s.data?.members ?? []).filter((m) => m.personId !== me?.person.id), [s.data, me?.person.id]);
  const [text, setText] = useState("");
  const [post, setPost] = useState(true);
  const [dm, setDm] = useState(true);
  const [channel, setChannel] = useState(spaceId);
  const [off, setOff] = useState<string[]>([]);
  const [done, setDone] = useState<Outcome | null>(null);
  const sel = mem.filter((m) => !off.includes(m.personId)).map((m) => m.personId);
  const to = useCalled(dm ? sel : [], mem);
  const d = s.data;
  const channels = d?.channels.filter((c) => c.mine && !c.topicsOn) ?? [];
  const name = channels.find((c) => c.id === channel)?.name;
  if (done)
    return (
      <Panel title="Message members">
        <DoneNote n={done.icon} title={done.title} onDone={close}>{done.text}</DoneNote>
      </Panel>
    );
  return (
    <Panel title="Message members">
      {!d ? (
        s.error ? <Err>{s.error.message}</Err> : <Skel />
      ) : (
        <div className="sp-fm" style={body}>
          <Words id="sp-bt" text={text} setText={setText} placeholder={`Write to ${d.name}`} to={to} reviewId={spaceId} />
          <p className="sp-lbl">Send to</p>
          <Set>
            {d.mine && <Toggle icon="hash" title="Post in the space" sub={channels.length > 1 ? `#${name}` : `Everyone in ${d.name} can see it`} on={post} onChange={setPost} />}
            <Toggle icon="thread" title="Send as direct messages" sub="Each person gets it privately, from you" on={dm} onChange={setDm} />
          </Set>
          {post && channels.length > 1 && (
            <div style={{ marginTop: 10 }}>
              <Picks>
                {channels.map((c) => (
                  <Pick key={c.id} on={channel === c.id} onClick={() => setChannel(c.id)}>#{c.name}</Pick>
                ))}
              </Picks>
            </div>
          )}
          {dm && (mem.length ? <Members label={`Recipients · ${sel.length} of ${mem.length}`} mem={mem} on={(p) => !off.includes(p)} flip={(p) => setOff((l) => (l.includes(p) ? l.filter((x) => x !== p) : [...l, p]))} all={() => setOff([])} none={() => setOff(mem.map((m) => m.personId))} /> : <p style={{ color: "var(--t2)", fontSize: 14 }}>You are the only one here so far.</p>)}
          <Actions
            ok={!!text.trim() && ((post && d.mine) || (dm && sel.length > 0))}
            posted={channels.length > 1 ? `posted in #${name}` : `posted in ${d.name}`}
            message={() => ({ body: text.trim(), spaceIds: post && d.mine ? [channel] : [], peopleIds: [], members: dm && sel.length ? [{ spaceId, personIds: sel }] : [], group: false })}
            onDone={setDone}
          />
        </div>
      )}
    </Panel>
  );
}
