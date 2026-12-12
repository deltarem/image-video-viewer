// Folder lookups bound to the session's active root and generation (spec 8.1, 8.2).
import type {
  ChildrenResponse,
  FolderResponse,
  FolderScanState,
  FolderSummary,
  SkipReason,
} from "@/shared/api";
import type { Db } from "../db/open";
import { ApiError } from "../http/respond";
import type { SessionRow } from "../session";

type FolderRow = {
  id: string;
  rootId: string;
  generation: number;
  parentId: string | null;
  name: string;
  relativePath: string;
  scanState: FolderScanState;
  skipReason: SkipReason | null;
  hasChildren: number;
};

function summary(row: FolderRow): FolderSummary {
  return {
    id: row.id,
    name: row.name,
    relativePath: row.relativePath,
    hasChildren: row.hasChildren === 1,
    scanState: row.scanState,
    skipReason: row.skipReason,
  };
}

/** The folder, if it belongs to the session's active root and that root's active generation. */
export function activeFolder(db: Db, session: SessionRow, folderId: string): FolderRow {
  const row = db
    .prepare(
      `SELECT f.id, f.rootId, f.generation, f.parentId, f.name, f.relativePath, f.scanState, f.skipReason, f.hasChildren
       FROM folders f
       JOIN roots r ON r.id = f.rootId AND r.activeGeneration = f.generation
       JOIN sessions s ON s.activeRootId = r.id
       WHERE f.id = ? AND s.id = ?`,
    )
    .get(folderId, session.id) as FolderRow | undefined;
  if (!row) throw new ApiError("not_found");
  return row;
}

export function folderDetails(db: Db, session: SessionRow, folderId: string): FolderResponse {
  const row = activeFolder(db, session, folderId);
  const parentOf = db.prepare("SELECT id, name, parentId FROM folders WHERE id = ?");
  const ancestors: { id: string; name: string }[] = [];
  let parentId = row.parentId;
  for (let guard = 0; parentId && guard < 1000; guard++) {
    const p = parentOf.get(parentId) as
      { id: string; name: string; parentId: string | null } | undefined;
    if (!p) break;
    ancestors.unshift({ id: p.id, name: p.name });
    parentId = p.parentId;
  }
  return { ...summary(row), rootId: row.rootId, generation: row.generation, ancestors };
}

export function folderChildren(db: Db, session: SessionRow, folderId: string): ChildrenResponse {
  const parent = activeFolder(db, session, folderId);
  const rows = db
    .prepare(
      `SELECT id, rootId, generation, parentId, name, relativePath, scanState, skipReason, hasChildren
       FROM folders WHERE rootId = ? AND generation = ? AND parentId = ?
       ORDER BY nameKey, name, id`,
    )
    .all(parent.rootId, parent.generation, parent.id) as FolderRow[];
  return { rootId: parent.rootId, generation: parent.generation, folders: rows.map(summary) };
}
