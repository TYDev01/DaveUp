"use client";
// The mixer: a panel under the pictures in a call. Audio is what you hear,
// Video is how you see it; both are yours alone. Host is for the call's
// leaders and changes the call for everyone.
import "./mixer.css";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Room } from "livekit-client";
import type { CallDoorDto } from "@daveup/shared";
import { RoomsHost, type Rooms } from "./Breakouts";
import { Av, Btn, Ic, Row, Set as Card, Toggle } from "../spaces/kit";
import type { useBlur } from "./blur";
import { anySolo, channel, dbOf, EVERYONE, panOf, UNITY, type Channel, type Mixer, type useMic } from "./desk";

export type Layout = "auto" | "grid" | "speaker" | "solo" | "side";
export type Scene = "both" | "slides" | "camera";
export interface Look {
  layout: Layout;
  scene: Scene;
  names: boolean;
  mirror: boolean;
}
export const LOOK: Look = { layout: "auto", scene: "both", names: true, mirror: true };

export interface Who {
  id: string;
  name: string;
  leader: boolean;
}

interface Props {
  tab: MixerTab;
  setTab: (t: MixerTab) => void;
  mixer: Mixer;
  mic: ReturnType<typeof useMic>;
  blur: ReturnType<typeof useBlur>;
  /** Everyone else in the call. */
  people: Who[];
  me: { id: string; leader: boolean; muted: boolean; toggle: () => void };
  look: Look;
  setLook: (l: Partial<Look>) => void;
  sharing: boolean;
  /** Breakout rooms, for leaders. */
  rooms: Rooms;
  host: null | {
    door: CallDoorDto;
    muteAll: () => void;
    lowerHands: () => void;
    hands: number;
    lock: (v: boolean) => void;
    admit: (admit: boolean, id?: string) => void;
    spotlight: string | null;
    setSpotlight: (id: string | null) => void;
  };
  onClose: () => void;
}
export type MixerTab = "audio" | "video" | "host";

export function MixerPanel(p: Props) {
  const { tab, setTab } = p;
  const tabs: [MixerTab, string][] = [["audio", "Audio"], ["video", "Video"], ...(p.host ? ([["host", "Host"]] as [MixerTab, string][]) : [])];
  const at = tabs.some(([id]) => id === tab) ? tab : "audio";
  return (
    <section className="mx" aria-label="Mixer" onKeyDown={(e) => e.key === "Escape" && p.onClose()}>
      <div className="mx-hd">
        <div className="mx-tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={at === id} className={at === id ? "on" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="sp-ib" aria-label="Close mixer" onClick={p.onClose}>
          <Ic n="x" s={22} />
        </button>
      </div>
      <div className="mx-body" key={at}>
        {at === "audio" ? <AudioTab {...p} /> : at === "video" ? <VideoTab {...p} /> : p.host && <HostTab {...p} host={p.host} />}
      </div>
    </section>
  );
}

const Label = ({ children }: { children: ReactNode }) => <p className="mx-l">{children}</p>;
const Picks = <T extends string>({ label, items, value, onPick }: { label: string; items: [T, string][]; value: T; onPick: (v: T) => void }) => (
  <div className="mx-pk" role="group" aria-label={label}>
    {items.map(([id, text]) => (
      <button key={id} type="button" aria-pressed={value === id} className={value === id ? "on" : ""} onClick={() => onPick(id)}>
        {text}
      </button>
    ))}
  </div>
);

// ---- Audio ----

