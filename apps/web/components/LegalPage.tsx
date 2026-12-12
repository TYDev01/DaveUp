// Terms and Privacy pages (N designs 208 and 209): a short summary card, then
// numbered sections that open and close. Public: no sign-in needed.
import Link from "next/link";
import type { ReactNode } from "react";

export interface LegalSection {
  title: string;
  body: ReactNode;
}

export function LegalPage({ title, updated, summary, sections, other }: { title: string; updated: string; summary: string[]; sections: LegalSection[]; other: { href: string; label: string } }) {
  return (
    <div className="min-h-dvh bg-page text-ink">
      <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-6 md:px-8 md:pt-10">
        <div className="mb-6 flex items-center gap-4">
          <Link href="/" aria-label="Back to DaveUp" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full glass-card text-ink hover:border-brand-line">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </Link>
          <p className="text-[17px] font-bold text-ink">{title}</p>
        </div>

        <h1 className="font-display text-[36px] font-extrabold leading-tight tracking-tight text-ink md:text-[44px]">{title}</h1>
        <p className="mt-1 text-[16px] text-ink-muted">Last updated {updated}</p>

        <div className="mt-6 rounded-2xl glass-card p-6">
          <p className="text-[17px] font-extrabold text-brand">In short</p>
          <ul className="mt-2 space-y-2 text-[16px] text-ink">
            {summary.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>

        <div className="mt-5 overflow-hidden rounded-2xl glass-card">
          {sections.map((s, i) => (
            <details key={s.title} id={`s${i + 1}`} className="group border-b border-surface-line last:border-b-0 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 text-[17px] font-semibold text-ink hover:bg-surface/40">
                <span>
                  {i + 1}. {s.title}
                </span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="shrink-0 text-ink-muted transition-transform group-open:rotate-90" aria-hidden>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </summary>
              <div className="space-y-3 px-6 pb-6 text-[16px] leading-relaxed text-ink-muted [&_b]:text-ink [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5">{s.body}</div>
            </details>
          ))}
        </div>

        <p className="mt-6 text-[15px] text-ink-muted">
          Questions? Write to{" "}
          <a href="mailto:support@daveup.app" className="font-semibold text-brand hover:underline">
            support@daveup.app
          </a>
          . See also our{" "}
          <Link href={other.href} className="font-semibold text-brand hover:underline">
            {other.label}
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
