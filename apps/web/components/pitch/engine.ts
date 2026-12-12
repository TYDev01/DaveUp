// "Return the pass": the rules of the Pitch game, with no drawing in here.
// Your line passes to you; move along your line (x) to meet the ball and it
// goes back to the teammate you are heading towards. High balls need a jump.
// Teammates who disciple others hit power passes (x3). Every 8th ball is
// golden and gives a power-up. Each return uncovers a word of a verse.
// World units are metres: you stand at z = 2.2, the line is up the pitch.

export interface Mate {
  id: string;
  name: string;
  /** Hits power passes: someone who disciples others. */
  power: boolean;
  favorite: boolean;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PowerUp = "shield" | "magnet" | "dbl";

export type GameEvent =
  | { type: "kick"; power: boolean; high: boolean; golden: boolean }
  | { type: "catch"; points: number; perfect: boolean; power: boolean; header: boolean; to: string }
  | { type: "miss"; saved: boolean }
  | { type: "level"; level: number }
  | { type: "streak"; mult: number }
  | { type: "powerup"; kind: PowerUp }
  | { type: "verse"; ref: string }
  | { type: "over"; best: boolean };

export const VERSES: [string, string][] = [
  ["Philippians 4:13", "I can do all things through Christ which strengtheneth me."],
  ["Psalm 23:1", "The LORD is my shepherd; I shall not want."],
  ["Proverbs 3:5", "Trust in the LORD with all thine heart; and lean not unto thine own understanding."],
  ["Joshua 1:9", "Be strong and of a good courage; be not afraid, neither be thou dismayed."],
  ["Isaiah 40:31", "They that wait upon the LORD shall renew their strength."],
  ["Hebrews 12:1", "Let us run with patience the race that is set before us."],
];

export const YOU_Z = 2.2;
const CATCH_Z = 1.55;
export const ROWS = [-3.9, -5.6, -7.3, -9, -10.7];
const MAX_LIVES = 3;
const JUMP_TIME = 0.7;

export interface Input {
  /** -1 left, 1 right, from arrows or tilt. */
  axis: number;
  /** Target x while dragging, or null. */
  dragX: number | null;
}

export interface GameState {
  phase: "idle" | "play" | "over";
  paused: boolean;
  x: number;
  /** Speed along the line, -1..1, for the aim and the lean. */
  vx: number;
  jumpT: number;
  jumpY: number;
  lives: number;
  passes: number;
  score: number;
  combo: number;
  bestCombo: number;
  level: number;
  shield: boolean;
  magnet: number;
  dbl: number;
  powerReturns: number;
  /** Mate ids on the pitch now, and where each stands. */
  active: string[];
  slots: Record<string, { x: number; z: number }>;
  passer: string;
  /** Who the ball should go back to (the star). */
  target: string;
  /** Who it will go back to, from where you are heading. */
  aim: string;
  ball: Vec3;
  /** wait: at the passer's feet; in: coming to you; back: returned; miss: rolling away. */
  flight: "wait" | "in" | "back" | "miss";
  timer: number;
  u: number;
  dur: number;
  from: Vec3;
  to: Vec3;
  tx: number;
  high: boolean;
  lastHigh: boolean;
  power: boolean;
  golden: boolean;
  recv: string;
  helped: Record<string, number>;
  verse: { i: number; words: number; hold: number };
  versesThisRun: number;
  /** Set when a run ends. */
  best: number;
  newBest: boolean;
}

export interface Field {
  /** How far you can move each way. */
  halfWidth: number;
  /** Half width of the line of teammates at depth z. */
  widthAt: (z: number) => number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pick = <T,>(a: T[], rnd: () => number) => a[Math.floor(rnd() * a.length)]!;

/** Seconds for a pass to reach you at this level. */
export const flightTime = (level: number) => Math.max(0.6, 2 * Math.pow(0.88, level - 1));
/** How close you must be when the ball arrives. */
export const catchRadius = (s: Pick<GameState, "level" | "magnet">) => Math.max(0.5, 0.88 - 0.03 * (s.level - 1)) * (s.magnet > 0 ? 1.55 : 1);
/** Streak multiplier: x2 from 5 in a row, x3 from 10, x4 from 15. */
export const multiplier = (combo: number) => Math.min(4, 1 + Math.floor(combo / 5));
export const speedLabel = (level: number) => `${(2 / flightTime(level)).toFixed(1)}x`;

export function newGame(best: number): GameState {
  return {
    phase: "idle",
    paused: false,
    x: 0,
    vx: 0,
    jumpT: 0,
    jumpY: 0,
    lives: MAX_LIVES,
    passes: 0,
    score: 0,
    combo: 0,
    bestCombo: 0,
    level: 1,
    shield: false,
    magnet: 0,
    dbl: 0,
    powerReturns: 0,
    active: [],
    slots: {},
    passer: "",
    target: "",
    aim: "",
    ball: { x: 0, y: 0.11, z: -4 },
    flight: "wait",
    timer: 0,
    u: 0,
    dur: 2,
    from: { x: 0, y: 0.11, z: -4 },
    to: { x: 0, y: 0.11, z: CATCH_Z },
    tx: 0,
    high: false,
    lastHigh: false,
    power: false,
    golden: false,
    recv: "",
    helped: {},
    verse: { i: 0, words: 0, hold: 0 },
    versesThisRun: 0,
    best,
    newBest: false,
  };
}

export class Game {
  s: GameState;
  private mates: Mate[] = [];
  private byId = new Map<string, Mate>();

