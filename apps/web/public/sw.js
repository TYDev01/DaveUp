// DaveUp service worker: installable app, an offline page, and push
// notifications. Registered by lib/pwa.ts in production.
//
// What it caches: the offline page, icons, and Next's build files
// (/_next/static, named by content so they never change). It never caches
// pages or API answers: those hold people's own data and must always be fresh.
// Bump VERSION to drop old caches when this file's caching changes.
const VERSION = "v1";
const CACHE = `daveup-${VERSION}`;
const PRECACHE = ["/offline.html", "/icons/icon-192.png", "/icons/badge-96.png"];
// Registered as /sw.js?dev=1 by the development server: cache no build files,
// which change on every save there.
const DEV = new URL(self.location.href).searchParams.has("dev");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith("daveup-") && k !== CACHE).map((k) => caches.delete(k)));
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // API calls, the realtime socket and uploads go straight to the network.
  if (url.pathname.startsWith("/api/")) return;

  // Pages: always from the network; the offline page when there is none.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const preloaded = await event.preloadResponse;
          if (preloaded) return preloaded;
          return await fetch(req);
        } catch {
          return (await caches.match("/offline.html")) || Response.error();
        }
      })(),
    );
    return;
  }

  // Build files and icons: from the cache once fetched (they never change).
  if (!DEV && (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/"))) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })(),
    );
  }
});

// ---- Push notifications ----

/** Quiet hours: 10 at night to 6 in the morning, on this device's clock (as in the app). */
const quietNow = () => {
  const h = new Date().getHours();
  return h >= 22 || h < 6;
};

self.addEventListener("push", (event) => {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch {
    p = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      // With DaveUp open and in front, the app shows its own banner and sound:
      // the system notification still appears (browsers require it) but silently.
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const watching = open.some((c) => c.visibilityState === "visible" && c.focused);
      await self.registration.showNotification(p.title || "DaveUp", {
        body: p.body || "",
        tag: p.tag || "daveup",
        renotify: !!p.tag && !watching,
        silent: watching || (!!p.quiet && quietNow()),
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        data: { url: p.url || "/home" },
        timestamp: Date.now(),
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/home", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Reuse a DaveUp window: bring it forward and go to the right screen.
      for (const c of open) {
        if (new URL(c.url).origin === self.location.origin && "focus" in c) {
          await c.focus();
          if ("navigate" in c && c.url !== target) await c.navigate(target).catch(() => {});
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser renewed the subscription: tell the server the new one, under the
// session this device is signed in with.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      const key = old && old.options && old.options.applicationServerKey;
      const sub = event.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (!sub) return;
      await fetch("/api/push/subscriptions", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      }).catch(() => {});
    })(),
  );
});
