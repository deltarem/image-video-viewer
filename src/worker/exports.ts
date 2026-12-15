// Runs video exports, one at a time, next to the job lanes (spec 18.6, 18.7). Not part of the
// jobs queue: an export does not belong to a root or generation and ignores the viewer lease.
import { spawn } from "node:child_process";
import { mkdir, open, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Db } from "@/server/db/open";
import { checkDestination, freeName, nextName } from "@/server/editing/destination";
import { HARDWARE_ENCODERS, type HardwareEncoder } from "@/server/editing/encoders";
import type { ExportRow, ExportSourceRecord } from "@/server/editing/exports";
import { nearestKeyframe } from "@/server/editing/keyframes";
import {
  buildExportPlan,
  PlanError,
  type ExportPlan,
  type ExportSettings,
  type Keyframe,
} from "@/server/editing/pipeline";
import { FileError, openOriginal } from "@/server/files/openOriginal";
import { samePath } from "@/server/paths";
import type { VideoTools } from "@/server/tools";
import type { ExportFailure } from "@/shared/editing/api";
import { resultRanges, type Project } from "@/shared/editing/project";

export type ExportDeps = {
  db: Db;
  tools: VideoTools | null;
  appDataDir: string;
  hardware: readonly HardwareEncoder[];
  isOnlineOnly: (fullPath: string) => Promise<boolean>;
  log: (message: string) => void;
};

/** How often progress is written and the cancel flag and lease are read (spec 18.6). */
const TICK_MS = 500;
/** The time left is shown from then on (spec 18.6). */
const REMAINING_AFTER_MS = 3000;
const PART_SUFFIX = ".lmv-export";
/** Lines of FFmpeg's own messages kept for the log. */
const LOG_LINES = 6;

export const exportsDir = (appDataDir: string) => path.join(appDataDir, "exports");

class ExportFailed extends Error {
  constructor(readonly code: ExportFailure) {
    super(code);
  }
}

/** Tries a one-frame encode with each Quick Sync encoder. FFmpeg lists them either way. */
export async function detectHardware(ffmpeg: string): Promise<HardwareEncoder[]> {
  const found: HardwareEncoder[] = [];
  for (const encoder of HARDWARE_ENCODERS) {
    // prettier-ignore
    const ok = await runFfmpeg(ffmpeg, ["-nostdin", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30", "-frames:v", "1",
      "-c:v", encoder, "-f", "null", "-"], process.cwd(), () => {}, 15_000).then((r) => r.code === 0);
    if (ok) found.push(encoder);
  }
  return found;
}

/**
 * At worker start: deletes the unfinished files named in each `job.json`, then the export folders
 * (spec 18.7). The rows of a crashed worker become `failed` (`interrupted`).
 */
export async function cleanUpExports(db: Db, appDataDir: string): Promise<number> {
  const dir = exportsDir(appDataDir);
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    // No exports yet.
  }
  let removed = 0;
  for (const name of names) {
    try {
      const job = JSON.parse(await readFile(path.join(dir, name, "job.json"), "utf8")) as {
        partPath?: unknown;
      };
      if (typeof job.partPath === "string" && job.partPath.endsWith(PART_SUFFIX)) {
        await unlink(job.partPath);
        removed++;
      }
    } catch {
      // No job.json, or the file is gone already.
    }
    await rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {});
  }
  const now = Date.now();
  db.prepare(
    `UPDATE exports SET state = 'failed', errorCode = 'interrupted', finishedAtMs = ?
     WHERE state IN ('queued', 'running')`,
  ).run(now);
  db.prepare(
    "UPDATE exports SET state = 'cancelled', finishedAtMs = ? WHERE state = 'cancelling'",
  ).run(now);
  return removed;
}

/** The next queued export, now running. Queued exports whose page has gone are cancelled first. */
export function claimExport(db: Db): ExportRow | null {
  return db
    .transaction((): ExportRow | null => {
      const now = Date.now();
      db.prepare(
        `UPDATE exports SET state = 'cancelled', finishedAtMs = ?
         WHERE state = 'queued' AND leaseUntilMs < ?`,
      ).run(now, now);
      const row = db
        .prepare("SELECT * FROM exports WHERE state = 'queued' ORDER BY createdAtMs LIMIT 1")
        .get() as ExportRow | undefined;
      if (!row) return null;
      db.prepare("UPDATE exports SET state = 'running', startedAtMs = ? WHERE id = ?").run(
        now,
        row.id,
      );
      return { ...row, state: "running", startedAtMs: now };
    })
    .immediate();
}

/** `encodedFrames`: FFmpeg reported a picture out of the encoder. */
type RunResult = { code: number | null; stderr: string; encodedFrames: boolean };

/**
 * Runs FFmpeg with `-progress pipe:1` and reports `out_time` in milliseconds. `kill` is set while
 * it runs so the caller can stop it.
 */
