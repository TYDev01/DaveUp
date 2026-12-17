"use client";
// The parts Spaces screens are made of (Dv.html): icons, faces, rows grouped
// in cards, and sheets and full-height panels that slide up, stack, and can be
// pulled down to close.
import "./sp.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PresenceState } from "@daveup/shared";
import { AvatarPhoto } from "@/lib/avatars";
import { IC, type IcName } from "./icons";

export type { IcName };

export function Ic({ n, s = 20, style }: { n: IcName; s?: number; style?: CSSProperties }) {
  return <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={style} dangerouslySetInnerHTML={{ __html: IC[n] }} />;
}

// ---- Faces ----

const PresenceCtx = createContext<(id: string) => PresenceState | null>(() => null);
export const PresenceProvider = PresenceCtx.Provider;

const initials = (name: string) => {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "?") + (p[1]?.[0] ?? "")).toUpperCase();
};

export function Av({ id, name, s = 44, dot = true }: { id?: string | null; name: string; s?: number; dot?: boolean }) {
  const state = useContext(PresenceCtx)(id ?? "");
  const d = s >= 60 ? 16 : s >= 40 ? 12 : 10;
  return (
    <span className="sp-av" style={{ width: s, height: s, fontSize: Math.round(s * 0.36) }} aria-hidden>
      {initials(name)}
      <span className="ph">
        <AvatarPhoto personId={id} />
      </span>
      {dot && s >= 36 && state && <i className={`sp-pr ${state === "online" ? "on" : state === "away" ? "away" : "off"}`} style={{ width: d, height: d }} />}
    </span>
  );
}

/** A square tile with an icon, as rows that are not people have. */
export function Tile({ n, s = 44, accent, soft, children }: { n?: IcName; s?: number; accent?: boolean; soft?: boolean; children?: ReactNode }) {
  return (
    <span className={`sp-av sq${soft ? " s1" : ""}`} style={{ width: s, height: s, fontSize: Math.round(s * 0.46), ...(accent ? { color: "var(--ac)" } : {}) }} aria-hidden>
      {n ? <Ic n={n} s={Math.round(s * 0.46)} /> : children}
    </span>
  );
}

export type SpaceKind = "cell" | "dept" | "general";
export const SPACE_ICON: Record<SpaceKind, IcName> = { general: "mega", dept: "brief", cell: "users" };
export const SPACE_LABEL: Record<SpaceKind, string> = { general: "General", dept: "Department", cell: "Cell" };
export const PURPOSE = { fellowship: "House fellowship", project: "Project team" } as const;
export const spacePhoto = (id: string, v: string) => `/api/spaces/${id}/photo?v=${v}`;

export function SpaceAv({ id, kind, photo, s = 44 }: { id: string; kind: SpaceKind; photo: string | null; s?: number }) {
  const [bad, setBad] = useState<string | null>(null);
  return (
    <span className="sp-av sq" style={{ width: s, height: s, overflow: "hidden" }} aria-hidden>
      <Ic n={SPACE_ICON[kind]} s={Math.round(s * 0.5)} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a small private image behind the session cookie */}
      {photo && bad !== photo && <img src={spacePhoto(id, photo)} alt="" onError={() => setBad(photo)} />}
    </span>
  );
}

export function SupportAv({ s = 44 }: { s?: number }) {
  return (
    <span className="sp-av sq" style={{ width: s, height: s, background: "var(--br)", borderColor: "var(--br)" }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed brand mark at icon size */}
      <img src="/brand/daveup-mark-white.png" alt="" style={{ position: "static", width: "auto", height: Math.round(s * 0.56), borderRadius: 0 }} />
    </span>
  );
}
export function GroupAv({ s = 44 }: { s?: number }) {
  return (
    <span className="sp-av s1" style={{ width: s, height: s }} aria-hidden>
      <Ic n="users" s={Math.round(s * 0.46)} />
    </span>
  );
}

export const members = (n: number) => `${n} member${n === 1 ? "" : "s"}`;

// ---- Rows, cards, controls ----

export const Grp = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <div className="sp-grp" style={style}>{children}</div>;
export const Sec = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <p className="sp-sec" style={style}>{children}</p>;
export const Set = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <div className="sp-set" style={style}>{children}</div>;
export const Note = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => <p style={{ margin: "10px 24px 0", color: "var(--t2)", fontSize: 13, lineHeight: 1.45, ...style }}>{children}</p>;