  constructor(
    private field: Field,
    best = 0,
    private rnd: () => number = Math.random,
  ) {
    this.s = newGame(best);
  }

  setField(f: Field) {
    this.field = f;
    if (this.s.phase === "play") this.layout();
  }

  setMates(mates: Mate[]) {
    this.mates = mates;
    this.byId = new Map(mates.map((m) => [m.id, m]));
  }

  mate(id: string) {
    return this.byId.get(id);
  }

  start() {
    const best = this.s.best;
    const verseI = this.s.verse.i;
    this.s = newGame(best);
    this.s.phase = "play";
    this.s.verse.i = verseI;
    this.roster(false);
    this.s.passer = this.s.active[0]!;
    this.s.target = this.s.passer;
    this.s.aim = this.s.passer;
    this.s.flight = "wait";
    this.s.timer = 1.4;
    this.footOf(this.s.passer, this.s.ball);
  }

  pause(on: boolean) {
    this.s.paused = this.s.phase === "play" && on;
  }

  quit() {
    this.s.phase = "idle";
    this.s.paused = false;
  }

  jump(): boolean {
    const s = this.s;
    if (s.phase !== "play" || s.paused || s.jumpT > 0) return false;
    s.jumpT = JUMP_TIME;
    return true;
  }

  /** Choose who is on the pitch: every favourite, plus more of the line as the level rises. */
  private roster(rotate: boolean) {
    const s = this.s;
    const all = this.mates.map((m) => m.id);
    const favs = this.mates.filter((m) => m.favorite).map((m) => m.id);
    const want = Math.max(1, Math.min(all.length, 12, Math.max(favs.length, 1) + Math.ceil((s.level - 1) * 0.8)));
    let active = s.active.filter((id) => all.includes(id));
    for (const f of favs) if (!active.includes(f)) active.push(f);
    const extras = () => active.filter((id) => !favs.includes(id));
    const bench = () => all.filter((id) => !active.includes(id));
    if (rotate && extras().length && bench().length) {
      const out = pick(extras(), this.rnd);
      active = active.filter((id) => id !== out);
    }
    while (active.length < want && bench().length) active.push(pick(bench(), this.rnd));
    while (active.length > want && extras().length) {
      const out = pick(extras(), this.rnd);
      active = active.filter((id) => id !== out);
    }
    s.active = active;
    this.layout();
    if (!active.includes(s.passer)) s.passer = active[0]!;
  }

  /** Spread the active teammates over rows up the pitch. */
  private layout() {
    const s = this.s;
    const ids = [...s.active];
    const gap = 1.25;
    const fit = ROWS.map((z) => Math.max(2, Math.floor((this.field.widthAt(z) * 0.82 * 2) / gap + 0.5)));
    let rows = 1;
    let room = fit[0]!;
    while (room < ids.length && rows < ROWS.length) room += fit[rows++]!;
    const slots: GameState["slots"] = {};
    let k = 0;
    for (let r = 0; r < rows && k < ids.length; r++) {
      const left = ids.length - k;
      const n = Math.min(fit[r]!, Math.ceil(left / (rows - r)));
      const z = ROWS[r]!;
      const w = this.field.widthAt(z) * 0.82;
      const step = n > 1 ? Math.min((2 * w) / (n - 0.5), 1.9) : 0;
      for (let i = 0; i < n; i++, k++) {
        const x = n === 1 ? 0 : -((n - 1) * step) / 2 + i * step + (r % 2 ? 0.25 : -0.25) * step;
        slots[ids[k]!] = { x, z };
      }
    }
    s.slots = slots;
  }