function runFfmpeg(
  ffmpeg: string,
  args: string[],
  cwd: string,
  onTime: (ms: number) => void,
  timeoutMs?: number,
  control?: { kill?: () => void },
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stderr = "";
    let buffered = "";
    let encodedFrames = false;
    let settled = false;
    const finish = (result: RunResult) => {
      if (settled) return;
      settled = true;
      if (control) control.kill = undefined;
      resolve(result);
    };
    let child;
    try {
      child = spawn(/*turbopackIgnore: true*/ ffmpeg, args, {
        cwd,
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
        killSignal: "SIGKILL",
      });
    } catch {
      finish({ code: null, stderr: "could not start", encodedFrames });
      return;
    }
    // FFmpeg starts no processes of its own, so ending it ends the export.
    if (control) control.kill = () => child.kill("SIGKILL");
    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      buffered += d;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        // Not out_time: the sound moves it on even when the picture encoder failed to open.
        if (/^frame=[1-9]/.test(line)) encodedFrames = true;
        const m = /^out_time_us=(\d+)$/.exec(line);
        if (m) onTime(Number(m[1]) / 1000);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      stderr = (stderr + d).slice(-8000);
    });
    child.on("error", () => finish({ code: null, stderr, encodedFrames }));
    child.on("close", (code) => finish({ code, stderr, encodedFrames }));
  });
}

