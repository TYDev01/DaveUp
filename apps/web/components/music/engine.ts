// Calm background music, generated live with Web Audio (V3). No audio files:
// it works offline and costs no bandwidth. One player for the whole app.

export type RepeatMode = "all" | "one" | "off";

export interface Track {
  name: string;
  about: string;
}

export interface MusicState {
  track: number;
  playing: boolean;
  volume: number; // 0..1
  muted: boolean;
  repeat: RepeatMode;
  progress: number; // 0..1 through the track's length
}

/** Each track plays for this long before repeat decides what comes next. */
const TRACK_SECONDS = 240;
const KEY = { track: "daveup.music.track", volume: "daveup.music.volume", repeat: "daveup.music.repeat" };

interface Env {
  timers: ReturnType<typeof setTimeout>[];
  sources: AudioScheduledSourceNode[];
}
type Run = (out: AudioNode, env: Env) => void;

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

class CalmMusic {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: GainNode | null = null;
  private stopCurrent: (() => void) | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private elapsed = 0;
  private listeners = new Set<() => void>();
  private snapshot: MusicState;

  readonly tracks: Track[] = [
    { name: "Still Waters", about: "Warm pads, slow chords" },
    { name: "Morning Light", about: "Soft bells, open air" },
    { name: "Deep Rest", about: "Low drone, slow breathing" },
    { name: "Gentle Rain", about: "Rainfall and a soft hum" },
    { name: "Hymn Drift", about: "Slow chords, quiet melody" },
  ];

  constructor() {
    const t = Number(read(KEY.track));
    const v = read(KEY.volume);
    const r = read(KEY.repeat);
    this.snapshot = {
      track: Number.isInteger(t) && t >= 0 && t < this.tracks.length ? t : 0,
      playing: false,
      volume: v !== null && Number.isFinite(Number(v)) ? Math.min(1, Math.max(0, Number(v))) : 0.6,
      muted: false,
      repeat: r === "one" || r === "off" ? r : "all",
      progress: 0,
    };
  }

  // ---- store ----
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.snapshot;
  private set(patch: Partial<MusicState>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  get supported() {
    return typeof window !== "undefined" && !!(window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  }

  // ---- controls ----
  play(index?: number) {
    if (index !== undefined) {
      const track = (index + this.tracks.length) % this.tracks.length;
      write(KEY.track, String(track));
      this.set({ track });
    }
    if (!this.start()) return;
    this.set({ playing: true, progress: 0 });
  }
  pause() {
    if (!this.snapshot.playing) return;
    this.halt();
    this.set({ playing: false });
  }
  toggle() {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }
  next() {
    this.play(this.snapshot.track + 1);
  }
  prev() {
    this.play(this.snapshot.track - 1);
  }
  cycleRepeat() {
    const repeat: RepeatMode = this.snapshot.repeat === "all" ? "one" : this.snapshot.repeat === "one" ? "off" : "all";
    write(KEY.repeat, repeat);
    this.set({ repeat });
  }
  toggleMute() {
    const muted = !this.snapshot.muted;
    this.set({ muted });
    this.applyVolume(0.1);
  }
  setVolume(v: number) {
    const volume = Math.min(1, Math.max(0, v));
    write(KEY.volume, String(volume));
    this.set({ volume, muted: volume > 0 ? false : this.snapshot.muted });
    this.applyVolume(0.1);
  }

  // ---- audio ----
  private applyVolume(ramp: number) {
    if (!this.ctx || !this.master || !this.snapshot.playing) return;
    const { muted, volume } = this.snapshot;
    this.master.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, ramp);
  }

  private init() {
    if (this.ctx) return true;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);
    const bus = ctx.createGain();
    bus.connect(master);
    // A soft room: a short decaying-noise reverb.
    const reverb = ctx.createConvolver();
    reverb.buffer = this.impulse(ctx, 3.4);
    const wet = ctx.createGain();
    wet.gain.value = 0.6;
    bus.connect(reverb);
    reverb.connect(wet);
    wet.connect(master);
    this.ctx = ctx;
    this.master = master;
    this.bus = bus;
    return true;
  }

