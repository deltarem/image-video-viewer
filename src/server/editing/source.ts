// The facts about an original that editing needs, from its probe (spec 18.5, 18.6).
import type { VideoProbe } from "../playback/probe";

export type EditSource = {
  /** Absolute path. Only ever given to FFmpeg, never sent to a page or a log. */
  path: string;
  fileName: string;
  sizeBytes: number;
  container: string;
  durationMs: number;
  /** As shown: rotation and pixel shape applied. */
  width: number;
  height: number;
  frameRate: number | null;
  /** Bits per second of the whole file. */
  bitRate: number;
  videoBitRate: number | null;
  audioBitRate: number | null;
  hasAudio: boolean;
  interlaced: boolean;
  startSeconds: number;
};

/** Null for files that cannot be edited: no picture, no length, or copy-protected (spec 18.1). */
export function editSource(
  probe: VideoProbe,
  file: { path: string; fileName: string; sizeBytes: number },
): EditSource | null {
  const { durationMs, displayWidth, displayHeight } = probe;
  if (probe.protected || !probe.videoCodec || !durationMs || !displayWidth || !displayHeight)
    return null;
  return {
    ...file,
    container: probe.container,
    durationMs,
    width: displayWidth,
    height: displayHeight,
    frameRate: probe.frameRate,
    bitRate: probe.bitRate ?? (file.sizeBytes * 8) / (durationMs / 1000),
    videoBitRate: probe.videoBitRate,
    audioBitRate: probe.audioBitRate,
    hasAudio: probe.audioCodec !== null,
    interlaced: probe.interlaced,
    startSeconds: probe.startSeconds,
  };
}
