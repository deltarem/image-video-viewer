// Background worker process (spec 3.1). Polls the SQLite job queue every 100 ms when idle,
// writes a heartbeat every 2 s, and runs scan, rank, dates, thumbnail and purge jobs, and video
// exports one at a time (spec 18.6).
import os from "node:os";
import { appDataDir } from "@/server/config";
import { openCatalogue, setServiceValue, type Db } from "@/server/db/open";
import { ThumbCache } from "@/server/thumbs/cache";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import {
  claimJob,
  finishJob,
  recoverInterrupted,
  retryJob,
  type JobLane,
  type JobRow,
} from "./jobs";
import { runDates } from "./dates";
import { claimExport, cleanUpExports, detectHardware, runExport, type ExportDeps } from "./exports";
import { runPurge } from "./purge";
import { runRanks } from "./ranks";
import { runScan } from "./scanner";
import { runThumbnail, type ThumbnailDeps } from "./thumbnails";
import { findFfmpeg, findFfprobe, findVideoTools } from "@/server/tools";

const POLL_MS = 100;
const HEARTBEAT_MS = 2000;
const MAX_ATTEMPTS = 3;
/** Jobs running at once per lane (spec 11.1). */
const LANE_LIMITS: [JobLane, number][] = [
  ["control", 2],
  // Waits while a viewer is open, so it must not take the place of a scan.
  ["dates", 1],
  ["image", 2],
  ["video", 1],
];

function log(message: string): void {
  // IDs and counts only, never paths (spec 13). The launcher adds the time.
  console.log(message);
}

async function runJob(db: Db, deps: ThumbnailDeps, job: JobRow): Promise<void> {
  try {
    if (job.type === "scan") {
      const started = Date.now();
      const outcome = await runScan(
        {
          db,
          isOnlineOnly: isOnlineOnlyAsync,
          appDataDir: appDataDir(),
          videoTools: deps.videoTools !== null,
        },
        job.rootId,
        job.generation,
      );
      finishJob(
        db,
        job.id,
        outcome === "cancelled" ? "cancelled" : "done",
        outcome === "failed" ? "root_unavailable" : undefined,
      );
      log(`scan ${job.rootId} gen ${job.generation}: ${outcome} in ${Date.now() - started} ms`);
    } else if (job.type === "rank") {
      const started = Date.now();
      const outcome = await runRanks(db, job.rootId, job.generation);
      finishJob(db, job.id, outcome === "cancelled" ? "cancelled" : "done");
      log(`rank ${job.rootId} gen ${job.generation}: ${outcome} in ${Date.now() - started} ms`);
    } else if (job.type === "dates") {
      const started = Date.now();
      const outcome = await runDates(deps, job.rootId, job.generation);
      finishJob(db, job.id, outcome === "cancelled" ? "cancelled" : "done");
      log(`dates ${job.rootId} gen ${job.generation}: ${outcome} in ${Date.now() - started} ms`);
    } else if (job.type === "thumbnail") {
      await runThumbnail(deps, job);
    } else if (job.type === "purge") {
      await runPurge(db, job.rootId);
      finishJob(db, job.id, "done");
    }
  } catch (err) {
    // Expected failures are handled inside each job. What reaches here is mostly a busy database,
    // and a lost rank or thumbnail job would leave the interface waiting for ever.
    const retry = job.type !== "scan" && job.attempts < MAX_ATTEMPTS;
    if (retry) {
      retryJob(db, job.id, 500 * job.attempts);
    } else {
      finishJob(db, job.id, "failed", (err as Error).name);
      if (job.type === "thumbnail")
        db.prepare("UPDATE media SET thumbnailState = 'failed' WHERE id = ?").run(job.mediaId);
      // The walk itself is finished: without ranks the grid simply stays in discovery order.
      if (job.type === "rank")
        db.prepare(
          `UPDATE roots SET status = 'complete', datesState = 'failed', scanCompletedAtMs = ?
           WHERE id = ? AND activeGeneration = ? AND status = 'scanning'`,
        ).run(Date.now(), job.rootId, job.generation);
      if (job.type === "dates")
        db.prepare(
          "UPDATE roots SET datesState = 'failed' WHERE id = ? AND activeGeneration = ?",
        ).run(job.rootId, job.generation);
    }
    log(
      `job ${job.id} (${job.type}) ${retry ? "will be retried" : "failed"}: ${(err as Error).name}`,
    );
  }
}

export async function main(): Promise<void> {
  // The page and the server go first. FFmpeg inherits this. With 30,000 previews being made, it
  // brought a folder click (p95) from 337 ms to 243 ms, the same as with the worker suspended.
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  const db = openCatalogue();
  setServiceValue(db, "ffmpegAvailable", findFfmpeg() ? "1" : "0");
  setServiceValue(db, "ffprobeAvailable", findFfprobe() ? "1" : "0");
  const cache = new ThumbCache(appDataDir());
  void cache.removeUnfinished();
  const deps: ThumbnailDeps = {
    db,
    cache,
    isOnlineOnly: isOnlineOnlyAsync,
    videoTools: findVideoTools(),
  };
  // Before the first export can start: files left by a crash go first (spec 18.7).
  const leftover = await cleanUpExports(db, appDataDir());
  if (leftover) log(`exports: removed ${leftover} unfinished files`);
  const exportDeps: ExportDeps = {
    db,
    tools: deps.videoTools,
    appDataDir: appDataDir(),
    hardware: [],
    isOnlineOnly: isOnlineOnlyAsync,
    log,
  };
  // About a second; exports wait for it, the job lanes do not.
  let exportsReady = false;
  void (deps.videoTools ? detectHardware(deps.videoTools.ffmpeg) : Promise.resolve([]))
    .catch(() => [])
    .then((found) => {
      exportDeps.hardware = found;
      setServiceValue(db, "hardwareEncoders", found.join(","));
      log(`hardware encoders: ${found.length ? found.join(", ") : "none"}`);
      exportsReady = true;
    });
  let exporting = false;

  const recovered = recoverInterrupted(db);
  if (recovered.restarted.length || recovered.retired.length) {
    log(`recovered: ${recovered.restarted.length} restarted, ${recovered.retired.length} retired`);
  }

  const beat = () => setServiceValue(db, "workerHeartbeatMs", String(Date.now()));
  beat();
  setInterval(beat, HEARTBEAT_MS);

  const running: Record<JobLane, number> = { control: 0, dates: 0, image: 0, video: 0 };
  let wake = () => {};
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  log("ready");
  while (!stopping) {
    for (const [lane, limit] of LANE_LIMITS) {
      while (running[lane] < limit) {
        const job = claimJob(db, lane);
        if (!job) break;
        running[lane]++;
        void runJob(db, deps, job).finally(() => {
          running[lane]--;
          wake();
        });
      }
    }
    if (exportsReady && !exporting) {
      try {
        const row = claimExport(db);
        if (row) {
          exporting = true;
          void runExport(exportDeps, row).finally(() => {
            exporting = false;
            wake();
          });
        }
      } catch (err) {
        // A busy database: the next poll tries again.
        log(`exports: claim failed: ${(err as Error).name}`);
      }
    }
    // Sleep until the next poll, or until a finished job frees its slot.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, POLL_MS);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
  cache.close();
  db.close();
  process.exit(0);
}

main().catch((err) => {
  // Error messages can contain paths (spec 13), so log the name and code only.
  console.error(`fatal: ${(err as Error).name} ${(err as NodeJS.ErrnoException).code ?? ""}`);
  process.exit(1);
});
