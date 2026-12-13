// Thumbnail cache (spec 11.2): WebP files under thumbs\ and an index in thumbs.db.
// Survives between sessions. The worker writes; the server reads and records accesses.
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { appDataDir } from "../config";

export const CACHE_LIMIT_BYTES = 1_000_000_000;
export const CACHE_TARGET_BYTES = 900_000_000;
/** Part of the key: change it whenever the output of the generators changes. */
export const THUMB_SETTINGS = "v1-webp-q75-360";
/** Recording every access would write on each card; once a minute is enough for LRU. */
const TOUCH_EVERY_MS = 60_000;
const EVICT_BATCH = 200;

// Triggers keep the total exact across both processes, so reading the size is one lookup.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS thumbs (
  key TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  durationMs INTEGER,
  lastAccessMs INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS thumbs_by_access ON thumbs (lastAccessMs);
CREATE TABLE IF NOT EXISTS totals (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL);
INSERT OR IGNORE INTO totals (id, bytes) VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS thumbs_added AFTER INSERT ON thumbs
  BEGIN UPDATE totals SET bytes = bytes + new.bytes; END;
CREATE TRIGGER IF NOT EXISTS thumbs_removed AFTER DELETE ON thumbs
  BEGIN UPDATE totals SET bytes = bytes - old.bytes; END;
CREATE TRIGGER IF NOT EXISTS thumbs_resized AFTER UPDATE OF bytes ON thumbs
  BEGIN UPDATE totals SET bytes = bytes - old.bytes + new.bytes; END;
`;

export type ThumbIdentity = {
  fileDev: string;
  fileIno: string;
  sizeBytes: number;
  mtimeMs: number;
};

export function thumbKey(file: ThumbIdentity): string {
  return createHash("sha256")
    .update([file.fileDev, file.fileIno, file.sizeBytes, file.mtimeMs, THUMB_SETTINGS].join("\n"))
    .digest("hex");
}

function openIndex(dir: string): Database.Database {
  const db = new Database(path.join(dir, "thumbs.db"));
  try {
    db.pragma("busy_timeout = 2000");
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.exec(SCHEMA);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

export class ThumbCache {
  private readonly db: Database.Database;
  private readonly root: string;
  private readonly tmp: string;

  constructor(
    dir: string,
    private readonly limits = { limit: CACHE_LIMIT_BYTES, target: CACHE_TARGET_BYTES },
  ) {
    mkdirSync(dir, { recursive: true });
    this.root = path.join(dir, "thumbs");
    this.tmp = path.join(this.root, "tmp");
    try {
      this.db = openIndex(dir);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "SQLITE_CORRUPT" && code !== "SQLITE_NOTADB") throw err;
      // The cache can always be rebuilt, so a damaged index must not stop the app.
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(path.join(dir, `thumbs.db${suffix}`), { force: true });
      rmSync(this.root, { recursive: true, force: true });
      this.db = openIndex(dir);
    }
  }

  /** Worker start-up: removes files left by a crash in the middle of a write. */
  removeUnfinished(): void {
    if (existsSync(this.tmp)) rmSync(this.tmp, { recursive: true, force: true });
  }

  file(key: string): string {
    return path.join(this.root, key.slice(0, 2), key.slice(2, 4), `${key}.webp`);
  }

  sizeBytes(): number {
    return (this.db.prepare("SELECT bytes FROM totals").get() as { bytes: number }).bytes;
  }

  /** The entry, if both the index row and the file exist. */
  async lookup(key: string): Promise<{ durationMs: number | null } | null> {
    const row = this.db.prepare("SELECT durationMs FROM thumbs WHERE key = ?").get(key) as
      { durationMs: number | null } | undefined;
    if (!row) return null;
    try {
      await stat(this.file(key));
    } catch {
      this.db.prepare("DELETE FROM thumbs WHERE key = ?").run(key);
      return null;
    }
    this.touch(key);
    return row;
  }

  /** The thumbnail bytes, or null when the entry was evicted or never finished. */
  async read(key: string): Promise<Buffer | null> {
    try {
      const data = await readFile(this.file(key));
      this.touch(key);
      return data;
    } catch {
      return null;
    }
  }

  private touch(key: string): void {
    const now = Date.now();
    const row = this.db.prepare("SELECT lastAccessMs FROM thumbs WHERE key = ?").get(key) as
      { lastAccessMs: number } | undefined;
    if (row && now - row.lastAccessMs >= TOUCH_EVERY_MS)
      this.db.prepare("UPDATE thumbs SET lastAccessMs = ? WHERE key = ?").run(now, key);
  }

  /**
   * Writes to a temporary file, records it, then renames it into place. A crash leaves either a
   * stray temporary file (removed at the next start) or a row without a file (a miss), never a
   * half-written thumbnail.
   */
  async write(key: string, data: Buffer, durationMs: number | null = null): Promise<void> {
    const target = this.file(key);
    const temp = path.join(this.tmp, `${randomUUID()}.webp`);
    await mkdir(this.tmp, { recursive: true });
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temp, data);
    this.db
      .prepare(
        `INSERT INTO thumbs (key, bytes, durationMs, lastAccessMs) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET bytes = excluded.bytes, durationMs = excluded.durationMs,
           lastAccessMs = excluded.lastAccessMs`,
      )
      .run(key, data.length, durationMs, Date.now());
    try {
      await rename(temp, target);
    } catch (err) {
      await rm(temp, { force: true });
      // Windows refuses to replace a file that is being read. Same key, same picture: keep it.
      if (!existsSync(target)) throw err;
    }
    await this.evict();
  }

  /** Above the limit, removes the least recently used entries down to the target. */
  private async evict(): Promise<void> {
    if (this.sizeBytes() <= this.limits.limit) return;
    const oldest = this.db.prepare(
      "SELECT key, bytes FROM thumbs ORDER BY lastAccessMs, rowid LIMIT ?",
    );
    const remove = this.db.prepare("DELETE FROM thumbs WHERE key = ?");
    for (;;) {
      let excess = this.sizeBytes() - this.limits.target;
      if (excess <= 0) return;
      const batch = oldest.all(EVICT_BATCH) as { key: string; bytes: number }[];
      if (!batch.length) return;
      for (const entry of batch) {
        if (excess <= 0) break;
        await rm(this.file(entry.key), { force: true }).catch(() => {});
        remove.run(entry.key);
        excess -= entry.bytes;
      }
    }
  }

  close(): void {
    this.db.close();
  }
}

// One per server process, keyed by folder, on globalThis like the catalogue connection (spec 3.2).
const g = globalThis as unknown as { __lmvThumbs?: { dir: string; cache: ThumbCache } };

export function serverThumbs(): ThumbCache {
  const dir = appDataDir();
  if (g.__lmvThumbs?.dir !== dir) {
    g.__lmvThumbs?.cache.close();
    g.__lmvThumbs = { dir, cache: new ThumbCache(dir) };
  }
  return g.__lmvThumbs.cache;
}

/** Test helper: closes the shared cache. */
export function closeServerThumbs(): void {
  g.__lmvThumbs?.cache.close();
  g.__lmvThumbs = undefined;
}
