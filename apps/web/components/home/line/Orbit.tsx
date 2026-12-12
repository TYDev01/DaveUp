"use client";
// The orbit on Home (V3 "Your Line"): you at the centre, an inner ring of four
// (your discipler and three favourites) and an outer ring for the rest of your
// line. The rings turn slowly in opposite directions; faces stay upright. Grab
// the space between faces to swing a ring. Drag a face from one ring to the
// other to move them in or out of your favourites. Rotation stops while you
// point at, focus or drag a face, and never runs with reduced motion.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Avatar, type OrbitPerson } from "./model";

export const R_IN = 106;
export const R_OUT = 170;
const STAGE = 2 * R_OUT + 96;
const SIZE = { in: 56, out: 46 } as const;
const SPEED = { in: 3.6, out: -2.4 } as const; // degrees a second

export type Zone = "in" | "out";

/** Pixels a face must travel before a press becomes a drag. */
const DRAG_START = 6;

interface Drag {
  p: OrbitPerson;
  from: Zone;
  id: number;
  x0: number;
  y0: number;
  /** Pointer position inside the orbit, once dragging. */
  x: number;
  y: number;
  on: boolean;
  target: Zone | null;
  /** The inner face a drop would swap with, when the inner ring is full. */
  swapId: string | null;
}

export interface RingSpec {
  slots: (OrbitPerson | null)[];
  angles: number[];
  /** Label for an empty slot, by index. */
  emptyLabel: (index: number) => string;
  /** Inner-ring slot 0 is the discipler's seat: it gets its own look. */
  discSeat?: boolean;
}

