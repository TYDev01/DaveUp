"use client";
// Reminders (V3 "rem"): alarms for prayer, a task or the weekly growth plan.
// Kept on this device; they ring while DaveUp is open.
import { useEffect, useState } from "react";
import { Button, Loading, Screen, Sheet, inputClass } from "@/components/ui";
import { Empty, Group, ICONS, Ico, Item, PageHead, Sec, Switch } from "@/components/care/kit";
import { useGuard } from "@/lib/session";
import {
  LINK_LABEL,
  REPEAT_LABEL,
  localDay,
  nextRing,
  ringLabel,
  useReminders,
  useRing,
  type Reminder,
  type ReminderLink,
  type ReminderType,
  type Repeat,
} from "@/lib/reminders";

const SUGGESTIONS: Pick<Reminder, "title" | "time" | "repeat" | "link">[] = [
  { title: "Morning prayer", time: "06:30", repeat: "daily", link: "none" },
  { title: "Evening gratitude", time: "21:00", repeat: "daily", link: "journal" },
  { title: "Weekly growth plan review", time: "18:00", repeat: "weekends", link: "plan" },
];

function blank(): Reminder {
  return { id: crypto.randomUUID(), title: "", time: "07:00", repeat: "daily", type: "alarm", snoozeMinutes: 10, sound: true, link: "none", on: true, date: localDay(new Date()) };
}

