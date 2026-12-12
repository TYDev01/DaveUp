"use client";
// The Pitch view on Home (V3): your line on a floodlit pitch. Watch them pass
// the ball, tap a player for their card, or kick off "Return the pass".
// The rules are in engine.ts, the drawing in world.ts (three.js, loaded here
// only), the sounds in sound.ts. This file is the HUD and the controls.
import { tiltAllowed } from "@/lib/tilt";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { LineDto, MeDto } from "@daveup/shared";
import { PersonCard, type CardSubject } from "@/components/home/line/PersonCard";
import { fromLine, type OrbitPerson } from "@/components/home/line/model";
import { ViewSwitch } from "@/components/home/ViewSwitch";
import { Game, VERSES, multiplier, speedLabel, type GameEvent, type GameState, type Mate } from "./engine";
import { Sound } from "./sound";
import type { World, WorldPlayer } from "./world";

interface Hud {
  phase: GameState["phase"];
  paused: boolean;
  passes: number;
  score: number;
  level: number;
  combo: number;
  lives: number;
  shield: boolean;
  magnet: number;
  dbl: number;
  verseI: number;
  verseWords: number;
  best: number;
}

const hudOf = (s: GameState): Hud => ({
  phase: s.phase,
  paused: s.paused,
  passes: s.passes,
  score: s.score,
  level: s.level,
  combo: s.combo,
  lives: s.lives,
  shield: s.shield,
  magnet: s.magnet,
  dbl: s.dbl,
  verseI: s.verse.i,
  verseWords: s.verse.words,
  best: s.best,
});
const same = (a: Hud, b: Hud) => (Object.keys(a) as (keyof Hud)[]).every((k) => a[k] === b[k]);

interface Pop {
  id: number;
  text: string;
  tone: "" | "is-perfect" | "is-big" | "is-miss";
  x: number;
  y: number;
}

const POWER_TEXT = { shield: "Shield: saves your next miss", magnet: "Magnet: wider catch for 4 passes", dbl: "Double points for 4 passes" } as const;

