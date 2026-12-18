"use client";
// Home (V3 "Your Line"). You at the centre of a starfield: your discipler and
// favourites on the inner ring, the rest of your line on the outer ring, the
// line numbers at the top and what is next at the bottom. Tap a face for their
// card; tap the number beside a face to open that person's own line.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LINE_MAX_FAVORITES, MAX_ACTIVE_DISCIPLES, type AssessmentHubDto, type JournalListDto, type LineBranchDto, type LineDto, type MeDto, type RelationshipDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { Constellation } from "@/components/glass";
import { OrgSheetButton } from "@/components/OrgSwitcher";
import { useActivityUnread } from "@/lib/activity";
import { QuickActions } from "@/components/home/QuickActions";
import { ViewSwitch } from "@/components/home/ViewSwitch";
import { Avatar, fromLine, useFavorites, type OrbitPerson } from "./model";
import { Orbit, type RingSpec, type Zone } from "./Orbit";
import { StatChips } from "./StatChips";
import { PersonCard, type CardSubject } from "./PersonCard";
import { DisciplesSheet } from "./DisciplesSheet";
import { UpNextCarousel, UpNextList, useUpNext } from "./UpNext";
import { MusicBar } from "@/components/music/Music";
import { music } from "@/components/music/engine";

const ANG_IN = [-135, -45, 45, 135];
// Nine seats with a gap at the top, where the stats sit.
const ANG_OUT = Array.from({ length: 9 }, (_, i) => -70 + i * 40);

