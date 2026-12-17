"use client";
// Message tones and call ringing, made in the browser (no files), as in the
// design. Nothing plays until the person has touched the page, and never when
// they have turned Sounds off.
let ctx: AudioContext | null = null;
let on = true;
let ring: ReturnType<typeof setInterval> | null = null;

export const setSounds = (v: boolean) => {
  on = v;
  if (!v) stopRing();
};

/** Browsers only allow sound after a tap: call this from one. */
export function wakeSound() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

function tone(freq: number, after: number, length: number, gain = 0.2, type: OscillatorType = "sine") {
  if (!on || !ctx || ctx.state !== "running") return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const t = ctx.currentTime + after;
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g);
  g.connect(ctx.destination);
  o.start(t);
  o.stop(t + length + 0.05);
}

export function messageSound() {
  tone(880, 0, 0.16, 0.18);
  tone(1318, 0.13, 0.24, 0.16);
}
export function connectedSound() {
  tone(784, 0, 0.12, 0.16);
  tone(1047, 0.11, 0.22, 0.16);
}
export function endedSound() {
  tone(523, 0, 0.15, 0.16);
  tone(392, 0.14, 0.28, 0.16);
}
function incoming() {
  for (const [f, at] of [[660, 0], [880, 0.4], [660, 1.4], [880, 1.8]] as const) tone(f, at, 0.34, 0.24, "triangle");
  if (on) navigator.vibrate?.([400, 200, 400]);
}
function outgoing() {
  tone(440, 0, 0.9, 0.14);
  tone(480, 0, 0.9, 0.14);
}
export function startRing(kind: "incoming" | "outgoing") {
  stopRing();
  const play = kind === "incoming" ? incoming : outgoing;
  play();
  ring = setInterval(play, kind === "incoming" ? 3200 : 2500);
}
export function stopRing() {
  if (!ring) return;
  clearInterval(ring);
  ring = null;
  navigator.vibrate?.(0);
}