export default function Reminders() {
  const { me, ready } = useGuard("person");
  const [list, save] = useReminders();
  const [edit, setEdit] = useState<Reminder | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");

  useEffect(() => {
    const iv = window.setInterval(() => setNow(new Date()), 30_000);
    setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    return () => window.clearInterval(iv);
  }, []);

  if (!ready || !me) return <Loading />;
  const sorted = [...list].sort((a, b) => a.time.localeCompare(b.time));
  const anyOn = list.some((r) => r.on);
  const put = (r: Reminder) => save(list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]);

  return (
    <Screen nav narrow>
      <PageHead
        title="Reminders"
        back="/tools"
        action={
          <button onClick={() => setEdit(blank())} aria-label="New reminder" className="flex h-11 w-11 items-center justify-center rounded-full bg-[#5B8CFF] text-white">
            <Ico d={ICONS.plus} size={22} />
          </button>
        }
      />

      {!list.length ? (
        <>
          <Empty icon={ICONS.alarm} title="No reminders yet" text="Add one for prayer, a task or your weekly growth plan.">
            <Button onClick={() => setEdit(blank())}>New reminder</Button>
          </Empty>
          <Sec>SUGGESTED</Sec>
          <Group>
            {SUGGESTIONS.map((s) => (
              <Item key={s.title} icon={ICONS.plus} title={s.title} sub={`${s.time} · ${REPEAT_LABEL[s.repeat]}`} onClick={() => setEdit({ ...blank(), ...s })} />
            ))}
          </Group>
        </>
      ) : (
        <>
          {!anyOn && <p className="mb-3 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3 text-[14px] text-ink-muted">Nothing is turned on.</p>}
          <Group>
            {sorted.map((r) => (
              <Item
                key={r.id}
                onClick={() => setEdit(r)}
                lead={<span className={`w-[72px] shrink-0 font-display text-[26px] font-bold tabular-nums ${r.on ? "text-ink" : "text-ink-muted"}`}>{r.time}</span>}
                title={<span className={r.on ? "" : "text-ink-muted"}>{r.title}</span>}
                sub={`${r.repeat === "once" ? `Once${r.date ? ` · ${new Date(`${r.date}T12:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}` : REPEAT_LABEL[r.repeat]} · ${r.type === "alarm" ? "Alarm" : "Notification"}${r.on ? ` · ${ringLabel(nextRing(r, now), now)}` : ""}`}
                trailing={<Switch on={r.on} label={`${r.title} on`} onChange={(on) => put({ ...r, on, snoozeUntil: undefined, ...(on && r.repeat === "once" && (!r.date || r.date < localDay(new Date())) ? { date: localDay(new Date()) } : {}) })} />}
              />
            ))}
          </Group>
        </>
      )}

      <div className="mt-6 space-y-2 px-1 text-[13px] leading-relaxed text-ink-muted">
        <p>Reminders are kept on this device and ring while DaveUp is open in a tab. An alarm fills the screen until you dismiss or snooze it.</p>
        {perm === "default" && (
          <button className="font-semibold text-ink underline-offset-2 hover:underline" onClick={() => void Notification.requestPermission().then(setPerm)}>
            Allow notifications for when DaveUp is in the background
          </button>
        )}
        {perm === "denied" && <p>Notifications are blocked for DaveUp in this browser, so reminders show as a banner inside the app.</p>}
      </div>

      {edit && (
        <Editor
          r={edit}
          isNew={!list.some((x) => x.id === edit.id)}
          onSave={(r) => (put({ ...r, lastFired: undefined, snoozeUntil: undefined }), setEdit(null))}
          onDelete={() => (save(list.filter((x) => x.id !== edit.id)), setEdit(null))}
          onClose={() => setEdit(null)}
        />
      )}
    </Screen>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset className="mb-5">
      <legend className="mb-2 text-[14px] font-semibold text-ink">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={`min-h-[40px] rounded-full px-4 text-[14px] font-semibold ${value === v ? "bg-[#5B8CFF] text-white" : "border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink-muted hover:text-ink"}`}
          >
            {l}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Editor({ r: initial, isNew, onSave, onDelete, onClose }: { r: Reminder; isNew: boolean; onSave: (r: Reminder) => void; onDelete: () => void; onClose: () => void }) {
  const [r, setR] = useState(initial);
  const { test } = useRing();
  const set = <K extends keyof Reminder>(k: K, v: Reminder[K]) => setR((x) => ({ ...x, [k]: v }));
  const valid = r.title.trim().length > 0 && /^\d\d:\d\d$/.test(r.time) && (r.repeat !== "once" || !!r.date);
  return (
    <Sheet title={isNew ? "New reminder" : "Edit reminder"} onClose={onClose}>
      <label htmlFor="rem-title" className="mb-1.5 block text-[14px] font-semibold text-ink">
        Title
      </label>
      <input id="rem-title" className={`${inputClass} mb-5`} maxLength={60} value={r.title} placeholder="Morning prayer" onChange={(e) => set("title", e.target.value)} autoFocus={isNew} />

      <div className="mb-5 grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="rem-time" className="mb-1.5 block text-[14px] font-semibold text-ink">
            Time
          </label>
          <input id="rem-time" type="time" className={inputClass} value={r.time} onChange={(e) => set("time", e.target.value)} />
        </div>
        {r.repeat === "once" && (
          <div>
            <label htmlFor="rem-date" className="mb-1.5 block text-[14px] font-semibold text-ink">
              Day
            </label>
            <input id="rem-date" type="date" className={inputClass} min={localDay(new Date())} value={r.date ?? ""} onChange={(e) => set("date", e.target.value)} />
          </div>
        )}
      </div>

      <Choice<Repeat> label="Repeat" value={r.repeat} onChange={(v) => setR((x) => ({ ...x, repeat: v, date: x.date ?? localDay(new Date()) }))} options={Object.entries(REPEAT_LABEL) as [Repeat, string][]} />
      <Choice<ReminderType>
        label="Reminder type"
        value={r.type}
        onChange={(v) => set("type", v)}
        options={[
          ["alarm", "Alarm"],
          ["notification", "Notification"],
        ]}
      />
      <p className="-mt-3 mb-5 text-[13px] text-ink-muted">{r.type === "alarm" ? "Rings with a full screen until you dismiss or snooze it." : "A quiet banner, or a system notification when DaveUp is in the background."}</p>
      <Choice<number>
        label="Snooze"
        value={r.snoozeMinutes}
        onChange={(v) => set("snoozeMinutes", v)}
        options={[
          [5, "5 min"],
          [10, "10 min"],
          [15, "15 min"],
          [30, "30 min"],
        ]}
      />
      <Choice<ReminderLink> label="Link to" value={r.link} onChange={(v) => set("link", v)} options={Object.entries(LINK_LABEL) as [ReminderLink, string][]} />

      <div className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3">
        <span>
          <span className="block text-[15px] font-semibold text-ink">Sound</span>
          <span className="block text-[13px] text-ink-muted">A soft chime</span>
        </span>
        <Switch on={r.sound} label="Sound" onChange={(v) => set("sound", v)} />
      </div>

      <Button full disabled={!valid} onClick={() => onSave({ ...r, title: r.title.trim(), on: true })}>
        Save reminder
      </Button>
      <div className="mt-3 flex justify-center gap-6">
        <button type="button" className="text-[14.5px] font-semibold text-ink-muted hover:text-ink" onClick={() => test({ ...r, title: r.title.trim() || "Test reminder" })}>
          Test {r.type === "alarm" ? "alarm" : "reminder"} now
        </button>
        {!isNew && (
          <button type="button" className="text-[14.5px] font-semibold text-danger" onClick={onDelete}>
            Delete reminder
          </button>
        )}
      </div>
    </Sheet>
  );
}