  private start() {
    if (!this.init()) return false;
    const ctx = this.ctx!;
    if (ctx.state === "suspended") void ctx.resume();
    this.halt();
    const env: Env = { timers: [], sources: [] };
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.bus!);
    out.gain.linearRampToValueAtTime(1, ctx.currentTime + 2.5);
    try {
      this.runs[this.snapshot.track]!(out, env);
    } catch (e) {
      console.warn("music", e);
    }
    this.stopCurrent = () => {
      env.timers.forEach((t) => {
        clearTimeout(t);
        clearInterval(t);
      });
      const t = ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + 1.2);
      setTimeout(() => {
        env.sources.forEach((s) => {
          try {
            s.stop();
          } catch {
            /* already stopped */
          }
        });
        try {
          out.disconnect();
        } catch {
          /* gone */
        }
      }, 1500);
    };
    const { muted, volume } = this.snapshot;
    this.master!.gain.cancelScheduledValues(ctx.currentTime);
    this.master!.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.4);
    this.elapsed = 0;
    if (!this.ticker)
      this.ticker = setInterval(() => {
        if (!this.snapshot.playing) return;
        this.elapsed += 0.5;
        if (this.elapsed >= TRACK_SECONDS) {
          const { repeat } = this.snapshot;
          if (repeat === "one") this.play();
          else if (repeat === "all") this.next();
          else this.pause();
          return;
        }
        this.set({ progress: Math.min(1, this.elapsed / TRACK_SECONDS) });
      }, 500);
    return true;
  }

  private halt() {
    this.stopCurrent?.();
    this.stopCurrent = null;
  }

  private impulse(ctx: AudioContext, sec: number) {
    const rate = ctx.sampleRate;
    const n = Math.floor(rate * sec);
    const b = ctx.createBuffer(2, n, rate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6);
    }
    return b;
  }
  private noise() {
    const ctx = this.ctx!;
    const n = ctx.sampleRate * 2;
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  private note(out: AudioNode, f: number, t: number, dur: number, g: number, type: OscillatorType = "sine", att = 0.02, det = 0) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const e = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    if (det) o.detune.value = det;
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(g, t + att);
    e.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(e);
    e.connect(out);
    o.start(t);
    o.stop(t + dur + 0.1);
  }
  private pad(out: AudioNode, f: number, t: number, dur: number, g: number) {
    const lp = this.ctx!.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    lp.connect(out);
    this.note(lp, f, t, dur, g, "sawtooth", dur * 0.35, -6);
    this.note(lp, f, t, dur, g, "sawtooth", dur * 0.35, 6);
    this.note(out, f, t, dur, g * 1.4, "sine", dur * 0.3);
  }
  private bell(out: AudioNode, f: number, t: number, g: number) {
    this.note(out, f, t, 7, g);
    this.note(out, f * 2.01, t, 4, g * 0.3);
    this.note(out, f * 3.99, t, 2.5, g * 0.12);
  }
  private every(env: Env, fn: () => void, ms: number) {
    fn();
    env.timers.push(setInterval(fn, ms));
  }
  /** Run fn now, then again at random gaps between minS and maxS seconds. */
  private scatter(env: Env, fn: () => void, minS: number, maxS: number) {
    fn();
    const again = () => {
      env.timers.push(
        setTimeout(() => {
          fn();
          again();
        }, (minS + Math.random() * (maxS - minS)) * 1000),
      );
    };
    again();
  }
  /** A slowly swelling source: an LFO on its gain. */
  private breathe(src: AudioScheduledSourceNode & AudioNode, out: AudioNode, level: number, rate: number, depth: number, env: Env) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = level;
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.frequency.value = rate;
    lg.gain.value = depth;
    lfo.connect(lg);
    lg.connect(g.gain);
    src.connect(g);
    g.connect(out);
    src.start();
    lfo.start();
    env.sources.push(src, lfo);
  }

  private pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;

  private runs: Run[] = [
    // Still Waters
    (o, env) => {
      const chords = [
        [146.83, 185, 220, 277.18],
        [123.47, 146.83, 185, 220],
        [98, 123.47, 146.83, 185],
        [110, 164.81, 220, 246.94],
      ];
      let i = 0;
      this.every(env, () => {
        const t = this.ctx!.currentTime;
        chords[i++ % 4]!.forEach((f) => this.pad(o, f, t, 17, 0.032));
      }, 12000);
    },
    // Morning Light
    (o, env) => {
      const scale = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25];
      this.scatter(env, () => this.bell(o, this.pick(scale), this.ctx!.currentTime, 0.05), 2.2, 4.6);
      this.every(env, () => {
        const t = this.ctx!.currentTime;
        this.pad(o, 146.83, t, 22, 0.02);
        this.pad(o, 220, t, 22, 0.016);
      }, 18000);
    },
    // Deep Rest
    (o, env) => {
      const ctx = this.ctx!;
      for (const [f, type, level] of [
        [73.42, "sine", 0.09],
        [110, "sine", 0.06],
        [146.83, "triangle", 0.035],
      ] as const) {
        const s = ctx.createOscillator();
        s.type = type;
        s.frequency.value = f;
        this.breathe(s, o, level, 0.07 + Math.random() * 0.05, level * 0.5, env);
      }
      const n = ctx.createBufferSource();
      n.buffer = this.noise();
      n.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 260;
      lp.connect(o);
      this.breathe(n, lp, 0.05, 0.12, 0.045, env);
    },
    // Gentle Rain
    (o, env) => {
      const ctx = this.ctx!;
      for (const [hi, lo, level] of [
        [900, 7000, 0.1],
        [2200, 5000, 0.04],
      ]) {
        const n = ctx.createBufferSource();
        n.buffer = this.noise();
        n.loop = true;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = hi!;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = lo!;
        const g = ctx.createGain();
        g.gain.value = level!;
        n.connect(hp);
        hp.connect(lp);
        lp.connect(g);
        g.connect(o);
        n.start();
        env.sources.push(n);
      }
      this.scatter(env, () => this.note(o, 1400 + Math.random() * 1800, this.ctx!.currentTime, 0.12, 0.018, "sine", 0.005), 0.35, 1.3);
      this.every(env, () => {
        const t = this.ctx!.currentTime;
        this.pad(o, 110, t, 20, 0.016);
        this.pad(o, 164.81, t, 20, 0.012);
      }, 16000);
    },
    // Hymn Drift
    (o, env) => {
      const chords = [
        [130.81, 164.81, 196, 261.63],
        [87.31, 174.61, 220, 261.63],
        [110, 164.81, 220, 261.63],
        [98, 123.47, 146.83, 196],
      ];
      const melody = [392, 440, 493.88, 523.25, 587.33];
      let i = 0;
      this.every(env, () => {
        const t = this.ctx!.currentTime;
        chords[i++ % 4]!.forEach((f) => this.note(o, f, t, 12, 0.03, "triangle", 3.5));
      }, 10000);
      this.scatter(env, () => this.note(o, this.pick(melody), this.ctx!.currentTime, 5, 0.026, "sine", 1), 4, 8);
    },
  ];
}

let player: CalmMusic | null = null;
/** The app's one music player (browser only). */
export function music(): CalmMusic {
  if (!player) player = new CalmMusic();
  return player;
}
export type { CalmMusic };
