// Spike S5: scan throughput (spec 6.1).
// Breadth-first walk with 4 directory reads in flight, stat({ bigint }) per media file,
// GetFileAttributesW online-only check, and batched SQLite inserts (200 rows or 100 ms) in WAL mode.
//
// Usage:
//   npx tsx spikes/s5-scan.ts --synthetic [--count 30000]   # tiny files, same layout as make-large
//   npx tsx spikes/s5-scan.ts --root <dir>
// Scan speed depends on entry counts, not file contents, so a tiny-file tree measures the same work.
import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { mkdir, opendir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isOnlineOnly, isOnlineOnlyAsync } from "../src/shared/fileAttributes";

type AttrMode = "none" | "sync" | "async";
import { folderFor } from "../tests/fixtures/make-large";

const MEDIA = new Set([
  ".jpg",
  ".jpeg",
  ".jpe",
  ".png",
  ".webp",
  ".gif",
  ".mp4",
  ".m4v",
  ".webm",
  ".mov",
]);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function makeSynthetic(dir: string, count: number): Promise<void> {
  const marker = path.join(dir, `.complete-${count}`);
  if (existsSync(marker)) return;
  await rm(dir, { recursive: true, force: true });
  const made = new Set<string>();
  const pending: Promise<void>[] = [];
  for (let i = 0; i < count; i++) {
    const folder = path.join(dir, folderFor(i, count, "nested"));
    if (!made.has(folder)) {
      await mkdir(folder, { recursive: true });
      made.add(folder);
    }
    const name = i % 5 === 4 ? `VID_${i + 1}.mp4` : `IMG_${i + 1}.jpg`;
    pending.push(writeFile(path.join(folder, name), "x"));
    if (pending.length >= 64) await Promise.all(pending.splice(0));
  }
  await Promise.all(pending);
  await writeFile(marker, "");
}

type Row = {
  folder: string;
  name: string;
  size: number;
  mtimeMs: number;
  dev: string;
  ino: string;
  online: number;
};

async function scan(root: string, dbPath: string, attrMode: AttrMode) {
  await rm(dbPath, { force: true });
  await rm(`${dbPath}-wal`, { force: true });
  await rm(`${dbPath}-shm`, { force: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(`CREATE TABLE media (id INTEGER PRIMARY KEY, folder TEXT, name TEXT, size INTEGER, mtimeMs INTEGER,
    dev TEXT, ino TEXT, online INTEGER)`);
  const insert = db.prepare(
    "INSERT INTO media (folder, name, size, mtimeMs, dev, ino, online) VALUES (@folder, @name, @size, @mtimeMs, @dev, @ino, @online)",
  );
  const insertMany = db.transaction((rows: Row[]) => {
    for (const r of rows) insert.run(r);
  });

  const t0 = performance.now();
  let firstCommitMs: number | null = null;
  let batch: Row[] = [];
  let lastFlush = performance.now();
  let files = 0;
  let folders = 0;
  let batches = 0;
  const flush = () => {
    if (!batch.length) return;
    insertMany(batch);
    batches++;
    if (firstCommitMs === null) firstCommitMs = performance.now() - t0;
    batch = [];
    lastFlush = performance.now();
  };

  const queue: string[] = [root];
  let active = 0;
  await new Promise<void>((resolve, reject) => {
    const pump = () => {
      if (!queue.length && active === 0) {
        resolve();
        return;
      }
      while (active < 4 && queue.length) {
        const dir = queue.shift()!;
        active++;
        readDir(dir)
          .then(() => {
            active--;
            pump();
          })
          .catch(reject);
      }
    };
    const readDir = async (dir: string) => {
      folders++;
      const handle = await opendir(dir);
      const rel = path.relative(root, dir).split(path.sep).join("/");
      for await (const entry of handle) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          queue.push(full);
          continue;
        }
        if (!MEDIA.has(path.extname(entry.name).toLowerCase())) continue;
        let st;
        let online = 0;
        if (attrMode === "async") {
          const [s, o] = await Promise.all([stat(full, { bigint: true }), isOnlineOnlyAsync(full)]);
          st = s;
          online = o ? 1 : 0;
        } else {
          st = await stat(full, { bigint: true });
          online = attrMode === "sync" && isOnlineOnly(full) ? 1 : 0;
        }
        batch.push({
          folder: rel,
          name: entry.name,
          size: Number(st.size),
          mtimeMs: Number(st.mtimeMs),
          dev: String(st.dev),
          ino: String(st.ino),
          online,
        });
        files++;
        if (batch.length >= 200 || performance.now() - lastFlush >= 100) flush();
      }
      pump();
    };
    pump();
  });
  flush();
  const totalMs = performance.now() - t0;
  db.close();
  return {
    attrMode,
    files,
    folders,
    batches,
    firstCommitMs: Math.round(firstCommitMs ?? 0),
    totalMs: Math.round(totalMs),
    filesPerSecond: Math.round(files / (totalMs / 1000)),
  };
}

async function main() {
  let root = arg("root");
  const count = Number(arg("count") ?? 30000);
  if (process.argv.includes("--synthetic")) {
    root = path.resolve(".spike-data", `s5-tree-${count}`);
    const t = Date.now();
    await makeSynthetic(root, count);
    console.log(`synthetic tree ready in ${Date.now() - t} ms: ${root}`);
  }
  if (!root) {
    console.error("Pass --synthetic or --root <dir>");
    process.exit(1);
  }
  await mkdir(".spike-data", { recursive: true });
  const dbPath = path.resolve(".spike-data", "s5.db");
  const runs = [];
  const modes: AttrMode[] = ["none", "sync", "async", "none", "sync", "async"];
  for (const mode of modes) {
    const r = await scan(path.resolve(root), dbPath, mode);
    runs.push(r);
    console.log(JSON.stringify(r));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