function Fader({ label, v, onChange }: { label: string; v: number; onChange: (v: number) => void }) {
  const drag = useRef(false);
  const at = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(100 * Math.max(0, Math.min(1, 1 - (e.clientY - r.top - 12) / (r.height - 24))));
    // Easy to put back exactly where it changes nothing.
    onChange(Math.abs(x - UNITY) <= 2 ? UNITY : x);
  };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowUp: 2, ArrowRight: 2, ArrowDown: -2, ArrowLeft: -2, PageUp: 10, PageDown: -10, Home: -100, End: 100 }[e.key];
    if (!step) return;
    e.preventDefault();
    onChange(Math.max(0, Math.min(100, v + step)));
  };
  return (
    <div
      className="mx-fd"
      role="slider"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`${label} level`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
      aria-valuetext={dbOf(v)}
      style={{ ["--v" as string]: v }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = true;
        at(e);
      }}
      onPointerMove={(e) => drag.current && at(e)}
      onPointerUp={() => (drag.current = false)}
      onPointerCancel={() => (drag.current = false)}
      onDoubleClick={() => onChange(UNITY)}
      onKeyDown={key}
    >
      <i />
    </div>
  );
}

/** Move the meters by hand, many times a second, without drawing the panel again. */
function useMeters(mixer: Mixer) {
  const box = useRef<HTMLDivElement>(null);
  const read = mixer.meters;
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const shown = new Map<Element, number>();
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 50) return;
      last = t;
      const l = read();
      if (!l) return;
      for (const el of box.current?.querySelectorAll<HTMLElement>("[data-vu]") ?? []) {
        const peak = el.dataset.vu === "master" ? l.out : (l.people.get(el.dataset.vu!) ?? 0);
        // -48 dB at the bottom, 0 at the top; quick to rise, slow to fall.
        const now = Math.max(0, Math.min(1, 1 + (20 * Math.log10(Math.max(peak, 1e-5))) / 48));
        const v = Math.max(now, (shown.get(el) ?? 0) - 0.06);
        shown.set(el, v);
        el.style.setProperty("--l", v.toFixed(2));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [read]);
  return box;
}

const HOLD = 350;

/** Tap a name to select it, or hold and drag across names to select several. */
function useSelect() {
  const [sel, setSel] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sweeping = useRef(false);
  const swept = useRef(false);
  const add = (id: string) => setSel((s) => (s.includes(id) ? s : [...s, id]));
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    sweeping.current = false;
  };
  useEffect(() => stop, []);
  const name = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      stop();
      swept.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      timer.current = setTimeout(() => {
        sweeping.current = swept.current = true;
        navigator.vibrate?.(12);
        add(id);
      }, HOLD);
    },
    onPointerMove: (e: PointerEvent) => {
      if (!sweeping.current) return;
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-pick]");
      if (over) add(over.dataset.pick!);
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: () => {
      if (swept.current) return void (swept.current = false);
      setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    },
  });
  return { sel, name, clear: () => setSel([]) };
}

