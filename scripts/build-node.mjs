// Bundles the Node-side entry points that run outside Next.js (plan T0.4, spec 3.2).
//   dist/worker.js     background worker process (scanner, thumbnails)
//   dist/read-pool.js  worker_threads entry used by the Next.js server for SQLite reads
import { build } from "esbuild";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outdir = path.join(root, "dist");

await rm(outdir, { recursive: true, force: true });

const shared = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  // Native modules stay in node_modules and are resolved at runtime.
  external: ["better-sqlite3", "sharp", "koffi", "ffmpeg-static", "ffprobe-static"],
  logLevel: "info",
  absWorkingDir: root,
};

await build({
  ...shared,
  entryPoints: { worker: "src/worker/main.ts", "read-pool": "src/server/readPool/worker.ts" },
  outdir,
});
