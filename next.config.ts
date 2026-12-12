import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native modules must be loaded from node_modules at runtime, not bundled (spec 3.2).
  serverExternalPackages: ["better-sqlite3", "sharp", "koffi"],
  poweredByHeader: false,
  // Loopback only: compression gains nothing.
  compress: false,
  reactStrictMode: true,
};

export default nextConfig;
