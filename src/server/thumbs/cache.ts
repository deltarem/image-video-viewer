// Thumbnail cache (spec 11.2): WebP files under thumbs\ and an index in thumbs.db.
// Survives between sessions. The worker writes; the server reads and records accesses.
import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { appDataDir } from "../config";

export const CACHE_LIMIT_BYTES = 1_000_000_000;
export const CACHE_TARGET_BYTES = 900_000_000;
/** Part of the key: change it whenever the output of the generators changes. */
export const THUMB_SETTINGS = "v1-webp-q75-360";
/** Recording every access would write on each card; once a minute is enough for LRU. */
const TOUCH_EVERY_MS = 60_000;
const EVICT_BATCH = 200;
/** What Windows answers for a folder that is being moved or deleted at that moment. */
const BEING_CLEARED = new Set(["ENOENT", "ENOTDIR", "EPERM", "EACCES", "EBUSY"]);

// Triggers keep the total exact across both processes, so reading the size is one lookup.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS thumbs (
  key TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL,
  durationMs INTEGER,
  lastAccessMs INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS thumbs_by_access ON thumbs (lastAccessMs);
CREATE TABLE IF NOT EXISTS dates (key TEXT PRIMARY KEY, takenMs INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS totals (id INTEGER PRIMARY KEY CHECK (id = 1), bytes INTEGER NOT NULL);
INSERT OR IGNORE INTO totals (id, bytes) VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS thumbs_added AFTER INSERT ON thumbs
  BEGIN UPDATE totals SET bytes = bytes + new.bytes; END;
CREATE TRIGGER IF NOT EXISTS thumbs_removed AFTER DELETE ON thumbs
  BEGIN UPDATE totals SET bytes = bytes - old.bytes; END;
CREATE TRIGGER IF NOT EXISTS thumbs_resized AFTER UPDATE OF bytes ON thumbs
  BEGIN UPDATE totals SET bytes = bytes - old.bytes + new.bytes; END;
`;

/**
 * Deletes a file or folder one step at a time. A recursive `rm` starts thousands of deletions at
 * once, and every other file access of the process waits behind them: opening a photo took 11 s
 * after clearing 20,000 thumbnails. What cannot be deleted stays; nothing depends on it.
 */
async function deleteInBackground(target: string): Promise<void> {
  try {
    await unlink(target);
  } catch {
    const names = await readdir(target).catch(() => []);
    for (const name of names) await deleteInBackground(path.join(target, name));
    await rmdir(target).catch(() => {});
  }
}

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
  async removeUnfinished(): Promise<void> {
    // The names are read at once, before this process writes anything there itself.
    const names = existsSync(this.tmp) ? readdirSync(this.tmp) : [];
    for (const name of names) await deleteInBackground(path.join(this.tmp, name));
  }

  /**
   * Deletes every thumbnail, also while the worker is writing new ones. Whole folders are moved
   * aside first, which takes a second or so, and their files are deleted after that. A folder that
   * cannot be moved, because one of its files is being read, is deleted in place. Resolves once no
   * old thumbnail can be found any more; `onDeleted` is for tests.
   */
  async clear(onDeleted: () => void = () => {}): Promise<void> {
    this.db.exec("DELETE FROM thumbs; DELETE FROM dates;");
    const old = path.join(this.tmp, `old-${randomUUID()}`);
    await mkdir(old, { recursive: true });
    for (const name of await readdir(this.root)) {
      if (name === "tmp") continue;
      const dir = path.join(this.root, name);
      await rename(dir, path.join(old, name)).catch(() => deleteInBackground(dir));
    }
    // What is left after a crash goes at the next start, with everything else in tmp.
    void deleteInBackground(old).then(onDeleted);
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

  /** The date inside the file: null if it has none, undefined if it was never read (spec 6.8). */
  takenMs(key: string): number | null | undefined {
    const row = this.db.prepare("SELECT takenMs FROM dates WHERE key = ?").get(key) as
      { takenMs: number | null } | undefined;
    return row?.takenMs;
  }

  saveTakenMs(dates: [key: string, takenMs: number | null][]): void {
    const insert = this.db.prepare("INSERT OR REPLACE INTO dates (key, takenMs) VALUES (?, ?)");
    this.db.transaction(() => dates.forEach((d) => insert.run(...d))).immediate();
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
    await writeFile(temp, data);
    const record = this.db.prepare(
      `INSERT INTO thumbs (key, bytes, durationMs, lastAccessMs) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET bytes = excluded.bytes, durationMs = excluded.durationMs,
         lastAccessMs = excluded.lastAccessMs`,
    );
    const entry = [key, data.length, durationMs, Date.now()] as const;
    record.run(...entry);
    await this.putInPlace(temp, target);
    // clear() may have emptied the index since. Without a row the file would never be evicted.
    if (!this.db.prepare("SELECT 1 FROM thumbs WHERE key = ?").get(key)) record.run(...entry);
    await this.evict();
  }

  private async putInPlace(temp: string, target: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await mkdir(path.dirname(target), { recursive: true });
        return await rename(temp, target);
      } catch (err) {
        // Windows refuses to replace a file that is being read. Same key, same picture: keep it.
        const there = existsSync(target);
        // clear() may be moving or deleting the folder just now, which takes a few milliseconds.
        const code = (err as NodeJS.ErrnoException).code ?? "";
        if (!there && attempt < 10 && BEING_CLEARED.has(code)) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 10));
          continue;
        }
        await rm(temp, { force: true });
        if (there) return;
        throw err;
      }
    }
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
