// What the export routes have in common: the editable original, the edit check, and the folder
// with its label (spec 18.8, 18.9).
import path from "node:path";
import { getRoot } from "../catalogue/roots";
import { getServiceValue, type Db } from "../db/open";
import { originalPath, type CatalogueFile } from "../files/openOriginal";
import type { ApiContext } from "../http/guard";
import { openRequested } from "../http/original";
import { ApiError } from "../http/respond";
import { serverVideoTools, videoProbe } from "../playback/info";
import type { SessionRow } from "../session";
import { isCopyable } from "@/shared/editing/formats";
import { canCopy, validateProject, type Project } from "@/shared/editing/project";
import { checkDestination, folderLabel } from "./destination";
import { HARDWARE_ENCODERS, type HardwareEncoder } from "./encoders";
import { findDestination } from "./exports";
import { stagePlan } from "./operations";
import type { ExportSettings } from "./pipeline";
import { editSource, type EditSource } from "./source";

export type EditableOriginal = { mediaId: string; file: CatalogueFile; edit: EditSource };

/** The original behind a media id, if it can be edited. Throws the API's errors. */
export async function editableOriginal(
  api: Pick<ApiContext, "db" | "session">,
  mediaId: string,
): Promise<EditableOriginal> {
  if (!serverVideoTools()) throw new ApiError("video_tools_unavailable");
  const original = await openRequested(api, mediaId);
  let probe;
  try {
    probe = await videoProbe(api.db, original);
  } finally {
    await original.opened.handle.close();
  }
  const { item } = original;
  const edit = probe
    ? editSource(probe, {
        path: original.opened.path,
        fileName: item.name,
        sizeBytes: item.sizeBytes,
      })
    : null;
  if (!edit) throw new ApiError("not_editable");
  const file: CatalogueFile = {
    canonicalPath: item.canonicalPath,
    relativeFolder: item.relativeFolder,
    name: item.name,
    sizeBytes: item.sizeBytes,
    mtimeMs: item.mtimeMs,
    fileDev: item.fileDev,
    fileIno: item.fileIno,
  };
  return { mediaId: item.id, file, edit };
}

/** 422 `edit_invalid` for a project that does not fit the video or the settings (spec 18.9). */
export function checkEdit(project: Project, settings: ExportSettings, edit: EditSource): void {
  if (validateProject(project, { durationMs: edit.durationMs }).length)
    throw new ApiError("edit_invalid");
  const copy = settings.cutMode === "copy";
  if (copy !== (settings.format === "original")) throw new ApiError("edit_invalid");
  if (copy && (!canCopy(project, edit.durationMs) || !isCopyable(edit.fileName)))
    throw new ApiError("edit_invalid");
}

/** 422 `target_too_small` when the target size cannot hold a watchable picture (spec 18.5). */
export function checkTargetSize(project: Project, edit: EditSource): void {
  if (stagePlan(project, edit).size?.tooSmall) throw new ApiError("target_too_small");
}

/** The Quick Sync encoders the worker found working at its start. */
export function hardwareFound(db: Db): HardwareEncoder[] {
  const found = (getServiceValue(db, "hardwareEncoders") ?? "").split(",");
  return HARDWARE_ENCODERS.filter((e) => found.includes(e));
}

export type ExportFolder = { path: string; label: string; insideRoot: boolean };

export function labelFor(db: Db, session: SessionRow, folder: string) {
  const root = session.activeRootId ? getRoot(db, session.activeRootId) : null;
  return folderLabel(folder, root);
}

/**
 * The chosen folder, or the original's own. Checked again each time: a drive can be removed after
 * it was chosen (spec 18.8). Throws 422 `destination_unavailable`.
 */
export async function exportFolder(
  { db, session }: Pick<ApiContext, "db" | "session">,
  file: CatalogueFile,
  destinationId: string | undefined,
  appDataDir: string,
): Promise<ExportFolder> {
  let candidate: string;
  if (destinationId) {
    const row = findDestination(db, session.id, destinationId);
    if (!row) throw new ApiError("not_found");
    candidate = row.path;
  } else {
    candidate = path.dirname(originalPath(file));
  }
  const folder = await checkDestination(candidate, null, appDataDir);
  if (!folder) throw new ApiError("destination_unavailable");
  return { path: folder, ...labelFor(db, session, folder) };
}

/** "clip.mov" becomes "clip (edited)". */
export const defaultName = (originalName: string) =>
  `${path.win32.parse(originalName).name} (edited)`;
