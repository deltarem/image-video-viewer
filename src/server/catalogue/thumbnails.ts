// Thumbnail requests: serve from the cache, or queue the work and raise its priority
// (spec 8.2, 11.1). Never reads an original; only the worker does.
import type { ErrorCode } from "@/shared/errors";
import type { Db } from "../db/open";
import { originalPath } from "../files/openOriginal";
import type { SessionRow } from "../session";
import type { ThumbCache } from "../thumbs/cache";
import { findSessionMedia, markLocal, type SessionMedia } from "./sessionMedia";

export type ThumbnailPriority = "active" | "neighbour" | "visible";
const PRIORITY: Record<ThumbnailPriority, number> = { active: 0, neighbour: 1, visible: 2 };

export type ThumbnailRequestDeps = {
  db: Db;
  cache: ThumbCache;
  isOnlineOnly: (fullPath: string) => Promise<boolean>;
};

export type ThumbnailReply =
  | { state: "ready"; data: Buffer; durationMs: number | null }
  | { state: "queued" }
  | { state: "error"; code: ErrorCode };

/** Queues the item's job, or raises the priority of the one already waiting. */
export function queueThumbnail(
  db: Db,
  item: Pick<SessionMedia, "id" | "rootId" | "generation" | "kind">,
  priority: number,
): void {
  db.prepare(
    `INSERT INTO jobs (rootId, generation, mediaId, type, lane, priority, state, updatedAtMs)
     VALUES (@rootId, @generation, @id, 'thumbnail', @kind, @priority, 'queued', @now)
     ON CONFLICT (rootId, generation, mediaId, type) WHERE mediaId IS NOT NULL DO UPDATE SET
       priority = min(priority, excluded.priority),
       attempts = CASE WHEN state IN ('queued', 'running') THEN attempts ELSE 0 END,
       state = CASE WHEN state = 'running' THEN state ELSE 'queued' END,
       updatedAtMs = excluded.updatedAtMs
     WHERE state NOT IN ('queued', 'running') OR priority > excluded.priority`,
  ).run({
    rootId: item.rootId,
    generation: item.generation,
    id: item.id,
    kind: item.kind,
    priority,
    now: Date.now(),
  });
}

/**
 * After the cache was emptied: previews count as not made yet, and are made again when a card asks
 * for them. In steps, so that requests and the scanner get their turn.
 */
export async function forgetThumbnails(db: Db, step = 5000): Promise<void> {
  const forget = db.prepare(
    `UPDATE media SET thumbnailState = 'pending' WHERE rowid IN
       (SELECT rowid FROM media WHERE thumbnailState = 'ready' LIMIT ?)`,
  );
  // Counted beforehand: new previews keep arriving during a scan.
  const { n } = db
    .prepare("SELECT count(*) AS n FROM media WHERE thumbnailState = 'ready'")
    .get() as { n: number };
  for (let done = 0; done < n; done += step) {
    if (forget.run(Math.min(step, n - done)).changes === 0) return;
    await new Promise((r) => setImmediate(r));
  }
}

export async function requestThumbnail(
  deps: ThumbnailRequestDeps,
  session: SessionRow,
  mediaId: string,
  priority: ThumbnailPriority,
): Promise<ThumbnailReply> {
  const { db } = deps;
  const item = findSessionMedia(db, session, mediaId);
  if (!item) return { state: "error", code: "not_found" };

  if (item.availability === "online_only") {
    // It may have been made available offline since the scan (spec 6.7).
    if (await deps.isOnlineOnly(originalPath(item))) return { state: "error", code: "online_only" };
    markLocal(db, item);
  }

  switch (item.thumbnailState) {
    case "unavailable":
      return { state: "error", code: "video_tools_unavailable" };
    case "failed": {
      const job = db
        .prepare(
          `SELECT lastErrorCode FROM jobs
           WHERE rootId = ? AND generation = ? AND mediaId = ? AND type = 'thumbnail'`,
        )
        .get(item.rootId, item.generation, item.id) as { lastErrorCode: string | null } | undefined;
      return {
        state: "error",
        code: job?.lastErrorCode === "file_unavailable" ? "file_unavailable" : "thumbnail_failed",
      };
    }
    case "ready": {
      const data = item.thumbKey ? await deps.cache.read(item.thumbKey) : null;
      if (data) return { state: "ready", data, durationMs: item.durationMs };
      // Evicted: make it again.
      db.prepare("UPDATE media SET thumbnailState = 'pending' WHERE id = ?").run(item.id);
    }
  }
  queueThumbnail(db, item, PRIORITY[priority]);
  return { state: "queued" };
}
