// Locates FFmpeg and FFprobe, for the worker and the server (spec 1.3): FFMPEG_PATH / FFPROBE_PATH, then PATH.
import { existsSync } from "node:fs";
import path from "node:path";

function findExecutable(envVar: string, exe: string): string | null {
  const explicit = process.env[envVar];
  if (explicit && existsSync(explicit)) return explicit;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function findFfmpeg(): string | null {
  return findExecutable("FFMPEG_PATH", "ffmpeg.exe");
}

export function findFfprobe(): string | null {
  return findExecutable("FFPROBE_PATH", "ffprobe.exe");
}

export type VideoTools = { ffmpeg: string; ffprobe: string };

/** Null when either is missing. */
export function findVideoTools(): VideoTools | null {
  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  return ffmpeg && ffprobe ? { ffmpeg, ffprobe } : null;
}
