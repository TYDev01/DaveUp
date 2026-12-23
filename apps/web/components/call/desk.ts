"use client";
// The sound desk behind the call mixer. It changes what you hear and nothing
// else: how loud each person is, left or right, muted or solo.
//
// Until you touch a control the call plays as it always did, through each
// person's <audio> element. The first change moves the sound over to Web Audio:
//
//   person -> level -> pan -> master -> limiter -> speakers
//
// (iPhones ignore the volume of an <audio> element, so there is no simpler way
// that works everywhere.) The elements stay attached but silent, because
// Chrome only decodes a call's sound while an element is playing it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoomEvent, Track, type RemoteTrack, type Room } from "livekit-client";

export interface Channel {
  /** Fader, 0 to 100. */
  v: number;
  /** -100 (left) to 100 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
}
/** Where a fader changes nothing. */
export const UNITY = 75;
const TOP_DB = 6;
/** The channel that moves everyone except the call's leaders. */
export const EVERYONE = "everyone";
export const FLAT: Channel = { v: UNITY, pan: 0, mute: false, solo: false };

/** How much louder or quieter a fader makes things. The top quarter adds up to 6 dB. */
export function gainOf(v: number): number {
  return v >= UNITY ? 10 ** (((v - UNITY) / (100 - UNITY)) * (TOP_DB / 20)) : (v / UNITY) ** 2;
}
export function dbOf(v: number): string {
  if (v <= 0) return "Off";
  const d = Math.round(20 * Math.log10(gainOf(v)));
  return `${d > 0 ? "+" : ""}${d || 0} dB`;
}
/**
 * A panner makes a voice in the middle 3 dB quieter than one at the side. Even
 * that out, so moving someone across, or touching the mixer at all, does not
 * change how loud they are.
 */
const evenPan = (pan: number) => 1 / Math.sqrt(1 + Math.cos(((1 - Math.abs(pan) / 100) * Math.PI) / 2));
/** The limiter below also lifts everything by this much (the Web Audio standard says so). Take it off again. */
const LIMIT_LIFT = 1.14;

export const panOf = (p: number) => (p === 0 ? "Centre" : p < 0 ? `L ${-p}` : `R ${p}`);

export interface Levels {
  master: number;
  ch: Record<string, Channel>;
}
const START: Levels = { master: UNITY, ch: {} };
export const channel = (l: Levels, id: string): Channel => l.ch[id] ?? FLAT;

/**
 * How loud one person ends up. Mute always wins. With a solo on, only the
 * people soloed (or everyone but the leaders, if that channel is) are heard.
 */
export function heard(l: Levels, id: string, leader: boolean): number {
  const c = channel(l, id);
  const all = leader ? FLAT : channel(l, EVERYONE);
  if (c.mute || all.mute) return 0;
  if (anySolo(l) && !c.solo && !all.solo) return 0;
  return gainOf(c.v) * gainOf(all.v);
}
export const anySolo = (l: Levels) => Object.values(l.ch).some((c) => c.solo);
const isFlat = (l: Levels) => l.master === UNITY && Object.values(l.ch).every((c) => c.v === UNITY && !c.pan && !c.mute && !c.solo);

interface Strip {
  id: string;
  /** Your own microphone: metered, never played back to you. */
  own: boolean;
  src: MediaStreamAudioSourceNode;
  level: GainNode;
  both: GainNode;
  pan: StereoPannerNode;
  meter: AnalyserNode;
}

class Desk {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private strips = new Map<string, Strip>();
  private buf = new Float32Array(512);
  private out = this.ctx.createAnalyser();

  constructor() {
    // Several faders pushed up at once would clip: hold the peaks instead.
    const limit = this.ctx.createDynamicsCompressor();
    limit.threshold.value = -2;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    limit.release.value = 0.12;
    const trim = this.ctx.createGain();
    trim.gain.value = 1 / LIMIT_LIFT;
    this.master.connect(limit).connect(trim).connect(this.out).connect(this.ctx.destination);
    this.out.fftSize = 512;
  }

  /** Safari and phones pause a context when a call or another app takes the sound. */
  wake = () => {
    if (this.ctx.state !== "running" && this.ctx.state !== "closed") void this.ctx.resume().catch(() => {});
  };
  get running() {
    return this.ctx.state === "running";
  }
  onState(fn: (() => void) | null) {
    this.ctx.onstatechange = fn;
  }