/** One row of a list: a face, a name, a line under it, and something at the end. */
export function Row({ lead, title, sub, sub2, end, unread, top, href, onClick, onHold, current, small, accent, label }: { lead: ReactNode; title: ReactNode; sub?: ReactNode; sub2?: ReactNode; end?: ReactNode; unread?: boolean; top?: boolean; href?: string; onClick?: () => void; onHold?: () => void; current?: boolean; small?: boolean; accent?: boolean; label?: string }) {
  const hold = useHold(onHold);
  const cls = `sp-row${unread ? " unread" : ""}`;
  const style: CSSProperties = { ...(top ? { alignItems: "flex-start" } : {}), ...(small ? { minHeight: 52 } : {}), ...(!href && !onClick ? { cursor: "default" } : {}) };
  const body = (
    <>
      {lead}
      <span className="mid">
        <span className="t1">
          <span className="n" style={accent ? { color: "var(--ac)" } : undefined}>{title}</span>
        </span>
        {sub && <span className="t2" style={top ? { whiteSpace: "normal" } : undefined}>{sub}</span>}
        {sub2 && <span className="t2" style={{ fontSize: 12 }}>{sub2}</span>}
      </span>
      {end}
    </>
  );
  const extra = onHold ? { "data-hold": 1, ...hold } : {};
  if (href) return <Link href={href} className={cls} style={style} aria-current={current ? "page" : undefined} aria-label={label} draggable={false} {...extra}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls} style={style} aria-label={label} {...extra}>{body}</button>;
  return <div className={cls} style={style}>{body}</div>;
}

/** Touch and hold (or right-click) to open a menu; the tap that follows is ignored. */
function useHold(fn?: () => void) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const at = useRef([0, 0]);
  const fired = useRef(false);
  const stop = () => {
    if (t.current) clearTimeout(t.current);
    t.current = null;
  };
  useEffect(() => stop, []);
  return {
    onPointerDown: (e: PointerEvent) => {
      fired.current = false;
      at.current = [e.clientX, e.clientY];
      stop();
      if (e.button !== 0) return;
      t.current = setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(12);
        fn?.();
      }, 480);
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.abs(e.clientX - at.current[0]!) > 8 || Math.abs(e.clientY - at.current[1]!) > 8) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      stop();
      if (!fired.current) fn?.();
      fired.current = true;
    },
    onClickCapture: (e: MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}

export function Li({ icon, title, sub, end, danger, href, onClick, disabled, pressed }: { icon?: IcName; title: ReactNode; sub?: ReactNode; end?: ReactNode; danger?: boolean; href?: string; onClick?: () => void; disabled?: boolean; pressed?: boolean }) {
  const cls = `sp-li${danger ? " dg" : ""}`;
  const body = (
    <>
      {icon && (
        <span className="ico" style={{ flex: "none", width: 24, display: "flex", justifyContent: "center" }}>
          <Ic n={icon} s={22} />
        </span>
      )}
      <span className="mid">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {end}
    </>
  );
  if (href) return <Link href={href} className={cls} onClick={onClick}>{body}</Link>;
  if (onClick) return <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-pressed={pressed}>{body}</button>;
  return <div className={cls}>{body}</div>;
}
export const Sw = ({ on }: { on: boolean }) => <span className={`sp-sw${on ? " on" : ""}`} aria-hidden />;
export const Rad = ({ on }: { on: boolean }) => <span className={`sp-rad${on ? " on" : ""}`} aria-hidden />;
export const Chev = () => <Ic n="chev" s={18} />;
/** A row that turns something on or off. */
export const Toggle = ({ on, onChange, ...p }: { on: boolean; onChange: (v: boolean) => void; icon?: IcName; title: ReactNode; sub?: ReactNode; disabled?: boolean }) => <Li {...p} onClick={() => onChange(!on)} pressed={on} end={<Sw on={on} />} />;
export const Choice = ({ on, onPick, ...p }: { on: boolean; onPick: () => void; icon?: IcName; title: ReactNode; sub?: ReactNode }) => <Li {...p} onClick={onPick} pressed={on} end={<Rad on={on} />} />;

export function Btn({ children, alt, danger, small, half, href, ...p }: { children: ReactNode; alt?: boolean; danger?: boolean; small?: boolean; half?: boolean; href?: string; onClick?: () => void; disabled?: boolean; type?: "submit" | "button"; style?: CSSProperties }) {
  const cls = `sp-btn${alt ? " alt" : ""}${danger ? " dg" : ""}${small ? " sm" : half ? "" : " full"}`;
  const style = { ...(half ? { flex: 1 } : {}), ...p.style };
  if (href) return <Link href={href} className={cls} style={style} onClick={p.onClick}>{children}</Link>;
  return <button type="button" {...p} className={cls} style={style}>{children}</button>;
}