function AudioTab({ mixer, mic, people, me }: Props) {
  const { levels, change } = mixer;
  const pick = useSelect();
  const [order, setOrder] = useState<string[]>([]);
  const box = useMeters(mixer);

  // Leaders first, then everyone in the order you gave them.
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const leaders = people.filter((x) => x.leader);
  const rest = people.filter((x) => !x.leader).sort((a, b) => place(a.id) - place(b.id));
  const sel = pick.sel.filter((id) => people.some((x) => x.id === id));
  const several = (id: string) => (sel.length > 1 && sel.includes(id) ? sel : [id]);
  const solo = anySolo(levels);
  const all = (k: "mute" | "solo") => sel.every((id) => channel(levels, id)[k]);
  const move = (first: boolean) => {
    const ids = rest.map((x) => x.id);
    const mine = ids.filter((id) => sel.includes(id));
    const others = ids.filter((id) => !sel.includes(id));
    setOrder(first ? [...mine, ...others] : [...others, ...mine]);
  };

  const strip = (id: string, name: string, sub: string, bus = false) => {
    const c = channel(levels, id);
    const set = (x: Partial<Channel>) => change(several(id), x);
    const dim = solo && !c.solo && !(bus || leaders.some((l) => l.id === id) ? false : channel(levels, EVERYONE).solo);
    return (
      <div key={id} data-pick={bus ? undefined : id} className={`mx-st${bus ? " bus" : ""}${sel.includes(id) ? " sel" : ""}${dim ? " dim" : ""}`} role="group" aria-label={name}>
        {bus ? (
          <span className="mx-nm"><b>{name}</b><small>{sub}</small></span>
        ) : (
          <button type="button" className="mx-nm" aria-pressed={sel.includes(id)} aria-label={`Select ${name}`} {...pick.name(id)}>
            <b>{name.split(" ")[0]}</b>
            <small>{sub}</small>
          </button>
        )}
        <div className="mx-ms">
          <button type="button" className={`m${c.mute ? " on" : ""}`} aria-pressed={c.mute} aria-label={`Mute ${name} for me`} title="Mute, for you only" onClick={() => set({ mute: !c.mute })}>M</button>
          <button type="button" className={`s${c.solo ? " on" : ""}`} aria-pressed={c.solo} aria-label={`Solo ${name}`} title="Solo: hear only them" onClick={() => set({ solo: !c.solo })}>S</button>
        </div>
        {bus ? (
          <div style={{ height: 46 }} />
        ) : (
          <>
            <input
              type="range"
              className="mx-pan"
              min={-100}
              max={100}
              step={5}
              value={c.pan}
              aria-label={`${name}, left or right`}
              aria-valuetext={panOf(c.pan)}
              onChange={(e) => {
                const v = Number(e.target.value);
                set({ pan: Math.abs(v) <= 5 ? 0 : v });
              }}
              onDoubleClick={() => set({ pan: 0 })}
            />
            <span className="mx-rd">{panOf(c.pan)}</span>
          </>
        )}
        <div className="mx-fw">
          {!bus && <div className="mx-vu" data-vu={id} aria-hidden><i /></div>}
          <Fader label={name} v={c.v} onChange={(v) => set({ v })} />
        </div>
        <span className="mx-rd">{dbOf(c.v)}</span>
      </div>
    );
  };

  return (
    <>
      {sel.length ? (
        <div className="mx-sel on" role="toolbar" aria-label="Selected people">
          <b>{sel.length} selected</b>
          <button type="button" onClick={() => change(sel, { mute: !all("mute") })}>{all("mute") ? "Unmute" : "Mute"}</button>
          <button type="button" onClick={() => change(sel, { solo: !all("solo") })}>{all("solo") ? "Solo off" : "Solo"}</button>
          <button type="button" onClick={() => mixer.reset(sel)}>Reset</button>
          {rest.length > 1 && sel.some((id) => rest.some((x) => x.id === id)) && (
            <>
              <button type="button" onClick={() => move(true)}>First</button>
              <button type="button" onClick={() => move(false)}>Last</button>
            </>
          )}
          <button type="button" aria-label="Clear selection" onClick={pick.clear}><Ic n="x" s={18} /></button>
        </div>
      ) : (
        <div className="mx-sel">{people.length > 1 ? "Tap a name to select it. Hold and drag across names to select more." : "Nobody hears a difference but you."}</div>
      )}
      <div className="mx-strips" ref={box}>
        <div className="mx-st" role="group" aria-label="Master">
          <span className="mx-nm"><b>Master</b><small>All sound</small></span>
          <div className="mx-ms"><span>OUT</span></div>
          <div style={{ height: 46 }} />
          <div className="mx-fw">
            <div className="mx-vu" data-vu={mixer.playing ? "master" : "none"} aria-hidden><i /></div>
            <Fader label="Master" v={levels.master} onChange={mixer.setMaster} />
          </div>
          <span className="mx-rd">{dbOf(levels.master)}</span>
        </div>
        {rest.length > 1 && strip(EVERYONE, "Everyone", leaders.length ? "Not leaders" : "Except you", true)}
        <div className="mx-st" role="group" aria-label="You">
          <span className="mx-nm"><b>You</b><small>{me.leader ? "Leader" : " "}</small></span>
          <div className="mx-ms">
            <button type="button" className={`m${me.muted ? " on" : ""}`} aria-pressed={me.muted} aria-label="Mute my microphone" title="Mute your microphone for everyone" onClick={me.toggle}>M</button>
          </div>
          <div style={{ height: 46 }} />
          <div className="mx-fw">
            <div className="mx-vu" data-vu={me.id} aria-hidden><i /></div>
            <span className="mx-own">Your mic</span>
          </div>
          <span className="mx-rd">{me.muted ? "Muted" : "On"}</span>
        </div>
        {[...leaders, ...rest].map((x) => strip(x.id, x.name, x.leader ? "Leader" : " "))}
      </div>
      <p className="mx-h">Faders, M (mute) and S (solo) change only what you hear. M under You turns off your microphone for everyone. Double-tap a fader to put it back.</p>
      <div style={{ padding: "10px 16px 0" }}>
        <Btn alt small onClick={() => mixer.reset()}>Reset all levels</Btn>
      </div>

      <Label>Your microphone</Label>
      <Picks label="Your microphone" items={[["speech", "Speech"], ["music", "Music"]]} value={mic.settings.sound} onPick={(sound) => mic.set({ sound })} />
      <p className="mx-h">{mic.settings.sound === "speech" ? "Background noise is reduced and your level is kept even. Best for talking." : "No clean-up, so singing and instruments sound natural. Best in a quiet room."}</p>
      <Card style={{ margin: "10px 16px 0" }}>
        <Toggle title="Echo cancellation" sub="Stops others hearing themselves from your speaker. Turn it off only with headphones" on={mic.settings.echo} onChange={(echo) => mic.set({ echo })} />
      </Card>
      {mic.failed && <p className="mx-warn" role="alert">Your microphone could not be changed, so it stays as it was.</p>}
      {mixer.canChooseOutput && <Output mixer={mixer} />}
    </>
  );
}

