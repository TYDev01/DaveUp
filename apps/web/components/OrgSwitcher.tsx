"use client";
// Belonging to several organizations: the switcher, and remembering an invite
// link's code while someone signs in or creates an account.
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PLAN_NAME, type MeDto, type OrganizationChoiceDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { nextStep } from "@/lib/session";
import { Sheet } from "@/components/ui";
import { useTheme } from "@/lib/theme";
import { setTilt, tiltState, type TiltState } from "@/lib/tilt";

const JOIN_KEY = "daveup.joinCode";

/** Keep an invite code until the person is signed in. */
export function rememberJoinCode(code: string) {
  try {
    localStorage.setItem(JOIN_KEY, code);
  } catch {}
}

const NETWORK_KEY = "daveup.networkInvite";

/** Keep a Network invitation's token until the person is signed in. */
export function rememberNetworkInvite(token: string) {
  try {
    localStorage.setItem(NETWORK_KEY, token);
  } catch {}
}

const INVITE_KEY = "daveup.memberInvite";

/** Keep an emailed invitation's token until the person is signed in. */
export function rememberMemberInvite(token: string) {
  try {
    localStorage.setItem(INVITE_KEY, token);
  } catch {}
}

/** Where to go after signing in when an invite link is waiting, or null. Clears it. */
export function takeJoinRedirect(me: MeDto | null): string | null {
  if (!me?.person.fullName) return null;
  try {
    const token = localStorage.getItem(NETWORK_KEY);
    if (token) {
      localStorage.removeItem(NETWORK_KEY);
      return `/network/join?token=${encodeURIComponent(token)}`;
    }
    const invite = localStorage.getItem(INVITE_KEY);
    if (invite) {
      localStorage.removeItem(INVITE_KEY);
      return `/join/invite?token=${encodeURIComponent(invite)}`;
    }
    const code = localStorage.getItem(JOIN_KEY);
    if (!code) return null;
    localStorage.removeItem(JOIN_KEY);
    return `/join?code=${encodeURIComponent(code)}`;
  } catch {
    return null;
  }
}

/**
 * Look at another organization. A full page load afterwards, so live updates,
 * unread counts and every screen start fresh in the new organization.
 */
export async function switchOrganization(churchId: string) {
  const me = await api<MeDto>("/me/organization", { method: "POST", body: { churchId } });
  window.location.assign(nextStep(me));
}

const statusNote = (m: OrganizationChoiceDto) => (m.suspended ? "Paused" : m.status === "pending" ? "Waiting for approval" : m.isAdmin ? "Administrator" : null);

/**
 * The current organization's name; tapping it lists the others to switch to,
 * and a way to join another.
 */
export function OrgSwitcher({ me, compact = false, dark = false, alignRight = false }: { me: MeDto; compact?: boolean; dark?: boolean; alignRight?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const current = me.membership;
  const name = current?.churchName ?? "DaveUp";
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex max-w-full items-center gap-1.5 rounded-xl px-2 py-1.5 text-left ${dark ? "hover:bg-white/10" : "hover:bg-surface"}`}
      >
        <span className="min-w-0">
          <span className={`block truncate font-bold ${compact ? "text-[15px]" : "text-[15px]"} ${dark ? "text-white" : "text-ink"}`}>{name}</span>
          {!compact && current && <span className="block truncate text-[12px] text-ink-muted">{current.churchCity}</span>}
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className={`shrink-0 transition-transform ${open ? "rotate-180" : ""} ${dark ? "text-white/80" : "text-ink-muted"}`} aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="menu" className={`absolute ${alignRight ? "right-0" : "left-0"} top-full z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl glass-card py-1.5 text-ink shadow-xl`}>
          <p className="px-4 pb-1 pt-2 text-[12px] font-bold uppercase tracking-wider text-ink-faint">Your organizations</p>
          {me.memberships.map((m) => {
            const active = m.churchId === current?.churchId;
            const note = statusNote(m);
            return (
              <button
                key={m.churchId}
                role="menuitemradio"
                aria-checked={active}
                disabled={active || !!busy}
                onClick={() => {
                  setBusy(m.churchId);
                  void switchOrganization(m.churchId).catch(() => setBusy(null));
                }}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${active ? "bg-brand-soft" : "hover:bg-surface"} disabled:cursor-default`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[14px] font-bold ${active ? "bg-brand text-on-brand" : "bg-surface-line text-ink"}`}>{m.churchName.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{m.churchName}</span>
                  <span className="block truncate text-[12px] text-ink-muted">
                    {m.churchCity}
                    {note ? ` · ${note}` : ""}
                  </span>
                </span>
                {active && <span className="text-[13px] font-bold text-brand">✓</span>}
                {busy === m.churchId && <span className="text-[12px] text-ink-muted">Opening…</span>}
              </button>
            );
          })}
          <div className="my-1 border-t border-surface-line" />
          <Link href="/join" onClick={() => setOpen(false)} className="flex items-center gap-3 px-4 py-2.5 text-[15px] font-semibold text-brand hover:bg-surface">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-dashed border-brand-line text-[18px]">+</span>
            Join another organization
          </Link>
          <Link href="/register-church" onClick={() => setOpen(false)} className="flex items-center gap-3 px-4 py-2.5 text-[15px] font-semibold text-brand hover:bg-surface">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-dashed border-brand-line text-[18px]">+</span>
            Create an organization
          </Link>
        </div>
      )}
    </div>
  );
}

const orgInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** "Admin and leader", "Member"…: what the person is in an organization. */
function roleOf(m: OrganizationChoiceDto): string {
  if (m.suspended) return "Paused";
  if (m.status === "pending") return "Waiting for approval";
  if (m.isAdmin && m.isDiscipler) return "Admin and leader";
  if (m.isAdmin) return "Administrator";
  if (m.isDiscipler) return "Leader";
  return "Member";
}

const Glyph = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const Verified = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-label="Verified" role="img" className="shrink-0">
    <path fill="#3B82F6" d="M12 1.8l2.4 1.8 3-.2 1 2.8 2.6 1.6-.8 2.9 1.2 2.7-2.3 1.9-.4 3-3 .4-1.9 2.3-2.7-1.2-2.9.8-1.6-2.6-2.8-1-.2-3-1.8-2.4 1.8-2.4.2-3 2.8-1 1.6-2.6 2.9.8z" />
    <path d="M8 12.3l2.7 2.7L16.3 9.4" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function Radio({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-[#5B8CFF]" : "border-ink-faint/70"}`}>
      {on && <span className="h-3 w-3 rounded-full bg-[#5B8CFF]" />}
    </span>
  );
}

