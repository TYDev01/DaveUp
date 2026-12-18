"use client";
// A card at the bottom of the screen on phones with one Install button, and,
// once DaveUp is installed, a button to turn on notifications. Shown on the
// website's homepage and on Home. Closing it (×) hides it for 14 days on this
// phone.
//
// Install opens the browser's own install dialog where the browser offers one
// (Chrome, Edge, Samsung Internet on Android). Elsewhere (iPhone, or a browser
// that has not offered it) the button shows the short steps instead: Apple does
// not let a website install itself.
import { useEffect, useState } from "react";
import { useSession } from "@/lib/session";
import { platform, useInstall, usePush, type InstallState } from "@/lib/pwa";
import "./pwa.css";

type Where = "site" | "home";

export function InstallPrompt({ where }: { where: Where }) {
  const { me } = useSession();
  const { state: install, install: runInstall } = useInstall();
  const push = usePush(me?.person.id ?? null);
  const [ready, setReady] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [steps, setSteps] = useState(false);
  const [busy, setBusy] = useState(false);

  // Let the page settle before anything slides in.
  useEffect(() => {
    const t = setTimeout(() => setReady(true), where === "site" ? 3500 : 1500);
    return () => clearTimeout(t);
  }, [where]);
  useEffect(() => setMobile(platform().mobile), []);

  // Hidden for this page view only: it comes back on the next load.
  const close = (key: string) => {
    setHidden((h) => ({ ...h, [key]: true }));
  };

  const showInstall = ready && mobile && !!install && install !== "installed" && install !== "none" && !hidden.install;
  const showPush = ready && mobile && where === "home" && install === "installed" && !!me && push.state === "off" && !hidden.push;
  const open = showInstall || showPush;

  // The website's back-to-top button sits where the card is: hide it meanwhile.
  useEffect(() => {
    document.documentElement.classList.toggle("pwa-card-open", open);
    return () => document.documentElement.classList.remove("pwa-card-open");
  }, [open]);

  if (showInstall) {
    return (
      <Card where={where} onClose={() => close("install")} title="Get the DaveUp app" sub={steps ? null : "Install it on your phone. It opens full screen, like an app."} label="Install DaveUp">
        {steps ? (
          <Steps state={install!} />
        ) : (
          <button
            type="button"
            className="pwa-btn pwa-btn-primary pwa-btn-wide"
            disabled={busy}
            onClick={async () => {
              if (install !== "prompt") return setSteps(true);
              setBusy(true);
              const ok = await runInstall().finally(() => setBusy(false));
              if (!ok) close("install");
            }}
          >
            <DownloadIcon /> Install
          </button>
        )}
      </Card>
    );
  }

  if (showPush) {
    return (
      <Card where={where} onClose={() => close("push")} title="Turn on notifications" sub="Know when someone messages you or your growth plan needs you." label="Notifications">
        {push.error && <p className="pwa-error">{push.error}</p>}
        <button type="button" className="pwa-btn pwa-btn-primary pwa-btn-wide" disabled={push.busy} onClick={() => void push.enable()}>
          <BellIcon /> Turn on
        </button>
      </Card>
    );
  }
  return null;
}

/** How to install where the browser can't do it from a button. */
function Steps({ state }: { state: InstallState }) {
  if (state === "ios")
    return (
      <ol className="pwa-steps">
        <li>
          Tap <ShareIcon /> <b>Share</b> in Safari&rsquo;s toolbar.
        </li>
        <li>
          Tap <b>Add to Home Screen</b>, then <b>Add</b>.
        </li>
      </ol>
    );
  if (state === "in-app")
    return (
      <p className="pwa-text">
        Open this page in your phone&rsquo;s browser first: tap the menu (<b>⋯</b> or <b>⋮</b>) and choose <b>Open in browser</b>.
      </p>
    );
  return (
    <p className="pwa-text">
      Open your browser&rsquo;s menu (<b>⋮</b>) and tap <b>Install app</b> or <b>Add to Home screen</b>.
    </p>
  );
}

function Card({ where, title, sub, label, onClose, children }: { where: Where; title: string; sub: string | null; label: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <section className={`pwa-card pwa-${where}`} role="region" aria-label={label}>
      <div className="pwa-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="pwa-icon" src="/icons/icon-192.png" alt="" width={44} height={44} />
        <div className="pwa-head-text">
          <h2 className="pwa-title">{title}</h2>
          {sub && <p className="pwa-sub">{sub}</p>}
        </div>
        <button type="button" className="pwa-close" aria-label="Close" onClick={onClose}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {children}
    </section>
  );
}

const DownloadIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </svg>
);
const BellIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20a2 2 0 0 0 4 0" />
  </svg>
);

/** Safari's Share symbol: a box with an arrow pointing up. */
function ShareIcon() {
  return (
    <svg className="pwa-share" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}