/** FFmpeg's messages name files. Those paths are replaced before anything is logged (spec 4.1). */
export function withoutPaths(text: string, known: string[]): string {
  let out = text;
  for (const p of known.filter(Boolean).sort((a, b) => b.length - a.length)) {
    for (const form of [p, p.replaceAll("\\", "/")]) out = out.split(form).join("<path>");
  }
  // The rest of a known path (the file name), and anything else that looks like a Windows path,
  // each up to the end of the line or a quote.
  return out
    .replace(/<path>[\\/][^'"\r\n]*/g, "<path>")
    .replace(/[A-Za-z]:[\\/][^'"\r\n]*/g, "<path>")
    .replace(/\\\\[^'"\r\n]*/g, "<path>");
}

/** The tail of FFmpeg's messages, without paths, on one line. */
const logTail = (stderr: string, known: string[]) =>
  withoutPaths(stderr, known)
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-LOG_LINES)
    .join(" | ")
    .slice(0, 1000);

/** The keyframe a copied trim starts at, if it does not start at the beginning. */
async function copyKeyframe(
  deps: ExportDeps,
  project: Project,
  settings: ExportSettings,
  source: ExportSourceRecord,
): Promise<Keyframe | undefined> {
  if (settings.cutMode !== "copy" || !deps.tools) return undefined;
  const first = resultRanges(project, source.edit.durationMs)[0];
  if (!first || first.startMs === 0) return undefined;
  const key = await nearestKeyframe(
    deps.tools.ffprobe,
    source.edit.path,
    source.edit.startSeconds,
    first.startMs,
  ).catch(() => null);
  if (!key) throw new ExportFailed("export_failed");
  return key;
}

/** Creates the final name with `wx`, then moves the finished file over it (spec 18.8). */
async function finalName(folder: string, partPath: string, fileName: string, extension: string) {
  let base = fileName.slice(0, fileName.length - extension.length);
  for (let i = 0; i < 20; i++) {
    const target = path.join(folder, base + extension);
    try {
      await (await open(target, "wx")).close();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      base = await freeName(folder, nextName(base), extension);
      continue;
    }
    try {
      await rename(partPath, target);
    } catch (err) {
      await unlink(target).catch(() => {});
      throw err;
    }
    return base + extension;
  }
  throw new Error("No free name");
}

/** Runs one export to its end: done, failed or cancelled. Never throws. */
export async function runExport(deps: ExportDeps, row: ExportRow): Promise<void> {
  const { db } = deps;
  const started = row.startedAtMs ?? Date.now();
  const workDir = path.join(exportsDir(deps.appDataDir), row.id);
  const control: { kill?: () => void } = {};
  let stopped = false;
  let progress = { percent: 0 };
  let partPath: string | null = null;
  let known: string[] = [row.destinationPath, workDir];

  const writeProgress = db.prepare(
    "UPDATE exports SET percent = ?, remainingMs = ? WHERE id = ? AND state = 'running'",
  );
  const readState = db.prepare("SELECT state, leaseUntilMs FROM exports WHERE id = ?");
  const tick = () => {
    const now = Date.now();
    const p = progress.percent / 100;
    const elapsed = now - started;
    const remaining = elapsed >= REMAINING_AFTER_MS && p > 0 ? (elapsed * (1 - p)) / p : null;
    try {
      writeProgress.run(
        progress.percent,
        remaining === null ? null : Math.round(remaining),
        row.id,
      );
      const state = readState.get(row.id) as { state: string; leaseUntilMs: number } | undefined;
      if (!state || state.state === "cancelling" || state.leaseUntilMs < now) {
        stopped = true;
        control.kill?.();
      }
    } catch {
      // A busy database: try again at the next tick.
    }
  };
  const timer = setInterval(tick, TICK_MS);

  let outcome:
    | { state: "done"; fileName: string }
    | { state: "cancelled" }
    | {
        state: "failed";
        code: ExportFailure;
      };
  let encoderUsed = "";
  try {
    const project = JSON.parse(row.project) as Project;
    const settings = JSON.parse(row.settings) as ExportSettings;
    const source = JSON.parse(row.source) as ExportSourceRecord;
    known = [...known, source.edit.path, source.file.canonicalPath];
    if (!deps.tools) throw new ExportFailed("export_failed");

    // The original must still be the file that was scanned (spec 18.8, 12.1).
    try {
      await (await openOriginal(source.file, deps.isOnlineOnly)).handle.close();
    } catch (err) {
      if (err instanceof FileError) throw new ExportFailed("file_unavailable");
      throw err;
    }
    const folder = await checkDestination(row.destinationPath, null, deps.appDataDir);
    if (!folder || !samePath(folder, row.destinationPath))
      throw new ExportFailed("destination_unavailable");

    const keyframe = await copyKeyframe(deps, project, settings, source);
    partPath = path.join(folder, `.${row.fileName}.${row.id}${PART_SUFFIX}`);
    let plan: ExportPlan;
    try {
      plan = buildExportPlan(project, settings, source.edit, partPath, deps.hardware, keyframe);
    } catch (err) {
      if (err instanceof PlanError) throw new ExportFailed("export_failed");
      throw err;
    }

    await mkdir(workDir, { recursive: true });
    // Written before FFmpeg starts, so a crash leaves a record of what to delete (spec 18.7).
    await writeFile(path.join(workDir, "job.json"), JSON.stringify({ partPath }));
    for (const f of plan.files) await writeFile(path.join(workDir, f.name), f.content);
    db.prepare("UPDATE exports SET partPath = ? WHERE id = ?").run(partPath, row.id);

    let result: RunResult | null = null;
    for (const [i, attempt] of plan.attempts.entries()) {
      encoderUsed = attempt.encoder;
      const runs = attempt.runs.length;
      for (const [n, args] of attempt.runs.entries()) {
        if (stopped) break;
        result = await runFfmpeg(
          deps.tools.ffmpeg,
          args,
          workDir,
          (ms) => {
            const part = Math.min(1, ms / plan.resultMs);
            progress = { percent: Math.min(99.9, ((n + part) / runs) * 100) };
          },
          undefined,
          control,
        );
        if (result.code !== 0) break;
      }
      if (stopped || result?.code === 0) break;
      // A hardware encoder that fails before its first frame: the next attempt is software.
      const last = i === plan.attempts.length - 1;
      if (last || result?.encodedFrames) break;
      deps.log(`export ${row.id}: ${attempt.encoder} failed at start, trying the next encoder`);
      progress = { percent: 0 };
      await unlink(partPath).catch(() => {});
    }

    if (stopped) {
      outcome = { state: "cancelled" };
    } else if (result?.code !== 0) {
      deps.log(`export ${row.id}: FFmpeg failed: ${logTail(result?.stderr ?? "", known)}`);
      const full = /No space left on device|There is not enough space/i.test(result?.stderr ?? "");
      throw new ExportFailed(full ? "not_enough_space" : "export_failed");
    } else {
      const fileName = await finalName(folder, partPath, row.fileName, plan.extension);
      partPath = null;
      outcome = { state: "done", fileName };
    }
  } catch (err) {
    if (stopped) outcome = { state: "cancelled" };
    else if (err instanceof ExportFailed) outcome = { state: "failed", code: err.code };
    else {
      deps.log(
        `export ${row.id}: ${(err as Error).name} ${(err as NodeJS.ErrnoException).code ?? ""}`,
      );
      outcome = { state: "failed", code: "export_failed" };
    }
  } finally {
    clearInterval(timer);
  }

  // The unfinished file and the work folder go in every case but success (spec 18.7).
  if (partPath) await unlink(partPath).catch(() => {});
  await rm(workDir, { recursive: true, force: true }).catch(() => {});

  const now = Date.now();
  if (outcome.state === "done")
    db.prepare(
      `UPDATE exports SET state = 'done', percent = 100, remainingMs = NULL, fileName = ?,
         partPath = NULL, finishedAtMs = ? WHERE id = ?`,
    ).run(outcome.fileName, now, row.id);
  else if (outcome.state === "cancelled")
    db.prepare(
      "UPDATE exports SET state = 'cancelled', partPath = NULL, finishedAtMs = ? WHERE id = ?",
    ).run(now, row.id);
  else
    db.prepare(
      "UPDATE exports SET state = 'failed', errorCode = ?, partPath = NULL, finishedAtMs = ? WHERE id = ?",
    ).run(outcome.code, now, row.id);
  deps.log(
    `export ${row.id}: ${outcome.state}${outcome.state === "failed" ? ` (${outcome.code})` : ""}` +
      `${encoderUsed ? ` with ${encoderUsed}` : ""} in ${now - started} ms`,
  );
}
