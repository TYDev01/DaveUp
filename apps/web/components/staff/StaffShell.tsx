"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { staffCan, type StaffPermission } from "@daveup/shared";
import { useSession } from "@/lib/session";
import { useSignOut } from "../ConsoleShell";
import { Icon } from "../nav";
import { Logo } from "../Shell";
import { Sheet } from "../ui";

/** DaveUp staff console: a separate product for platform staff (design guide: "staff console"). */
const icons = {
  overview: <path d="M3 13h8V3H3v10zM13 21h8V11h-8v10zM3 21h8v-6H3v6zM13 3v6h8V3h-8z" />,
  churches: <path d="M3 21h18M5 21V10l7-5 7 5v11M10 21v-5h4v5" />,
  people: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7" />,
  activity: <path d="M22 12h-4l-3 9L9 3l-3 9H2" />,
  back: <path d="M15 18l-6-6 6-6" />,
  signOut: <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />,
  more: <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />,
};

const ORG: StaffPermission[] = ["acct", "plans", "billing", "safety", "verify"];

/** Each section, and the permissions that open it (none: every staff member). */
const NAV: { href: string; label: string; icon: ReactNode; need: StaffPermission[] }[] = [
  { href: "/staff", label: "Overview", icon: icons.overview, need: [] },
  { href: "/staff/churches", label: "Organizations", icon: icons.churches, need: ORG },
  { href: "/staff/people", label: "People & staff", icon: icons.people, need: ["acct", "roles"] },
  { href: "/staff/roles", label: "Roles", icon: <path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zM9 12l2 2 4-4" />, need: ["roles"] },
  { href: "/staff/support", label: "Support inbox", icon: <path d="M4 13v-1a8 8 0 0 1 16 0v1M3 13h4v6H4.5A1.5 1.5 0 0 1 3 17.5zM21 13h-4v6h2.5a1.5 1.5 0 0 0 1.5-1.5zM19 19c0 1.5-2 2-5 2" />, need: ["tickets"] },
  { href: "/staff/announcements", label: "Announcements", icon: <path d="M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1zM17 9a4 4 0 0 1 0 6M8 15l1 5h2l-1-5" />, need: ["draft", "approve"] },
  { href: "/staff/community", label: "Community", icon: <path d="M17 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M10 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM21 20v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8" />, need: ["mod", "ideas", "tickets"] },
  { href: "/staff/reports", label: "Reports", icon: <path d="M5 21V4M5 4h12l-2.5 4L17 12H5" />, need: ["mod"] },
  { href: "/staff/activity", label: "Activity", icon: icons.activity, need: ["roles"] },
  { href: "/staff/visits", label: "Site visits", icon: <path d="M3 3v18h18M7 15l4-4 3 3 6-6" />, need: ["stats"] },
  { href: "/staff/marketing", label: "Marketing channels", icon: <path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14" />, need: ["stats"] },
  { href: "/staff/leads", label: "Sales leads", icon: <path d="M3 4h18l-7 8v6l-4 2v-8z" />, need: ["plans", "billing"] },
  { href: "/staff/coupons", label: "Coupons", icon: <path d="M20 12V8a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v4a2 2 0 0 1 0 4v4h20v-4a2 2 0 0 1 0-4zM13 6v12" />, need: ["plans", "billing"] },
  { href: "/resources/teach", label: "Training", icon: <path d="M22 9 12 4 2 9l10 5 10-5zM6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" />, need: ["learn"] },
  { href: "/resources/teach/library", label: "Library", icon: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />, need: ["learn"] },
];

/** The menu shows a few sections, these first, and the rest under More. */
const FIRST = ["/staff", "/staff/churches", "/staff/people", "/staff/support", "/staff/announcements", "/staff/reports"];
const ON_PHONE = 4;
const ON_RAIL = 6;
const SHORT: Record<string, string> = { "/staff/churches": "Orgs", "/staff/people": "People", "/staff/support": "Support", "/staff/announcements": "Updates", "/staff/marketing": "Marketing", "/staff/leads": "Leads" };

const rank = (href: string) => (FIRST.includes(href) ? FIRST.indexOf(href) : FIRST.length);
const split = (nav: typeof NAV, count: number) => {
  const shown = [...nav].sort((a, b) => rank(a.href) - rank(b.href)).slice(0, count);
  return { shown, rest: nav.filter((n) => !shown.includes(n)) };
};

const isOn = (path: string, href: string) => path === href || (href !== "/staff" && path.startsWith(href + "/"));

export function StaffScreen({ children, title }: { children: ReactNode; title?: string }) {
  const path = usePathname();
  const { me } = useSession();
  const signOut = useSignOut();
  const item = "flex h-[52px] items-center justify-center rounded-xl transition-colors";
  const nav = NAV.filter((n) => staffCan(me?.person.staff, ...n.need));
  const rail = split(nav, ON_RAIL);
  const [more, setMore] = useState(false);
  const railMore = rail.rest.some((n) => isOn(path, n.href));
  const railTone = (on: boolean) => `${item} ${on ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`;
  const current = title ?? NAV.find((n) => isOn(path, n.href))?.label ?? "Staff console";
  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-dvh w-[80px] shrink-0 flex-col bg-brand-deep px-3 py-6 text-white md:flex">
        <Link href="/staff" className="flex justify-center" aria-label="Staff console" title="DaveUp staff console">
          <Logo size={40} markOnly light />
        </Link>
        <nav className="mt-10 flex flex-col gap-2" aria-label="Staff console">
          {rail.shown.map((it) => (
            <Link key={it.href} href={it.href} title={it.label} aria-label={it.label} aria-current={isOn(path, it.href) ? "page" : undefined} className={railTone(isOn(path, it.href))}>
              <Icon size={24}>{it.icon}</Icon>
            </Link>
          ))}
          {rail.rest.length > 0 && (
            <button type="button" onClick={() => setMore(true)} title="More" aria-label="More" aria-haspopup="dialog" aria-expanded={more} className={railTone(railMore)}>
              <Icon size={24}>{icons.more}</Icon>
            </button>
          )}
        </nav>
        <div className="mt-auto flex flex-col gap-2 border-t border-white/15 pt-4">
          {me?.membership?.status === "approved" && (
            <Link href={me.membership.isAdmin ? "/admin" : "/home"} title="Back to my organization" aria-label="Back to my organization" className={`${item} h-11 text-[14px] text-white/70 hover:bg-white/10 hover:text-white`}>
              <Icon size={20}>{icons.back}</Icon>
            </Link>
          )}
          <button onClick={() => void signOut()} title="Sign out" aria-label="Sign out" className={`${item} h-11 text-[14px] text-white/70 hover:bg-white/10 hover:text-white`}>
            <Icon size={20}>{icons.signOut}</Icon>
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between bg-brand-deep px-4 py-3 text-white md:hidden">
          <span className="flex items-center gap-2">
            <Logo size={28} markOnly light />
            <span className="text-[15px] font-bold">Staff console</span>
          </span>
          {me?.membership?.status === "approved" && (
            <Link href={me.membership.isAdmin ? "/admin" : "/home"} className="text-[13px] font-semibold text-white/80">
              My organization
            </Link>
          )}
        </header>
        <header className="sticky top-0 z-10 hidden h-16 items-center border-b border-surface-line bg-page/90 px-8 backdrop-blur md:flex">
          <p className="text-[17px] font-bold text-ink">{current}</p>
        </header>
        <main className="mx-auto w-full max-w-md px-4 pb-28 pt-6 md:max-w-none md:px-8 md:pb-12 md:pt-8 lg:max-w-[80vw]">{children}</main>
      </div>
      {more && <MorePanel items={rail.rest} path={path} onClose={() => setMore(false)} />}
      <StaffBottomNav nav={nav} path={path} onSignOut={() => void signOut()} />
    </div>
  );
}

/** The sections that don't fit in the menu. Phones have no other Sign out. */
function MorePanel({ items, path, onClose, onSignOut }: { items: typeof NAV; path: string; onClose: () => void; onSignOut?: () => void }) {
  return (
    <Sheet title="More" onClose={onClose}>
      <nav className="grid grid-cols-2 gap-2.5 min-[360px]:grid-cols-3" aria-label="More sections">
        {items.map((it) => (
          <Link
            key={it.href}
            href={it.href}
            onClick={onClose}
            aria-current={isOn(path, it.href) ? "page" : undefined}
            className={`glass-card glass-hover flex min-h-[92px] min-w-0 flex-col items-center justify-center gap-2 rounded-card px-1 py-3 text-center text-[11px] font-semibold leading-tight min-[375px]:text-[12px] md:text-[14px] ${isOn(path, it.href) ? "!border-brand/45 text-brand" : "text-ink"}`}
          >
            <Icon size={22}>{it.icon}</Icon>
            <span>{it.label}</span>
          </Link>
        ))}
      </nav>
      {onSignOut && (
        <button type="button" onClick={onSignOut} className="glass-hover mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-card border border-surface-line text-[15px] font-semibold text-ink-muted">
          <Icon size={20}>{icons.signOut}</Icon>
          Sign out
        </button>
      )}
    </Sheet>
  );
}

/** Phones: four sections with their names, and More for the others. */
function StaffBottomNav({ nav, path, onSignOut }: { nav: typeof NAV; path: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const { shown, rest } = split(nav, ON_PHONE);
  const inRest = rest.some((n) => isOn(path, n.href));
  const tab = (on: boolean) => `mx-0.5 flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl py-1.5 transition-colors ${on ? "nav-active" : "text-ink-faint hover:text-ink-muted"}`;
  const name = (on: boolean) => `text-[11px] leading-none min-[360px]:text-[12px] ${on ? "font-bold" : "font-medium"}`;
  return (
    <>
      <nav className="frost-nav fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 md:hidden" aria-label="Staff console">
        <div className="mx-auto flex max-w-md">
          {shown.map((it) => (
            <Link key={it.href} href={it.href} aria-label={it.label} aria-current={isOn(path, it.href) ? "page" : undefined} className={tab(isOn(path, it.href))}>
              <Icon size={20}>{it.icon}</Icon>
              <span className={name(isOn(path, it.href))}>{SHORT[it.href] ?? it.label}</span>
            </Link>
          ))}
          <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className={tab(inRest)}>
            <Icon size={20}>{icons.more}</Icon>
            <span className={name(inRest)}>More</span>
          </button>
        </div>
      </nav>
      {open && <MorePanel items={rest} path={path} onClose={() => setOpen(false)} onSignOut={onSignOut} />}
    </>
  );
}

export const statusTone = { unverified: "amber", verified: "green", suspended: "red" } as const;
export const statusLabel = { unverified: "Waiting for verification", verified: "Verified", suspended: "Suspended" } as const;
export const planLabel = { basic: "Basic", standard: "Standard", pro: "Pro", campus: "Campus", network: "Network" } as const;
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** "staff.church_suspended" -> "Suspended the organization" */
export function actionLabel(action: string): string {
  const map: Record<string, string> = {
    "staff.church_verified": "Verified the organization",
    "staff.church_suspended": "Suspended the organization",
    "staff.church_unverified": "Marked the organization unverified",
    "staff.church_plan": "Changed the plan",
    "staff.granted": "Gave a staff role",
    "staff.revoked": "Removed staff access",
    "staff.role_changed": "Changed a staff role",
    "staff.role_created": "Made a staff role",
    "staff.role_updated": "Changed a staff role's permissions",
    "staff.role_deleted": "Deleted a staff role",
    "staff.announcement_submitted": "Wrote an announcement",
    "staff.announcement_edited": "Changed an announcement",
    "staff.announcement_withdrawn": "Withdrew an announcement",
    "staff.announcement_approved": "Approved an announcement",
    "staff.announcement_sent_back": "Sent back an announcement",
    "staff.announcement_unpublished": "Unpublished an announcement",
    "staff.community_removed": "Removed a Community post",
    "staff.community_restored": "Restored a Community post",
    "staff.community_warned": "Removed a Community post and warned its author",
    "staff.community_report_dismissed": "Dismissed a Community report",
    "staff.community_answered": "Answered a Community question as DaveUp",
    "staff.answer_verified": "Verified a Community answer",
    "staff.answer_unverified": "Removed verification from a Community answer",
    "staff.idea_status": "Changed an idea's status",
    "staff.release_posted": "Posted What's new",
    "staff.release_deleted": "Deleted a What's new post",
    "staff.church_renamed": "Renamed the organization",
    "church.renamed": "Renamed the organization",
    "cell.created": "Created a cell",
    "cell.archived": "Archived a cell",
    "cell.unarchived": "Reopened a cell",
    "cell.members_added": "Added people to a cell",
    "cell.member_removed": "Removed someone from a cell",
    "cell.left": "Left a cell",
  };
  return map[action] ?? action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