const rowCls = "glass-card glass-hover flex w-full items-center gap-3.5 rounded-2xl px-3 py-2.5 text-left";

function Row({ icon, title, sub, href, onClick, trailing, expanded }: { icon: ReactNode; title: ReactNode; sub: string; href?: string; onClick?: () => void; trailing?: ReactNode; expanded?: boolean }) {
  const body = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--glass-line)] bg-ink/[0.08] text-ink">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 font-display text-[15px] font-bold text-ink">{title}</span>
        <span className="block text-[12.5px] leading-snug text-ink-muted">{sub}</span>
      </span>
      {trailing}
    </>
  );
  return href ? (
    <Link href={href} className={rowCls}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} aria-expanded={expanded} className={rowCls}>
      {body}
    </button>
  );
}

/**
 * Home's organization button (V3: the navy tile and the name). Opens "Switch
 * organization": every organization with your role and its plan, joining or
 * creating another, what moves when you switch, and this device's display
 * settings.
 */
export function OrgSheetButton({ me, look = "plain" }: { me: MeDto; /** "tile": the V3 Home header, a navy tile with the building icon. */ look?: "plain" | "tile" }) {
  const [open, setOpen] = useState(false);
  const current = me.membership;
  const name = me.personal ? "Personal use" : current?.churchName ?? "DaveUp";
  return (
    <>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`${name}. Switch organization`} className="flex min-h-[44px] max-w-full items-center gap-2 text-left">
        {look === "tile" ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]" aria-hidden>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2.5v4M10.2 4.3h3.6M5 21v-8.8L12 7.5l7 4.7V21M3.5 21h17M10 21v-4.5a2 2 0 0 1 4 0V21" />
            </svg>
          </span>
        ) : (
          <span className="flex h-7 shrink-0 items-center rounded-lg bg-brand-soft px-1.5 text-[12px] font-extrabold text-ink">{orgInitials(name)}</span>
        )}
        <span className={`truncate font-semibold ${look === "tile" ? "text-[14px] text-ink" : "text-[15px] text-ink-muted"}`}>{name}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && <OrgSheet me={me} onClose={() => setOpen(false)} />}
    </>
  );
}

function OrgSheet({ me, onClose }: { me: MeDto; onClose: () => void }) {
  return (
    <Sheet title="Switch organization" onClose={onClose}>
      <OrgOptions me={me} />
    </Sheet>
  );
}

/**
 * Everything in "Switch organization": your organizations and personal use,
 * joining or creating one, what moves, display settings and the first-run
 * screens. Used by the sheet on Home and the Organizations page.
 */
