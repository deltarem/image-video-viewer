// Thumbnail cache (T2.6, spec 11.2): hits, eviction order, crashes and damage.
import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ThumbCache, thumbKey } from "@/server/thumbs/cache";

let dir: string;
let cache: ThumbCache;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-thumbs-"));
  cache = new ThumbCache(dir);
});
afterEach(async () => {
  cache.close();
  await rm(dir, { recursive: true, force: true });
});

const key = (n: number) =>
  thumbKey({ fileDev: "1", fileIno: String(n), sizeBytes: 10, mtimeMs: 20 });

function setAccess(entries: Record<string, number>): void {
  const db = new Database(path.join(dir, "thumbs.db"));
  for (const [k, at] of Object.entries(entries))
    db.prepare("UPDATE thumbs SET lastAccessMs = ? WHERE key = ?").run(at, k);
  db.close();
}

describe("ThumbCache", () => {
  it("keys on identity, size and time", () => {
    const base = { fileDev: "1", fileIno: "2", sizeBytes: 3, mtimeMs: 4 };
    const keys = [
      base,
      { ...base, fileDev: "9" },
      { ...base, fileIno: "9" },
      { ...base, sizeBytes: 9 },
      { ...base, mtimeMs: 9 },
    ].map(thumbKey);
    expect(new Set(keys).size).toBe(5);
    expect(thumbKey({ ...base })).toBe(keys[0]);
  });

  it("stores, finds and reads entries, and survives a restart", async () => {
    expect(await cache.lookup(key(1))).toBeNull();
    expect(await cache.read(key(1))).toBeNull();
    await cache.write(key(1), Buffer.from("hello"), 1500);
    expect(await cache.lookup(key(1))).toEqual({ durationMs: 1500 });
    expect(String(await cache.read(key(1)))).toBe("hello");
    expect(cache.sizeBytes()).toBe(5);
    await cache.write(key(1), Buffer.from("hi"));
    expect(cache.sizeBytes()).toBe(2); // replaced, not added

    cache.close();
    cache = new ThumbCache(dir);
    expect(String(await cache.read(key(1)))).toBe("hi");
    expect(cache.sizeBytes()).toBe(2);
  });

  it("evicts the least recently used entries down to the target", async () => {
    cache.close();
    cache = new ThumbCache(dir, { limit: 100, target: 60 });
    for (let i = 1; i <= 5; i++) await cache.write(key(i), Buffer.alloc(20));
    expect(cache.sizeBytes()).toBe(100); // at the limit, not over it
    setAccess({ [key(1)]: 500, [key(2)]: 100, [key(3)]: 300, [key(4)]: 200, [key(5)]: 400 });
    await cache.read(key(2)); // used again just now
    await cache.write(key(6), Buffer.alloc(20));
    expect(cache.sizeBytes()).toBe(60);
    const left: number[] = [];
    for (let i = 1; i <= 6; i++) if (existsSync(cache.file(key(i)))) left.push(i);
    expect(left).toEqual([1, 2, 6]);
    expect(await cache.lookup(key(4))).toBeNull();
  });

  it("recovers from a crash at any step of a write", async () => {
    // Before the index row: a stray temporary file.
    const tmp = path.join(dir, "thumbs", "tmp");
    await mkdir(tmp, { recursive: true });
    await writeFile(path.join(tmp, "half.webp"), "ha");
    expect(await cache.lookup(key(1))).toBeNull();
    await cache.removeUnfinished();
    expect(await readdir(tmp)).toEqual([]);

    // Between the index row and the rename: a row without a file.
    await cache.write(key(2), Buffer.from("data"));
    await rm(cache.file(key(2)));
    expect(await cache.lookup(key(2))).toBeNull();
    expect(cache.sizeBytes()).toBe(0);

    await cache.write(key(2), Buffer.from("data"));
    expect(String(await cache.read(key(2)))).toBe("data");
    expect(await readdir(tmp)).toEqual([]);
  });

  it("starts over when the index is damaged", async () => {
    await cache.write(key(1), Buffer.from("data"));
    cache.close();
    for (const suffix of ["-wal", "-shm"])
      await rm(path.join(dir, `thumbs.db${suffix}`), { force: true });
    await writeFile(path.join(dir, "thumbs.db"), "not a database, just some text".repeat(200));
    cache = new ThumbCache(dir);
    expect(cache.sizeBytes()).toBe(0);
    expect(await cache.lookup(key(1))).toBeNull();
    await cache.write(key(1), Buffer.from("data"));
    expect(String(await cache.read(key(1)))).toBe("data");
  });
});
