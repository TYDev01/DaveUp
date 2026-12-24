import { cpSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Background blur runs MediaPipe in the browser. Its files (about 9 MB) are
// copied from node_modules and served by this site, so nobody's browser asks a
// third party for them when they join a call. The folder is named by version,
// so browsers can keep it for good. Older browsers without SIMD can't blur.
const mediapipe = dirname(createRequire(createRequire(import.meta.url).resolve("@livekit/track-processors")).resolve("@mediapipe/tasks-vision"));
const visionFiles = `/vision/${JSON.parse(readFileSync(join(mediapipe, "package.json"), "utf8")).version}`;
const visionDir = join(dirname(fileURLToPath(import.meta.url)), "public", visionFiles);
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  if (!existsSync(join(visionDir, f))) cpSync(join(mediapipe, "wasm", f), join(visionDir, f));
}

/** @type {import('next').NextConfig} */
const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";

export default {
  reactStrictMode: true,
  transpilePackages: ["@daveup/shared"],
  env: { VISION_FILES: visionFiles },
  // Pictures are served as they are, already the right size. This closes
  // /_next/image, which resizes pictures for anyone and has had serious holes.
  images: { unoptimized: true },
  // Next cuts request bodies at 10 MB on their way to the API. Only development
  // sends whole files that way (live, they go straight to the bucket).
  experimental: process.env.NODE_ENV === "production" ? {} : { middlewareClientMaxBodySize: "51mb" },
  // Training and the Library moved into Resources; older links and emails still work.
  async redirects() {
    return [
      { source: "/training/:id", destination: "/resources/academy/:id", permanent: false },
      { source: "/training", destination: "/resources/academy", permanent: false },
      { source: "/library", destination: "/resources/library", permanent: false },
    ];
  },
  // The service worker is checked for updates on every visit, never served from a cache.
  async headers() {
    return [
      { source: `${visionFiles}/:file`, headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  // Same-origin API: the browser calls /api/*, Next forwards to the API server,
  // so the httpOnly session cookie works without CORS.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiOrigin}/:path*` }];
  },
};