export function PitchGame({ me, line, favorites, onTeam, onPhase }: { me: MeDto; line: LineDto; favorites: string[]; onTeam: () => void; onPhase?: (phase: GameState["phase"]) => void }) {
  const canvasHost = useRef<HTMLDivElement>(null);
  const labelHost = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const world = useRef<World | null>(null);
  const sound = useRef<Sound | null>(null);
  const input = useRef({ l: false, r: false, tilt: 0, tiltOn: false, g0: null as number | null, dragX: null as number | null, dragStart: 0, dragBase: 0 });
  const popId = useRef(0);
  const personKey = me.person.id;

  const [hud, setHud] = useState<Hud | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [pops, setPops] = useState<Pop[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [hint, setHint] = useState(true);
  const [summary, setSummary] = useState<{ most: string; verses: string; powerReturns: number; bestStreak: number } | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const focusRef = useRef<string | null>(null);
  focusRef.current = focus;

  // Who is on the pitch.
  const people = line.line.map((p) => fromLine(p, "line"));
  const discipler = line.discipler ? fromLine(line.discipler, "discipler") : null;
  const mates: Mate[] = people.length
    ? people.map((p) => ({ id: p.personId, name: p.name, power: p.disciples > 0, favorite: favorites.includes(p.personId) }))
    : [{ id: "daveup", name: "DaveUp", power: false, favorite: true }];
  const players: WorldPlayer[] = [
    { id: "you", name: me.person.fullName ?? "You", kind: "you" },
    ...(discipler ? [{ id: discipler.personId, name: discipler.name, kind: "coach" as const }] : []),
    ...mates.map((m) => ({ id: m.id, name: m.name, kind: "mate" as const, power: m.power })),
  ];
  const rosterKey = players.map((p) => p.id + (p.power ? "*" : "")).join(",") + "|" + favorites.join(",");

  const storeKey = (k: string) => `daveup.pitch.${k}.${personKey}`;
  const readNum = (k: string) => {
    try {
      return Number(localStorage.getItem(storeKey(k))) || 0;
    } catch {
      return 0;
    }
  };
  const writeNum = (k: string, v: number) => {
    try {
      localStorage.setItem(storeKey(k), String(v));
    } catch {}
  };

  const pop = useCallback((text: string, tone: Pop["tone"] = "") => {
    const w = world.current;
    if (!w) return;
    const at = w.youOnScreen();
    const id = ++popId.current;
    setPops((p) => [...p.slice(-4), { id, text, tone, x: at.x, y: at.y - (p.length % 3) * 26 }]);
    window.setTimeout(() => setPops((p) => p.filter((x) => x.id !== id)), 1000);
  }, []);

  const say = useCallback((text: string) => {
    setNote(text);
    window.setTimeout(() => setNote((n) => (n === text ? null : n)), 2200);
  }, []);

  const handle = useCallback(
    (ev: GameEvent[]) => {
      const snd = sound.current;
      const g = game.current!;
      for (const e of ev) {
        switch (e.type) {
          case "kick":
            snd?.kick(e.power ? 1.2 : 0.9);
            if (e.high) window.setTimeout(() => pop("High ball: jump!", "is-perfect"), 250);
            else if (e.power) window.setTimeout(() => pop("⚡ Power pass", "is-perfect"), 150);
            break;
          case "catch":
            snd?.kick(1.2);
            snd?.ding(g.s.combo);
            if (e.perfect) snd?.cheer(0.08, 0.8);
            try {
              navigator.vibrate?.(14);
            } catch {}
            pop(e.power ? `Power return +${e.points}` : e.header ? `Header +${e.points}` : e.perfect ? `Perfect +${e.points}` : `+${e.points}`, e.power ? "is-big" : e.perfect ? "is-perfect" : "");
            break;
          case "miss":
            if (e.saved) {
              snd?.chime();
              pop("Shield saved it", "is-perfect");
            } else {
              snd?.miss();
              setFlash((f) => f + 1);
              pop("Missed", "is-miss");
              try {
                navigator.vibrate?.([30, 40, 30]);
              } catch {}
            }
            break;
          case "streak":
            snd?.cheer(0.2, 1.6);
            window.setTimeout(() => pop(`Streak x${e.mult}`, "is-big"), 220);
            break;
          case "level":
            snd?.cheer(0.16, 1.4);
            window.setTimeout(() => pop(`Level ${e.level} · Faster!`, "is-big"), 420);
            break;
          case "powerup":
            snd?.chime();
            say(POWER_TEXT[e.kind]);
            break;
          case "verse":
            writeNum("verses", readNum("verses") + 1);
            window.setTimeout(() => {
              pop("Verse unlocked +5", "is-big");
              snd?.chime();
              snd?.cheer(0.2, 1.6);
            }, 560);
            break;
          case "over": {
            snd?.fullTime();
            if (e.best) writeNum("best", g.s.passes);
            const most = g.mostHelped();
            setSummary({
              most: most ? `${most.name.split(/\s+/)[0]} ${most.count} · ${most.players} ${most.players === 1 ? "player" : "players"}` : "None",
              verses: `${g.s.versesThisRun} this run · ${readNum("verses")} total`,
              powerReturns: g.s.powerReturns,
              bestStreak: g.s.bestCombo,
            });
            break;
          }
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pop, say],
  );

  // Build the world (and rebuild it when the line changes).
  useEffect(() => {
    let raf = 0;
    let disposed = false;
    let last = performance.now();
    let hidden = false;
    const snd = new Sound();
    sound.current = snd;
    setSoundOn(snd.on);

    void import("./world").then(({ createWorld }) => {
      if (disposed || !canvasHost.current || !labelHost.current) return;
      const w = createWorld({ canvasHost: canvasHost.current, labelHost: labelHost.current, players, onTap: (id) => setFocus(id === focusRef.current ? null : id) });
      if (!w) return setFailed(true);
      world.current = w;
      const g = new Game(w.field(), readNum("best"));
      g.setMates(mates);
      game.current = g;
      setHud(hudOf(g.s));

      const tick = (t: number) => {
        raf = requestAnimationFrame(tick);
        const dt = Math.min(0.1, (t - last) / 1000);
        last = t;
        if (hidden) return;
        g.setField(w.field());
        const i = input.current;
        const axis = (i.r ? 1 : 0) - (i.l ? 1 : 0) + (i.tiltOn ? i.tilt : 0);
        const ev = g.update(dt, { axis, dragX: i.dragX });
        if (ev.length) handle(ev);
        w.render(dt, g.s, { focus: focusRef.current });
        const next = hudOf(g.s);
        setHud((h) => (h && same(h, next) ? h : next));
      };
      raf = requestAnimationFrame(tick);
    });

    const onVis = () => {
      hidden = document.hidden;
      snd.pause(document.hidden);
      if (document.hidden) game.current?.pause(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
      world.current?.dispose();
      world.current = null;
      game.current = null;
      snd.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rosterKey]);

  useEffect(() => {
    if (hud) onPhase?.(hud.phase);
  }, [hud?.phase, onPhase, hud]);

  // Keys: arrows or A/D to move, Space/Up/W to jump, P or Esc to pause.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const g = game.current;
      if (!g) return;
      if (g.s.phase !== "play") {
        if (e.key === "Escape") setFocus(null);
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "a") (input.current.l = true), e.preventDefault();
      else if (e.key === "ArrowRight" || e.key === "d") (input.current.r = true), e.preventDefault();
      else if (e.key === " " || e.key === "ArrowUp" || e.key === "w") {
        e.preventDefault();
        if (g.jump()) sound.current?.tap(520);
      } else if (e.key === "p" || e.key === "Escape") g.pause(!g.s.paused);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" || e.key === "a") input.current.l = false;
      if (e.key === "ArrowRight" || e.key === "d") input.current.r = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // Tilt to move, on phones that allow it.
  const tiltOn = useRef(false);
  const startTilt = useCallback(() => {
    // Switched off in the organization sheet's "Tilt effects".
    if (tiltOn.current || !tiltAllowed()) return;
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.gamma == null) return;
      const i = input.current;
      const g = game.current;
      if (!g || g.s.phase !== "play") {
        i.g0 = null;
        return;
      }
      i.tiltOn = true;
      if (i.g0 == null) i.g0 = e.gamma;
      i.g0 += (e.gamma - i.g0) * 6e-4;
      const v = Math.max(-1, Math.min(1, (e.gamma - i.g0) / 15));
      i.tilt = Math.abs(v) < 0.14 ? 0 : v;
    };
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    const go = () => {
      tiltOn.current = true;
      window.addEventListener("deviceorientation", onTilt, true);
    };
    if (DOE?.requestPermission) DOE.requestPermission().then((r) => r === "granted" && go()).catch(() => {});
    else if (DOE && window.matchMedia("(pointer: coarse)").matches) go();
  }, []);

  // Drag along the pitch to move while playing.
  const onDragStart = (e: React.PointerEvent) => {
    const g = game.current;
    if (!g || g.s.phase !== "play" || g.s.paused) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const i = input.current;
    i.dragStart = e.clientX;
    i.dragBase = g.s.x;
    i.dragX = g.s.x;
    setHint(false);
  };
  const onDragMove = (e: React.PointerEvent) => {
    const i = input.current;
    const g = game.current;
    const w = world.current;
    if (i.dragX === null || !g || !w || !canvasHost.current) return;
    const perPx = ((2 * w.field().halfWidth) / 0.8 / canvasHost.current.clientWidth) * 1.15;
    i.dragX = i.dragBase + (e.clientX - i.dragStart) * perPx;
  };
  const onDragEnd = () => (input.current.dragX = null);

  const kickOff = () => {
    const g = game.current;
    if (!g) return;
    sound.current?.start();
    sound.current?.whistle();
    startTilt();
    setFocus(null);
    setSummary(null);
    setShareNote(null);
    setHint(true);
    window.setTimeout(() => setHint(false), 6000);
    g.start();
  };
  const backToPitch = () => {
    game.current?.quit();
    setSummary(null);
  };

  const share = async () => {
    const g = game.current;
    if (!g) return;
    const text = `I made ${g.s.passes} passes with my line on DaveUp Pitch. Score ${g.s.score}.`;
    try {
      if (navigator.share) await navigator.share({ title: "DaveUp Pitch", text, url: window.location.origin });
      else {
        await navigator.clipboard.writeText(`${text} ${window.location.origin}`);
        setShareNote("Copied");
      }
    } catch {}
  };

  const holdButton = (dir: "l" | "r") => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      input.current[dir] = true;
      setHint(false);
    },
    onPointerUp: () => (input.current[dir] = false),
    onPointerCancel: () => (input.current[dir] = false),
    onLostPointerCapture: () => (input.current[dir] = false),
  });

  // The card for a tapped player.
  const focusCard: CardSubject | null = (() => {
    if (!focus) return null;
    if (focus === "you") return { kind: "me", name: me.person.fullName ?? "You", seed: me.person.id, myRelationshipId: line.discipler?.relationshipId ?? null };
    const p: OrbitPerson | undefined = focus === discipler?.personId ? discipler : people.find((x) => x.personId === focus);
    return p ? { kind: "person", p } : null;
  })();

  const playing = hud?.phase === "play";
  const verse = hud ? VERSES[hud.verseI % VERSES.length]! : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#07090F] text-white" onPointerDown={() => sound.current?.start()}>
      <div ref={canvasHost} className="absolute inset-0" role="img" aria-label="Football pitch at night with your line. Tap a player to see their card." onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd} />
      <div ref={labelHost} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(3,6,16,0.65)_100%)]" />
      {flash > 0 && <div key={flash} aria-hidden className="pitch-flash pointer-events-none absolute inset-0 bg-[#ff4d6d]/40" />}
      {failed && <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-[15px] text-white/80">3D is not available on this device. Use the Team view instead.</p>}
      {!hud && !failed && (
        <div className="absolute inset-0 flex items-center justify-center" aria-busy>
          <span className="h-8 w-8 animate-spin rounded-full border-[3px] border-white/20 border-t-white" />
        </div>
      )}

      {pops.map((p) => (
        <span key={p.id} className={`pitch-pop ${p.tone}`} style={{ left: Math.max(70, Math.min(p.x, (canvasHost.current?.clientWidth ?? 400) - 70)), top: p.y - 40 }}>
          {p.text}
        </span>
      ))}

      {/* Top bar: Team/Pitch outside a game; Quit, Pause and sound during one. */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 px-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
        {playing ? (
          <Chip label="Quit game" text="Quit" onClick={backToPitch}>
            <path d="M6 6l12 12M18 6 6 18" />
          </Chip>
        ) : (
          <ViewSwitch onTeam={onTeam} />
        )}
        <div className="flex gap-2">
          {playing && (
            <Chip label="Pause game" text="Pause" onClick={() => game.current?.pause(true)}>
              <path d="M8 5v14M16 5v14" />
            </Chip>
          )}
          <Chip
            label={soundOn ? "Mute sound" : "Turn sound on"}
            pressed={soundOn}
            onClick={() => {
              const s = sound.current;
              if (!s) return;
              s.setOn(!s.on);
              setSoundOn(s.on);
              if (s.on) s.tap(880);
            }}
          >
            {soundOn ? (
              <>
                <path d="M11 5 6 9H3v6h3l5 4V5z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
              </>
            ) : (
              <>
                <path d="M11 5 6 9H3v6h3l5 4V5z" />
                <path d="M16 9.5l5 5M21 9.5l-5 5" />
              </>
            )}
          </Chip>
        </div>
      </div>

      {/* Game HUD. */}
      {hud && playing && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-[calc(max(0.9rem,env(safe-area-inset-top))+52px)] z-10 flex flex-col items-center">
            <p className="pitch-shadow font-display text-[56px] font-extrabold leading-none tabular-nums" aria-live="polite" aria-label={`${hud.passes} passes`}>
              {hud.passes}
            </p>
            <p className="pitch-shadow text-[11px] font-bold tracking-[0.2em] text-white/75">PASSES</p>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 px-4 text-[12px]">
              <Pill>
                Score <b>{hud.score}</b>
              </Pill>
              <Pill>
                Level <b>{hud.level}</b> <span className="opacity-60">·</span> <b>{speedLabel(hud.level)}</b>
              </Pill>
              <Pill glow={hud.combo >= 5}>
                Streak <b>{hud.combo}</b>
                {multiplier(hud.combo) > 1 && <b className="text-glow"> x{multiplier(hud.combo)}</b>}
              </Pill>
            </div>
            <div className="mt-2.5 flex items-center gap-2.5">
              <span className="flex gap-1" aria-label={`${hud.lives} lives`}>
                {[0, 1, 2].map((i) => (
                  <svg key={i} width="22" height="22" viewBox="0 0 24 24" aria-hidden className={i < hud.lives ? "text-[#FF5A7A] drop-shadow-[0_0_6px_rgba(255,90,122,.6)]" : "text-white/20"}>
                    <path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.2C.9 8.3 2.7 4.5 6.4 4.5c2 0 3.7 1.1 4.6 2.8l1 1.6 1-1.6c.9-1.7 2.6-2.8 4.6-2.8 3.7 0 5.5 3.8 4 7.3C19.5 16.4 12 21 12 21z" />
                  </svg>
                ))}
              </span>
              {hud.shield && <PowerIcon label="Shield on">S</PowerIcon>}
              {hud.magnet > 0 && <PowerIcon label={`Magnet, ${hud.magnet} passes left`}>M{hud.magnet}</PowerIcon>}
              {hud.dbl > 0 && <PowerIcon label={`Double points, ${hud.dbl} passes left`}>x2·{hud.dbl}</PowerIcon>}
            </div>
            {note && <p className="pitch-glass mt-2 rounded-full px-3 py-1 text-[12px] font-semibold">{note}</p>}
          </div>

          {verse && (
            <div className="pointer-events-none absolute inset-x-6 bottom-[176px] z-10 text-center" aria-label={`Verse, ${verse[0]}`}>
              <p className="pitch-shadow text-[11px] font-bold uppercase tracking-[0.16em] text-glow">{verse[0]}</p>
              <p className="pitch-shadow mt-0.5 text-[14px] font-semibold leading-snug text-white/90">
                {verse[1].split(" ").map((word, i) => (
                  <span key={i} className={i < hud.verseWords ? "text-white" : "text-white/30"}>
                    {i < hud.verseWords ? word : "_".repeat(Math.max(2, Math.min(word.length, 4)))}{" "}
                  </span>
                ))}
              </p>
            </div>
          )}

          {hint && <p className="pitch-glass pointer-events-none absolute inset-x-0 bottom-[132px] z-10 mx-auto w-max rounded-full px-3.5 py-1.5 text-[12px] font-semibold">Drag, tilt or use the arrows to meet the ball</p>}

          <div className="absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex items-end justify-between px-4">
            <ArrowButton label="Move left" {...holdButton("l")}>
              <path d="M15 5l-7 7 7 7" />
            </ArrowButton>
            <div className="flex flex-col items-end gap-3">
              <ArrowButton
                label="Jump and head the ball"
                tone="brand"
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (game.current?.jump()) sound.current?.tap(520);
                }}
              >
                <path d="M5 14l7-7 7 7M5 20l7-7 7 7" />
              </ArrowButton>
              <ArrowButton label="Move right" {...holdButton("r")}>
                <path d="M9 5l7 7-7 7" />
              </ArrowButton>
            </div>
          </div>
        </>
      )}

      {/* Paused. */}
      {hud?.paused && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(3,6,16,.72)] px-8 backdrop-blur-sm" role="dialog" aria-label="Game paused">
          <div className="pitch-glass w-full max-w-sm rounded-[24px] p-5 text-center">
            <p className="font-display text-[22px] font-bold">Game paused</p>
            <p className="mb-4 mt-1 text-[13px] text-white/70">Your score and lives are safe.</p>
            <div className="flex flex-col gap-2.5">
              <GameButton primary onClick={() => game.current?.pause(false)} autoFocus>
                Resume
              </GameButton>
              <GameButton onClick={backToPitch}>Quit game</GameButton>
            </div>
          </div>
        </div>
      )}

      {/* Idle: the start card, or a tapped player's card. */}
      {hud?.phase === "idle" && (
        <div className="absolute inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 mx-auto max-w-md">
          {focusCard ? (
            <div className="space-y-2">
              <PersonCard key={focus} subject={focusCard} onClose={() => setFocus(null)} />
            </div>
          ) : (
            <div className="pitch-glass rounded-[24px] p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand text-white shadow-fab" aria-hidden>
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="m12 7 3.8 2.8-1.4 4.5H9.6L8.2 9.8 12 7zM12 7V3M15.8 9.8l3.6-1.2M14.4 14.3l2.3 3.1M9.6 14.3l-2.3 3.1M8.2 9.8 4.6 8.6" />
                  </svg>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-[17px] font-bold">Return the pass</p>
                  <p className="text-[12.5px] leading-snug text-white/70">
                    {people.length
                      ? "Your line passes to you. Move to the ball and send it back. Teammates who disciple others hit power passes (⚡): returning one pays x3."
                      : "You and DaveUp. Move to the ball and send it back. High balls need a jump. Your line joins you here as it grows."}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-[12.5px] text-white/70">
                  Best <b className="text-white">{hud.best}</b> passes
                </span>
                <GameButton primary onClick={kickOff}>
                  Kick off
                </GameButton>
              </div>
              {hint && <p className="mt-2 text-center text-[11.5px] text-white/50">Drag to look around · Tap a player</p>}
            </div>
          )}
        </div>
      )}

      {/* Full time. */}
      {hud?.phase === "over" && summary && (
        <div className="absolute inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 mx-auto max-w-md" role="dialog" aria-label="Full time">
          <div className="pitch-glass rounded-[24px] p-5">
            <p className="text-center text-[11px] font-bold tracking-[0.2em] text-white/70">FULL TIME</p>
            <p className="text-center font-display text-[60px] font-extrabold leading-none tabular-nums">{hud.passes}</p>
            <p className="text-center text-[13px] text-white/70">successful passes</p>
            {game.current?.s.newBest && hud.passes > 0 && <p className="mt-1 text-center text-[13px] font-bold text-[#FFD24D]">New best</p>}
            <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-[12px]">
              <Pill>
                Score <b>{hud.score}</b>
              </Pill>
              <Pill>
                Best streak <b>{summary.bestStreak}</b>
              </Pill>
              <Pill>
                Best <b>{hud.best}</b>
              </Pill>
            </div>
            <dl className="mt-3 divide-y divide-white/10 rounded-2xl border border-white/10 px-3 text-[13px]">
              <Row k="Verses unlocked" v={summary.verses} />
              <Row k="Most passes to" v={summary.most} />
              <Row k="Power returns" v={String(summary.powerReturns)} />
            </dl>
            <GameButton className="mt-3 w-full" onClick={share}>
              {shareNote ?? "Share"}
            </GameButton>
            <div className="mt-2.5 flex gap-2">
              <GameButton
                className="flex-1"
                onClick={() => {
                  backToPitch();
                  onTeam();
                }}
              >
                Back to team
              </GameButton>
              <GameButton primary className="flex-1" onClick={kickOff}>
                Play again
              </GameButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ label, text, onClick, pressed, children }: { label: string; text?: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={pressed} className="pitch-glass flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-2xl px-3 text-[13px] font-bold">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
      {text && <span>{text}</span>}
    </button>
  );
}

