// Finds out when each item was taken and puts all of them in that order, newest first (spec 6.8).
// Runs after the ranks, so it never holds up the scan or the first previews.
import { setTimeout as sleep } from "node:timers/promises";
import { noteIfRootLost } from "@/server/catalogue/roots";
import type { Db } from "@/server/db/open";
import { FileError, openOriginal, type CatalogueFile } from "@/server/files/openOriginal";
import { takenDate, wallClock } from "@/server/files/takenDate";
import { thumbKey, type ThumbCache } from "@/server/thumbs/cache";

const BATCH = 200;
const CONCURRENCY = 4;
const RANK_BATCH = 2000;
/** While a photo or video is open, the disk belongs to the viewer (spec 10.2). */
const VIEWER_WAIT_MS = 500;

export type DatesDeps = {
  db: Db;
  cache: ThumbCache;
  isOnlineOnly: (fullPath: string) => Promise<boolean>;
};

export type DatesOutcome = "complete" | "cancelled";

type Row = CatalogueFile & { rowid: number; availability: string };

/** Null: the file does not say. Undefined: it cannot be read now. */
async function readDate(deps: DatesDeps, row: Row): Promise<number | null | undefined> {
  if (row.availability === "online_only") return undefined;
  try {
    const { handle, type } = await openOriginal(row, deps.isOnlineOnly);
    try {
      return await takenDate(handle, type.mime, row.sizeBytes);
    } finally {
      await handle.close();
    }
  } catch (err) {
    return err instanceof FileError && err.code === "unsupported_media" ? null : undefined;
  }
}

export async function runDates(
  deps: DatesDeps,
  rootId: string,
  generation: number,
): Promise<DatesOutcome> {
  const { db, cache } = deps;
  const activeStmt = db.prepare(
    `SELECT r.canonicalPath FROM roots r JOIN sessions s ON s.activeRootId = r.id
     WHERE r.id = ? AND r.activeGeneration = ? AND r.ranksReady = 1 LIMIT 1`,
  );
  const active = () => activeStmt.get(rootId, generation) as { canonicalPath: string } | undefined;
  const viewing = db.prepare("SELECT 1 FROM sessions WHERE viewerLeaseUntilMs > ? LIMIT 1");
  // What an interrupted run has already done is skipped.
  const next = db.prepare(
    `SELECT m.rowid, m.name, m.sizeBytes, m.mtimeMs, m.fileDev, m.fileIno, m.availability,
       f.relativePath AS relativeFolder, r.canonicalPath
     FROM media m JOIN folders f ON f.id = m.folderId JOIN roots r ON r.id = m.rootId
     WHERE m.rootId = ? AND m.generation = ? AND m.takenMs IS NULL AND m.rowid > ?
     ORDER BY m.rowid LIMIT ${BATCH}`,
  );
  const setDate = db.prepare("UPDATE media SET takenMs = ? WHERE rowid = ?");
  const addCount = db.prepare("UPDATE roots SET datedCount = datedCount + ? WHERE id = ?");
  const save = db.transaction((rows: [number, number][]) => {
    if (!active()) return false;
    for (const [rowid, date] of rows) setDate.run(date, rowid);
    addCount.run(rows.length, rootId);
    return true;
  });

  for (let last = 0; ;) {
    while (active() && viewing.get(Date.now())) await sleep(VIEWER_WAIT_MS);
    const root = active();
    if (!root) return "cancelled";
    const rows = next.all(rootId, generation, last) as Row[];
    if (!rows.length) break;
    last = rows.at(-1)!.rowid;

    const dated: [number, number][] = [];
    const learned: [string, number | null][] = [];
    let unreadable = false;
    const queue = rows.values();
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (const row of queue) {
          const key = thumbKey(row);
          let date = cache.takenMs(key);
          if (date === undefined) {
            date = await readDate(deps, row);
            if (date !== undefined) learned.push([key, date]);
            else if (row.availability === "local") unreadable = true;
          }
          dated.push([row.rowid, date ?? Math.round(wallClock(row.mtimeMs))]);
        }
      }),
    );
    // With the drive gone, every file would get the wrong date. Try again later instead.
    if (unreadable && (await noteIfRootLost(db, { rootId, generation, ...root })))
      throw new Error("Root lost");
    cache.saveTakenMs(learned);
    if (!save.immediate(dated)) return "cancelled";
  }

  // Where the date is the same, folder order decides.
  const order = db
    .prepare(
      `SELECT rowid FROM media WHERE rootId = ? AND generation = ?
       ORDER BY takenMs DESC, globalRank`,
    )
    .all(rootId, generation) as { rowid: number }[];
  const setRank = db.prepare("UPDATE media SET dateRank = ? WHERE rowid = ?");
  const ranks = order.map(({ rowid }, i): [number, number] => [i + 1, rowid]);
  ranks.sort((a, b) => a[1] - b[1]);
  const writeRanks = db.transaction((from: number) => {
    if (!active()) return false;
    for (const rank of ranks.slice(from, from + RANK_BATCH)) setRank.run(...rank);
    return true;
  });
  for (let from = 0; from < ranks.length; from += RANK_BATCH) {
    if (!writeRanks.immediate(from)) return "cancelled";
    await sleep(0);
  }
  return db
    .transaction((): DatesOutcome => {
      if (!active()) return "cancelled";
      db.prepare("UPDATE roots SET datesState = 'ready' WHERE id = ?").run(rootId);
      return "complete";
    })
    .immediate();
}
