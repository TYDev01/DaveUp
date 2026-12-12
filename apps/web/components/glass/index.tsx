"use client";
// The V3 "Midnight Obsidian & Glass" kit: the building blocks every redesigned
// screen is made from. Colours come from CSS variables (app/globals.css), so
// each piece works in dark and light.
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Svg, paths } from "./icons";

export { Svg, paths, kindPaths, kindTone } from "./icons";
export { Constellation } from "./Constellation";

/** A glass surface. `interactive` adds the hover lift and press. */
export function GlassCard({ children, className = "", interactive = false, as: As = "div" }: { children: ReactNode; className?: string; interactive?: boolean; as?: "div" | "section" | "article" }) {
  return <As className={`glass-card rounded-card ${interactive ? "glass-hover" : ""} ${className}`}>{children}</As>;
}

/** A whole card that is a button or a link. */
export function GlassAction({
  href,
  onClick,
  children,
  className = "",
  variant = "card",
  ...rest
}: { href?: string; onClick?: () => void; children: ReactNode; className?: string; variant?: "card" | "banner"; "aria-label"?: string }) {
  const cls = `${variant === "banner" ? "glass-banner" : "glass-card"} glass-hover block w-full text-left ${className}`;
  if (href)
    return (
      <Link href={href} className={cls} {...rest}>
        {children}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} className={cls} {...rest}>
      {children}
    </button>
  );
}

/** Round glass icon button: back, search, close, focus. Always has a label. */
export function IconButton({ label, children, size = 40, href, className = "", ...rest }: { label: string; children: ReactNode; size?: number; href?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = `glass-pill flex shrink-0 items-center justify-center rounded-full text-ink ${className}`;
  const style = { width: Math.max(size, 40), height: Math.max(size, 40) };
  if (href)
    return (
      <Link href={href} aria-label={label} title={label} className={cls} style={style}>
        {children}
      </Link>
    );
  return (
    <button type="button" aria-label={label} title={label} className={cls} style={style} {...rest}>
      {children}
    </button>
  );
}

const tileTones = {
  neutral: "bg-ink/[0.08] text-ink border-[var(--glass-line)]",
  accent: "bg-accent/15 text-accent border-accent/25",
  glow: "bg-glow/15 text-glow border-glow/25",
  brand: "bg-brand/20 text-brand border-brand/30",
} as const;
export type TileTone = keyof typeof tileTones;

/** A squircle holding an icon (option cards, tiles, list rows). */
export function IconTile({ children, tone = "neutral", size = 48, radius = "rounded-2xl", className = "" }: { children: ReactNode; tone?: TileTone; size?: number; radius?: string; className?: string }) {
  return (
    <span style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center border ${radius} ${tileTones[tone]} ${className}`} aria-hidden>
      {children}
    </span>
  );
}

/** Small uppercase label above a title. Blue by default (V3); `muted` for quiet ones. */
export function EyebrowLabel({ children, tone = "accent", className = "" }: { children: ReactNode; tone?: "accent" | "muted"; className?: string }) {
  return <p className={`text-[12px] font-semibold uppercase tracking-[0.12em] ${tone === "accent" ? "text-accent" : "text-ink-muted"} ${className}`}>{children}</p>;
}

/** The top of a screen: eyebrow, big display title, and actions on the right. */
export function ScreenHeader({ eyebrow, title, actions, back, eyebrowTone = "muted", size = "lg" }: { eyebrow?: ReactNode; title: ReactNode; actions?: ReactNode; back?: ReactNode; eyebrowTone?: "accent" | "muted"; size?: "lg" | "md" }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {back}
        <div className="min-w-0">
          {eyebrow && <EyebrowLabel tone={eyebrowTone}>{eyebrow}</EyebrowLabel>}
          <h1 className={`font-display font-bold leading-tight tracking-[-0.025em] text-ink ${size === "lg" ? "text-[28px] md:text-[32px]" : "text-[22px]"}`}>{title}</h1>
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A section title with a count or link on the right. */
export function SectionHeader({ title, meta, action }: { title: ReactNode; meta?: ReactNode; action?: { label: string; href?: string; onClick?: () => void } }) {
  return (
    <div className="mb-2.5 flex items-center justify-between px-0.5">
      <h2 className="font-display text-[15px] font-bold text-ink">{title}</h2>
      {meta && <span className="text-[12px] font-medium text-ink-muted">{meta}</span>}
      {action &&
        (action.href ? (
          <Link href={action.href} className="text-[12px] font-semibold text-accent hover:underline">
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={action.onClick} className="text-[12px] font-semibold text-accent hover:underline">
            {action.label}
          </button>
        ))}
    </div>
  );
}

/** A small rounded tag. `glow` is the cyan Win badge; `accent` the soft blue one. */
export function Badge({ children, tone = "neutral", dot = false }: { children: ReactNode; tone?: "neutral" | "accent" | "glow" | "ok"; dot?: boolean }) {
  const tones = {
    neutral: "bg-ink/[0.06] text-ink-muted border-[var(--glass-line)]",
    accent: "bg-accent/10 text-brand border-accent/20",
    glow: "bg-glow/[0.12] text-glow border-glow/25",
    ok: "bg-ok/10 text-ok border-ok/25",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${tones[tone]}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

/** The floating + button, above the bottom bar on phones. */
export function Fab({ label, onClick, href, open = false }: { label: string; onClick?: () => void; href?: string; open?: boolean }) {
  const cls = `fixed bottom-[calc(96px+env(safe-area-inset-bottom))] right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-on-brand shadow-fab transition-transform active:scale-95 md:bottom-8 md:right-8 ${open ? "rotate-45" : ""}`;
  const icon = (
    <Svg size={24} stroke={2.6}>
      {paths.plus}
    </Svg>
  );
  if (href)
    return (
      <Link href={href} aria-label={label} title={label} className={cls}>
        {icon}
      </Link>
    );
  return (
    <button type="button" aria-label={label} title={label} aria-expanded={open} onClick={onClick} className={cls}>
      {icon}
    </button>
  );
}

/** A glass field: small label on top, the input inside. */
export function GlassField({ label, htmlFor, children, trailing, className = "" }: { label: ReactNode; htmlFor?: string; children: ReactNode; trailing?: ReactNode; className?: string }) {
  return (
    <div className={`glass-input rounded-2xl p-3.5 ${className}`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="block text-[12px] font-semibold text-ink-muted">
          {label}
        </label>
        {trailing}
      </div>
      {children}
    </div>
  );
}

/** The input that sits inside a GlassField. */
export const bareInput = "w-full bg-transparent text-[15px] font-medium text-ink placeholder:text-ink-faint focus:outline-none";

/** A checkbox. `due` is the orange "Due today" style; the checked state is navy. */
export function Check({ checked, onChange, label, tone = "brand", disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; tone?: "brand" | "due"; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition-all disabled:opacity-50 ${
        checked ? "border-white/80 bg-brand text-on-brand" : tone === "due" ? "border-due/80 bg-due/10 text-transparent" : "border-ink-faint/60 bg-transparent text-transparent"
      }`}
    >
      <Svg size={14} stroke={3}>
        {paths.check}
      </Svg>
    </button>
  );
}

