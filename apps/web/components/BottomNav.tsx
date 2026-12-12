"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";
import { useRealtime } from "@/lib/realtime";
import { Icon, bottomNav, isActive } from "./nav";

/**
 * Mobile only (under 768px): the frosted glass tab bar (V3). Icon and label,
 * with a soft glass pill behind the active tab. Tablet and desktop use the side rail.
 */
export function BottomNav() {
  const path = usePathname();
  const { me } = useSession();
  const { unread } = useRealtime();
  const items = bottomNav(me);
  return (
    <nav className="frost-nav fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 md:hidden" aria-label="Main">
      <div className="mx-auto grid max-w-md items-center text-center" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it) => {
          const active = isActive(path, it);
          return (
            <Link
              key={it.href}
              href={it.href}
              aria-current={active ? "page" : undefined}
              className={`mx-0.5 flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-2xl py-1.5 transition-colors ${active ? "nav-active" : "text-ink-faint hover:text-ink-muted"}`}
            >
              <span className="relative">
                <Icon size={20}>{it.icon}</Icon>
                {it.href === "/messages" && unread > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 min-w-[18px] rounded-full bg-brand px-1 text-center text-[11px] font-bold leading-[18px] text-on-brand ring-2 ring-[rgb(var(--c-page))]">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </span>
              <span className={`text-[12px] leading-none ${active ? "font-bold" : "font-medium"}`}>{it.short}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
