// The exports table: the queue of video exports and their progress (spec 4.2, 18.6, 18.7).
// Used by the routes and the worker.
import type { Db } from "../db/open";
import type { CatalogueFile } from "../files/openOriginal";
import { newId } from "../ids";
import type { ExportFailure, ExportState, ExportStatus } from "@/shared/editing/api";
import type { EditSource } from "./source";

/** A page that stops asking for this long has gone away, and its export is stopped (spec 18.6). */
export const EXPORT_LEASE_MS = 30_000;

/** What the worker needs to find and check the original again. Holds paths: server only. */
export type ExportSourceRecord = { file: CatalogueFile; edit: EditSource };

export type ExportRow = {
  id: string;
  sessionId: string;
  mediaId: string;
  state: ExportState;
  /** JSON: Project. */
  project: string;
  /** JSON: ExportSettings. */
  settings: string;
  /** JSON: ExportSourceRecord. */
  source: string;
  destinationPath: string;
  label: string;
  insideRoot: number;
  /** With the extension. Becomes the final name once the export is done. */
  fileName: string;
  partPath: string | null;
  percent: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  remainingMs: number | null;
  leaseUntilMs: number;
  errorCode: ExportFailure | null;
  createdAtMs: number;
};

export type NewExport = Pick<
  ExportRow,
  | "sessionId"
  | "mediaId"
  | "project"
  | "settings"
  | "source"
  | "destinationPath"
  | "label"
  | "insideRoot"
  | "fileName"
>;

const ACTIVE = "('queued', 'running', 'cancelling')";

/** Adds a queued export, or returns null while another one is queued or running (one at a time). */
export function addExport(db: Db, values: NewExport): string | null {
  return db
    .transaction((): string | null => {
      if (db.prepare(`SELECT 1 FROM exports WHERE state IN ${ACTIVE}`).get()) return null;
      const id = newId("x");
      const now = Date.now();
      db.prepare(
        `INSERT INTO exports (id, sessionId, mediaId, state, project, settings, source,
           destinationPath, label, insideRoot, fileName, leaseUntilMs, createdAtMs)
         VALUES (@id, @sessionId, @mediaId, 'queued', @project, @settings, @source,
           @destinationPath, @label, @insideRoot, @fileName, @leaseUntilMs, @createdAtMs)`,
      ).run({ ...values, id, leaseUntilMs: now + EXPORT_LEASE_MS, createdAtMs: now });
      return id;
    })
    .immediate();
}

export function findExport(db: Db, sessionId: string, id: string): ExportRow | null {
  return (
    (db.prepare("SELECT * FROM exports WHERE id = ? AND sessionId = ?").get(id, sessionId) as
      ExportRow | undefined) ?? null
  );
}

/** The state for the dialog. Asking renews the lease of an export that is still going. */
export function readExportStatus(db: Db, sessionId: string, id: string): ExportStatus | null {
  const now = Date.now();
  db.prepare(
    `UPDATE exports SET leaseUntilMs = ? WHERE id = ? AND sessionId = ? AND state IN ${ACTIVE}`,
  ).run(now + EXPORT_LEASE_MS, id, sessionId);
  const row = findExport(db, sessionId, id);
  if (!row) return null;
  return {
    state: row.state,
    percent: Math.round(row.percent * 10) / 10,
    elapsedMs: row.startedAtMs === null ? 0 : (row.finishedAtMs ?? now) - row.startedAtMs,
    remainingMs: row.state === "running" ? row.remainingMs : null,
    fileName: row.fileName,
    label: row.label,
    insideRoot: row.insideRoot === 1,
    errorCode: row.errorCode,
  };
}

/**
 * A queued export is cancelled at once; a running one is marked, and the worker stops it. False if
 * there is no such export for this session.
 */
export function cancelExport(db: Db, sessionId: string, id: string): boolean {
  return db
    .transaction((): boolean => {
      const row = findExport(db, sessionId, id);
      if (!row) return false;
      if (row.state === "queued")
        db.prepare(
          "UPDATE exports SET state = 'cancelled', finishedAtMs = ? WHERE id = ? AND state = 'queued'",
        ).run(Date.now(), id);
      else if (row.state === "running")
        db.prepare("UPDATE exports SET state = 'cancelling' WHERE id = ?").run(id);
      return true;
    })
    .immediate();
}

export type DestinationRow = {
  id: string;
  sessionId: string;
  path: string;
  label: string;
  insideRoot: number;
};

export function addDestination(db: Db, values: Omit<DestinationRow, "id">): DestinationRow {
  const row = { ...values, id: newId("d") };
  db.prepare(
    `INSERT INTO export_destinations (id, sessionId, path, label, insideRoot)
     VALUES (@id, @sessionId, @path, @label, @insideRoot)`,
  ).run(row);
  return row;
}

export function findDestination(db: Db, sessionId: string, id: string): DestinationRow | null {
  return (
    (db
      .prepare("SELECT * FROM export_destinations WHERE id = ? AND sessionId = ?")
      .get(id, sessionId) as DestinationRow | undefined) ?? null
  );
}