export function Orbit({
  center,
  inner,
  outer,
  selected,
  onSelect,
  onCenter,
  onEmpty,
  onDrill,
  onBackground,
  onMove,
  onDragging,
  label,
}: {
  center: { name: string; seed: string; tag: string; selected: boolean; label?: string };
  inner: RingSpec | null;
  outer: RingSpec | null;
  selected: string | null;
  onSelect: (p: OrbitPerson) => void;
  onCenter: () => void;
  onEmpty: (zone: Zone, index: number) => void;
  onDrill: (p: OrbitPerson) => void;
  onBackground: () => void;
  /** Dropped on the other ring. `swapWith`: the nearest inner face (for a full inner ring). */
  onMove?: (p: OrbitPerson, to: Zone, swapWith: string | null) => void;
  /** A face drag started (true) or ended (false). */
  onDragging?: (on: boolean) => void;
  label: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const rings = useRef<Record<Zone, HTMLDivElement | null>>({ in: null, out: null });
  const motion = useRef({
    ang: { in: Math.random() * 360, out: Math.random() * 360 },
    vel: { in: SPEED.in as number, out: SPEED.out as number },
    hold: false,
    swing: null as null | { zone: Zone; a: number; t: number; v: number; moved: number; id: number },
    scale: 1,
  });

  // Fit the stage to the space we are given.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const k = Math.max(0.58, Math.min(1.5, (w * 0.98) / (2 * R_OUT + 70), h / (2 * R_OUT + 84)));
      motion.current.scale = k;
      if (stage.current) stage.current.style.transform = `translate(-50%, -50%) scale(${k.toFixed(3)})`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Turn the rings. Styles are written directly: no re-render per frame.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let last = performance.now();
    const paint = () => {
      const m = motion.current;
      (["in", "out"] as Zone[]).forEach((z) => {
        const ring = rings.current[z];
        if (!ring) return;
        const a = m.ang[z];
        ring.style.transform = `rotate(${a.toFixed(2)}deg)`;
        ring.querySelectorAll<HTMLElement>("[data-up]").forEach((u) => (u.style.transform = `rotate(${(-a).toFixed(2)}deg)`));
      });
    };
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      if (document.hidden) return;
      const m = motion.current;
      (["in", "out"] as Zone[]).forEach((z) => {
        if (m.swing?.zone === z) return;
        // After a swing, ease back to the resting speed.
        m.vel[z] += (SPEED[z] - m.vel[z]) * (1 - Math.exp(-dt / 1.8));
        if (!(m.hold || reduce) || Math.abs(m.vel[z] - SPEED[z]) > 1) m.ang[z] = (m.ang[z] + m.vel[z] * dt) % 360;
      });
      paint();
    };
    paint();
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // New faces start upright straight away, before the next frame.
  useEffect(() => {
    (["in", "out"] as Zone[]).forEach((z) => {
      const ring = rings.current[z];
      if (!ring) return;
      const a = motion.current.ang[z];
      ring.style.transform = `rotate(${a.toFixed(2)}deg)`;
      ring.querySelectorAll<HTMLElement>("[data-up]").forEach((u) => (u.style.transform = `rotate(${(-a).toFixed(2)}deg)`));
    });
  });

  // ----- drag a face between rings -----
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** Swallows the click that follows a drop, so it does not open the card. */
  const dropped = useRef(0);
  const innerFull = !!inner && inner.slots.every((x) => x);

  const zoneAt = (x: number, y: number): Zone | null => {
    const { dx, dy } = local(x, y);
    const d = Math.hypot(dx, dy);
    if (d < 40 || d > R_OUT + 70) return null;
    return d < (R_IN + R_OUT) / 2 ? "in" : "out";
  };
  /** The inner favourite nearest the pointer (never the discipler's seat). */
  const nearestInner = (x: number, y: number, except: string): string | null => {
    let best: { id: string; d: number } | null = null;
    rings.current.in?.querySelectorAll<HTMLElement>("[data-fav]").forEach((el) => {
      const id = el.dataset.fav!;
      if (id === except) return;
      const r = el.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
      if (!best || d < best.d) best = { id, d };
    });
    return (best as { id: string } | null)?.id ?? null;
  };

  const startDrag = (e: ReactPointerEvent, p: OrbitPerson, from: Zone) => {
    if (!onMove || e.button > 0) return;
    const d: Drag = { p, from, id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0, on: false, target: null, swapId: null };
    dragRef.current = d;
    // No pointer capture yet: capturing here would retarget the click to the
    // wrapper and a plain tap would no longer open the person's card.
  };
  const moveDrag = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return false;
    if (!d.on && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return true;
    if (!d.on) {
      wrap.current?.setPointerCapture(e.pointerId);
      onDragging?.(true);
    }
    const box = wrap.current!.getBoundingClientRect();
    const target = zoneAt(e.clientX, e.clientY);
    const next: Drag = {
      ...d,
      on: true,
      x: e.clientX - box.left,
      y: e.clientY - box.top,
      target,
      swapId: target === "in" && d.from === "out" && innerFull ? nearestInner(e.clientX, e.clientY, d.p.personId) : null,
    };
    motion.current.hold = true;
    dragRef.current = next;
    setDrag(next);
    return true;
  };
  const endDrag = (e: ReactPointerEvent, cancel = false) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return false;
    dragRef.current = null;
    setDrag(null);
    motion.current.hold = false;
    if (d.on) {
      dropped.current = performance.now();
      onDragging?.(false);
      if (!cancel && d.target && d.target !== d.from) onMove?.(d.p, d.target, d.swapId);
    }
    return true;
  };
  const select = (p: OrbitPerson) => {
    if (performance.now() - dropped.current < 400) return;
    onSelect(p);
  };

  // ----- swing -----
  const local = (x: number, y: number) => {
    const r = stage.current!.getBoundingClientRect();
    const k = motion.current.scale;
    return { dx: (x - (r.left + r.width / 2)) / k, dy: (y - (r.top + r.height / 2)) / k };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button > 0 || (e.target as HTMLElement).closest("button")) return;
    const { dx, dy } = local(e.clientX, e.clientY);
    const dist = Math.hypot(dx, dy);
    const has = { in: !!inner, out: !!outer };
    if (dist < 44 || dist > R_OUT + 56 || (!has.in && !has.out)) {
      motion.current.swing = { zone: "in", a: 0, t: performance.now(), v: 0, moved: 0, id: -1 };
      return;
    }
    const zone: Zone = !has.out ? "in" : !has.in ? "out" : dist < (R_IN + R_OUT) / 2 ? "in" : "out";
    motion.current.swing = { zone, a: Math.atan2(dy, dx), t: performance.now(), v: 0, moved: 0, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (moveDrag(e)) return;
    const s = motion.current.swing;
    if (!s || s.id !== e.pointerId) return;
    const { dx, dy } = local(e.clientX, e.clientY);
    const a = Math.atan2(dy, dx);
    let d = a - s.a;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const now = performance.now();
    const deg = (d * 180) / Math.PI;
    motion.current.ang[s.zone] += deg;
    s.v = s.v * 0.55 + (deg / Math.max(0.008, (now - s.t) / 1000)) * 0.45;
    s.moved += Math.abs(deg);
    s.a = a;
    s.t = now;
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (endDrag(e)) return;
    const s = motion.current.swing;
    motion.current.swing = null;
    if (!s) return;
    // A tap on empty space (not a swing) clears the selection.
    if (s.moved < 2) {
      onBackground();
      return;
    }
    const idle = (performance.now() - s.t) / 1000;
    motion.current.vel[s.zone] = idle > 0.12 ? SPEED[s.zone] : Math.max(-1100, Math.min(1100, s.v));
  };

  const hold = (on: boolean) => (motion.current.hold = on);

  return (
    <div
      ref={wrap}
      role="group"
      aria-label={label}
      className="relative h-full w-full touch-none select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => {
        endDrag(e, true);
        motion.current.swing = null;
      }}
      onPointerOver={(e) => hold(!!(e.target as HTMLElement).closest("button"))}
      onPointerLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
    >
      <div ref={stage} style={{ width: STAGE, height: STAGE }} className="absolute left-1/2 top-1/2 origin-center">
        {/* Soft navy light behind the rings. */}
        <div aria-hidden className="pointer-events-none absolute inset-[-8%] rounded-full bg-[radial-gradient(circle,rgb(var(--c-brand)/0.42)_0%,rgb(var(--c-brand)/0.12)_42%,transparent_68%)]" />
        {inner && <Track r={R_IN} dashed={false} hot={drag?.on ? (drag.target === "in" ? (drag.from === "in" ? "same" : "drop") : null) : null} />}
        {outer && <Track r={R_OUT} dashed hot={drag?.on ? (drag.target === "out" ? (drag.from === "out" ? "same" : "drop") : null) : null} />}

        {outer && (
          <Ring ringRef={(el) => (rings.current.out = el)} zone="out" r={R_OUT} spec={outer} selected={selected} onSelect={select} onEmpty={onEmpty} onDrill={onDrill} onGrab={onMove ? startDrag : undefined} lifted={drag?.on ? drag.p.personId : null} swapId={null} />
        )}
        {inner && (
          <Ring ringRef={(el) => (rings.current.in = el)} zone="in" r={R_IN} spec={inner} selected={selected} onSelect={select} onEmpty={onEmpty} onDrill={onDrill} onGrab={onMove ? startDrag : undefined} lifted={drag?.on ? drag.p.personId : null} swapId={drag?.swapId ?? null} />
        )}

        {/* The person at the centre. */}
        <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
          <button
            onClick={onCenter}
            aria-label={center.label ?? center.tag}
            aria-haspopup={center.label ? "dialog" : undefined}
            className={`rounded-full p-[3px] transition-transform focus-visible:outline-none active:scale-95 ${center.selected ? "bg-glow shadow-[0_0_24px_rgb(var(--c-glow)/0.55)]" : "bg-white"}`}
          >
            <Avatar name={center.name} seed={center.seed} size={66} />
          </button>
          <span className="-mt-3 max-w-[120px] truncate rounded-full bg-white px-3 py-0.5 text-[13px] font-bold text-[#07090F] shadow-[0_4px_14px_rgb(0_0_0/0.35)]">{center.tag}</span>
        </div>
      </div>

      {/* The face being dragged follows the pointer. */}
      {drag?.on && (
        <div aria-hidden className="pointer-events-none absolute z-30" style={{ left: drag.x, top: drag.y, transform: "translate(-50%, -50%)" }}>
          <div className={`rounded-full p-[2.5px] shadow-[0_10px_30px_rgb(0_0_0/0.5)] ${drag.target === "in" && drag.from === "out" ? "bg-glow" : "bg-white"}`} style={{ transform: "scale(1.12)" }}>
            <Avatar name={drag.p.name} seed={drag.p.personId} size={52} />
          </div>
          <span className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--sheet-bg)] px-2.5 py-1 text-[12px] font-bold text-ink shadow-glass">
            {drag.target === drag.from || !drag.target
              ? drag.from === "in"
                ? "Drop on the outer ring"
                : "Drop on the inner ring"
              : drag.target === "in"
                ? drag.swapId
                  ? "Swap into favourites"
                  : "Add to favourites"
                : "Move to the outer ring"}
          </span>
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {drag?.on ? `Moving ${drag.p.name}` : ""}
      </p>
    </div>
  );
}

