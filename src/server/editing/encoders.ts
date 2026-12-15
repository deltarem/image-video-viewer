// Encoder settings for exports (spec 18.6), with their speed on the reference PC (spikes.md S8).
import type { ExportFormat } from "@/shared/editing/formats";

/** Only Quick Sync has measured settings; other graphics encoders are not used (spec 18.6). */
export const HARDWARE_ENCODERS = ["h264_qsv", "hevc_qsv"] as const;
export type HardwareEncoder = (typeof HARDWARE_ENCODERS)[number];

export type VideoEncoder = "libx264" | "libx265" | "libvpx-vp9" | HardwareEncoder;
export type EncodedFormat = Exclude<ExportFormat, "original">;

const SOFTWARE: Record<EncodedFormat, VideoEncoder> = {
  "mp4-h264": "libx264",
  "mp4-h265": "libx265",
  "webm-vp9": "libvpx-vp9",
};

const HARDWARE: Partial<Record<EncodedFormat, HardwareEncoder>> = {
  "mp4-h264": "h264_qsv",
  "mp4-h265": "hevc_qsv",
};

/**
 * The encoders to try, in order. Graphics hardware first when it is there, except for a target size:
 * it has no second pass and misses the size by more.
 */
export function videoEncoders(
  format: EncodedFormat,
  twoPass: boolean,
  hardware: readonly HardwareEncoder[],
): VideoEncoder[] {
  const fast = HARDWARE[format];
  return !twoPass && fast && hardware.includes(fast)
    ? [fast, SOFTWARE[format]]
    : [SOFTWARE[format]];
}

/**
 * Video arguments for one encoder. `pass` is 1 or 2 for a target size, with `videoBps`; FFmpeg runs
 * in the export's own folder, so the pass log has a plain name.
 */
export function videoArgs(encoder: VideoEncoder, pass?: { n: 1 | 2; videoBps: number }): string[] {
  const kbps = pass ? `${Math.round(pass.videoBps / 1000)}k` : "";
  const passArgs = pass ? ["-b:v", kbps, "-pass", String(pass.n), "-passlogfile", "pass"] : [];
  switch (encoder) {
    case "libx264":
      return ["-c:v", "libx264", "-preset", "medium", ...(pass ? passArgs : ["-crf", "18"])];
    case "libx265":
      // libx265 takes its passes through its own options.
      // prettier-ignore
      return ["-c:v", "libx265", "-preset", "medium", "-tag:v", "hvc1",
        ...(pass ? ["-b:v", kbps, "-x265-params", `pass=${pass.n}:stats=x265.log:log-level=error`]
          : ["-crf", "18", "-x265-params", "log-level=error"])];
    case "libvpx-vp9":
      // prettier-ignore
      return ["-c:v", "libvpx-vp9", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1",
        ...(pass ? passArgs : ["-crf", "28", "-b:v", "0"])];
    case "h264_qsv":
      return ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "21"];
    case "hevc_qsv":
      return ["-c:v", "hevc_qsv", "-preset", "medium", "-global_quality", "20", "-tag:v", "hvc1"];
  }
}

/**
 * Million output pixels per second on the reference PC, on grainy generated video, which is close to
 * the worst case (spikes.md S8). Only for the time shown before an export; two-pass figures cover
 * both passes.
 */
const MEGAPIXELS_PER_SECOND: Record<VideoEncoder, { single: number; twoPass: number }> = {
  libx264: { single: 15, twoPass: 30 },
  libx265: { single: 11, twoPass: 13 },
  // Two-pass VP9 was not measured: taken as slower than one pass.
  "libvpx-vp9": { single: 11, twoPass: 8 },
  h264_qsv: { single: 100, twoPass: 100 },
  hevc_qsv: { single: 100, twoPass: 100 },
};

export function encodeSeconds(encoder: VideoEncoder, twoPass: boolean, pixels: number): number {
  const speed = MEGAPIXELS_PER_SECOND[encoder];
  return pixels / 1e6 / (twoPass ? speed.twoPass : speed.single);
}