export function IconBtn({ n, label, href, onClick, fill, count, s = 22, disabled }: { n: IcName; label: string; href?: string; onClick?: () => void; fill?: boolean; count?: number; s?: number; disabled?: boolean }) {
  const cls = `sp-ib${fill ? " fill" : ""}`;
  const body = (
    <>
      <Ic n={n} s={s} />
      {!!count && <span className="sp-dot">{count > 99 ? "99+" : count}</span>}
    </>
  );
  const aria = count ? `${label}, ${count} new` : label;
  return href ? <Link href={href} className={cls} aria-label={aria}>{body}</Link> : <button type="button" className={cls} aria-label={aria} onClick={onClick} disabled={disabled}>{body}</button>;
}

export function Empty({ n, title, children, action }: { n: IcName; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="sp-empty">
      <span className="ico">
        <Ic n={n} s={28} />
      </span>
      <b>{title}</b>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Tabs<T extends string>({ items, value, onChange, style }: { items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; style?: CSSProperties }) {
  return (
    <div className="sp-tabs" role="tablist" style={style}>
      {items.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} className={value === id ? "on" : ""} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}
export function Chips<T extends string>({ items, value, onChange }: { items: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="sp-chips" role="tablist">
      {items.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} className={`sp-chip${value === id ? " on" : ""}`} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}
/** Small buttons to choose one of several (a title, a template, a channel). */
export const Picks = ({ children }: { children: ReactNode }) => <div className="sp-dept" style={{ justifyContent: "flex-start", margin: 0 }}>{children}</div>;
export const Pick = ({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} aria-pressed={on} style={on === undefined ? undefined : on ? { borderColor: "var(--ac)", color: "var(--tx)" } : { color: "var(--t2)" }}>
    {children}
  </button>
);
export const Lbl = ({ children, htmlFor, first }: { children: ReactNode; htmlFor?: string; first?: boolean }) => <label className="sp-lbl" htmlFor={htmlFor} style={first ? { marginTop: 2 } : undefined}>{children}</label>;
export const Badge = ({ n, mute }: { n: number; mute?: boolean }) => <span className={`sp-badge${mute ? " mute" : ""}`}>{n > 99 ? "99+" : n}</span>;
export const Role = ({ children, plain }: { children: ReactNode; plain?: boolean }) => <span className="sp-role" style={plain ? { color: "var(--tx)" } : undefined}>{children}</span>;
export const Err = ({ children, onClose }: { children: ReactNode; onClose?: () => void }) =>
  children ? (
    <div className="sp-err" role="alert">
      <span>{children}</span>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss">
          <Ic n="x" />
        </button>
      )}
    </div>
  ) : null;
export const Skel = ({ n = 4 }: { n?: number }) => (
  <div role="status" aria-label="Loading">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="sp-skel" />
    ))}
  </div>
);
/** "Done" after something was sent. */
export function DoneNote({ n = "check", title, children, onDone }: { n?: IcName; title: string; children: ReactNode; onDone: () => void }) {
  return (
    <div style={{ padding: "40px 24px", textAlign: "center" }} role="status">
      <span className="sp-av" style={{ width: 72, height: 72 }}>
        <Ic n={n} s={34} />
      </span>
      <h2 style={{ margin: "16px 0 6px", fontSize: 22 }}>{title}</h2>
      <p style={{ margin: "0 0 24px", color: "var(--t2)", fontSize: 15, lineHeight: 1.45 }}>{children}</p>
      <Btn onClick={onDone}>Done</Btn>
    </div>
  );
}

// ---- Screens ----

/** A screen you go back from. */
export function View({ title, back = "/messages", right, tabs, children }: { title: string; back?: string; right?: ReactNode; tabs?: ReactNode; children: ReactNode }) {
  return (
    <div className="sp-view">
      <div className="sp-pad" />
      <div className="sp-top">
        <IconBtn n="back" s={24} label="Back" href={back} />
        <h1 className="sp-h1">{title}</h1>
        {right}
      </div>
      {tabs}
      <div className="sp-scroll">
        <div className="sp-wide" style={{ paddingBottom: 40 }}>{children}</div>
      </div>
    </div>
  );
}

// ---- Sheets and panels ----

interface LayersValue {
  /** Put something on top. It is given a function that closes it. */
  open: (el: (close: () => void) => ReactNode) => void;
  closeAll: () => void;
}
const LayersCtx = createContext<LayersValue>({ open: () => {}, closeAll: () => {} });
export const useLayers = () => useContext(LayersCtx);

