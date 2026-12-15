// Requests and responses of the export routes (spec 18.9).
import { z } from "zod";
import { MediaId } from "../schemas";
import { CutMode, ExportFormat } from "./formats";
import { Project } from "./project";

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_-]{16}$`));
export const ExportId = idOf("x");
export const DestinationId = idOf("d");

/** A file name without its extension, as typed. Checked further on the server (spec 18.8). */
const Name = z.string().min(1).max(200);

export const EstimateBody = z
  .object({ project: Project, format: ExportFormat, cutMode: CutMode })
  .strict();

/** Without `destinationId`, the export goes into the original's folder. */
export const ExportBody = z
  .object({
    project: Project,
    format: ExportFormat,
    cutMode: CutMode,
    destinationId: DestinationId.optional(),
    name: Name,
  })
  .strict();

/** The picker starts in `startAt`, or else in the original's folder. */
export const DestinationBody = z
  .object({ mediaId: MediaId, startAt: DestinationId.optional() })
  .strict();

/**
 * Without `name`: the folder and the first free default name ("clip (edited)"). With it: that
 * name, checked. Without `destinationId`: the original's folder.
 */
export const CheckBody = z
  .object({
    mediaId: MediaId,
    format: ExportFormat,
    destinationId: DestinationId.optional(),
    name: Name.optional(),
  })
  .strict();

/** `near` in whole milliseconds from the start of the video. */
export const KeyframeQuery = z
  .object({
    near: z
      .string()
      .regex(/^\d{1,10}$/)
      .transform(Number),
  })
  .strict();

export type Figures = {
  bytes: number;
  width: number;
  height: number;
  videoBitrate: number | null;
  audioBitrate: number | null;
  durationMs: number;
};

export type EstimateWarning = "already_small" | "quality_low" | "too_small" | "long_export";

export type EstimateResponse = {
  original: Figures;
  result: Figures;
  /** Smaller than the original by this much, in percent. */
  compressionPercent: number;
  warnings: EstimateWarning[];
  /** With a target size: the smallest that is not refused. */
  smallestUsefulBytes: number | null;
  /** Rough time the export takes on the reference PC. */
  seconds: number;
};

/** Where an export goes: a path inside the root ("Trips/Beach"), or a folder and drive. */
export type DestinationResponse = { destinationId: string; label: string; insideRoot: boolean };

export type CheckResponse = { fileName: string; label: string; insideRoot: boolean };

export type ExportCreated = { exportId: string; fileName: string };

export type ExportState = "queued" | "running" | "cancelling" | "done" | "failed" | "cancelled";

/** Why an export failed (spec 18.7). */
export type ExportFailure =
  | "file_unavailable"
  | "destination_unavailable"
  | "not_enough_space"
  | "export_failed"
  | "interrupted";

export type ExportStatus = {
  state: ExportState;
  percent: number;
  elapsedMs: number;
  /** Null until it can be worked out (after 3 seconds). */
  remainingMs: number | null;
  /** The final name, which can differ from the one asked for if that was taken meanwhile. */
  fileName: string;
  label: string;
  insideRoot: boolean;
  errorCode: ExportFailure | null;
};

export type KeyframeResponse = { ms: number };
