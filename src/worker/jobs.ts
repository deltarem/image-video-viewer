// Job queue in SQLite (spec 3.1).
import { enqueueJob, insertRootFolder } from "@/server/catalogue/roots";
import type { Db } from "@/server/db/open";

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

/** Atomically takes the next queued job (lowest priority number, then oldest). */
export function claimJob(db: Db, types?: string[]): JobRow | null {
  const typeFilter = types?.length ? `AND type IN (${types.map(() => "?").join(", ")})` : "";
  const now = Date.now();
  const row = db
    .prepare(
      `UPDATE jobs SET state = 'running', attempts = attempts + 1, updatedAtMs = ?
       WHERE id = (SELECT id FROM jobs WHERE state = 'queued' AND notBeforeMs <= ? ${typeFilter}
                   ORDER BY priority, id LIMIT 1)
       RETURNING *`,
    )
    .get(now, now, ...(types ?? [])) as JobRow | undefined;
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

/**
 * Worker start-up (spec 3.1): jobs left running by a crashed worker are cancelled, and any root
 * still marked scanning without a queued scan starts again as a new generation (same as Refresh).
 * Roots no session uses any more are retired.
 */
export function recoverInterrupted(db: Db): { restarted: string[]; retired: string[] } {
  return db.transaction(() => {
    const now = Date.now();
    db.prepare("UPDATE jobs SET state = 'cancelled', updatedAtMs = ? WHERE state = 'running'").run(
      now,
    );
    const restarted: string[] = [];
    const retired: string[] = [];
    const scanning = db
      .prepare(
        `SELECT r.id, r.activeGeneration, r.displayName,
           EXISTS (SELECT 1 FROM sessions s WHERE s.activeRootId = r.id) AS inUse,
           EXISTS (SELECT 1 FROM jobs j WHERE j.rootId = r.id AND j.generation = r.activeGeneration
                   AND j.type = 'scan' AND j.state = 'queued') AS queued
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
      insertRootFolder(db, r.id, generation, r.displayName);
      enqueueJob(db, r.id, generation, "scan", 0);
      enqueueJob(db, r.id, generation, "purge", 9);
      restarted.push(r.id);
    }
    return { restarted, retired };
  })();
}
