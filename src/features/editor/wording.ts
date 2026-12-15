// What the editor says (brand 10).
import type { EstimateResponse, EstimateWarning, ExportFailure } from "@/shared/editing/api";
import { formatBytes, formatDuration } from "../browser/text";
import type { SectionProblem } from "./editState";
import { formatEditTime } from "./timeText";

export const NEEDS_TOOLS = "Editing needs FFmpeg";

export const SAVE_HINT =
  "Choose Save as… to save the result as a new video. The original stays as it is.";

export const COPY_ONLY_TRIMS =
  "Only for removing the start or the end. Removing a part in the middle needs Exact.";
export const COPY_NOT_WITH_TARGET = "Not possible with a target size.";
export const COPY_NOT_THIS_TYPE = "Not possible for this type of file.";

export const TARGET_HELP = "1 MB is 1,000,000 bytes. Leave empty for no target.";
export const TARGET_INVALID = "Enter a size in MB, for example 25.";

export function sectionProblemText(problem: SectionProblem | "format", durationMs: number) {
  switch (problem) {
    case "format":
      return "Enter a time like 1:05.5.";
    case "outside":
      return `Enter a time between 0:00.0 and ${formatEditTime(durationMs)}.`;
    case "order":
      return "The end must be after the start.";
    case "nothing_left":
      return "At least one second of the video must remain.";
    case "too_many":
      return "At most 100 sections can be removed.";
  }
}

/** "Original 3:45 · Result 2:10" */
export const lengthSummary = (originalMs: number, resultMs: number) =>
  `Original ${formatDuration(originalMs)} · Result ${formatDuration(resultMs)}`;

/** "About 3 minutes", from the rough estimate of spec 18.6. */
export function exportTime(seconds: number): string {
  if (seconds < 60) return "Less than a minute";
  if (seconds < 3600) {
    const minutes = Math.round(seconds / 60);
    return `About ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.round(seconds / 3600);
  return `About ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export function warningText(warning: EstimateWarning, estimate: EstimateResponse): string {
  switch (warning) {
    case "already_small":
      return "This is already smaller than the target. Compressing would only lose quality.";
    case "quality_low":
      return "The video will look noticeably worse at this size.";
    case "too_small": {
      const smallest = estimate.smallestUsefulBytes;
      return `This size is too small for a video of this length.${
        smallest ? ` The smallest useful size is about ${formatBytes(smallest)}.` : ""
      }`;
    }
    case "long_export":
      return `Saving will take ${exportTime(estimate.seconds).toLowerCase()}. A smaller picture (Compress) or another format may be faster.`;
  }
}

export const FAILURE_TEXT: Record<ExportFailure, string> = {
  file_unavailable: "The original has changed or is no longer there.",
  destination_unavailable: "The video can't be saved in this folder. Choose a folder on this PC.",
  not_enough_space: "There isn't enough free space on this drive.",
  export_failed: "The video couldn't be made. Try another format.",
  interrupted: "The app stopped while saving. Try again.",
};

/** "Elapsed 0:42 · About 1:10 left" */
export const progressText = (elapsedMs: number, remainingMs: number | null) =>
  `Elapsed ${formatDuration(elapsedMs)}${
    remainingMs === null ? "" : ` · About ${formatDuration(remainingMs)} left`
  }`;

/** "8.2 Mbps", "128 kbps" or a dash. */
export function formatBitrate(bitsPerSecond: number | null): string {
  // Not known, or there is no sound.
  if (bitsPerSecond === null) return "—";
  if (bitsPerSecond >= 1e6)
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bitsPerSecond / 1e6)} Mbps`;
  return `${Math.round(bitsPerSecond / 1000)} kbps`;
}
