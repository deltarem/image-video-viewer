import type { NextConfig } from "next";

// Protections for pages and static files (spec 8.1). The content security policy of a page changes
// with every request, so it is set in src/proxy.ts. API routes set their own headers in
// src/server/http/respond.ts.
const pageHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Native modules must be loaded from node_modules at runtime, not bundled (spec 3.2).
  serverExternalPackages: ["better-sqlite3", "sharp", "koffi"],
  poweredByHeader: false,
  // Loopback only: compression gains nothing.
  compress: false,
  reactStrictMode: true,
  async headers() {
    return [
      { source: "/", headers: pageHeaders },
      { source: "/:path((?!api/).*)", headers: pageHeaders },
    ];
  },
};

export default nextConfig;
