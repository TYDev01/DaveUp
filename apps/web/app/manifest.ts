import type { MetadataRoute } from "next";

/**
 * Web app manifest, so DaveUp can be installed from the browser (Add to Home
 * Screen) and opens full screen like an app. The id stays "/" so phones that
 * installed it before keep the same app when start_url changes.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "DaveUp",
    short_name: "DaveUp",
    description: "Level up in faith, work and life with people who have your back.",
    // The installed app opens the member app, not the website.
    start_url: "/home?source=app",
    scope: "/",
    display: "standalone",
    background_color: "#07090F",
    theme_color: "#07090F",
    categories: ["lifestyle", "education", "social"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the app icon (Android) for these.
    shortcuts: [
      { name: "Spaces", short_name: "Spaces", url: "/messages?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Journal", short_name: "Journal", url: "/journal?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Activity", short_name: "Activity", url: "/activity?source=app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
