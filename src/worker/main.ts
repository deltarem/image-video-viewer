// Background worker process (spec 3.1). Polls the SQLite job queue every 100 ms when idle,
// writes a heartbeat every 2 s, and runs scan and purge jobs.
import { appDataDir } from "@/server/config";
import { openCatalogue, setServiceValue, type Db } from "@/server/db/open";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import { claimJob, finishJob, recoverInterrupted, type JobRow } from "./jobs";
import { runPurge } from "./purge";
import { runScan } from "./scanner";
import { findFfmpeg, findFfprobe } from "./tools";

const POLL_MS = 100;
const HEARTBEAT_MS = 2000;
const MAX_RUNNING = 2;

function log(message: string): void {
  // IDs and counts only, never paths (spec 13).
  console.log(`[worker ${new Date().toISOString()}] ${message}`);
}

async function runJob(db: Db, job: JobRow): Promise<void> {
  try {
    if (job.type === "scan") {
      const started = Date.now();
      const outcome = await runScan(
        { db, isOnlineOnly: isOnlineOnlyAsync, appDataDir: appDataDir() },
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
    } else if (job.type === "purge") {
      await runPurge(db, job.rootId);
      finishJob(db, job.id, "done");
    } else {
      finishJob(db, job.id, "cancelled", "unsupported_job");
    }
  } catch (err) {
    finishJob(db, job.id, "failed", (err as Error).name);
    log(`job ${job.id} (${job.type}) failed: ${(err as Error).name}`);
  }
}

export async function main(): Promise<void> {
  const db = openCatalogue();
  setServiceValue(db, "ffmpegAvailable", findFfmpeg() ? "1" : "0");
  setServiceValue(db, "ffprobeAvailable", findFfprobe() ? "1" : "0");
  const recovered = recoverInterrupted(db);
  if (recovered.restarted.length || recovered.retired.length) {
    log(`recovered: ${recovered.restarted.length} restarted, ${recovered.retired.length} retired`);
  }

  const beat = () => setServiceValue(db, "workerHeartbeatMs", String(Date.now()));
  beat();
  setInterval(beat, HEARTBEAT_MS);

  let running = 0;
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  log("ready");
  while (!stopping) {
    const job = running < MAX_RUNNING ? claimJob(db) : null;
    if (!job) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      continue;
    }
    running++;
    void runJob(db, job).finally(() => {
      running--;
    });
  }
  db.close();
  process.exit(0);
}

main().catch((err) => {
  // Error messages can contain paths (spec 13), so log the name and code only.
  console.error(
    `[worker] fatal: ${(err as Error).name} ${(err as NodeJS.ErrnoException).code ?? ""}`,
  );
  process.exit(1);
});
