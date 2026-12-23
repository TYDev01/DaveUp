"use client";
import type { ReactNode } from "react";
import type { MeDto } from "@daveup/shared";

/** Navigation shared by the mobile bottom bar and the tablet/desktop rail. */
export interface NavItem {
  href: string;
  label: string;
  /** Shorter label for the mobile bottom bar. */
  short: string;
  icon: ReactNode;
  /** Other route prefixes that count as this section. */
  also?: string[];
}

const icons = {
  home: <path d="M12 21s-7-4.4-9.2-9A5.2 5.2 0 0 1 12 6.7 5.2 5.2 0 0 1 21.2 12C19 16.6 12 21 12 21zM12 9v6M9 12h6" />,
  assess: <path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 8h6M9 12h6M9 16h3" />,
  church: <path d="M3 21h18M5 21V10l7-5 7 5v11M10 21v-5h4v5" />,
  me: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />,
  chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />,
  staff: <path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zM9 12l2 2 4-4" />,
  journal: <path d="M5 4a2 2 0 0 1 2-2h11v18H7a2 2 0 0 0-2 2V4zM5 20a2 2 0 0 1 2-2h11M9 7h5M9 11h5" />,
  training: <path d="M22 9 12 4 2 9l10 5 10-5zM6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5M22 9v6" />,
  resources: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM8 13h8M8 16h5" />,
  book: <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />,
  tools: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  pen: <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />,
  heart: <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78zM12 8.6v5.4M9.3 11.3h5.4" />,
};

export const navIcons = icons;

export function Icon({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** Member features: everyone. */
export function mainNav(): NavItem[] {
  return [
    { href: "/home", label: "Home", short: "Home", icon: icons.heart, also: ["/relationships", "/disciplers", "/invite", "/discipler-request"] },
    { href: "/messages", label: "Spaces", short: "Spaces", icon: icons.chat },
    { href: "/journal", label: "Journal", short: "Journal", icon: icons.pen },
    { href: "/resources", label: "Resources", short: "Resources", icon: icons.book },
    { href: "/tools", label: "Tools", short: "Tools", icon: icons.tools, also: ["/assessments", "/account", "/profile"] },
  ];
}

/** DaveUp staff (any staff role): the staff console. */
export function staffNav(me: MeDto | null): NavItem[] {
  if (!me?.person.staff) return [];
  return [{ href: "/staff", label: "DaveUp staff", short: "Staff", icon: icons.staff }];
}

export function isAdmin(me: MeDto | null): boolean {
  return !!me?.membership?.isAdmin && me.membership.status === "approved";
}

/** In the member app, administrators get one way back to the Church console. */
export function adminNav(me: MeDto | null): NavItem[] {
  if (!isAdmin(me)) return [];
  return [{ href: "/admin", label: "Organization console", short: "Console", icon: icons.church }];
}

/** Mobile bottom bar: the five sections. Account and the console are in the top bar. */
export function bottomNav(me: MeDto | null): NavItem[] {
  // Without the Tools tab, the account needs a place of its own.
  if (!hasOrganization(me)) return [...soloNav(me), accountItem];
  return mainNav();
}

/** An approved member of an organization that is not suspended. */
export function hasOrganization(me: MeDto | null): boolean {
  return me?.membership?.status === "approved" && me.membership.churchStatus !== "suspended";
}

/**
 * "Just me", or "Personal use" chosen by someone who belongs to organizations:
 * the journal, the Bible and daily verse, and a way to an organization (theirs to switch to, or to join
 * or set one up).
 */
export function soloNav(me: MeDto | null): NavItem[] {
  const org: NavItem = me?.personal
    ? { href: "/organizations", label: "Your organizations", short: "Organization", icon: icons.church, also: ["/join", "/register-church", "/pending"] }
    : { href: "/start?choose=1", label: "Join or set up an organization", short: "Organization", icon: icons.church, also: ["/join", "/register-church", "/pending"] };
  return [
    { href: "/journal", label: "Journal", short: "Journal", icon: icons.pen },
    // The daily verse and the Bible need no organization.
    { href: "/resources", label: "Resources", short: "Resources", icon: icons.book },
    org,
  ];
}

export const accountItem: NavItem = { href: "/account", label: "Account settings", short: "Account", icon: icons.me, also: ["/profile"] };

export function isActive(path: string, item: NavItem): boolean {
  return [item.href.split("?")[0]!, ...(item.also ?? [])].some((p) => path === p || path.startsWith(p + "/"));
}

/** Page title for the desktop header, from the route. */
export function titleFor(path: string): string {
  if (path.startsWith("/assessments/")) return "Assessment";
  if (path.startsWith("/assessments")) return "Assessments";
  if (path.startsWith("/relationships")) return "Discipleship";
  if (path.startsWith("/disciplers")) return "Choose a discipler";
  if (path.startsWith("/invite")) return "Invite someone";
  if (path.startsWith("/discipler-request")) return "Discipler status";
  if (path.startsWith("/account/two-factor")) return "Two-factor sign-in";
  if (path.startsWith("/account/data")) return "Your data";
  if (path.startsWith("/account")) return "Account settings";
  if (path.startsWith("/messages")) return "Spaces";
  if (path.startsWith("/support")) return "Support";
  if (path.startsWith("/journal")) return "Journal";
  if (path.startsWith("/resources")) return "Resources";
  if (path.startsWith("/tools")) return "Tools";
  if (path.startsWith("/activity")) return "Notifications";
  if (path.startsWith("/calendar")) return "Calendar";
  if (path.startsWith("/insight")) return "Leader insight";
  if (path.startsWith("/celebrations")) return "Celebrations";
  return "Home";
}
