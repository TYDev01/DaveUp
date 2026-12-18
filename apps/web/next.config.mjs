/** @type {import('next').NextConfig} */
const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";

export default {
  reactStrictMode: true,
  transpilePackages: ["@daveup/shared"],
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