  private footOf(id: string, out: Vec3) {
    const p = this.s.slots[id] ?? { x: 0, z: -4 };
    out.x = p.x;
    out.y = 0.11;
    out.z = p.z + 0.35;
    return out;
  }

  private nearest(x: number): string {
    const s = this.s;
    let best = s.passer;
    let d = Infinity;
    for (const id of s.active) {
      const p = s.slots[id];
      if (!p) continue;
      const v = Math.abs(p.x - x) + 0.12 * (-p.z - 4);
      if (v < d) {
        d = v;
        best = id;
      }
    }
    return best;
  }

  update(dt: number, input: Input): GameEvent[] {
    const s = this.s;
    const ev: GameEvent[] = [];
    if (s.phase !== "play" || s.paused) return ev;
    const ease = (k: number) => 1 - Math.exp(-k * dt);

    // You: move, lean and jump.
    const before = s.x;
    s.x += clamp(input.axis, -1, 1) * 6.4 * dt * 1.1;
    if (input.dragX !== null) s.x += (input.dragX - s.x) * ease(16);
    s.x = clamp(s.x, -this.field.halfWidth, this.field.halfWidth);
    s.vx += (clamp((s.x - before) / Math.max(dt, 1e-4) / 6.4, -1, 1) - s.vx) * ease(12);
    if (s.jumpT > 0) s.jumpT = Math.max(0, s.jumpT - dt);
    s.jumpY = s.jumpT > 0 ? 0.95 * Math.sin(Math.PI * (1 - s.jumpT / JUMP_TIME)) : 0;
    s.aim = this.nearest(s.x + s.vx * 3.2);

    if (s.verse.hold > 0) {
      s.verse.hold -= dt;
      if (s.verse.hold <= 0) {
        s.verse.words = 0;
        s.verse.i++;
      }
    }

    if (s.flight === "wait") {
      this.footOf(s.passer, s.ball);
      s.timer -= dt;
      if (s.timer <= 0) this.kick(ev);
    } else if (s.flight === "in") {
      s.u += dt / s.dur;
      const u = Math.min(s.u, 1);
      s.ball.x = s.from.x + (s.tx - s.from.x) * u;
      s.ball.z = s.from.z + (CATCH_Z - s.from.z) * u;
      s.ball.y = s.high ? 0.11 + 2.09 * u + (s.power ? 1.3 : 3.2) * u * (1 - u) : 0.11 + Math.sin(Math.PI * u) * 1.25 * (1 - 0.3 * u);
      if (s.u >= 1) this.arrive(ev);
    } else if (s.flight === "back") {
      s.u += dt / Math.max(0.5, (0.85 * flightTime(s.level)) / 2 + 0.1);
      const u = Math.min(s.u, 1);
      this.footOf(s.recv, s.to);
      s.ball.x = s.from.x + (s.to.x - s.from.x) * u;
      s.ball.z = s.from.z + (s.to.z - s.from.z) * u;
      s.ball.y = 0.11 + Math.sin(Math.PI * u) * 0.9;
      if (s.u >= 1) {
        s.passer = s.recv;
        s.flight = "wait";
        s.timer = Math.max(0.35, 0.85 - 0.03 * s.level);
      }
    } else if (s.flight === "miss") {
      s.u += dt / 1.1;
      const u = Math.min(s.u, 1);
      s.ball.x = s.from.x + (s.to.x - s.from.x) * u;
      s.ball.z = s.from.z + (s.to.z - s.from.z) * u;
      s.ball.y = 0.11 + Math.abs(Math.sin(u * Math.PI * 3)) * 0.22 * (1 - u);
      if (s.u >= 1) {
        if (s.lives <= 0) this.finish(ev);
        else {
          const others = s.active.filter((id) => id !== s.passer);
          s.passer = others.length ? pick(others, this.rnd) : s.passer;
          s.flight = "wait";
          s.timer = 0.9;
        }
      }
    }
    return ev;
  }