export function LineView({
  me,
  line,
  rels,
  hub,
  journal,
  focus = false,
  onFocus,
  onChanged,
  update,
}: {
  me: MeDto;
  line: LineDto;
  rels: RelationshipDto[];
  hub: AssessmentHubDto | null;
  journal: JournalListDto | null;
  /** Focus mode: only the orbit and the music bar. */
  focus?: boolean;
  onFocus?: (on: boolean) => void;
  /** Something changed (a request approved or declined): load the line again. */
  onChanged?: () => void;
  /** An announcement card from DaveUp, shown under the line numbers. */
  update?: ReactNode;
}) {
  const router = useRouter();
  const activity = useActivityUnread();
  const fav = useFavorites(me.membership?.churchId, line.line, line.favorites);
  const items = useUpNext(me, rels, hub, journal);
  const [selected, setSelected] = useState<string | null>(null);
  const [drill, setDrill] = useState<string[]>([]);
  const [branch, setBranch] = useState<LineBranchDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [disciplesOpen, setDisciplesOpen] = useState(false);
  const isDiscipler = me.disciplerStatus === "approved";
  const myName = me.person.fullName ?? "You";

  // The line of the person we have drilled into.
  const top = drill.at(-1) ?? null;
  useEffect(() => {
    setBranch(null);
    if (!top) return;
    let live = true;
    api<LineBranchDto>(`/line/${top}`)
      .then((b) => live && setBranch(b))
      .catch(() => {
        if (!live) return;
        setDrill((d) => d.slice(0, -1));
        say("That line is not available");
      });
    return () => {
      live = false;
    };
  }, [top]);

  const say = (m: string) => {
    setNotice(m);
    window.setTimeout(() => setNotice((n) => (n === m ? null : n)), 3200);
  };

  // Who sits where.
  const people = useMemo(() => line.line.map((p) => fromLine(p, "line")), [line.line]);
  const discipler = line.discipler ? fromLine(line.discipler, "discipler") : null;
  const favs = fav.ids.map((id) => people.find((p) => p.personId === id)!).filter(Boolean);
  const rest = people.filter((p) => !fav.ids.includes(p.personId));

  let inner: RingSpec | null;
  let outer: RingSpec | null;
  if (top) {
    const kids = (branch?.line ?? []).map((p) => fromLine(p, "branch"));
    const n = Math.max(1, kids.length);
    const angles = Array.from({ length: n }, (_, i) => -90 + (i * 360) / n);
    const spec: RingSpec = { slots: kids.length ? kids : [null], angles, emptyLabel: () => "No disciples yet" };
    inner = n <= 5 ? spec : null;
    outer = n <= 5 ? null : spec;
  } else {
    inner = {
      slots: [discipler, ...Array.from({ length: LINE_MAX_FAVORITES }, (_, i) => favs[i] ?? null)],
      angles: ANG_IN,
      discSeat: true,
      emptyLabel: (i) => (i === 0 ? "Choose a discipler" : "Add a favourite"),
    };
    // Nine seats; more people (a full line with few favourites) spread over the same arc.
    const seats = Math.max(ANG_OUT.length, rest.length);
    outer = {
      slots: Array.from({ length: seats }, (_, i) => rest[i] ?? null),
      angles: seats === ANG_OUT.length ? ANG_OUT : Array.from({ length: seats }, (_, i) => -70 + (i * 320) / (seats - 1)),
      emptyLabel: () => (isDiscipler ? "Invite someone to disciple" : "Disciple others"),
    };
  }

  const all: OrbitPerson[] = top ? (branch?.line ?? []).map((p) => fromLine(p, "branch")) : [...(discipler ? [discipler] : []), ...people];
  const centreKey = top ?? "me";
  const subject: CardSubject | null =
    selected === centreKey
      ? top && branch
        ? { kind: "person", p: { personId: branch.person.personId, name: branch.person.fullName, disciples: branch.stats.line, relationshipId: null, status: null, role: branch.person.generation === 1 ? "line" : "branch" }, generation: branch.person.generation + 1, by: branch.parent.isMe ? undefined : branch.parent.fullName }
        : top
          ? null
          : { kind: "me", name: myName, seed: me.person.id, myRelationshipId: line.discipler?.relationshipId ?? null }
      : (() => {
          const p = all.find((x) => x.personId === selected);
          if (!p) return null;
          return p.role === "branch" && branch ? { kind: "person", p, generation: branch.person.generation + 1, by: branch.person.fullName } : { kind: "person", p };
        })();

  // A person who is in your own line keeps their relationship details even when seen from a drill.
  const cardPerson = subject?.kind === "person" ? (people.find((x) => x.personId === subject.p.personId) ?? subject.p) : null;
  const card: CardSubject | null = subject?.kind === "person" && cardPerson ? { ...subject, p: cardPerson } : subject;

  const onEmpty = (zone: Zone, i: number) => {
    if (top) return;
    if (zone === "in" && i === 0) return router.push("/disciplers");
    if (zone === "in") {
      if (rest.length === 0) return onEmpty("out", 0);
      return say("Tap someone in your line, then the star, to keep them close");
    }
    if (line.stats.line >= MAX_ACTIVE_DISCIPLES) return say(`Your line is full (${MAX_ACTIVE_DISCIPLES})`);
    router.push(isDiscipler ? "/invite" : "/discipler-request");
  };

  const openLine = (p: OrbitPerson) => {
    setSelected(null);
    setDrill((d) => [...d, p.personId]);
  };

  // ---- Focus mode: double-tap empty space, the quick action, or Esc to leave ----
  const lastTap = useRef(0);
  const setFocus = (on: boolean) => {
    if (!onFocus || on === focus) return;
    onFocus(on);
    if (on) say("Focus mode. Double-tap empty space to leave.");
    else music().pause();
  };
  const onBackground = () => {
    setSelected(null);
    const now = performance.now();
    if (now - lastTap.current < 320) {
      lastTap.current = 0;
      setFocus(!focus);
    } else lastTap.current = now;
  };
  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) setFocus(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  // Leaving Home stops the music, as leaving focus mode does.
  useEffect(() => () => music().pause(), []);

  // Dragged between the rings: in or out of the favourites.
  const moveRing = (p: OrbitPerson, to: Zone, swapWith: string | null) => {
    const first = p.name.split(/\s+/)[0];
    if (to === "in") {
      const out = swapWith ? people.find((x) => x.personId === swapWith) : null;
      if (!fav.place(p.personId, true, swapWith)) return say(`The inner ring holds ${LINE_MAX_FAVORITES}. Drop onto someone to swap.`);
      say(out ? `${first} swapped in for ${out.name.split(/\s+/)[0]}` : `${first} is on your inner ring`);
    } else {
      fav.place(p.personId, false);
      say(`${first} moved to the outer ring`);
    }
  };

  const toggleFav = (p: OrbitPerson) => {
    if (!fav.toggle(p.personId)) say(`You can keep ${LINE_MAX_FAVORITES} favourites. Remove one first.`);
  };

  const cardNode = card && (
    <PersonCard
      key={card.kind === "me" ? "me" : card.p.personId}
      subject={card}
      favorite={card.kind === "person" ? fav.ids.includes(card.p.personId) : undefined}
      onFavorite={card.kind === "person" && card.p.role === "line" && people.some((x) => x.personId === card.p.personId) ? () => toggleFav(card.p) : undefined}
      onDrill={card.kind === "person" && card.p.disciples > 0 && card.p.personId !== top ? () => openLine(card.p) : undefined}
      onClose={() => setSelected(null)}
    />
  );

  const stats = top ? branch?.stats : line.stats;
  const centre = top
    ? { name: branch?.person.fullName ?? "…", seed: top, tag: (branch?.person.fullName ?? "").split(/\s+/)[0] || "…", selected: selected === centreKey }
    : { name: myName, seed: me.person.id, tag: "You", selected: disciplesOpen, label: "You. Open your disciples" };

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      <Constellation density={0.9} className="pointer-events-none absolute inset-0 h-full w-full" />

      {/* Phones and tablets: the organization, messages and you. The desktop header has these. */}
      <header className={`relative z-10 items-center justify-between gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] md:hidden ${focus ? "hidden" : "flex"}`}>
        <div className="min-w-0">
          <OrgSheetButton me={me} look="tile" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/activity" aria-label={activity > 0 ? `Notifications, ${activity} new` : "Notifications"} className="relative flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" />
              <path d="M10 20a2 2 0 0 0 4 0" />
            </svg>
            {activity > 0 && <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-glow px-1 text-center text-[11px] font-extrabold leading-5 text-[#07090F]">{activity > 99 ? "99+" : activity}</span>}
          </Link>
          <Link href="/account" aria-label="Your account" className="rounded-full border-2 border-white/40">
            <Avatar name={myName} seed={me.person.id} size={40} />
          </Link>
        </div>
      </header>

      <div className={`relative z-10 items-start justify-between gap-3 px-4 md:px-8 md:pt-6 ${focus ? "pt-[max(0.75rem,env(safe-area-inset-top))]" : "pt-3"} ${focus && !top ? "hidden" : "flex"}`}>
        {top ? (
          <button onClick={() => (setSelected(null), setDrill((d) => d.slice(0, -1)))} className="glass-pill flex min-h-[44px] items-center gap-2 rounded-2xl py-1.5 pl-2 pr-3.5 text-left">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 6l-6 6 6 6" />
            </svg>
            <span>
              <b className="block text-[13.5px] font-bold text-ink">{branch ? `${branch.person.fullName.split(/\s+/)[0]}'s line` : "Opening…"}</b>
              <em className="block text-[11.5px] not-italic text-ink-muted">{branch ? `Generation ${branch.person.generation + 1}` : " "}</em>
            </span>
          </button>
        ) : (
          <div className="flex flex-col gap-3 md:gap-4">
            <ViewSwitch tone="theme" on="team" onPitch={() => router.push("/home/pitch")} className="self-start" />
            <div className="hidden md:block">
            <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-accent">Your line</p>
            <p className="font-display text-[22px] font-bold tracking-tight text-ink">{line.stats.line === 0 ? "Start your line" : `${line.stats.trybe} ${line.stats.trybe === 1 ? "person" : "people"} across ${line.stats.generations} ${line.stats.generations === 1 ? "generation" : "generations"}`}</p>
            </div>
          </div>
        )}
        <div className="ml-auto">{stats && !focus && <StatChips stats={stats} of={top ? branch?.person.fullName.split(/\s+/)[0] : undefined} />}</div>
      </div>

      {update && !focus && !top && <div className="relative z-10 shrink-0 px-4 pt-3 md:px-8 lg:max-w-[720px]">{update}</div>}

      <div className={`relative z-0 flex min-h-0 flex-1 lg:grid lg:gap-6 lg:px-8 ${focus ? "lg:grid-cols-1 lg:pb-2" : "lg:grid-cols-[minmax(0,1fr)_380px] lg:pb-8"}`}>
        <div className="relative min-h-0 flex-1">
          <Orbit
            label={top ? `${branch?.person.fullName ?? ""}'s line` : "Your line, orbiting around you"}
            center={centre}
            inner={inner}
            outer={outer}
            selected={selected}
            onSelect={(p) => setSelected((s) => (s === p.personId ? null : p.personId))}
            onCenter={() => {
              // You, the leader, at the centre of your own orbit: open "Your disciples".
              if (!top) {
                setSelected(null);
                return setDisciplesOpen(true);
              }
              setSelected((s) => (s === centreKey ? null : centreKey));
            }}
            onEmpty={onEmpty}
            onDrill={openLine}
            onBackground={onBackground}
            onMove={top ? undefined : moveRing}
            onDragging={(on) => on && setNotice(null)}
          />
          {notice && (
            <p role="status" className="pointer-events-none absolute inset-x-0 bottom-3 mx-auto w-max max-w-[90%] rounded-full border border-[var(--glass-line)] bg-[var(--sheet-bg)] px-4 py-2 text-center text-[13px] font-medium text-ink shadow-glass backdrop-blur-xl">
              {notice}
            </p>
          )}
        </div>
        <aside className={`hidden min-h-0 flex-col gap-4 overflow-y-auto pt-2 ${focus ? "" : "lg:flex"}`}>
          {cardNode}
          <UpNextList items={items} />
        </aside>
      </div>

      {/* Phones and tablets: the card replaces "Up next" while someone is selected. */}
      {(card || !focus) && (
        <div className={`relative z-10 shrink-0 pb-2 ${focus ? "" : "lg:hidden"} ${card ? "px-4 pt-3" : "pr-[92px] md:pr-[108px]"}`}>{card ? cardNode : <UpNextCarousel items={items} />}</div>
      )}

      {focus && (
        <>
          <button
            onClick={() => setFocus(false)}
            aria-label="Leave focus mode"
            title="Leave focus mode"
            className="absolute right-4 top-[max(0.75rem,env(safe-area-inset-top))] z-20 flex h-11 w-11 items-center justify-center rounded-full border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink backdrop-blur-md hover:bg-[var(--glass-fill-hover)] md:right-8 md:top-6"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
            </svg>
          </button>
          <div className="relative z-10 flex shrink-0 justify-center pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
            <MusicBar />
          </div>
        </>
      )}

      <QuickActions hidden={!!card || focus} />
      {disciplesOpen && <DisciplesSheet me={me} line={line} rels={rels} onClose={() => setDisciplesOpen(false)} onChanged={() => onChanged?.()} />}
    </div>
  );
}