  /** One strip for every sound that is playing (a person sharing a screen can have two). */
  tracks(list: { id: string; own?: boolean; media: MediaStreamTrack }[]) {
    const live = new Set(list.map((t) => t.media.id));
    for (const [key, s] of this.strips) {
      if (live.has(key)) continue;
      s.src.disconnect();
      s.level.disconnect();
      s.both.disconnect();
      s.pan.disconnect();
      this.strips.delete(key);
    }
    for (const t of list) {
      if (this.strips.has(t.media.id)) continue;
      const src = this.ctx.createMediaStreamSource(new MediaStream([t.media]));
      const level = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner();
      // Both ears before panning, whether the sound arrives in mono or stereo.
      const both = this.ctx.createGain();
      both.channelCount = 2;
      both.channelCountMode = "explicit";
      const meter = this.ctx.createAnalyser();
      meter.fftSize = 512;
      level.gain.value = 0;
      src.connect(level).connect(both).connect(pan);
      level.connect(meter);
      this.strips.set(t.media.id, { id: t.id, own: !!t.own, src, level, both, pan, meter });
    }
  }

  /** Everyone's level, and whether this desk is what you hear (it can also only listen, for the meters). */
  set(l: Levels, leaders: Set<string>, playing: boolean) {
    const at = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(gainOf(l.master), at, 0.02);
    for (const s of this.strips.values()) {
      if (s.own) {
        s.level.gain.value = 1;
        continue;
      }
      s.level.gain.setTargetAtTime(heard(l, s.id, leaders.has(s.id)), at, 0.02);
      const { pan } = channel(l, s.id);
      s.pan.pan.setTargetAtTime(pan / 100, at, 0.02);
      s.both.gain.setTargetAtTime(evenPan(pan), at, 0.02);
      if (playing) s.pan.connect(this.master);
      else s.pan.disconnect();
    }
  }

  private peak(a: AnalyserNode) {
    a.getFloatTimeDomainData(this.buf);
    let p = 0;
    for (const x of this.buf) p = Math.max(p, Math.abs(x));
    return p;
  }
  /** Peak level per person, and of everything together. */
  levels(): { people: Map<string, number>; out: number } {
    const people = new Map<string, number>();
    for (const s of this.strips.values()) people.set(s.id, Math.max(people.get(s.id) ?? 0, this.peak(s.meter)));
    return { people, out: this.peak(this.out) };
  }

