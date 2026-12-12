"use client";
// The music bar shown in Home's focus mode, and the Music sheet with the
// playlist (V3). Both drive the one player in ./engine.
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Sheet } from "@/components/ui";
import { music, type MusicState } from "./engine";

const SERVER: MusicState = { track: 0, playing: false, volume: 0.6, muted: false, repeat: "all", progress: 0 };

/** The player's state, kept in step with every control on screen. */
export function useMusic() {
  const state = useSyncExternalStore(
    (fn) => music().subscribe(fn),
    () => music().getState(),
    () => SERVER,
  );
  return { ...state, player: music() };
}

const Svg = ({ children, size = 20, fill = false }: { children: ReactNode; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const PLAY = <path d="M8 5v14l11-7z" />;
const PAUSE = <path d="M7 5h4v14H7zM13 5h4v14h-4z" />;
const PREV = <path d="M6 5h2v14H6zM20 5v14L9.5 12z" />;
const NEXT = <path d="M16 5h2v14h-2zM4 5v14l10.5-7z" />;
const SPEAKER = <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />;

/** Three bars that dance while music plays. */
function Eq({ on }: { on: boolean }) {
  return (
    <span className="inline-flex h-3.5 w-4 items-end gap-[2px]" aria-hidden>
      {[0, 0.25, 0.5].map((d) => (
        <i key={d} className={`block w-[3px] rounded-sm bg-current ${on ? "motion-safe:animate-[music-eq_1s_ease-in-out_infinite]" : "opacity-55"}`} style={{ height: "30%", animationDelay: `${d}s` }} />
      ))}
    </span>
  );
}

function Btn({ label, onClick, children, className = "", pressed }: { label: string; onClick: () => void; children: ReactNode; className?: string; pressed?: boolean }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-[var(--glass-fill-hover)] ${className}`}
    >
      {children}
    </button>
  );
}

function RepeatIcon({ mode }: { mode: MusicState["repeat"] }) {
  return (
    <Svg>
      <path d="M17 2l3 3-3 3" />
      <path d="M4 11V9a4 4 0 0 1 4-4h12" />
      <path d="M7 22l-3-3 3-3" />
      <path d="M20 13v2a4 4 0 0 1-4 4H4" />
      {mode === "one" && <path d="M11 10.5l1.5-1v6" />}
    </Svg>
  );
}
const repeatLabel = (m: MusicState["repeat"]) => (m === "all" ? "Repeat all tracks" : m === "one" ? "Repeat this track" : "Repeat off");

/** The floating control bar (focus mode). */
export function MusicBar({ className = "" }: { className?: string }) {
  const m = useMusic();
  const [sheet, setSheet] = useState(false);
  const track = m.player.tracks[m.track]!;
  const silent = m.muted || m.volume === 0;
  return (
    <>
      <div role="region" aria-label="Background music" className={`w-[min(calc(100%-24px),372px)] rounded-[26px] border border-[var(--glass-line)] bg-[var(--sheet-bg)] px-2 pb-1.5 pt-1 shadow-glass backdrop-blur-xl ${className}`}>
        <div className="flex items-center pl-11">
          <button onClick={() => setSheet(true)} aria-label={`Open music playlist. ${m.playing ? `Playing ${track.name}` : track.name}`} className="flex min-h-[40px] flex-1 items-center justify-center gap-2 px-3 text-[13px] font-semibold text-ink">
            <Eq on={m.playing} />
            <b className="max-w-[170px] truncate font-semibold">{track.name}</b>
          </button>
          <Btn label="Open playlist" onClick={() => setSheet(true)}>
            <Svg>
              <path d="M4 6h12M4 12h12M4 18h7" />
              <path d="M19 15.5V6l-3 1.5" />
              <circle cx="17" cy="17" r="2" />
            </Svg>
          </Btn>
        </div>
        <div className="mx-2.5 mb-0.5 h-[3px] overflow-hidden rounded-full bg-[var(--glass-line)]" role="progressbar" aria-label="Track progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(m.progress * 100)}>
          <u className="block h-full rounded-full bg-ink transition-[width] duration-500 ease-linear" style={{ width: `${(m.progress * 100).toFixed(1)}%` }} />
        </div>
        <div className="flex items-center gap-0.5">
          <Btn label={repeatLabel(m.repeat)} onClick={() => m.player.cycleRepeat()} className={m.repeat === "off" ? "opacity-45" : ""}>
            <RepeatIcon mode={m.repeat} />
          </Btn>
          <Btn label="Previous track" onClick={() => m.player.prev()}>
            <Svg fill>{PREV}</Svg>
          </Btn>
          <Btn label={m.playing ? "Pause" : "Play"} onClick={() => m.player.toggle()}>
            <Svg fill size={22}>{m.playing ? PAUSE : PLAY}</Svg>
          </Btn>
          <Btn label="Next track" onClick={() => m.player.next()}>
            <Svg fill>{NEXT}</Svg>
          </Btn>
          <Btn label={silent ? "Unmute" : "Mute"} onClick={() => m.player.toggleMute()} pressed={silent}>
            <Svg>
              {SPEAKER}
              {silent ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M16 9a4 4 0 0 1 0 6" />}
            </Svg>
          </Btn>
          <Volume className="mx-1 min-w-[56px] flex-1" />
        </div>
      </div>
      {sheet && <MusicSheet onClose={() => setSheet(false)} />}
    </>
  );
}

function Volume({ className = "" }: { className?: string }) {
  const m = useMusic();
  return (
    <input
      type="range"
      min={0}
      max={100}
      step={1}
      value={m.muted ? 0 : Math.round(m.volume * 100)}
      onChange={(e) => m.player.setVolume(Number(e.target.value) / 100)}
      onClick={(e) => e.stopPropagation()}
      aria-label="Volume"
      className={`h-11 accent-[rgb(var(--c-ink))] ${className}`}
    />
  );
}

/** The playlist, with large controls and volume. */
export function MusicSheet({ onClose }: { onClose: () => void }) {
  const m = useMusic();
  const track = m.player.tracks[m.track]!;
  return (
    <Sheet title="Music" onClose={onClose}>
      <p className="-mt-3 mb-4 text-[14px] text-ink-muted" aria-live="polite">
        {!m.player.supported ? "This browser cannot play music." : m.playing ? `Now playing: ${track.name}` : "Choose a track. Calm music, made on your device."}
      </p>
      <ul className="space-y-2">
        {m.player.tracks.map((t, i) => {
          const on = i === m.track;
          const live = on && m.playing;
          return (
            <li key={t.name}>
              <button
                onClick={() => (live ? m.player.pause() : m.player.play(i))}
                aria-label={`${live ? "Pause" : "Play"} ${t.name}`}
                aria-current={on}
                className={`flex min-h-[56px] w-full items-center gap-3 rounded-2xl border px-3.5 py-1.5 text-left transition-colors ${on ? "border-ink/30 bg-[var(--glass-fill-hover)]" : "border-[var(--glass-line)] bg-[var(--glass-fill)] hover:bg-[var(--glass-fill-hover)]"}`}
              >
                <span className="text-ink">
                  <Eq on={live} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[15px] font-semibold text-ink">{t.name}</b>
                  <em className="block truncate text-[12.5px] not-italic text-ink-muted">{t.about}</em>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="my-4 flex items-center justify-center gap-5">
        <Btn label="Previous track" onClick={() => m.player.prev()} className="border border-[var(--glass-line)] bg-[var(--glass-fill)]">
          <Svg fill>{PREV}</Svg>
        </Btn>
        <button onClick={() => m.player.toggle()} aria-label={m.playing ? "Pause" : "Play"} className="flex h-14 w-14 items-center justify-center rounded-full bg-ink text-page shadow-glass transition-transform active:scale-95">
          <Svg fill size={24}>{m.playing ? PAUSE : PLAY}</Svg>
        </button>
        <Btn label="Next track" onClick={() => m.player.next()} className="border border-[var(--glass-line)] bg-[var(--glass-fill)]">
          <Svg fill>{NEXT}</Svg>
        </Btn>
      </div>
      <div className="flex items-center gap-2 px-1 text-ink-muted">
        <Btn label={repeatLabel(m.repeat)} onClick={() => m.player.cycleRepeat()} className={m.repeat === "off" ? "opacity-45" : ""}>
          <RepeatIcon mode={m.repeat} />
        </Btn>
        <Svg size={18}>
          {SPEAKER}
          <path d="M16 9a4 4 0 0 1 0 6" />
        </Svg>
        <Volume className="flex-1" />
      </div>
    </Sheet>
  );
}
