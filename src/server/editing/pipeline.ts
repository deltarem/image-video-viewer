// Project and export settings to FFmpeg arguments (spec 18.6). Pure: the worker writes the files
// and runs the passes.
import {
  exportExtension,
  isCopyable,
  type CutMode,
  type ExportFormat,
} from "@/shared/editing/formats";
import { canCopy, type Project } from "@/shared/editing/project";
import { totalMs, type TimeRange } from "@/shared/editing/ranges";
import {
  videoArgs,
  videoEncoders,
  type EncodedFormat,
  type HardwareEncoder,
  type VideoEncoder,
} from "./encoders";
import { stagePlan, type StagePlan } from "./operations";
import type { EditSource } from "./source";

export type ExportSettings = { format: ExportFormat; cutMode: CutMode };

/** A keyframe in the file's own clock, in seconds. */
export type Keyframe = { pts: number; dts: number };

export type ExportPlan = {
  /**
   * Ways to make the file, each a list of FFmpeg runs (two for a target size). If the first way
   * fails at once, the next is tried: graphics hardware, then software.
   */
  attempts: { encoder: VideoEncoder | "copy"; runs: string[][] }[];
  /** Files to write into the export's folder before the first run. */
  files: { name: string; content: string }[];
  resultMs: number;
  extension: string;
  stages: StagePlan;
};

export class PlanError extends Error {
  constructor(
    readonly code: "edit_invalid" | "target_too_small",
    message: string,
  ) {
    super(message);
  }
}

const COPY_MUXERS: Record<string, string[]> = {
  ".mp4": ["-f", "mp4", "-movflags", "+faststart"],
  ".m4v": ["-f", "mp4", "-movflags", "+faststart"],
  ".mov": ["-f", "mov"],
  ".3gp": ["-f", "3gp"],
  ".mkv": ["-f", "matroska"],
  ".webm": ["-f", "webm"],
  // AVCHD writes 192-byte packets.
  ".mts": ["-f", "mpegts", "-mpegts_m2ts_mode", "1"],
  ".m2ts": ["-f", "mpegts", "-mpegts_m2ts_mode", "1"],
};

/** Formats that the concat demuxer cuts by decoding time (spikes.md S7). */
const CUT_BY_DECODING_TIME = [".mts", ".m2ts"];