  get canChooseOutput() {
    return "setSinkId" in this.ctx;
  }
  async sink(deviceId: string) {
    // The default device is "" here, and "default" in the list of devices.
    await (this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId?.(deviceId === "default" ? "" : deviceId);
  }
  close() {
    this.ctx.onstatechange = null;
    void this.ctx.close().catch(() => {});
  }
}

/** What the screens use. */
export interface Mixer {
  levels: Levels;
  /** The mixer is what you hear: the <audio> elements must be silent. */
  playing: boolean;
  /** The browser has paused the sound; it needs a tap. */
  stuck: boolean;
  setMaster: (v: number) => void;
  change: (ids: string[], c: Partial<Channel>) => void;
  reset: (ids?: string[]) => void;
  /** Call from the tap that opens the mixer: browsers start sound only then. */
  open: () => void;
  wake: () => void;
  meters: () => { people: Map<string, number>; out: number } | null;
  canChooseOutput: boolean;
  output: string;
  setOutput: (deviceId: string) => Promise<void>;
}

/** The mixer of one call. Levels last as long as the call does. */
export function useMixer(room: Room, sounds: { id: string; track: RemoteTrack }[], leaders: Set<string>): Mixer {
  const mine = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const mic = mine?.isMuted ? undefined : mine?.track?.mediaStreamTrack;
  const [levels, setLevels] = useState<Levels>(START);
  const [on, setOn] = useState(false);
  const [running, setRunning] = useState(true);
  const [output, setOut] = useState("default");
  const desk = useRef<Desk | null>(null);

  const open = useCallback(() => {
    if (!desk.current) {
      const d = new Desk();
      desk.current = d;
      d.onState(() => setRunning(d.running));
      setOn(true);
    }
    desk.current.wake();
  }, []);
  useEffect(
    () => () => {
      desk.current?.close();
      desk.current = null;
    },
    [],
  );

  // Once a level has moved the desk stays in charge: going back and forth would click.
  const touched = useRef(false);
  if (!isFlat(levels)) touched.current = true;
  const playing = on && touched.current;

  const trackKey = [...sounds.map((s) => s.track.mediaStreamTrack.id), mic?.id].join();
  const leaderKey = [...leaders].sort().join();
  useEffect(() => {
    const d = desk.current;
    if (!d) return;
    d.tracks([...sounds.map((s) => ({ id: s.id, media: s.track.mediaStreamTrack })), ...(mic ? [{ id: room.localParticipant.identity, own: true, media: mic }] : [])]);
    d.set(levels, leaders, playing);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the two keys stand for the lists
  }, [on, levels, playing, trackKey, leaderKey]);

  // Any tap, and coming back to the app, brings paused sound back.
  useEffect(() => {
    if (!on) return;
    const wake = () => desk.current?.wake();
    document.addEventListener("pointerdown", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [on]);

  return {
    levels,
    playing,
    stuck: playing && !running,
    open,
    wake: () => desk.current?.wake(),
    setMaster: useCallback((master) => setLevels((l) => ({ ...l, master })), []),
    change: useCallback((ids, c) => setLevels((l) => ({ ...l, ch: { ...l.ch, ...Object.fromEntries(ids.map((id) => [id, { ...channel(l, id), ...c }])) } })), []),
    reset: useCallback((ids) => setLevels((l) => (ids ? { ...l, ch: Object.fromEntries(Object.entries(l.ch).filter(([id]) => !ids.includes(id))) } : START)), []),
    meters: useCallback(() => desk.current?.levels() ?? null, []),
    canChooseOutput: on && !!desk.current?.canChooseOutput && "setSinkId" in HTMLMediaElement.prototype,
    output,
    setOutput: useCallback(
      async (id) => {
        await room.switchActiveDevice("audiooutput", id);
        await desk.current?.sink(id);
        setOut(id);
      },
      [room],
    ),
  };
}

// ---- What your microphone sends ----

export type MicSound = "speech" | "music";
export interface MicSettings {
  sound: MicSound;
  echo: boolean;
}
const capture = ({ sound, echo }: MicSettings) => {
  const clean = sound === "speech";
  return { noiseSuppression: clean, voiceIsolation: clean, autoGainControl: clean, echoCancellation: echo };
};

/** What a microphone starts with. */
const AS_OPENED: MicSettings = { sound: "speech", echo: true };

/**
 * Voice clean-up on or off. The browser only takes new settings when the
 * microphone is opened again, so a muted microphone gets them when you unmute.
 */
export function useMic(room: Room, start: MicSettings = AS_OPENED) {
  const [settings, setSettings] = useState(start);
  const [failed, setFailed] = useState(false);
  const want = useRef(settings);
  const have = useRef(AS_OPENED);
  const busy = useRef(false);
  const apply = useCallback(async () => {
    const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (busy.current || !track || track.isMuted || want.current === have.current) return;
    busy.current = true;
    const next = want.current;
    try {
      await track.restartTrack({ ...room.options.audioCaptureDefaults, ...capture(next) });
      have.current = next;
      setFailed(false);
    } catch {
      setFailed(true);
      want.current = have.current;
      setSettings(have.current);
    } finally {
      busy.current = false;
    }
    if (want.current !== have.current) void apply();
  }, [room]);
  useEffect(() => {
    const again = () => void apply();
    room.on(RoomEvent.TrackUnmuted, again).on(RoomEvent.LocalTrackPublished, again);
    return () => void room.off(RoomEvent.TrackUnmuted, again).off(RoomEvent.LocalTrackPublished, again);
  }, [room, apply]);
  return useMemo(
    () => ({
      settings,
      failed,
      set: (c: Partial<MicSettings>) => {
        want.current = { ...want.current, ...c };
        setSettings(want.current);
        void apply();
      },
    }),
    [settings, failed, apply],
  );
}