export function LayersProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<{ key: number; el: (close: () => void) => ReactNode }[]>([]);
  const next = useRef(1);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  const value = useMemo<LayersValue>(
    () => ({
      open: (el) => setList((l) => [...l, { key: next.current++, el }]),
      closeAll: () => setList([]),
    }),
    [],
  );
  const any = list.length > 0;
  useEffect(() => {
    if (!any) return;
    const had = document.body.style.overflow;
    const focus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = had;
      focus?.focus?.({ preventScroll: true });
    };
  }, [any]);
  // Going to another screen closes everything.
  const path = usePathname();
  useEffect(() => setList([]), [path]);
  return (
    <LayersCtx.Provider value={value}>
      {children}
      {host &&
        any &&
        createPortal(
          <div className="sp sp-host">
            {list.map((l) => (
              <LayerSlot key={l.key} top={l.key === list[list.length - 1]!.key} el={l.el} close={() => setList((x) => x.filter((y) => y.key !== l.key))} />
            ))}
          </div>,
          host,
        )}
    </LayersCtx.Provider>
  );
}
const SlotCtx = createContext<{ close: () => void; top: boolean }>({ close: () => {}, top: true });
/** Close the sheet or panel this is in. */
export const useClose = () => useContext(SlotCtx).close;
function LayerSlot({ el, close, top }: { el: (close: () => void) => ReactNode; close: () => void; top: boolean }) {
  const ref = useRef(close);
  ref.current = close;
  const stable = useCallback(() => ref.current(), []);
  const v = useMemo(() => ({ close: stable, top }), [stable, top]);
  return <SlotCtx.Provider value={v}>{el(stable)}</SlotCtx.Provider>;
}

/** Pull the handle or title down to close. */
function usePull(close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<{ y: number; t: number } | null>(null);
  const move = (y: number, smooth = false) => {
    const el = box.current;
    if (!el) return;
    el.style.transition = smooth ? "transform .2s ease" : "none";
    el.style.transform = y > 0 ? `translateY(${y}px)` : "";
  };
  const handle = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("button,a")) return;
      start.current = { y: e.clientY, t: Date.now() };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => start.current && move(e.clientY - start.current.y),
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const d = e.clientY - s.y;
      const fast = d > 30 && d / Math.max(Date.now() - s.t, 1) > 0.6;
      if (d > 110 || fast) {
        move(box.current?.offsetHeight ?? 600, true);
        setTimeout(close, 180);
      } else move(0, true);
    },
    onPointerCancel: () => {
      start.current = null;
      move(0, true);
    },
  };
  return { box, handle };
}

function Layer({ full, title, right, children, onClose }: { full?: boolean; title: string; right?: ReactNode; children: ReactNode; onClose?: () => void }) {
  const slot = useContext(SlotCtx);
  const close = onClose ?? slot.close;
  const { box, handle } = usePull(close);
  useEffect(() => {
    if (!slot.top) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [slot.top, close]);
  useEffect(() => {
    if (slot.top && !box.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
  }, [slot.top, box]);
  return (
    <div className={`sp-layer${full ? " full" : ""}`}>
      <div className="sp-scrim" onClick={close} />
      <div ref={box} tabIndex={-1} style={{ outline: "none" }} className={full ? "sp-panel" : "sp-sheet"} role="dialog" aria-modal aria-label={title}>
        <div className="sp-grab" {...handle} style={full ? { height: 18 } : undefined}>
          <i />
        </div>
        <div className={full ? "sp-ph" : "sp-sh-h"} {...handle} style={full ? { paddingTop: 0 } : undefined}>
          <b>{title}</b>
          {right}
          <IconBtn n="x" s={20} label="Close" onClick={close} />
        </div>
        <div className={full ? "sp-pb" : "sp-sh-b"}>{children}</div>
      </div>
    </div>
  );
}
export const Sheet = (p: { title: string; children: ReactNode; onClose?: () => void }) => <Layer {...p} />;
export const Panel = (p: { title: string; right?: ReactNode; children: ReactNode; onClose?: () => void }) => <Layer full {...p} />;

/** "Delete message?" and the like. The button stays until the work is done. */
export function useConfirm() {
  const { open } = useLayers();
  return (title: string, text: ReactNode, action: string, fn: () => Promise<unknown> | void) => open(() => <ConfirmSheet {...{ title, text, action, fn }} />);
}
function ConfirmSheet({ title, text, action, fn }: { title: string; text: ReactNode; action: string; fn: () => Promise<unknown> | void }) {
  const close = useClose();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title={title}>
      <p style={{ margin: "0 4px 16px", color: "var(--t2)", fontSize: 15, lineHeight: 1.45 }}>{text}</p>
      <Err>{error}</Err>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Btn
          danger
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await fn();
              close();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Something went wrong");
              setBusy(false);
            }
          }}
        >
          {busy ? "One moment…" : action}
        </Btn>
        <Btn alt onClick={close}>Cancel</Btn>
      </div>
    </Sheet>
  );
}
