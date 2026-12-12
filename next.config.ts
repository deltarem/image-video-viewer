import type { NextConfig } from "next";

// Pages get the framing and sniffing protections from spec 8.1. API routes set their own,
// stricter headers in src/server/http/respond.ts. A full CSP with nonces is plan T4.4.
const pageHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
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
