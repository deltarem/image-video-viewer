// What an export is saved as (spec 18.4, 18.6). These belong to one export, not to the project.
import { z } from "zod";

export const ExportFormat = z.enum(["mp4-h264", "mp4-h265", "webm-vp9", "original"]);
export type ExportFormat = z.infer<typeof ExportFormat>;

/** "exact": encoded again, cuts on the frame chosen. "copy": copied, the start moves to a keyframe. */
export const CutMode = z.enum(["exact", "copy"]);
export type CutMode = z.infer<typeof CutMode>;

export const FORMAT_LABELS: Record<ExportFormat, string> = {
  "mp4-h264": "MP4, H.264 and AAC",
  "mp4-h265": "MP4, H.265 and AAC",
  "webm-vp9": "WebM, VP9 and Opus",
  original: "Original format without encoding",
};

/**
 * Containers whose parts can be copied in sync, by extension (spikes.md S7). MTS and M2TS need a
 * different start point from the others.
 */
export const COPY_EXTENSIONS = [".mp4", ".mov", ".m4v", ".3gp", ".mkv", ".webm", ".mts", ".m2ts"];

export const isCopyable = (fileName: string) =>
  COPY_EXTENSIONS.some((ext) => fileName.toLowerCase().endsWith(ext));

/** The extension of an encoded export, or the original's own when copying. */
export function exportExtension(format: ExportFormat, originalName: string): string {
  if (format === "webm-vp9") return ".webm";
  if (format === "original") {
    const dot = originalName.lastIndexOf(".");
    return dot > 0 ? originalName.slice(dot).toLowerCase() : "";
  }
  return ".mp4";
}
