// Figures for the Compress panel and the export dialog (spec 18.5, 18.9). The export uses the same
// plan, so both always agree.
import type { EstimateResponse, EstimateWarning, Figures } from "@/shared/editing/api";
import type { Project } from "@/shared/editing/project";
import { totalMs } from "@/shared/editing/ranges";
import { encodeSeconds, videoEncoders, type EncodedFormat, type HardwareEncoder } from "./encoders";
import { expectedBytes, stagePlan } from "./operations";
import type { ExportSettings } from "./pipeline";
import type { EditSource } from "./source";
import { scaledSize } from "./targetSize";

/** Above this the dialog suggests a smaller picture or Quick Sync (plan.md 11.2, decision D). */
export const LONG_EXPORT_SECONDS = 3600;
/** Copying is limited by the drive. */
const COPY_BYTES_PER_SECOND = 100e6;

export function estimateExport(
  project: Project,
  settings: ExportSettings,
  source: EditSource,
  hardware: readonly HardwareEncoder[],
): EstimateResponse {
  const stages = stagePlan(project, source);
  const durationMs = totalMs(stages.keep);
  const original: Figures = {
    bytes: source.sizeBytes,
    width: source.width,
    height: source.height,
    videoBitrate: source.videoBitRate,
    audioBitrate: source.audioBitRate,
    durationMs: source.durationMs,
  };
  const size = stages.size;
  const picture = scaledSize(source, stages.lines);
  const result: Figures = size
    ? {
        bytes: Math.round(((size.videoBps + size.audioBps) * durationMs) / 8000),
        ...picture,
        videoBitrate: Math.round(size.videoBps),
        audioBitrate: size.audioBps || null,
        durationMs,
      }
    : { ...original, bytes: Math.round(expectedBytes(source, durationMs)), durationMs };

  let seconds: number;
  if (settings.cutMode === "copy") seconds = result.bytes / COPY_BYTES_PER_SECOND;
  else {
    const encoder = videoEncoders(settings.format as EncodedFormat, size !== null, hardware)[0]!;
    const pixels = picture.width * picture.height * (source.frameRate ?? 30) * (durationMs / 1000);
    seconds = encodeSeconds(encoder, size !== null, pixels);
  }

  const warnings: EstimateWarning[] = [];
  if (stages.targetIgnored) warnings.push("already_small");
  if (size?.tooSmall) warnings.push("too_small");
  else if (size?.qualityLow) warnings.push("quality_low");
  if (seconds > LONG_EXPORT_SECONDS) warnings.push("long_export");

  return {
    original,
    result,
    compressionPercent: Math.max(0, Math.round((1 - result.bytes / original.bytes) * 100)),
    warnings,
    smallestUsefulBytes: size?.smallestUsefulBytes ?? null,
    seconds: Math.round(seconds),
  };
}
