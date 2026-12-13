// Builds the read-pool entry from source, so tests never depend on an old dist folder.
import { build } from "esbuild";
import path from "node:path";
import { ReadPool } from "@/server/readPool/pool";

/** Inside the project, so the thread resolves better-sqlite3 from node_modules. */
export async function buildReadPool(name: string): Promise<string> {
  const entry = path.resolve(`node_modules/.cache/lmv-test/${name}.js`);
  await build({
    entryPoints: [path.resolve("src/server/readPool/worker.ts")],
    outfile: entry,
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["better-sqlite3"],
    logLevel: "silent",
  });
  return entry;
}

const g = globalThis as unknown as { __lmvReadPool?: ReadPool };

/** Gives route handlers a pool of their own. Close it before deleting the catalogue it opened. */
export function installReadPool(entry: string): ReadPool {
  const pool = new ReadPool(2, entry);
  g.__lmvReadPool = pool;
  return pool;
}
