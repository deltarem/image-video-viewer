// The keyframe where a copied trim starts (spec 18.4, 18.9).
import { runTool } from "../playback/probe";
import type { Keyframe } from "./pipeline";

/** Seconds read on each side of the time. Longer gaps between keyframes are rare. */
const AROUND_S = 10;
const TIMEOUT_MS = 15_000;

/**
 * The keyframe nearest to `nearMs` (from the start of the video), in the file's own clock. Only
 * about 20 seconds of the file are read, so long files stay fast. Null if there is none there.
 */
export async function nearestKeyframe(
  ffprobe: string,
  file: string,
  startSeconds: number,
  nearMs: number,
  signal?: AbortSignal,
): Promise<Keyframe | null> {
  const at = startSeconds + nearMs / 1000;
  const from = Math.max(0, at - AROUND_S);
  // prettier-ignore
  const out = await runTool(ffprobe, ["-v", "error", "-protocol_whitelist", "file",
    "-select_streams", "v:0", "-read_intervals", `${from.toFixed(3)}%${(at + AROUND_S).toFixed(3)}`,
    "-show_entries", "packet=pts_time,dts_time,flags", "-of", "csv=p=0", file], TIMEOUT_MS, signal);
  let best: Keyframe | null = null;
  for (const line of out.toString("utf8").split(/\r?\n/)) {
    const [pts, dts, flags] = line.split(",");
    if (!flags?.startsWith("K")) continue;
    const key = { pts: Number(pts), dts: Number(dts) };
    if (!Number.isFinite(key.pts)) continue;
    if (!Number.isFinite(key.dts)) key.dts = key.pts;
    if (!best || Math.abs(key.pts - at) < Math.abs(best.pts - at)) best = key;
  }
  return best;
}

/** Milliseconds from the start of the video, as the timeline shows it. */
export const keyframeMs = (key: Keyframe, startSeconds: number) =>
  Math.max(0, Math.round((key.pts - startSeconds) * 1000));
