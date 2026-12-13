// Runs one thumbnail job (spec 11). Every job ends with the item ready, failed or, when the file
// turned into a cloud placeholder, marked online-only. Results for retired roots are dropped.
import { noteIfRootLost } from "@/server/catalogue/roots";
import { FileError, openOriginal, type CatalogueFile } from "@/server/files/openOriginal";
import type { Db } from "@/server/db/open";
import { thumbKey, type ThumbCache } from "@/server/thumbs/cache";
import type { MediaKind } from "@/shared/mediaTypes";
import { probeVideo, type VideoProbe } from "@/server/playback/probe";
import type { VideoTools } from "@/server/tools";
import { imageThumbnail, videoThumbnail } from "./generate";
import { finishJob, retryJob, type JobRow } from "./jobs";

export type ThumbnailDeps = {
  db: Db;
  cache: ThumbCache;
  isOnlineOnly: (fullPath: string) => Promise<boolean>;
  /** Null when FFmpeg or FFprobe is missing. */
  videoTools: VideoTools | null;
};

export type ThumbnailOutcome =
  "ready" | "failed" | "unavailable" | "online_only" | "cancelled" | "postponed";

type Target = CatalogueFile & { kind: MediaKind; durationMs: number | null };

const ACTIVE_CHECK_MS = 250;
/** How long a preview waits after its drive was found to be gone. */
const ROOT_LOST_MS = 5000;

type Result =
  | {
      outcome: "ready";
      key: string;
      mime: string;
      durationMs: number | null;
      probe?: VideoProbe;
    }
  | { outcome: "failed"; error: string; probe?: VideoProbe }
  | { outcome: "unavailable" | "online_only" };

const probeJson = (probe: VideoProbe | undefined) => (probe ? JSON.stringify(probe) : null);

async function produce(deps: ThumbnailDeps, target: Target, signal: AbortSignal): Promise<Result> {
  if (target.kind === "video" && !deps.videoTools) return { outcome: "unavailable" };
  let durationMs = target.durationMs;
  let probe: VideoProbe | undefined;
  let opened;
  try {
    opened = await openOriginal(target, deps.isOnlineOnly);
  } catch (err) {
    if (!(err instanceof FileError)) throw err;
    return err.code === "online_only"
      ? { outcome: "online_only" }
      : { outcome: "failed", error: err.code };
  }
  try {
    if (opened.type.kind !== target.kind) return { outcome: "failed", error: "unsupported_media" };
    const key = thumbKey(target);
    const mime = opened.type.mime;
    const cached = await deps.cache.lookup(key);
    if (cached) return { outcome: "ready", key, mime, durationMs: cached.durationMs ?? durationMs };

    let data: Buffer;
    if (target.kind === "image") {
      data = await imageThumbnail(opened.handle, target.sizeBytes);
    } else {
      const tools = deps.videoTools!;
      probe = await probeVideo(tools.ffprobe, opened, target.sizeBytes, signal);
      if (probe.protected) return { outcome: "failed", error: "protected", probe };
      if (!probe.videoCodec) return { outcome: "failed", error: "no_picture", probe };
      durationMs = probe.durationMs;
      data = await videoThumbnail(tools, opened.path, durationMs, signal);
    }
    await deps.cache.write(key, data, durationMs);
    return { outcome: "ready", key, mime, durationMs, probe };
  } catch {
    return { outcome: "failed", error: "thumbnail_failed", probe };
  } finally {
    await opened.handle.close().catch(() => {});
  }
}

export async function runThumbnail(deps: ThumbnailDeps, job: JobRow): Promise<ThumbnailOutcome> {
  const { db } = deps;
  const activeStmt = db.prepare(
    `SELECT 1 FROM roots r JOIN sessions s ON s.activeRootId = r.id
     WHERE r.id = ? AND r.activeGeneration = ? LIMIT 1`,
  );
  const isActive = () => activeStmt.get(job.rootId, job.generation) !== undefined;
  const target = isActive()
    ? (db
        .prepare(
          `SELECT r.canonicalPath, f.relativePath AS relativeFolder, m.name, m.sizeBytes, m.mtimeMs,
             m.fileDev, m.fileIno, m.kind, m.durationMs
           FROM media m JOIN folders f ON f.id = m.folderId JOIN roots r ON r.id = m.rootId
           WHERE m.id = ? AND m.availability = 'local'`,
        )
        .get(job.mediaId) as Target | undefined)
    : undefined;
  if (!target) {
    finishJob(db, job.id, "cancelled");
    return "cancelled";
  }

  // A root switch kills FFmpeg instead of waiting for it (spec 6.6).
  const abort = new AbortController();
  const watch = setInterval(() => {
    if (!isActive()) abort.abort();
  }, ACTIVE_CHECK_MS);
  let result: Result;
  try {
    result = await produce(deps, target, abort.signal);
  } finally {
    clearInterval(watch);
  }
  // FFmpeg reports a drive that disappears in the middle as a file it cannot read.
  if (
    result.outcome === "failed" &&
    (await noteIfRootLost(db, { ...job, canonicalPath: target.canonicalPath }))
  ) {
    retryJob(db, job.id, ROOT_LOST_MS);
    return "postponed";
  }

  return db
    .transaction((): ThumbnailOutcome => {
      if (!isActive()) {
        finishJob(db, job.id, "cancelled");
        return "cancelled";
      }
      switch (result.outcome) {
        case "ready":
          db.prepare(
            `UPDATE media SET thumbnailState = 'ready', thumbKey = ?, detectedMime = ?,
               durationMs = ?, probe = coalesce(?, probe) WHERE id = ?`,
          ).run(result.key, result.mime, result.durationMs, probeJson(result.probe), job.mediaId);
          finishJob(db, job.id, "done");
          break;
        case "failed":
          db.prepare(
            `UPDATE media SET thumbnailState = 'failed', durationMs = coalesce(?, durationMs),
               probe = coalesce(?, probe) WHERE id = ?`,
          ).run(result.probe?.durationMs ?? null, probeJson(result.probe), job.mediaId);
          finishJob(db, job.id, "failed", result.error);
          break;
        case "unavailable":
          db.prepare("UPDATE media SET thumbnailState = 'unavailable' WHERE id = ?").run(
            job.mediaId,
          );
          finishJob(db, job.id, "failed", "video_tools_unavailable");
          break;
        case "online_only":
          db.prepare("UPDATE media SET availability = 'online_only' WHERE id = ?").run(job.mediaId);
          db.prepare("UPDATE roots SET onlineOnlyCount = onlineOnlyCount + 1 WHERE id = ?").run(
            job.rootId,
          );
          finishJob(db, job.id, "cancelled", "online_only");
          break;
      }
      return result.outcome;
    })
    .immediate();
}
