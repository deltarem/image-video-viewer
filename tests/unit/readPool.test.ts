import Database from "better-sqlite3";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReadPool } from "@/server/readPool/pool";

let dir: string;
let dbPath: string;
let pool: ReadPool;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-pool-"));
  // Bundle inside the project so the worker resolves better-sqlite3 from node_modules.
  const entry = path.resolve("node_modules/.cache/lmv-test/read-pool.js");
  await build({
    entryPoints: [path.resolve("src/server/readPool/worker.ts")],
    outfile: entry,
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["better-sqlite3"],
    logLevel: "silent",
  });
  dbPath = path.join(dir, "test.db");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE t (v INTEGER); INSERT INTO t VALUES (1), (2), (3);");
  db.close();
  pool = new ReadPool(2, entry);
});

afterAll(async () => {
  await pool?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("ReadPool (spike S2, plan T1.3)", () => {
  it("returns rows from a worker thread", async () => {
    const res = await pool.query(dbPath, "SELECT v FROM t ORDER BY v");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.rows).toEqual([{ v: 1 }, { v: 2 }, { v: 3 }]);
  });

  it("a slow query on one thread does not delay a query on the other", async () => {
    const slowStart = performance.now();
    const slow = pool.query(dbPath, "SELECT count(*) AS n FROM t", [], { delayMs: 1000 });
    const fastStart = performance.now();
    const fast = await pool.query(dbPath, "SELECT count(*) AS n FROM t");
    const fastMs = performance.now() - fastStart;
    const slowRes = await slow;
    expect(fast.ok && slowRes.ok).toBe(true);
    expect(fast.threadId).not.toBe(slowRes.threadId);
    expect(fastMs).toBeLessThan(300);
    expect(performance.now() - slowStart).toBeGreaterThanOrEqual(1000);
  });

  it("reports SQL errors without crashing the thread", async () => {
    const res = await pool.query(dbPath, "SELECT nope FROM t");
    expect(res.ok).toBe(false);
    const after = await pool.query(dbPath, "SELECT 1 AS one");
    expect(after.ok).toBe(true);
  });
});