// prettier-ignore
const HEAD = ["-nostdin", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"];

const seconds = (ms: number) => (ms / 1000).toFixed(3);

/** Quoted for an ffconcat list. */
const concatPath = (p: string) => `'${p.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;

export function buildExportPlan(
  project: Project,
  settings: ExportSettings,
  source: EditSource,
  output: string,
  hardware: readonly HardwareEncoder[],
  keyframe?: Keyframe,
): ExportPlan {
  const copy = settings.cutMode === "copy";
  if (copy !== (settings.format === "original"))
    throw new PlanError("edit_invalid", "Copying and the original format go together");
  const stages = stagePlan(project, source);
  const resultMs = totalMs(stages.keep);
  const extension = exportExtension(settings.format, source.fileName);
  if (stages.size?.tooSmall) throw new PlanError("target_too_small", "Target size too small");

  if (copy) {
    if (!canCopy(project, source.durationMs) || !isCopyable(source.fileName))
      throw new PlanError("edit_invalid", "This edit cannot be copied");
    const { files, runs } = copyPlan(stages.keep[0]!, source, output, extension, keyframe);
    return { attempts: [{ encoder: "copy", runs }], files, resultMs, extension, stages };
  }

  const format = settings.format as EncodedFormat;
  const size = stages.size;
  const attempts = videoEncoders(format, size !== null, hardware).map((encoder) => ({
    encoder,
    runs: size
      ? [
          encodeArgs(stages, source, format, encoder, null, { n: 1, videoBps: size.videoBps }),
          encodeArgs(stages, source, format, encoder, output, { n: 2, videoBps: size.videoBps }),
        ]
      : [encodeArgs(stages, source, format, encoder, output)],
  }));
  return { attempts, files: [], resultMs, extension, stages };
}

/** One kept part, copied: an ffconcat list with `inpoint` and `outpoint` (spikes.md S7). */
function copyPlan(
  part: TimeRange,
  source: EditSource,
  output: string,
  extension: string,
  keyframe?: Keyframe,
) {
  const lines = ["ffconcat version 1.0", `file ${concatPath(source.path)}`];
  if (part.startMs > 0) {
    if (!keyframe) throw new PlanError("edit_invalid", "A copied part needs its keyframe");
    // The concat demuxer drops a TS keyframe whose decoding time is before `inpoint`.
    const inpoint = CUT_BY_DECODING_TIME.includes(extension) ? keyframe.dts - 0.001 : keyframe.pts;
    lines.push(`inpoint ${inpoint.toFixed(6)}`);
  }
  if (part.endMs < source.durationMs)
    lines.push(`outpoint ${(source.startSeconds + part.endMs / 1000).toFixed(6)}`);
  // prettier-ignore
  const run = [...HEAD,
    "-protocol_whitelist", "file", "-f", "concat", "-safe", "0", "-i", "parts.ffconcat",
    // The original again, only for its recording date and other details.
    "-protocol_whitelist", "file", "-i", source.path,
    "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "1", "-map_chapters", "-1",
    "-c", "copy", ...COPY_MUXERS[extension]!, output];
  return { files: [{ name: "parts.ffconcat", content: lines.join("\n") + "\n" }], runs: [run] };
}

/** The filter graph: kept parts joined (stage 1), then the picture filters (stage 2). */
function filterGraph(stages: StagePlan, source: EditSource, withSound: boolean): string {
  const whole =
    stages.keep.length === 1 &&
    stages.keep[0]!.startMs === 0 &&
    stages.keep[0]!.endMs === source.durationMs;
  const graph: string[] = [];
  let video = "[0:v:0]";
  let sound = "[0:a:0]";
  if (!whole) {
    stages.keep.forEach((r, i) => {
      const end = r.endMs < source.durationMs ? `:end=${seconds(r.endMs)}` : "";
      const span = `start=${seconds(r.startMs)}${end}`;
      graph.push(`[0:v:0]trim=${span},setpts=PTS-STARTPTS[v${i}]`);
      if (withSound) graph.push(`[0:a:0]atrim=${span},asetpts=PTS-STARTPTS[a${i}]`);
    });
    const inputs = stages.keep.map((_, i) => `[v${i}]${withSound ? `[a${i}]` : ""}`).join("");
    const n = stages.keep.length;
    graph.push(`${inputs}concat=n=${n}:v=1:a=${withSound ? 1 : 0}[vt]${withSound ? "[at]" : ""}`);
    video = "[vt]";
    sound = "[at]";
  }
  const picture = [
    ...(source.interlaced ? ["bwdif=mode=send_frame"] : []),
    ...(stages.lines !== null ? [scaleFilter(stages.lines)] : []),
    "format=yuv420p",
  ];
  graph.push(`${video}${picture.join(",")}[v]`);
  if (withSound) graph.push(`${sound}anull[a]`);
  return graph.join(";");
}

/**
 * Shorter side to `lines`, square pixels, even numbers. FFmpeg has already turned the picture, so
 * this works on the size as shown.
 */
const scaleFilter = (lines: number) => {
  const f = `min(1,${lines}/min(iw*sar,ih))`;
  return `scale=w='2*trunc(iw*sar*${f}/2)':h='2*trunc(ih*${f}/2)',setsar=1`;
};

function soundArgs(format: EncodedFormat, stages: StagePlan): string[] {
  const bps = stages.size ? stages.size.audioBps : format === "webm-vp9" ? 160_000 : 192_000;
  const codec = format === "webm-vp9" ? "libopus" : "aac";
  return ["-c:a", codec, "-b:a", `${Math.round(bps / 1000)}k`, "-ac", "2"];
}

function encodeArgs(
  stages: StagePlan,
  source: EditSource,
  format: EncodedFormat,
  encoder: VideoEncoder,
  output: string | null,
  pass?: { n: 1 | 2; videoBps: number },
): string[] {
  const withSound = source.hasAudio && output !== null;
  const muxer = format === "webm-vp9" ? ["-f", "webm"] : ["-f", "mp4", "-movflags", "+faststart"];
  // prettier-ignore
  return [...HEAD, "-protocol_whitelist", "file", "-i", source.path,
    "-filter_complex", filterGraph(stages, source, withSound),
    "-map", "[v]", ...(withSound ? ["-map", "[a]"] : []),
    ...videoArgs(encoder, pass),
    ...(withSound ? soundArgs(format, stages) : ["-an"]),
    // Pass 1 only writes its log.
    ...(output === null ? ["-f", "null", "-"]
      : ["-map_metadata", "0", "-map_chapters", "-1", ...muxer, output]),
  ];
}