  private kick(ev: GameEvent[]) {
    const s = this.s;
    const passer = this.byId.get(s.passer);
    s.power = !!passer?.power && this.rnd() < 0.6;
    s.dur = Math.max(0.45, flightTime(s.level) * (s.power ? 0.72 : 0.82));
    const w = this.field.halfWidth;
    const gap = Math.min(1.3, 0.55 + s.level * 0.06);
    let tx = (this.rnd() * 2 - 1) * w * 0.95;
    for (let i = 0; i < 6 && Math.abs(tx - s.x) < gap; i++) tx = (this.rnd() * 2 - 1) * w * 0.95;
    s.tx = tx;
    s.high = s.passes >= 1 && !s.lastHigh && this.rnd() < 0.2;
    s.lastHigh = s.high;
    s.u = 0;
    s.flight = "in";
    s.from = { ...s.ball };
    const others = s.active.filter((id) => id !== s.passer);
    s.target = others.length ? pick(others, this.rnd) : s.passer;
    s.golden = (s.passes + 1) % 8 === 0;
    ev.push({ type: "kick", power: s.power, high: s.high, golden: s.golden });
  }

  private arrive(ev: GameEvent[]) {
    const s = this.s;
    const off = Math.abs(s.x - s.tx);
    if (off < catchRadius(s) && (!s.high || s.jumpY > 0.3)) {
      const perfect = off < 0.3;
      s.recv = s.aim || s.passer;
      const onTarget = s.recv === s.target;
      s.combo++;
      s.bestCombo = Math.max(s.bestCombo, s.combo);
      s.passes++;
      const points = ((perfect ? 2 : 1) + (onTarget ? 1 : 0)) * multiplier(s.combo) * (s.dbl > 0 ? 2 : 1) * (s.power ? 3 : 1);
      s.score += points;
      if (s.power) {
        s.powerReturns++;
        if (s.lives < MAX_LIVES) s.lives++;
      }
      s.helped[s.recv] = (s.helped[s.recv] ?? 0) + 1;
      if (s.magnet > 0) s.magnet--;
      if (s.dbl > 0) s.dbl--;
      ev.push({ type: "catch", points, perfect, power: s.power, header: s.high, to: s.recv });

      if (s.golden) {
        const kind = pick<PowerUp>(["shield", "magnet", "dbl"], this.rnd);
        if (kind === "shield") s.shield = true;
        else if (kind === "magnet") s.magnet = 4;
        else s.dbl = 4;
        s.golden = false;
        ev.push({ type: "powerup", kind });
      }

      const verse = VERSES[s.verse.i % VERSES.length]!;
      if (s.verse.hold <= 0) {
        s.verse.words++;
        if (s.verse.words >= verse[1].split(" ").length) {
          s.verse.hold = 1.8;
          s.versesThisRun++;
          s.score += 5;
          ev.push({ type: "verse", ref: verse[0] });
        }
      }
      if (s.combo % 5 === 0) ev.push({ type: "streak", mult: multiplier(s.combo) });

      const level = 1 + Math.floor(s.passes / 5);
      if (level > s.level) {
        s.level = level;
        ev.push({ type: "level", level });
        this.roster(true);
        if (!s.active.includes(s.recv)) s.recv = s.active[0]!;
      }
      s.flight = "back";
      s.u = 0;
      s.from = { ...s.ball };
    } else {
      const saved = s.shield;
      if (saved) s.shield = false;
      else {
        s.lives--;
        s.combo = 0;
      }
      s.golden = false;
      ev.push({ type: "miss", saved });
      s.flight = "miss";
      s.u = 0;
      s.from = { ...s.ball };
      s.to = { x: s.tx + (s.tx - s.from.x) * 0.15, y: 0.11, z: CATCH_Z + 3.2 };
    }
  }

  private finish(ev: GameEvent[]) {
    const s = this.s;
    s.phase = "over";
    s.paused = false;
    s.newBest = s.passes > s.best;
    if (s.newBest) s.best = s.passes;
    ev.push({ type: "over", best: s.newBest });
  }

  /** "Most passes to": the teammate you found most, and how many teammates you passed to. */
  mostHelped(): { name: string; count: number; players: number } | null {
    const entries = Object.entries(this.s.helped).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return null;
    const [id, count] = entries[0]!;
    return { name: this.byId.get(id)?.name ?? "Teammate", count, players: entries.length };
  }
}
