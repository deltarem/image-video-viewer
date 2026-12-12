// Locates FFmpeg and FFprobe for fixture generators and tests.
// Order: FFMPEG_PATH / FFPROBE_PATH, then PATH, then the ffmpeg-static / ffprobe-static dev packages.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

const require = createRequire(path.resolve("package.json"));
const execFileAsync = promisify(execFile);

function onPath(exe: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function fromPackage(load: () => string | null): string | null {
  try {
    const p = load();
    return p && existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

export function findFfmpeg(): string | null {
  const env = process.env.FFMPEG_PATH;
  if (env && existsSync(env)) return env;
  return onPath("ffmpeg.exe") ?? fromPackage(() => require("ffmpeg-static") as string | null);
}

export function findFfprobe(): string | null {
  const env = process.env.FFPROBE_PATH;
  if (env && existsSync(env)) return env;
  return (
    onPath("ffprobe.exe") ?? fromPackage(() => (require("ffprobe-static") as { path: string }).path)
  );
}

export function requireFfmpeg(): string {
  const p = findFfmpeg();
  if (!p) {
    throw new Error(
      "FFmpeg not found. Set FFMPEG_PATH, add ffmpeg.exe to PATH, or allow the ffmpeg-static install script.",
    );
  }
  return p;
}

/** Runs FFmpeg with an argument array (no shell). */
export async function ffmpeg(args: string[]): Promise<void> {
  await execFileAsync(requireFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
}

/** Names of video encoders this FFmpeg build provides. */
export async function ffmpegEncoders(): Promise<Set<string>> {
  const { stdout } = await execFileAsync(requireFfmpeg(), ["-hide_banner", "-encoders"], {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  const names = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*V\S*\s+(\S+)/.exec(line);
    if (m?.[1]) names.add(m[1]);
  }
  return names;
}
