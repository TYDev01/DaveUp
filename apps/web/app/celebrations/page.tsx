"use client";
// Celebrations (Dv.html "celeb"): birthdays and wedding anniversaries people
// chose to share. Administrators can let DaveUp greet each person on the
// morning of their day, arrange one greeting, or leave someone out this year.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import Link from "next/link";
import { CELEBRATION_DEFAULT, mergeFor, type CelebrationDto, type CelebrationSetting, type ConversationDetailDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { writeDraft } from "@/components/spaces/drafts";
import { Av, Btn, Choice, Empty, Err, Grp, Ic, Li, Note, Pick, Picks, Row, Sec, Set, Sheet, Skel, Tabs, Toggle, View, useClose, useLayers, Lbl } from "@/components/spaces/kit";
import { hourLabel } from "@/components/spaces/Lists";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

type Kind = CelebrationDto["kind"];

function when(c: CelebrationDto): string {
  if (c.daysUntil === 0) return "Today";
  if (c.daysUntil === 1) return "Tomorrow";
  return new Date(`${c.on}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
const married = (c: CelebrationDto) => `${c.years} year${c.years === 1 ? "" : "s"} married`;
const what = (c: CelebrationDto) => (c.kind === "birthday" ? "Birthday" : married(c));
const STATE = { sent: "Sent", skipped: "Skipped", scheduled: "Scheduled", automatic: "Automatic" } as const;

/** The greeting as this person will read it. */
const greeting = (text: string, c: Pick<CelebrationDto, "fullName" | "title" | "preferredName" | "years">) =>
  mergeFor(text.replace(/\{years\}/g, String(c.years ?? "")), { fullName: c.fullName, title: c.title, name: c.preferredName });
const textFor = (s: CelebrationSetting, kind: Kind) => (kind === "birthday" ? s.birthdayText : s.anniversaryText);

export default function Celebrations() {
  const { me, ready } = useGuard("member");
  const admin = !!me?.membership?.isAdmin;
  const list = useApi<CelebrationDto[]>(ready ? "/celebrations" : null);
  const set = useApi<CelebrationSetting>(ready && admin ? "/celebrations/settings" : null);
  const [error, setError] = useState<string | null>(null);
  const { open } = useLayers();
  if (!ready || !me) return <Loading />;

  const s = set.data ?? CELEBRATION_DEFAULT;
  const save = async (change: Partial<CelebrationSetting>) => {
    const before = s;
    setError(null);
    set.setData({ ...s, ...change });
    try {
      await api("/celebrations/settings", { method: "PUT", body: { ...s, ...change } });
      void list.reload();
    } catch (e) {
      set.setData(before);
      setError((e as Error).message);
      throw e;
    }
  };
  const flip = (change: Partial<CelebrationSetting>) => void save(change).catch(() => {});
  const all = list.data ?? [];
  const groups = [
    ["Today", all.filter((c) => c.daysUntil === 0)],
    ["This week", all.filter((c) => c.daysUntil > 0 && c.daysUntil <= 7)],
    ["Later", all.filter((c) => c.daysUntil > 7)],
  ] as const;

  return (
    <Screen fill nav>
      <div className="sp">
        <View title="Celebrations" back="/tools">
          <Err onClose={() => setError(null)}>{error}</Err>
          {admin && set.data && (
            <Set style={{ marginBottom: 6 }}>
              <Toggle icon="cake" title="Birthdays" sub="Greet each person in the morning of their day" on={s.birthdays} onChange={(birthdays) => flip({ birthdays })} />
              <Toggle icon="heart" title="Anniversaries" sub="Wedding anniversaries people share" on={s.anniversaries} onChange={(anniversaries) => flip({ anniversaries })} />
              <Li icon="clock" title="Send time" sub={hourLabel(s.hour)} onClick={() => open(() => <TimeSheet value={s.hour} onPick={(hour) => save({ hour })} />)} />
              <Toggle icon="users" title="Also post in General" sub={s.general ? "A short public greeting too" : "Private message only"} on={s.general} onChange={(general) => flip({ general })} />
              <Li icon="edit" title="Edit templates" sub="Uses name and title fields" onClick={() => open(() => <TemplatesSheet s={s} all={all} onSave={save} />)} />
            </Set>
          )}
          {admin && (s.birthdays || s.anniversaries) && <Note>Automatic greetings go out as a private message from the administrator who last changed these settings.</Note>}

          {!list.data ? (
            list.error ? <Empty n="wifi" title="Could not load celebrations">{list.error.message}</Empty> : <Skel />
          ) : !all.length ? (
            <Empty n="cake" title="No celebrations coming up">Birthdays and anniversaries people choose to share appear here.</Empty>
          ) : (
            groups.map(
              ([title, items]) =>
                items.length > 0 && (
                  <section key={title}>
                    <Sec>{title}</Sec>
                    <Grp>
                      {items.map((c) => (
                        <Row
                          key={`${c.personId}:${c.kind}`}
                          lead={<Av id={c.personId} name={c.fullName} />}
                          title={c.isMe ? `${c.fullName} (you)` : c.fullName}
                          sub={`${what(c)} · ${when(c)}`}
                          onClick={c.isMe ? undefined : () => open(() => <ItemSheet c={c} admin={admin} s={s} onDone={() => void list.reload()} />)}
                          end={
                            c.isMe ? undefined : c.state ? (
                              <span className="sp-tag">{STATE[c.state]}</span>
                            ) : (
                              <span className="sp-tag">
                                <Ic n="gift" s={12} />
                                Wish
                              </span>
                            )
                          }
                        />
                      ))}
                    </Grp>
                  </section>
                ),
            )
          )}

          {!me.person.birthday && (
            <Set style={{ marginTop: 16 }}>
              <Li icon="cake" title="Add your birthday" sub="Day and month only. We never ask for the year" href="/profile#birthday" />
            </Set>
          )}
          <Note style={{ marginTop: 14 }}>
            People can hide their birthday and anniversary in{" "}
            <Link href="/profile#birthday" style={{ color: "var(--tx)", fontWeight: 600, textDecoration: "underline" }}>their profile</Link>. Hidden dates never appear here.
          </Note>
        </View>
      </div>
    </Screen>
  );
}

function TimeSheet({ value, onPick }: { value: number; onPick: (h: number) => Promise<void> }) {
  const close = useClose();
  const hours = [...new globalThis.Set([7, 8, 9, 12, value])].sort((a, b) => a - b);
  return (
    <Sheet title="Send time">
      <Set>
        {hours.map((h) => (
          <Choice key={h} title={hourLabel(h)} on={h === value} onPick={() => (void onPick(h).catch(() => {}), close())} />
        ))}
      </Set>
      <Note style={{ margin: "12px 6px 0" }}>Uses your organization&apos;s local time.</Note>
    </Sheet>
  );
}

const FIELDS = [["preferred_name", "Preferred name"], ["title_name", "Title and name"], ["first_name", "First name"]] as const;

function TemplatesSheet({ s, all, onSave }: { s: CelebrationSetting; all: CelebrationDto[]; onSave: (c: Partial<CelebrationSetting>) => Promise<void> }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const [kind, setKind] = useState<Kind>("birthday");
  const [text, setText] = useState({ birthday: s.birthdayText, anniversary: s.anniversaryText });
  const box = useRef<HTMLTextAreaElement>(null);
  const who = all.find((c) => c.kind === kind && !c.isMe) ?? { fullName: "Sarah Johnson", title: "Sister", preferredName: null, years: kind === "anniversary" ? 5 : null };
  const fields = kind === "anniversary" ? ([...FIELDS, ["years", "Years"]] as const) : FIELDS;
  const insert = (f: string) => {
    const el = box.current!;
    const at = el.selectionStart + f.length + 2;
    setText({ ...text, [kind]: text[kind].slice(0, el.selectionStart) + `{${f}}` + text[kind].slice(el.selectionEnd) });
    requestAnimationFrame(() => (el.focus(), el.setSelectionRange(at, at)));
  };
  return (
    <Sheet title="Message templates">
      <Tabs items={[["birthday", "Birthday"], ["anniversary", "Anniversary"]]} value={kind} onChange={setKind} style={{ margin: "0 0 10px" }} />
      <textarea ref={box} rows={4} maxLength={600} aria-label="Template" value={text[kind]} onChange={(e) => setText({ ...text, [kind]: e.target.value })} style={{ borderRadius: 16 }} />
      <div style={{ marginTop: 8 }}>
        <Picks>
          {fields.map(([f, label]) => (
            <Pick key={f} onClick={() => insert(f)}>+ {label}</Pick>
          ))}
        </Picks>
      </div>
      <div style={{ marginTop: 12, padding: "12px 14px", borderRadius: 16, background: "var(--s1)", border: "1px solid var(--ln)", fontSize: 14, lineHeight: 1.45 }}>
        <small style={{ color: "var(--t2)", fontSize: 12 }}>Preview for {who.fullName}</small>
        <div>{greeting(text[kind], who)}</div>
      </div>
      <Err>{error}</Err>
      <Btn
        style={{ marginTop: 14 }}
        disabled={busy || !text.birthday.trim() || !text.anniversary.trim()}
        onClick={() =>
          void run(async () => {
            await onSave({ birthdayText: text.birthday.trim(), anniversaryText: text.anniversary.trim() });
            close();
          })
        }
      >
        {busy ? "Saving…" : "Done"}
      </Btn>
    </Sheet>
  );
}

function ItemSheet({ c, admin, s, onDone }: { c: CelebrationDto; admin: boolean; s: CelebrationSetting; onDone: () => void }) {
  const close = useClose();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [text, setText] = useState(() => greeting(textFor(s, c.kind), c));
  const act = (action: "send" | "schedule" | "skip" | "include") =>
    void run(async () => {
      await api("/celebrations/greet", { method: "POST", body: { personId: c.personId, kind: c.kind, action, text: text.trim() } });
      onDone();
      close();
    });
  // A member's own wish starts as a draft in their chat, to send when they are ready.
  const write = () =>
    void run(async () => {
      const chat = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: c.personId } });
      writeDraft(chat.id, text.trim());
      router.push(`/messages/${chat.id}`);
    });
  const empty = !text.trim();
  return (
    <Sheet title={`${c.kind === "birthday" ? "Birthday" : "Anniversary"} · ${c.fullName}`}>
      <div className="sp-hero" style={{ paddingTop: 0 }}>
        <Av id={c.personId} name={c.fullName} s={64} />
        <h2 style={{ fontSize: 20 }}>{greeting("{title_name}", c)}</h2>
        <p>
          {what(c)} · {when(c)}
        </p>
      </div>
      <Lbl htmlFor="ci-ta">Message</Lbl>
      <textarea id="ci-ta" rows={4} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} style={{ borderRadius: 16 }} />
      <Err>{error}</Err>
      {c.state === "sent" ? (
        <p style={{ margin: "10px 4px 0", color: "var(--t2)", fontSize: 14 }}>Already sent.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
          <Btn disabled={busy || empty} onClick={admin ? () => act("send") : write}>{busy ? "One moment…" : admin ? "Send now" : "Send wishes"}</Btn>
          {admin && c.daysUntil > 0 && c.state !== "scheduled" && (
            <Btn alt disabled={busy || empty} onClick={() => act("schedule")}>
              Schedule for {c.daysUntil === 1 ? "tomorrow" : when(c)} at {hourLabel(s.hour)}
            </Btn>
          )}
          {admin && (
            <Btn alt disabled={busy} onClick={() => act(c.state === "skipped" ? "include" : "skip")}>{c.state === "skipped" ? "Include again" : "Skip this year"}</Btn>
          )}
        </div>
      )}
    </Sheet>
  );
}