function Output({ mixer }: { mixer: Mixer }) {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    const load = () => void Room.getLocalDevices("audiooutput", false).then((d) => !gone && setList(d.filter((x) => x.deviceId && x.label)), () => {});
    load();
    navigator.mediaDevices?.addEventListener("devicechange", load);
    return () => {
      gone = true;
      navigator.mediaDevices?.removeEventListener("devicechange", load);
    };
  }, []);
  if (list.length < 2) return null;
  return (
    <>
      <label className="mx-l" htmlFor="mx-out" style={{ display: "block" }}>Play sound through</label>
      <div style={{ padding: "0 16px" }}>
        <select
          id="mx-out"
          value={mixer.output}
          onChange={(e) => {
            setFailed(false);
            mixer.setOutput(e.target.value).catch(() => setFailed(true));
          }}
        >
          {!list.some((d) => d.deviceId === "default") && <option value="default">System default</option>}
          {list.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>{d.label}</option>
          ))}
        </select>
      </div>
      {failed && <p className="mx-warn" role="alert">Sound could not be sent to that device.</p>}
    </>
  );
}

// ---- Video ----

const LAYOUTS: [Layout, string, string][] = [
  ["auto", "Automatic", '<rect x="2" y="2" width="44" height="28" rx="3"/><rect x="33" y="19" width="10" height="8" rx="1.5" fill="#0A0F1E"/>'],
  ["grid", "Grid", '<rect x="3" y="3" width="20" height="12" rx="2"/><rect x="25" y="3" width="20" height="12" rx="2"/><rect x="3" y="17" width="20" height="12" rx="2"/><rect x="25" y="17" width="20" height="12" rx="2"/>'],
  ["speaker", "Speaker", '<rect x="3" y="2" width="42" height="19" rx="2"/><rect x="3" y="23" width="13" height="7" rx="1.5"/><rect x="17.5" y="23" width="13" height="7" rx="1.5"/><rect x="32" y="23" width="13" height="7" rx="1.5"/>'],
  ["solo", "Spotlight", '<rect x="8" y="2" width="32" height="28" rx="2"/>'],
  ["side", "Side by side", '<rect x="3" y="4" width="20" height="24" rx="2"/><rect x="25" y="4" width="20" height="24" rx="2"/>'],
];
const ABOUT: Record<Layout, string> = {
  auto: "Fits the number of people in the call.",
  grid: "Everyone the same size.",
  speaker: "Whoever is talking is large, with everyone else in a strip.",
  solo: "Only the person talking.",
  side: "Two at a time: the last two people to talk, or the shared screen and whoever is talking.",
};

