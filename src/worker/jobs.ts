// Job queue in SQLite (spec 3.1).
import { enqueueJob, insertRootFolder } from "@/server/catalogue/roots";
import type { Db } from "@/server/db/open";

/** Each lane has its own concurrency limit (spec 11.1). "control" holds scan, rank and purge. */
export type JobLane = "control" | "image" | "video";

export type JobRow = {
  id: number;
  rootId: string;
  generation: number;
  mediaId: string | null;
  type: "scan" | "purge" | "rank" | "thumbnail";
  priority: number;
  state: string;
  attempts: number;
};

/** Thumbnail jobs above this number are background work, which waits while a viewer is open (spec 10.2). */
const LAST_REQUESTED_PRIORITY = 2;

/** Atomically takes the lane's next queued job (lowest priority number, then oldest). */
export function claimJob(db: Db, lane: JobLane = "control"): JobRow | null {
  const now = Date.now();
  const viewing =
    lane !== "control" &&
    db.prepare("SELECT 1 FROM sessions WHERE viewerLeaseUntilMs > ? LIMIT 1").get(now);
  const row = db
    .prepare(
      `UPDATE jobs SET state = 'running', attempts = attempts + 1, updatedAtMs = ?
       WHERE id = (SELECT id FROM jobs WHERE state = 'queued' AND lane = ? AND notBeforeMs <= ?
                     AND priority <= ?
                   ORDER BY priority, id LIMIT 1)
       RETURNING *`,
    )
    .get(now, lane, now, viewing ? LAST_REQUESTED_PRIORITY : 99) as JobRow | undefined;
  return row ?? null;
}

export function finishJob(
  db: Db,
  id: number,
  state: "done" | "failed" | "cancelled",
  errorCode?: string,
): void {
  db.prepare(
    "UPDATE jobs SET state = ?, lastErrorCode = ?, updatedAtMs = ? WHERE id = ? AND state = 'running'",
  ).run(state, errorCode ?? null, Date.now(), id);
}

/** Puts a running job back in the queue, for a temporary failure. */
export function retryJob(db: Db, id: number, delayMs: number): void {
  const now = Date.now();
  db.prepare(
    "UPDATE jobs SET state = 'queued', notBeforeMs = ?, updatedAtMs = ? WHERE id = ? AND state = 'running'",
  ).run(now + delayMs, now, id);
}

/** A file that was being decoded during this many crashes is given up as failed. */
const MAX_THUMBNAIL_ATTEMPTS = 2;

/**
 * Worker start-up (spec 3.1): control jobs left running by a crashed worker are cancelled, and any
 * root still marked scanning without a queued scan starts again as a new generation (same as
 * Refresh). Interrupted thumbnails are tried once more, in case one of them caused the crash.
 * Roots no session uses any more are retired.
 */
export function recoverInterrupted(db: Db): { restarted: string[]; retired: string[] } {
  const recover = db.transaction(() => {
    const now = Date.now();
    db.prepare(
      `UPDATE media SET thumbnailState = 'failed' WHERE id IN
         (SELECT mediaId FROM jobs WHERE state = 'running' AND type = 'thumbnail' AND attempts >= ?)`,
    ).run(MAX_THUMBNAIL_ATTEMPTS);
    db.prepare(
      `UPDATE jobs SET updatedAtMs = ?, state = CASE
         WHEN type != 'thumbnail' THEN 'cancelled' WHEN attempts >= ? THEN 'failed' ELSE 'queued' END
       WHERE state = 'running'`,
    ).run(now, MAX_THUMBNAIL_ATTEMPTS);
    const restarted: string[] = [];
    const retired: string[] = [];
    const scanning = db
      .prepare(
        `SELECT r.id, r.activeGeneration, r.displayName,
           EXISTS (SELECT 1 FROM sessions s WHERE s.activeRootId = r.id) AS inUse,
           EXISTS (SELECT 1 FROM jobs j WHERE j.rootId = r.id AND j.generation = r.activeGeneration
                   AND j.type IN ('scan', 'rank') AND j.state = 'queued') AS queued
         FROM roots r WHERE r.status = 'scanning'`,
      )
      .all() as {
      id: string;
      activeGeneration: number;
      displayName: string;
      inUse: number;
      queued: number;
    }[];
    for (const r of scanning) {
      if (!r.inUse) {
        db.prepare("UPDATE roots SET status = 'cancelled' WHERE id = ?").run(r.id);
        enqueueJob(db, r.id, r.activeGeneration, "purge", 9);
        retired.push(r.id);
        continue;
      }
      if (r.queued) continue;
      const generation = r.activeGeneration + 1;
      db.prepare(
        `UPDATE roots SET activeGeneration = ?, status = 'scanning', failureCode = NULL, discoveredCount = 0,
           skippedCount = 0, onlineOnlyCount = 0, ranksReady = 0, restoreFolderId = NULL,
           scanStartedAtMs = ?, scanCompletedAtMs = NULL WHERE id = ?`,
      ).run(generation, now, r.id);
      db.prepare(
        `UPDATE jobs SET state = 'cancelled', updatedAtMs = ?
         WHERE rootId = ? AND generation < ? AND state = 'queued' AND type != 'purge'`,
      ).run(now, r.id, generation);
      insertRootFolder(db, r.id, generation, r.displayName);
      enqueueJob(db, r.id, generation, "scan", 0);
      enqueueJob(db, r.id, generation, "purge", 9);
      restarted.push(r.id);
    }
    return { restarted, retired };
  });
  return recover.immediate();
}
