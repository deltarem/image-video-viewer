// Runtime configuration. Read on each call so tests can change the environment.
import os from "node:os";
import path from "node:path";

export function port(): number {
  return Number(process.env.MEDIA_VIEWER_PORT ?? 3210);
}

/** %LOCALAPPDATA%\LocalMediaViewer (spec 4.1). MEDIA_VIEWER_DATA_DIR overrides it for tests. */
export function appDataDir(): string {
  const override = process.env.MEDIA_VIEWER_DATA_DIR;
  if (override) return path.resolve(override);
  return path.join(
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
    "LocalMediaViewer",
  );
}

export function cataloguePath(): string {
  return path.join(appDataDir(), "catalogue.db");
}

export function allowedHosts(): string[] {
  const p = port();
  return [`127.0.0.1:${p}`, `localhost:${p}`];
}

export const SESSION_COOKIE = "lmv_session";
export const WORKER_STALE_MS = 10_000;
export const PICKER_TIMEOUT_MS = 10 * 60_000;
