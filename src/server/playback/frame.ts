// One small picture from a video, for the seek bar of the viewer (spec 12.4).
import { runTool } from "./probe";

const SIZE = 320;
const TIMEOUT_MS = 10_000;
/** Streams without an index begin at the next keyframe, and after the last one there is none. */
const STEP_BACK_S = 12;
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

// prettier-ignore
const frameArgs = (file: string, start: number, output: string[]) => [
  "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
  // The keyframe before this time, without decoding up to the exact picture.
  "-noaccurate_seek", "-skip_frame", "nokey", "-ss", String(start), "-i", file,
  // "V" leaves out cover pictures. "passthrough" keeps a picture from before the start.
  "-map", "0:V:0", ...output, "-fps_mode", "passthrough",
  "-vf", `scale=iw*sar:ih,setsar=1,scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease:out_range=pc,format=yuvj420p`,
  "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "-",
];

/** A JPEG from near that time, or null when there is none. */
export async function videoFrame(
  ffmpeg: string,
  file: string,
  seconds: number,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const run = (start: number, output: string[]) =>
    runTool(ffmpeg, frameArgs(file, start, output), TIMEOUT_MS, signal).catch(() => null);

  const frame = await run(seconds, ["-frames:v", "1"]);
  if (frame?.length) return frame;
  if (seconds === 0 || signal.aborted) return null;
  // All keyframes of the seconds before, one JPEG after the other. The last one is the nearest.
  const start = Math.max(0, seconds - STEP_BACK_S);
  const frames = await run(start, ["-t", String(seconds - start)]);
  return frames?.length ? frames.subarray(frames.lastIndexOf(JPEG_START)) : null;
}