export function OrgOptions({ me }: { me: MeDto }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moves, setMoves] = useState(false);
  const theme = useTheme();
  const [tilt, setTiltState] = useState<TiltState | "blocked" | null>(null);
  const [full, setFull] = useState<{ can: boolean; on: boolean }>({ can: false, on: false });
  const current = me.personal ? null : me.membership;

  useEffect(() => {
    setTiltState(tiltState());
    const sync = () => setFull({ can: !!document.fullscreenEnabled, on: !!document.fullscreenElement });
    sync();
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const personal = async () => {
    if (me.personal || busy) return;
    setBusy("personal");
    setError(null);
    try {
      await api<MeDto>("/me/personal", { method: "POST" });
      window.location.assign("/journal");
    } catch {
      setBusy(null);
      setError("Could not switch to personal use. Please try again.");
    }
  };

  const pick = (m: OrganizationChoiceDto) => {
    if (m.churchId === current?.churchId || busy) return;
    setBusy(m.churchId);
    setError(null);
    switchOrganization(m.churchId).catch(() => {
      setBusy(null);
      setError("Could not open that organization. Please try again.");
    });
  };

  const tiltSub =
    tilt === "unavailable"
      ? "Not available on this device"
      : tilt === "ask"
        ? "Tap to allow the motion sensor"
        : tilt === "blocked"
          ? "Blocked. Allow Motion & Orientation in your browser settings"
          : tilt === "on"
            ? "On. Tilt your phone to move in the Pitch game"
            : "Off. Tap to turn on";

  return (
    <div className="space-y-2.5">
      <div className="space-y-2.5" role="radiogroup" aria-label="Your organizations">
        {me.memberships.map((m) => {
          const active = m.churchId === current?.churchId;
          return (
            <button key={m.churchId} type="button" role="radio" aria-checked={active} onClick={() => pick(m)} disabled={!!busy && busy !== m.churchId} className={`${rowCls} ${active ? "!border-[#5B8CFF]/50" : ""}`}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-[13px] font-extrabold text-white">{orgInitials(m.churchName)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-display text-[15px] font-bold text-ink">
                    {m.churchName}
                    {m.churchCity ? `, ${m.churchCity}` : ""}
                  </span>
                  {m.verified && <Verified />}
                </span>
                <span className="block truncate text-[12.5px] text-ink-muted">{busy === m.churchId ? "Opening…" : `${roleOf(m)} · ${PLAN_NAME[m.plan]}`}</span>
              </span>
              <Radio on={active} />
            </button>
          );
        })}
        {me.memberships.length > 0 && (
          <button type="button" role="radio" aria-checked={me.personal} onClick={() => void personal()} disabled={!!busy && busy !== "personal"} className={`${rowCls} ${me.personal ? "!border-[#5B8CFF]/50" : ""}`}>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--glass-line)] bg-ink/[0.08] text-ink">
              <Glyph d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[15px] font-bold text-ink">Personal use</span>
              <span className="block text-[12.5px] leading-snug text-ink-muted">{busy === "personal" ? "Opening…" : "Just you and DaveUp"}</span>
            </span>
            <Radio on={me.personal} />
          </button>
        )}
      </div>
        {error && <p className="px-1 text-[13px] text-danger">{error}</p>}

        <Row href="/join" icon={<Glyph d="M12 5v14M5 12h14" />} title="Join an organization" sub="With a code, or request to join" />
        <Row href="/register-church" icon={<Glyph d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6" />} title="Create an organization" sub="For a church, campus or network you lead" />

        <div>
          <Row
            onClick={() => setMoves((v) => !v)}
            expanded={moves}
            icon={<Glyph d="M7 7h11l-3-3M17 17H6l3 3" />}
            title="What moves and what stays"
            sub="When you switch organizations"
            trailing={<Glyph size={18} d={moves ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />}
          />
          {moves && (
            <div className="mx-1 mt-2 grid gap-3 rounded-2xl border border-[var(--glass-line)] p-3.5 text-[13px] leading-relaxed text-ink-muted sm:grid-cols-2">
              <div>
                <p className="mb-1 font-bold text-ink">Moves with you</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  <li>Your profile and photo</li>
                  <li>Your journal</li>
                  <li>Appearance and music on this device</li>
                </ul>
              </div>
              <div>
                <p className="mb-1 font-bold text-ink">Stays in each organization</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  <li>Your discipler and disciples</li>
                  <li>Assessments, scores and growth plans</li>
                  <li>Chats, cells and meetings</li>
                  <li>Your inner-ring favourites</li>
                </ul>
              </div>
              <p className="sm:col-span-2">Each organization sees only what you do there, and what you choose to share from your journal.</p>
            </div>
          )}
        </div>

        <Row
          onClick={theme.toggle}
          icon={<Glyph d={theme.light ? "M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" : "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"} />}
          title="Appearance"
          sub={`${theme.light ? "Light" : "Dark"}${theme.choice === "system" ? ", same as device" : ""}. Tap to switch to ${theme.light ? "dark" : "light"}`}
        />
        {tilt && (
          <Row
            onClick={async () => {
              if (tilt === "unavailable") return;
              setTiltState(await setTilt(tilt !== "on"));
            }}
            icon={<Glyph d="M9 2.5h6a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.5h2" />}
            title="Tilt effects"
            sub={tiltSub}
            trailing={tilt === "on" || tilt === "off" ? <Switch on={tilt === "on"} /> : undefined}
          />
        )}
        {full.can && (
          <Row
            onClick={() => void (full.on ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
            icon={<Glyph d={full.on ? "M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" : "M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"} />}
            title={full.on ? "Exit full screen" : "Full screen"}
            sub={full.on ? "Show the browser bars again" : "Hide the browser bars"}
          />
        )}
        <Row href="/start?replay=1" icon={<Glyph d="M7 4.5v15l12-7.5z" />} title="Replay onboarding" sub="See the first-run screens" />
    </div>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? "bg-[#5B8CFF]" : "bg-ink-faint/40"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left] ${on ? "left-[18px]" : "left-0.5"}`} />
    </span>
  );
}
