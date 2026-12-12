"use client";
// Celebrations (V3 "celeb"): birthdays coming up in your organization, from
// people who chose to share theirs (day and month only). Tap someone to send
// a greeting as a direct message, written from a template you can edit.
// Templates and "sent" or "skipped" marks are kept on this device.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { DEFAULT_BIRTHDAY_TEMPLATE, greetingFor, type CelebrationDto, type ConversationDetailDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen, Sheet, inputClass } from "@/components/ui";
import { Avatar } from "@/components/home/line/model";
import { Empty, Group, ICONS, Ico, Item, PageHead, Sec } from "@/components/care/kit";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const TPL_KEY = "daveup.celeb.template";
const MARK_KEY = "daveup.celeb.marks";
type Mark = "sent" | "skipped";

/** Marks are per person and per year, so next year starts fresh. */
function useMarks(churchId: string | undefined) {
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const key = `${MARK_KEY}.${churchId ?? "none"}`;
  useEffect(() => {
    try {
      setMarks(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      setMarks({});
    }
  }, [key]);
  const set = useCallback(
    (id: string, m: Mark | null) =>
      setMarks((prev) => {
        const next = { ...prev };
        if (m) next[id] = m;
        else delete next[id];
        localStorage.setItem(key, JSON.stringify(next));
        return next;
      }),
    [key],
  );
  return { marks, set };
}

const markId = (c: CelebrationDto) => `${c.personId}:${c.on}`;

function when(c: CelebrationDto): string {
  if (c.daysUntil === 0) return "Today";
  if (c.daysUntil === 1) return "Tomorrow";
  return new Date(`${c.on}T12:00:00`).toLocaleDateString(undefined, { weekday: c.daysUntil <= 7 ? "long" : undefined, day: "numeric", month: "long" });
}

export default function Celebrations() {
  const { me, ready } = useGuard("member");
  const list = useApi<CelebrationDto[]>(ready ? "/celebrations" : null);
  const { marks, set } = useMarks(me?.membership?.churchId);
  const [template, setTemplate] = useState(DEFAULT_BIRTHDAY_TEMPLATE);
  const [open, setOpen] = useState<CelebrationDto | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const t = localStorage.getItem(TPL_KEY);
    if (t) setTemplate(t);
  }, []);
  const saveTemplate = (t: string) => {
    setTemplate(t);
    if (t.trim() && t !== DEFAULT_BIRTHDAY_TEMPLATE) localStorage.setItem(TPL_KEY, t);
    else localStorage.removeItem(TPL_KEY);
  };

  const all = list.data ?? [];
  const groups = useMemo(
    () =>
      [
        ["TODAY", all.filter((c) => c.daysUntil === 0)],
        ["THIS WEEK", all.filter((c) => c.daysUntil > 0 && c.daysUntil <= 7)],
        ["LATER", all.filter((c) => c.daysUntil > 7)],
      ] as const,
    [all],
  );

  if (!ready || !me) return <Loading />;
  const mine = me.person.birthday;

  return (
    <Screen nav narrow>
      <PageHead title="Celebrations" back="/tools" sub="Birthdays coming up in the next two months. Send a greeting on the day." />

      <Group>
        <Item icon={ICONS.edit} title="Message template" sub="Uses name and title fields" onClick={() => setEditing(true)} />
        <Item
          icon={ICONS.cake}
          title={mine ? "Your birthday" : "Add your birthday"}
          sub={mine ? `${new Date(2000, mine.month - 1, mine.day).toLocaleDateString(undefined, { day: "numeric", month: "long" })} · ${me.person.birthdayVisible ? "Shown to your organization" : "Hidden"}` : "Day and month only. We never ask for the year."}
          href="/profile#birthday"
        />
      </Group>

      {list.loading && !list.data ? (
        <Loading />
      ) : list.error ? (
        <p className="py-10 text-center text-[15px] text-ink-muted">Celebrations could not load. Try again in a moment.</p>
      ) : !all.length ? (
        <Empty icon={ICONS.cake} title="No celebrations coming up" text="Birthdays people choose to share appear here." />
      ) : (
        groups.map(([title, items]) =>
          items.length ? (
            <section key={title}>
              <Sec>{title}</Sec>
              <Group>
                {items.map((c) => {
                  const m = marks[markId(c)];
                  return (
                    <Item
                      key={c.personId}
                      onClick={c.isMe ? undefined : () => setOpen(c)}
                      lead={<Avatar name={c.fullName} seed={c.personId} size={44} />}
                      title={c.isMe ? `${c.fullName} (you)` : c.fullName}
                      sub={`Birthday · ${when(c)}`}
                      trailing={
                        c.isMe ? (
                          <span className="text-[20px]" aria-hidden>
                            🎉
                          </span>
                        ) : (
                          <span className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-bold ${m ? "border border-[var(--glass-line)] text-ink-muted" : "bg-[#5B8CFF]/15 text-[#8FB0FF]"}`}>
                            {m === "sent" ? "Sent" : m === "skipped" ? "Skipped" : (
                              <>
                                <Ico d={ICONS.gift} size={14} /> Wish
                              </>
                            )}
                          </span>
                        )
                      }
                    />
                  );
                })}
              </Group>
            </section>
          ) : null,
        )
      )}

      <p className="mt-6 px-1 text-[13px] leading-relaxed text-ink-muted">
        People can hide their birthday in <Link href="/profile#birthday" className="font-semibold text-ink underline-offset-2 hover:underline">their profile</Link>. Hidden dates never appear here.
      </p>

      {open && <WishSheet c={open} template={template} mark={marks[markId(open)]} onMark={(m) => set(markId(open), m)} onClose={() => setOpen(null)} />}
      {editing && <TemplateSheet value={template} onSave={saveTemplate} onClose={() => setEditing(false)} sample={all.find((c) => !c.isMe) ?? null} />}
    </Screen>
  );
}

function WishSheet({ c, template, mark, onMark, onClose }: { c: CelebrationDto; template: string; mark: Mark | undefined; onMark: (m: Mark | null) => void; onClose: () => void }) {
  const [text, setText] = useState(() => greetingFor(template, c));
  const { busy, error, run } = useAction();
  const send = () =>
    run(async () => {
      const conv = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: c.personId } });
      await api(`/conversations/${conv.id}/messages`, { method: "POST", body: { body: text.trim(), clientId: crypto.randomUUID() } });
      onMark("sent");
      onClose();
    });
  return (
    <Sheet title={`Birthday · ${c.fullName.split(/\s+/)[0]}`} onClose={onClose}>
      <div className="mb-5 flex flex-col items-center text-center">
        <Avatar name={c.fullName} seed={c.personId} size={64} />
        <p className="mt-3 font-display text-[20px] font-bold text-ink">{c.title ? `${c.title} ${c.fullName}` : c.fullName}</p>
        <p className="text-[14px] text-ink-muted">Birthday · {when(c)}</p>
      </div>
      <label htmlFor="wish" className="mb-1.5 block text-[14px] font-semibold text-ink">
        Message
      </label>
      <textarea id="wish" rows={4} className={`${inputClass} rounded-2xl`} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
      {mark === "sent" && <p className="mt-2 text-[13.5px] text-ink-muted">Already sent. Sending again adds another message.</p>}
      <ErrorText>{error}</ErrorText>
      <Button full className="mt-4" disabled={busy || !text.trim()} onClick={() => void send()}>
        {busy ? "Sending…" : "Send wishes"}
      </Button>
      <p className="mt-2 text-center text-[13px] text-ink-muted">Goes as a private message from you.</p>
      <div className="mt-4 flex justify-center">
        {mark === "skipped" ? (
          <button className="text-[14.5px] font-semibold text-ink-muted hover:text-ink" onClick={() => (onMark(null), onClose())}>
            Include again
          </button>
        ) : mark !== "sent" ? (
          <button className="text-[14.5px] font-semibold text-ink-muted hover:text-ink" onClick={() => (onMark("skipped"), onClose())}>
            Skip this year
          </button>
        ) : null}
      </div>
    </Sheet>
  );
}

const FIELDS: [string, string][] = [
  ["preferred_name", "Preferred name"],
  ["title_name", "Title and name"],
  ["first_name", "First name"],
];

function TemplateSheet({ value, onSave, onClose, sample }: { value: string; onSave: (t: string) => void; onClose: () => void; sample: CelebrationDto | null }) {
  const [t, setT] = useState(value);
  // Where the caret was last in the box; fields go at the end until it is placed.
  const caret = useRef<[number, number] | null>(null);
  const who = sample ?? { fullName: "Sarah Johnson", preferredName: null, title: "Sister" };
  const remember = (e: { currentTarget: HTMLTextAreaElement }) => (caret.current = [e.currentTarget.selectionStart, e.currentTarget.selectionEnd]);
  const insert = (f: string) => {
    const [at, end] = caret.current ?? [t.length, t.length];
    const field = `{${f}}`;
    setT(t.slice(0, at) + field + t.slice(end));
    caret.current = [at + field.length, at + field.length];
  };
  return (
    <Sheet title="Message template" onClose={onClose}>
      <label htmlFor="tpl" className="mb-1.5 block text-[14px] font-semibold text-ink">
        Birthday
      </label>
      <textarea id="tpl" rows={4} className={`${inputClass} rounded-2xl`} value={t} onChange={(e) => (setT(e.target.value), remember(e))} onSelect={remember} maxLength={600} />
      <div className="mt-2 flex flex-wrap gap-2">
        {FIELDS.map(([f, label]) => (
          <button key={f} onClick={() => insert(f)} className="rounded-full border border-[var(--glass-line)] bg-[var(--glass-fill)] px-3 py-1.5 text-[13px] font-semibold text-ink hover:bg-[var(--glass-fill-hover)]">
            + {label}
          </button>
        ))}
      </div>
      <div className="mt-4 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3">
        <p className="text-[12px] text-ink-muted">Preview for {who.fullName}</p>
        <p className="mt-1 text-[14.5px] leading-relaxed text-ink">{greetingFor(t, who)}</p>
      </div>
      <div className="mt-5 flex gap-3">
        <Button variant="secondary" onClick={() => setT(DEFAULT_BIRTHDAY_TEMPLATE)}>
          Reset
        </Button>
        <Button full onClick={() => (onSave(t), onClose())} disabled={!t.trim()}>
          Save
        </Button>
      </div>
    </Sheet>
  );
}
