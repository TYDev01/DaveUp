"use client";
import Link from "next/link";
import { IconTile, Svg, paths } from "@/components/glass";

/** The prompt bar: one tap to a quick note. */
export function QuickCapture({ href = "/journal/new?kind=note" }: { href?: string }) {
  return (
    <Link href={href} className="glass-card glass-hover group flex w-full items-center justify-between rounded-[20px] p-3.5 text-left">
      <span className="flex items-center gap-3">
        <IconTile tone="accent" size={32} radius="rounded-xl">
          <Svg size={16}>{paths.pencil}</Svg>
        </IconTile>
        <span className="text-[14px] text-ink-muted transition-colors group-hover:text-ink">What&apos;s on your mind or your plate?</span>
      </span>
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink/[0.05] text-ink-muted group-hover:text-brand" aria-hidden>
        <Svg size={14}>{paths.chevron}</Svg>
      </span>
    </Link>
  );
}
