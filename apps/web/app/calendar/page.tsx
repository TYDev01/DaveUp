"use client";
// The team calendar: a month of meetings, events, classes, tasks, one-to-ones
// and celebrations. Tap a day to see it; leaders can schedule from there.
import { useMemo, useState } from "react";
import type { CalendarItemDto, CalendarKind } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { ScheduleMeeting } from "@/components/spaces/Meetings";
import { Btn, Chips, Empty, Grp, Ic, IconBtn, Row, Sec, Skel, View, useLayers, type IcName } from "@/components/spaces/kit";
import { useSpaces } from "@/components/spaces/live";
import { useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { useGuard } from "@/lib/session";

type Filter = "all" | "meetings" | "events" | "tasks" | "celebrations";
const GROUP: Record<CalendarKind, Exclude<Filter, "all">> = { meeting: "meetings", one_to_one: "meetings", event: "events", class: "events", task: "tasks", celebration: "celebrations" };
const FILTERS = [["all", "All"], ["meetings", "Meetings"], ["events", "Events and classes"], ["tasks", "Tasks"], ["celebrations", "Celebrations"]] as const;
const ICON: Record<CalendarKind, IcName> = { meeting: "video", one_to_one: "users", event: "flag", class: "file", task: "check", celebration: "cake" };
const COLOUR: Record<Exclude<Filter, "all">, string> = { meetings: "var(--ac)", events: "#2FB574", tasks: "#E5A33B", celebrations: "#E06C9F" };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const noon = (day: string) => new Date(`${day}T12:00`);
const time = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const longDay = (day: string) => noon(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

/** The first day of the week where this person is (0 Sunday); Monday when the browser does not say. */
function firstDay(): number {
  try {
    const l = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7;
  } catch {
    return 1;
  }
}

/** Every local day an item covers, within the days shown. */
function daysOf(i: CalendarItemDto, from: string, to: string): string[] {
  if (i.startsAt) return [iso(new Date(i.startsAt))];
  const out: string[] = [];
  const last = i.until! < to ? i.until! : to;
  for (const d = noon(i.on! > from ? i.on! : from); iso(d) <= last; d.setDate(d.getDate() + 1)) out.push(iso(d));
  return out;
}

export default function TeamCalendar() {
  const { ready } = useGuard("member");
  if (!ready) return <Loading />;
  return (
    <Screen fill nav>
      <div className="sp">
        <Month />
      </div>
    </Screen>
  );
}

function Month() {
  const { can } = useSpaces();
  const { open } = useLayers();
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [day, setDay] = useState(() => iso(new Date()));
  const [filter, setFilter] = useState<Filter>("all");
  const start = useMemo(firstDay, []);

  // Whole weeks, so the grid has no holes.
  const days = useMemo(() => {
    const lead = (month.getDay() - start + 7) % 7;
    const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, i) => iso(new Date(month.getFullYear(), month.getMonth(), 1 - lead + i)));
  }, [month, start]);
  const from = days[0]!;
  const to = days[days.length - 1]!;
  const res = useApi<CalendarItemDto[]>(`/calendar?from=${from}&to=${to}`);
  useRealtimeEvent((e) => e.type === "conversation" && void res.reload());

  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItemDto[]>();
    for (const i of res.data ?? []) {
      if (filter !== "all" && GROUP[i.kind] !== filter) continue;
      for (const d of daysOf(i, from, to)) m.set(d, [...(m.get(d) ?? []), i]);
    }
    return m;
  }, [res.data, filter, from, to]);

  const today = iso(new Date());
  const show = (m: Date) => {
    setMonth(m);
    setDay(today.slice(0, 7) === iso(m).slice(0, 7) ? today : iso(m));
  };
  const shift = (n: number) => show(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const pick = (d: string) => {
    setDay(d);
    if (d.slice(0, 7) !== iso(month).slice(0, 7)) setMonth(new Date(noon(d).getFullYear(), noon(d).getMonth(), 1));
  };
  const schedule = () => open(() => <ScheduleMeeting on={day} onMade={() => void res.reload()} />);
  const items = byDay.get(day) ?? [];

  return (
    <View title="Calendar" back="/tools" right={can.lead && <IconBtn fill n="plus" label="Schedule a meeting" onClick={schedule} />}>
      <Chips items={FILTERS} value={filter} onChange={setFilter} />
      <Grp style={{ padding: "10px 10px 12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <IconBtn n="back" s={20} label="Previous month" onClick={() => shift(-1)} />
          <h2 aria-live="polite" style={{ flex: 1, margin: 0, textAlign: "center", fontSize: 17, fontWeight: 700 }}>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
          {today.slice(0, 7) !== iso(month).slice(0, 7) && (
            <button type="button" onClick={() => show(new Date(new Date().getFullYear(), new Date().getMonth(), 1))} style={{ minHeight: 44, padding: "0 10px", color: "var(--ac)", fontSize: 14, fontWeight: 700 }}>
              Today
            </button>
          )}
          <IconBtn n="chev" s={20} label="Next month" onClick={() => shift(1)} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 2, textAlign: "center" }}>
          {days.slice(0, 7).map((d) => (
            <span key={d} aria-hidden style={{ padding: "4px 0", color: "var(--t2)", fontSize: 12, fontWeight: 600 }}>{noon(d).toLocaleDateString(undefined, { weekday: "short" })}</span>
          ))}
          {days.map((d) => {
            const has = byDay.get(d) ?? [];
            const on = d === day;
            const outside = d.slice(0, 7) !== iso(month).slice(0, 7);
            return (
              <button
                key={d}
                type="button"
                onClick={() => pick(d)}
                aria-pressed={on}
                aria-current={d === today ? "date" : undefined}
                aria-label={`${longDay(d)}, ${has.length === 0 ? "nothing" : has.length === 1 ? "1 item" : `${has.length} items`}`}
                style={{ height: 48, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 14, fontSize: 15, fontWeight: on || d === today ? 800 : 500, background: on ? "var(--br)" : undefined, color: on ? "#fff" : outside ? "var(--t2)" : "var(--tx)", boxShadow: d === today && !on ? "inset 0 0 0 1.5px var(--ac)" : undefined }}
              >
                {Number(d.slice(8))}
                <span aria-hidden style={{ display: "flex", gap: 3, height: 5 }}>
                  {[...new Set(has.map((i) => GROUP[i.kind]))].map((g) => (
                    <i key={g} style={{ width: 5, height: 5, borderRadius: 3, background: on ? "#fff" : COLOUR[g] }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </Grp>

      <Sec>{day === today ? `Today, ${longDay(day)}` : longDay(day)}</Sec>
      {!res.data || (res.loading && !items.length) ? (
        res.error ? <Empty n="wifi" title="Could not load the calendar">{res.error.message}</Empty> : <Skel />
      ) : !items.length ? (
        <Empty n="cal" title="Nothing on this day" action={can.lead && day >= today ? <Btn half onClick={schedule}>Schedule a meeting</Btn> : undefined}>
          {filter === "all" ? "Meetings, events, tasks and celebrations show up here." : "Choose All to see everything on this day."}
        </Empty>
      ) : (
        <Grp>
          {items.map((i) => (
            <Row
              key={`${i.kind}${i.id}`}
              href={i.href}
              lead={<span className="sp-av sq s1" style={{ width: 44, height: 44, color: COLOUR[GROUP[i.kind]] }}><Ic n={ICON[i.kind]} s={20} /></span>}
              title={i.done ? <s>{i.title}</s> : i.title}
              sub={[i.done ? "Done" : i.startsAt ? `${i.kind === "task" ? "Due " : ""}${time(i.startsAt)}` : i.kind === "task" ? "Due" : null, i.minutes ? `${i.minutes} min` : null, i.detail].filter(Boolean).join(" · ")}
            />
          ))}
        </Grp>
      )}
    </View>
  );
}