function Track({ r, dashed, hot }: { r: number; dashed: boolean; hot?: "drop" | "same" | null }) {
  return (
    <div
      aria-hidden
      style={{ width: 2 * r, height: 2 * r }}
      className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-[border-color,box-shadow] duration-150 ${
        hot === "drop" ? "border-2 border-solid border-glow shadow-[0_0_24px_rgb(var(--c-glow)/0.45),inset_0_0_24px_rgb(var(--c-glow)/0.25)]" : dashed ? "border-dashed border-ink-faint/40" : "border-ink-faint/30"
      }`}
    />
  );
}

function Ring({
  ringRef,
  zone,
  r,
  spec,
  selected,
  onSelect,
  onEmpty,
  onDrill,
  onGrab,
  lifted,
  swapId,
}: {
  ringRef: (el: HTMLDivElement | null) => void;
  zone: Zone;
  r: number;
  spec: RingSpec;
  selected: string | null;
  onSelect: (p: OrbitPerson) => void;
  onEmpty: (zone: Zone, index: number) => void;
  onDrill: (p: OrbitPerson) => void;
  onGrab?: (e: ReactPointerEvent, p: OrbitPerson, from: Zone) => void;
  lifted: string | null;
  swapId: string | null;
}) {
  const size = zone === "in" ? SIZE.in : SIZE.out;
  // Little lights on the track, turning with the ring.
  const dots = Array.from({ length: 7 }, (_, i) => i * 51 + 14);
  return (
    // The ring layer covers the whole stage: let presses through to the ring below, and catch them only on faces.
    <div ref={ringRef} className="pointer-events-none absolute inset-0 will-change-transform">
      {dots.map((a) => (
        <span key={a} aria-hidden style={place(a, r)} className="absolute left-1/2 top-1/2 -ml-[3px] -mt-[3px] h-1.5 w-1.5 rounded-full bg-ink-faint/50" />
      ))}
      {spec.slots.map((p, i) => (
        <div key={p?.personId ?? `empty-${i}`} style={place(spec.angles[i] ?? 0, r)} className="absolute left-1/2 top-1/2 h-0 w-0">
          <div data-up className="absolute left-0 top-0 h-0 w-0">
            {p ? (
              <Face
                p={p}
                size={size}
                disc={!!spec.discSeat && i === 0}
                fav={zone === "in" && !(spec.discSeat && i === 0)}
                outer={zone === "out"}
                selected={selected === p.personId}
                onSelect={onSelect}
                onDrill={onDrill}
                onGrab={onGrab && !(spec.discSeat && i === 0) ? (e) => onGrab(e, p, zone) : undefined}
                lifted={lifted === p.personId}
                swap={swapId === p.personId}
              />
            ) : (
              <Empty size={size} label={spec.emptyLabel(i)} onClick={() => onEmpty(zone, i)} />
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

const place = (deg: number, r: number): CSSProperties => ({ transform: `rotate(${deg}deg) translateX(${r}px) rotate(${-deg}deg)` });

function Centered({ size, children }: { size: number; children: ReactNode }) {
  return (
    <div style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }} className="pointer-events-auto absolute left-0 top-0">
      {children}
    </div>
  );
}

function Face({
  p,
  size,
  disc,
  fav,
  outer,
  selected,
  onSelect,
  onDrill,
  onGrab,
  lifted,
  swap,
}: {
  p: OrbitPerson;
  size: number;
  disc: boolean;
  fav: boolean;
  /** On the outer ring: never cyan, which marks the inner ring. */
  outer: boolean;
  selected: boolean;
  onSelect: (p: OrbitPerson) => void;
  onDrill: (p: OrbitPerson) => void;
  onGrab?: (e: ReactPointerEvent) => void;
  lifted: boolean;
  swap: boolean;
}) {
  const first = p.name.split(/\s+/)[0] ?? p.name;
  const ring = swap
    ? "bg-warn shadow-[0_0_22px_rgb(var(--c-warn)/0.6)] scale-110"
    : selected
    ? outer
      ? "bg-white shadow-[0_0_22px_rgb(255_255_255/0.45)]"
      : "bg-glow shadow-[0_0_22px_rgb(var(--c-glow)/0.6)]"
    : disc && !outer
      ? "bg-glow/90 shadow-[0_0_18px_rgb(var(--c-glow)/0.45)]"
      : fav
        ? "bg-white"
        : "bg-ink-faint/50";
  return (
    <Centered size={size}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onSelect(p);
        }}
        onPointerDown={onGrab}
        data-fav={fav ? p.personId : undefined}
        style={lifted ? { opacity: 0.3 } : undefined}
        aria-label={`${p.name}${disc ? ", your discipler" : fav ? ", favourite" : ""}`}
        aria-pressed={selected}
        className={`block rounded-full p-[2.5px] transition-transform duration-200 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 ${outer ? "focus-visible:ring-white" : "focus-visible:ring-glow"} focus-visible:ring-offset-2 focus-visible:ring-offset-page active:scale-95 ${ring}`}
      >
        <Avatar name={p.name} seed={p.personId} size={size - 5} className={p.status === "paused" ? "opacity-60" : ""} />
      </button>
      <span className="pointer-events-none absolute left-1/2 top-full mt-1 max-w-[96px] -translate-x-1/2 truncate text-center text-[13px] font-semibold text-ink [text-shadow:0_1px_6px_rgb(var(--c-page))]">{first}</span>
      {p.disciples > 0 && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDrill(p);
          }}
          aria-label={`Open ${first}'s line, ${p.disciples} ${p.disciples === 1 ? "disciple" : "disciples"}`}
          title={`${first} disciples ${p.disciples}`}
          className="absolute -right-2.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1 text-[12px] font-extrabold text-[#07090F] shadow-[0_2px_10px_rgb(0_0_0/0.4)] ring-2 ring-[rgb(var(--c-page))] transition-transform hover:scale-110"
        >
          {p.disciples}
        </button>
      )}
    </Centered>
  );
}

function Empty({ size, label, onClick }: { size: number; label: string; onClick: () => void }) {
  return (
    <Centered size={size}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        aria-label={label}
        title={label}
        className="flex h-full w-full items-center justify-center rounded-full border border-dashed border-ink-faint/60 bg-[var(--glass-fill)] text-ink-muted transition-colors hover:border-glow hover:text-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-glow"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </Centered>
  );
}
