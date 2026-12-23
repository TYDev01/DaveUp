"use client";
import Image from "next/image";
import { AvatarPhoto } from "@/lib/avatars";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useSession } from "@/lib/session";
import { BottomNav } from "./BottomNav";
import { DeletionNotice } from "./DeletionNotice";
import { IntroSlides } from "./IntroSlides";
import { SITE_IMAGES } from "@/lib/site-images";
import { Icon, accountItem, adminNav, hasOrganization, isActive, mainNav, soloNav, staffNav, titleFor } from "./nav";
import { useActivityUnread } from "@/lib/activity";
import { useRealtime } from "@/lib/realtime";
import { OrgSwitcher } from "./OrgSwitcher";

/** Unread count on the Messages item. */
export function NavBadge({ count, dot = false }: { count: number; dot?: boolean }) {
  if (count <= 0) return null;
  if (dot) return <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-danger ring-2 ring-[rgb(var(--c-page))]" aria-hidden />;
  return (
    <span className="ml-auto min-w-[24px] rounded-full bg-danger px-1.5 py-0.5 text-center text-[12px] font-bold text-on-brand" aria-label={`${count} unread`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * The DaveUp logo: the full wordmark, or just the "U" mark. `light` is the white
 * version for dark backgrounds. `size` is the height in pixels.
 */
export function Logo({ size = 36, light = false, markOnly = false }: { size?: number; light?: boolean; markOnly?: boolean }) {
  if (markOnly) {
    // The mark is taller than wide (760 x 1045).
    return <Image src={light ? "/brand/daveup-mark-white.png" : "/brand/daveup-mark.png"} alt="DaveUp" width={Math.round(size * 0.727)} height={size} priority className="shrink-0" />;
  }
  // The wordmark is about 2.9 times as wide as it is tall.
  const h = Math.round(size * 0.95);
  return <Image src={light ? "/brand/daveup-logo-white.png" : "/brand/daveup-logo.png"} alt="DaveUp" width={Math.round(h * 2.9)} height={h} priority className="shrink-0" />;
}

function initialsOf(name: string | null | undefined) {
  return (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
}

/** Left rail: icons only (the name shows on hover). Hidden on mobile. */
function SideRail() {
  const path = usePathname();
  const { me } = useSession();
  const { unread } = useRealtime();
  const items = hasOrganization(me) ? mainNav() : soloNav(me);
  const admin = [...adminNav(me), ...staffNav(me)];
  const link = (it: (typeof items)[number]) => {
    const active = isActive(path, it);
    const badge = it.href === "/messages" ? unread : 0;
    return (
      <Link
        key={it.href}
        href={it.href}
        title={it.label}
        aria-current={active ? "page" : undefined}
        aria-label={it.label}
        className={`relative flex h-[52px] items-center justify-center rounded-2xl transition-colors ${active ? "nav-active" : "text-ink-faint hover:bg-[var(--glass-fill)] hover:text-ink"}`}
      >
        <Icon size={24}>{it.icon}</Icon>
        <NavBadge count={badge} dot />
      </Link>
    );
  };
  const accountActive = isActive(path, accountItem);

  return (
    <aside className="sticky top-0 hidden h-dvh w-[80px] shrink-0 flex-col border-r border-[var(--glass-line)] bg-[var(--nav-bg)] px-3 py-6 backdrop-blur-xl md:flex">
      <Link href="/home" className="mb-1 flex justify-center" aria-label="DaveUp home" title="Home">
        <Logo size={40} markOnly />
      </Link>
      <nav className="mt-10 flex flex-col gap-3" aria-label="Main">
        {items.map(link)}
      </nav>
      {admin.length > 0 && (
        <nav className="mt-8 flex flex-col gap-3 border-t border-[var(--glass-line)] pt-6" aria-label="Organization admin">
          {admin.map(link)}
        </nav>
      )}
      <Link
        href="/account"
        title={`${me?.person.fullName ?? ""} · Account settings`}
        aria-label="Account settings"
        className={`mt-auto flex items-center justify-center rounded-2xl p-3 transition-colors ${accountActive ? "nav-active" : "hover:bg-[var(--glass-fill)]"}`}
      >
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-white/50 bg-brand text-[14px] font-bold text-on-brand">
          {initialsOf(me?.person.fullName)}
          <AvatarPhoto personId={me?.person.id} />
        </span>
      </Link>
    </aside>
  );
}

/** The bell (Activity) and the organization switcher, at the right of the desktop header (the rail is icons only). */
function HeaderOrg() {
  const { me } = useSession();
  const activity = useActivityUnread(!!me?.person.fullName);
  if (!me?.person.fullName) return null;
  return (
    <div className="flex items-center gap-3">
      <Link
        href="/activity"
        title="Notifications"
        aria-label={activity > 0 ? `Notifications, ${activity} new` : "Notifications"}
        className="relative flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] text-ink hover:bg-[var(--glass-fill-hover)]"
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2 2 0 0 0 4 0" />
        </svg>
        {activity > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-glow px-1 text-center text-[10.5px] font-extrabold leading-[18px] text-[#07090F]">{activity > 99 ? "99+" : activity}</span>}
      </Link>
      {me.membership && (
        <div className="max-w-[320px]">
          <OrgSwitcher me={me} alignRight />
        </div>
      )}
    </div>
  );
}

/**
 * Signed-in app layout.
 * - `nav`: show the mobile bottom bar (top-level screens only).
 * - `aside`: context column, shown beside the content at 1280 and up.
 * - `narrow`: cap the content for forms and single-task screens.
 */
export function AppShell({ children, nav = false, aside, narrow = false, fill = false }: { children: ReactNode; nav?: boolean; aside?: ReactNode; narrow?: boolean; fill?: boolean }) {
  const path = usePathname();
  if (fill) {
    // Full-height screens (chat): no page padding; the screen scrolls inside itself.
    return (
      <div className="app-ambient flex h-dvh md:flex">
        <SideRail />
        <div className="flex min-w-0 flex-1 flex-col">
          <DeletionNotice />
          <header className="hidden h-16 shrink-0 items-center justify-between gap-4 border-b border-[var(--glass-line)] bg-[var(--nav-bg)] px-8 backdrop-blur-xl md:flex">
            <p className="font-display text-[17px] font-bold text-ink">{titleFor(path)}</p>
            <HeaderOrg />
          </header>
          <main className={`min-h-0 flex-1 ${nav ? "pb-[88px] md:pb-0" : ""}`}>{children}</main>
        </div>
        {nav && <BottomNav />}
      </div>
    );
  }
  return (
    <div className="app-ambient min-h-dvh md:flex">
      <SideRail />
      <div className="min-w-0 flex-1">
        <DeletionNotice />
        <header className="sticky top-0 z-10 hidden h-16 items-center justify-between gap-4 border-b border-[var(--glass-line)] bg-[var(--nav-bg)] px-8 backdrop-blur-xl md:flex">
          <p className="font-display text-[17px] font-bold text-ink">{titleFor(path)}</p>
          <HeaderOrg />
        </header>
        <div className={`mx-auto w-full px-4 pt-6 md:px-8 md:pb-12 md:pt-8 ${nav ? "pb-32" : "pb-10"} ${narrow ? "max-w-md md:max-w-2xl" : "max-w-md md:max-w-none lg:max-w-[80vw]"}`}>
          {aside ? (
            <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-8">
              <main className="min-w-0">{children}</main>
              <aside className="hidden xl:block">
                <div className="sticky top-24 space-y-4">{aside}</div>
              </aside>
            </div>
          ) : (
            <main>{children}</main>
          )}
        </div>
      </div>
      {nav && <BottomNav />}
    </div>
  );
}

/** Brand panel beside sign-in and onboarding on tablet and desktop. */
/**
 * Photo of people reading together under a navy tint, so white text stays
 * readable over any part of the image. Decorative: empty alt text.
 */
export function AuthPhoto({ priority = false, sizes }: { priority?: boolean; sizes: string }) {
  return (
    <>
      <Image src={SITE_IMAGES.reading.src ?? "/images/home/reading-together.jpg"} alt="" fill priority={priority} sizes={sizes} className="object-cover" />
      <div className="absolute inset-0 bg-gradient-to-br from-brand/90 via-brand-deep/80 to-brand-deep/90" aria-hidden />
    </>
  );
}

export function BrandPanel({ className = "" }: { className?: string }) {
  return (
    <div className={`relative overflow-hidden bg-brand-deep text-white ${className}`}>
      <AuthPhoto priority sizes="(min-width: 1024px) calc(100vw - 560px), 50vw" />
      <div className="relative flex h-full flex-col justify-between p-10 lg:p-14">
        <span />
        <IntroSlides onDark />
        <p className="text-[14px] text-white/75">Provided through your organization.</p>
      </div>
    </div>
  );
}

/** Sign-in and onboarding: single column on mobile, form beside the brand panel from 768 up. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-2 lg:grid-cols-[minmax(480px,560px)_1fr]">
      {/* Phones: the same photo as a banner, since the side panel is hidden. */}
      <div className="relative h-36 overflow-hidden bg-brand-deep md:hidden">
        <AuthPhoto priority sizes="100vw" />
        <div className="relative flex h-full items-end px-4 pb-4">
          <Logo light />
        </div>
      </div>
      <main className="mx-auto flex w-full max-w-md flex-col px-4 pb-10 pt-6 md:max-w-none md:px-10 md:py-10 lg:px-16">
        <div className="mb-10 hidden md:block">
          <Logo />
        </div>
        <DeletionNotice />
        <div className="w-full md:my-auto md:max-w-[440px]">{children}</div>
      </main>
      <BrandPanel className="sticky top-0 hidden h-dvh md:block" />
    </div>
  );
}