function VideoTab({ look, setLook, sharing, blur }: Props) {
  return (
    <>
      <Label>Layout</Label>
      <div className="mx-lays" role="group" aria-label="Layout">
        {LAYOUTS.map(([id, name, svg]) => (
          <button key={id} type="button" aria-pressed={look.layout === id} className={look.layout === id ? "on" : ""} onClick={() => setLook({ layout: id })}>
            <svg viewBox="0 0 48 32" width="48" height="32" fill="currentColor" aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />
            <b>{name}</b>
          </button>
        ))}
      </div>
      <p className="mx-h">{ABOUT[look.layout]} This changes only your screen.</p>
      <Label>When a screen is shared, show</Label>
      <Picks label="When a screen is shared, show" items={[["both", "Both"], ["slides", "Slides only"], ["camera", "People only"]]} value={look.scene} onPick={(scene) => setLook({ scene })} />
      {!sharing && <p className="mx-h">Nobody is sharing right now.</p>}
      <Card style={{ margin: "14px 16px 0" }}>
        <Toggle title="Show names" sub="On every picture" on={look.names} onChange={(names) => setLook({ names })} />
        <Toggle title="Mirror my video" sub="Changes only how you see yourself" on={look.mirror} onChange={(mirror) => setLook({ mirror })} />
        {blur.can && <Toggle title="Blur my background" sub={blur.busy ? "One moment…" : blur.on ? "Everyone sees you with it blurred" : "Off. Everyone can see your background"} on={blur.on} onChange={(v) => !blur.busy && void blur.set(v)} />}
      </Card>
      {blur.failed && <p className="mx-warn" role="alert">{blur.on ? "Blur could not be turned off, so it is still on." : "Blur could not start, so your background is not blurred."}</p>}
    </>
  );
}

// ---- Host ----

function HostTab({ host, rooms, people, me }: Props & { host: NonNullable<Props["host"]> }) {
  const n = host.door.waiting.length;
  return (
    <>
      <Label>Room</Label>
      <Card>
        <Toggle icon="lock" title="Lock the room" sub="New people wait until a leader lets them in. Anyone already here can leave and come back" on={host.door.locked} onChange={host.lock} />
      </Card>
      {host.door.locked && (
        <>
          <Label>{n ? `Waiting (${n})` : "Nobody is waiting"}</Label>
          {host.door.waiting.map((w) => (
            <Row
              key={w.personId}
              lead={<Av id={w.personId} name={w.fullName} s={40} />}
              title={w.fullName}
              end={
                <span style={{ display: "flex", gap: 6 }}>
                  <Btn small alt onClick={() => host.admit(false, w.personId)}>Turn away</Btn>
                  <Btn small onClick={() => host.admit(true, w.personId)}>Let in</Btn>
                </span>
              }
            />
          ))}
          {n > 1 && <div style={{ padding: "8px 16px 0" }}><Btn onClick={() => host.admit(true)}>Let everyone in</Btn></div>}
        </>
      )}
      <Label>Everyone</Label>
      <div style={{ display: "flex", gap: 8, padding: "0 16px" }}>
        <Btn half alt disabled={!people.length} onClick={host.muteAll}>Mute all</Btn>
        <Btn half alt disabled={!host.hands} onClick={host.lowerHands}>{host.hands ? `Lower hands (${host.hands})` : "No hands raised"}</Btn>
      </div>
      <p className="mx-h">People can unmute themselves when they want to speak.</p>
      <Label>Spotlight for everyone</Label>
      <Picks label="Spotlight for everyone" items={[["", "Nobody"], [me.id, "You"], ...people.map((x) => [x.id, x.name] as [string, string])]} value={host.spotlight ?? ""} onPick={(id) => host.setSpotlight(id || null)} />
      <p className="mx-h">Makes one person large on every screen. People can still choose someone else for themselves.</p>
      <Label>Breakout rooms</Label>
      <RoomsHost r={rooms} people={people} me={{ id: me.id, name: "You", leader: me.leader }} />
    </>
  );
}