function Pill({ children, glow }: { children: ReactNode; glow?: boolean }) {
  return <span className={`pitch-glass rounded-full px-2.5 py-1 font-medium text-white/80 [&_b]:font-bold [&_b]:text-white ${glow ? "border-glow/60" : ""}`}>{children}</span>;
}

function PowerIcon({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span aria-label={label} className="flex h-7 min-w-7 items-center justify-center rounded-full border border-glow/60 bg-glow/15 px-1.5 text-[11px] font-extrabold text-glow">
      {children}
    </span>
  );
}

function ArrowButton({ label, tone, children, ...rest }: { label: string; tone?: "brand"; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      aria-label={label}
      className={`flex h-[60px] w-[60px] touch-none select-none items-center justify-center rounded-full border text-white backdrop-blur-md transition-transform active:scale-90 ${tone === "brand" ? "border-[#5B8CFF] bg-brand/70" : "border-white/20 bg-white/10"}`}
      {...rest}
    >
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}

function GameButton({ primary, className = "", children, ...rest }: { primary?: boolean; className?: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`min-h-[44px] rounded-2xl px-6 text-[14px] font-bold transition-colors ${primary ? "bg-brand text-white shadow-fab hover:bg-brand/90" : "border border-white/15 bg-white/10 text-white hover:bg-white/15"} ${className}`} {...rest}>
      {children}
    </button>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="text-white/70">{k}</dt>
      <dd className="text-right font-bold">{v}</dd>
    </div>
  );
}
