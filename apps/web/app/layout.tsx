import type { Metadata, Viewport } from "next";
import { SessionProvider } from "@/lib/session";
import { RealtimeProvider } from "@/lib/realtime";
import { AvatarProvider } from "@/lib/avatars";
import { SpacesProvider } from "@/components/spaces/live";
import { LayersProvider } from "@/components/spaces/kit";
import { CallProvider } from "@/components/call/CallProvider";
import { VisitTracker } from "@/components/VisitTracker";
import { ReminderRunner } from "@/lib/reminders";
import { PwaRunner } from "@/components/pwa/PwaRunner";
import "./fonts/fonts.css";
import "./globals.css";

/**
 * Fonts (app/fonts): Inter for text, Bricolage Grotesque for the website's
 * headings, Plus Jakarta Sans for the app's, and Crimson Text for verse images.
 * The first three are fetched with the page, so text rarely changes face.
 */
const FONTS = [
  new URL("./fonts/inter-latin.woff2", import.meta.url).href,
  new URL("./fonts/bricolage-grotesque-latin.woff2", import.meta.url).href,
  new URL("./fonts/plus-jakarta-sans-latin.woff2", import.meta.url).href,
];

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://daveup.app"),
  title: "DaveUp: Growth you can see",
  description:
    "Level up in faith, work and life with people who have your back. DaveUp pairs you with a discipler, mentor or coach and shows your progress month by month.",
  applicationName: "DaveUp",
  appleWebApp: { capable: true, title: "DaveUp", statusBarStyle: "default" },
  openGraph: {
    title: "DaveUp: Growth you can see",
    description: "Faith and impact, in one picture. Join or create an organization and grow together.",
    siteName: "DaveUp",
    type: "website",
    images: [{ url: "/brand/og.png", width: 1200, height: 630, alt: "DaveUp" }],
  },
  twitter: { card: "summary_large_image", images: ["/brand/og.png"] },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#07090F" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the motion script below adds a class to <html> before React loads.
    <html lang="en" suppressHydrationWarning>
      <head>
        {FONTS.map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="" />
        ))}
        {/* Turn on homepage motion only when JavaScript runs and reduced motion is not requested.
            If the reveal watcher has not started within 3 seconds, switch it off so nothing stays hidden. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var d=document.documentElement;if(!matchMedia('(prefers-reduced-motion: reduce)').matches){d.classList.add('motion-ok');setTimeout(function(){if(!d.dataset.revealReady)d.classList.remove('motion-ok')},3000)}}catch(e){}",
          }}
        />
        {/* Light or dark before the first paint (see lib/theme.ts), so the screen never flashes the wrong colours. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var s=localStorage.getItem('daveup.theme');var t=s||'dark';var l=t==='light'||(t==='system'&&matchMedia('(prefers-color-scheme: light)').matches);document.documentElement.classList.toggle('theme-light',l);if(s==='light'||s==='dark')document.documentElement.setAttribute('data-site-theme',s)}catch(e){}",
          }}
        />
        {/* Keep the browser's install offer (Chrome, Edge) so DaveUp can show its own Install button (lib/pwa.ts). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.__daveupInstall=null;addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__daveupInstall=e;dispatchEvent(new Event('daveup:pwa'))});addEventListener('appinstalled',function(){window.__daveupInstall=null;dispatchEvent(new Event('daveup:pwa'))})",
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <VisitTracker />
        <SessionProvider>
          <PwaRunner />
          <AvatarProvider>
            <RealtimeProvider>
              <SpacesProvider>
                <CallProvider>
                  <LayersProvider>
                    <ReminderRunner>{children}</ReminderRunner>
                  </LayersProvider>
                </CallProvider>
              </SpacesProvider>
            </RealtimeProvider>
          </AvatarProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
