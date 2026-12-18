// The public homepage: the DaveUpN.html design (Dec 2026).
// Markup in components/site/homeMarkup.ts, styles (scoped under .dvh) in
// components/site/daveup-home.css, behaviour in components/site/HomeScripts.tsx.
import type { Metadata } from "next";
import "@/components/site/daveup-home.css";
import { HOME_HTML } from "@/components/site/homeMarkup";
import { HomeScripts } from "@/components/site/HomeScripts";
import { HomeMenu } from "@/components/site/HomeMenu";
import { BackToTop } from "@/components/site/BackToTop";
import { HomeThemeToggle } from "@/components/site/HomeThemeToggle";
import { HomeNavScroll } from "@/components/site/HomeNavScroll";
import { InstallPrompt } from "@/components/pwa/InstallPrompt";

export const metadata: Metadata = {
  title: "DaveUp: Growth you can see",
  description:
    "DaveUp brings faith and social transformation together in one connected system, with team chat, meetings, tasks and growth tracking to guide progress, strengthen accountability and deliver growth you can see.",
  openGraph: {
    title: "DaveUp: Growth you can see",
    description: "One connected system for chat, meetings, tasks and growth you can see.",
    siteName: "DaveUp",
    type: "website",
    images: [{ url: "/brand/og.png", width: 1200, height: 630, alt: "DaveUp" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["/brand/og.png"],
    title: "DaveUp: Growth you can see",
    description: "One connected system for chat, meetings, tasks and growth you can see.",
  },
};

export default function HomePage() {
  return (
    <div className="dvh" id="top">
      <div dangerouslySetInnerHTML={{ __html: HOME_HTML }} />
      <HomeMenu />
      <HomeScripts />
      <BackToTop />
      <HomeThemeToggle />
      <HomeNavScroll />
      <InstallPrompt where="site" />
    </div>
  );
}
