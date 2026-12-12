// Pitch sounds, made with Web Audio: no files to load. Kick, ding, whistle,
// crowd. Off until the first tap (browsers require one), and remembered.
const KEY = "daveup.pitch.sound";

export class Sound {
  on: boolean;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  constructor() {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {}
    this.on = saved !== "off";
  }

  setOn(on: boolean) {
    this.on = on;
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {}
    if (on) this.start();
    else void this.ctx?.suspend();
  }

  /** Call from a user gesture. */
  start() {
    if (!this.on) return;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  pause(hidden: boolean) {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend();
    else if (this.on) void this.ctx.resume();
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }

  private ready() {
    return this.on && this.ctx && this.master && this.ctx.state === "running" ? this.ctx : null;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slide = 1, delay = 0) {
    const c = this.ready();
    if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(dur: number, vol: number, freq: number, q = 0.8, delay = 0) {
    const c = this.ready();
    if (!c || !this.noise) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.05);
  }

  tap(freq = 660) {
    this.tone(freq, 0.07, "sine", 0.12);
  }

  kick(strength = 1) {
    this.tone(150, 0.14, "sine", 0.5 * strength, 0.35);
    this.hiss(0.05, 0.18 * strength, 2400, 1.2);
  }

  /** Higher with each pass in a row. */
  ding(combo: number) {
    const f = 660 * Math.pow(2, Math.min(combo, 12) / 12);
    this.tone(f, 0.18, "triangle", 0.14);
    this.tone(f * 1.5, 0.22, "sine", 0.06, 1, 0.04);
  }

  miss() {
    this.tone(260, 0.32, "sawtooth", 0.07, 0.5);
  }

  chime() {
    [784, 988, 1175].forEach((f, i) => this.tone(f, 0.3, "sine", 0.09, 1, i * 0.07));
  }

  whistle() {
    this.tone(2100, 0.18, "square", 0.05, 1.04);
    this.tone(2100, 0.35, "square", 0.05, 0.98, 0.24);
  }

  cheer(vol = 0.1, dur = 1.2) {
    this.hiss(dur, vol, 900, 0.5);
    this.hiss(dur * 0.8, vol * 0.6, 1800, 0.7, 0.05);
  }

  fullTime() {
    this.tone(2100, 0.3, "square", 0.05, 1.02);
    this.tone(2100, 0.3, "square", 0.05, 1.02, 0.4);
    this.tone(2100, 0.6, "square", 0.05, 0.97, 0.8);
    this.cheer(0.14, 2);
  }
}