/** "Step 1 of 2" with a pill per step. */
export function StepIndicator({ step, of }: { step: number; of: number }) {
  return (
    <div className="flex items-center gap-2 rounded-full border border-[var(--glass-line)] bg-[var(--glass-fill)] px-3 py-1.5" aria-label={`Step ${step} of ${of}`}>
      <span className="text-[12px] font-medium text-ink-muted">
        Step {step} of {of}
      </span>
      <span className="flex items-center gap-1" aria-hidden>
        {Array.from({ length: of }, (_, i) => (
          <span key={i} className={`h-1.5 rounded-full ${i + 1 === step ? "w-4 bg-accent" : "w-2 bg-ink/15"}`} />
        ))}
      </span>
    </div>
  );
}

/** Pill tabs (Today / Entries / Plans / Folders): navy for the selected one. */
export function PillTabs<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="grid gap-1 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[40px] rounded-xl text-[13px] transition-all ${value === o.value ? "bg-brand font-bold text-on-brand" : "font-semibold text-ink-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A full-width primary call to action, often pinned to the bottom of a form. */
export function PrimaryCta({ children, onClick, disabled, type = "button", href }: { children: ReactNode; onClick?: () => void; disabled?: boolean; type?: "button" | "submit"; href?: string }) {
  const cls = "flex w-full items-center justify-center gap-2 rounded-2xl bg-brand px-5 py-3.5 font-display text-[15px] font-bold tracking-tight text-on-brand transition active:scale-[0.98] disabled:opacity-50 min-h-[52px]";
  if (href)
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}

/** A footer that stays at the bottom of the screen, fading the content behind it. */
export function StickyFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 mt-6 bg-gradient-to-t from-[rgb(var(--c-page))] via-[rgb(var(--c-page)/0.95)] to-transparent px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 md:-mx-8 md:px-8">
      {children}
    </div>
  );
}
