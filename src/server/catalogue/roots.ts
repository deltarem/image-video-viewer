// Root switching, refresh, picker lock and scan status (spec 5.3, 6.5, 8.3).
import { opendir } from "node:fs/promises";
import type {
  ActiveRoot,
  DatesState,
  RefreshResponse,
  ScanStatus,
  SkippedEntry,
  StatusResponse,
} from "@/shared/api";
import { nameKey } from "@/shared/naturalKey";
import { WORKER_STALE_MS } from "../config";
import { getServiceValue, type Db } from "../db/open";
import { ApiError } from "../http/respond";
import { newId } from "../ids";
import type { SessionRow } from "../session";

export type RootRow = {
  id: string;
  sessionId: string;
  canonicalPath: string;
  displayName: string;
  activeGeneration: number;
  status: ScanStatus;
  failureCode: string | null;
  discoveredCount: number;
  skippedCount: number;
  onlineOnlyCount: number;
  ranksReady: number;
  datesState: DatesState;
  datedCount: number;
  restorePath: string | null;
  restoreFolderId: string | null;
};

export function getRoot(db: Db, rootId: string): RootRow | null {
  return (
    (db.prepare("SELECT * FROM roots WHERE id = ?").get(rootId) as RootRow | undefined) ?? null
  );
}

export function rootFolderId(db: Db, rootId: string, generation: number): string | null {
  const row = db
    .prepare("SELECT id FROM folders WHERE rootId = ? AND generation = ? AND relativePath = ''")
    .get(rootId, generation) as { id: string } | undefined;
  return row?.id ?? null;
}

export function activeRootFor(db: Db, session: SessionRow): ActiveRoot | null {
  if (!session.activeRootId) return null;
  const root = getRoot(db, session.activeRootId);
  if (!root) return null;
  const folderId = rootFolderId(db, root.id, root.activeGeneration);
  if (!folderId) return null;
  return {
    rootId: root.id,
    generation: root.activeGeneration,
    displayName: root.displayName,
    rootFolderId: folderId,
  };
}

/** Inserts the root folder row for a generation; the scanner fills in the rest. */
export function insertRootFolder(
  db: Db,
  rootId: string,
  generation: number,
  displayName: string,
): string {
  const id = newId("f");
  db.prepare(
    `INSERT INTO folders (id, rootId, generation, parentId, name, relativePath, nameKey, pathKey, depth, scanState)
     VALUES (?, ?, ?, NULL, ?, '', ?, '', 0, 'pending')`,
  ).run(id, rootId, generation, displayName, nameKey(displayName));
  return id;
}

export function enqueueJob(
  db: Db,
  rootId: string,
  generation: number,
  type: "scan" | "purge" | "rank" | "dates",
  priority: number,
): void {
  db.prepare(
    `INSERT INTO jobs (rootId, generation, mediaId, type, lane, priority, state, updatedAtMs)
     VALUES (?, ?, NULL, ?, ?, ?, 'queued', ?)`,
  ).run(rootId, generation, type, type === "dates" ? "dates" : "control", priority, Date.now());
}

/** Spec 5.3: one transaction that switches the session to a new root and retires the old one. */
export function commitNewRoot(
  db: Db,
  session: SessionRow,
  canonicalPath: string,
  displayName: string,
): ActiveRoot {
  const commit = db.transaction(() => {
    const previous = (
      db.prepare("SELECT activeRootId FROM sessions WHERE id = ?").get(session.id) as {
        activeRootId: string | null;
      }
    ).activeRootId;
    const rootId = newId("r");
    db.prepare(
      `INSERT INTO roots (id, sessionId, canonicalPath, displayName, activeGeneration, status, scanStartedAtMs)
       VALUES (?, ?, ?, ?, 1, 'scanning', ?)`,
    ).run(rootId, session.id, canonicalPath, displayName, Date.now());
    const folderId = insertRootFolder(db, rootId, 1, displayName);
    enqueueJob(db, rootId, 1, "scan", 0);
    db.prepare("UPDATE sessions SET activeRootId = ?, lastFailedPick = NULL WHERE id = ?").run(
      rootId,
      session.id,
    );
    if (previous) retireRoot(db, previous);
    return { rootId, generation: 1, displayName, rootFolderId: folderId };
  });
  return commit.immediate();
}

/**
 * Starts a root over as a new generation: empty counts, a new root folder, a new scan, and a purge
 * of everything the old generation left behind. Call it inside a transaction.
 */
export function startGeneration(
  db: Db,
  root: Pick<RootRow, "id" | "activeGeneration" | "displayName">,
): { generation: number; rootFolderId: string } {
  const now = Date.now();
  const generation = root.activeGeneration + 1;
  db.prepare(
    `UPDATE roots SET activeGeneration = ?, status = 'scanning', failureCode = NULL, discoveredCount = 0,
       skippedCount = 0, onlineOnlyCount = 0, ranksReady = 0, restoreFolderId = NULL,
       datesState = 'pending', datedCount = 0,
       scanStartedAtMs = ?, scanCompletedAtMs = NULL WHERE id = ?`,
  ).run(generation, now, root.id);
  db.prepare(
    `UPDATE jobs SET state = 'cancelled', updatedAtMs = ?
     WHERE rootId = ? AND generation < ? AND state IN ('queued', 'running') AND type != 'purge'`,
  ).run(now, root.id, generation);
  const rootFolderId = insertRootFolder(db, root.id, generation, root.displayName);
  enqueueJob(db, root.id, generation, "scan", 0);
  enqueueJob(db, root.id, generation, "purge", 9);
  return { generation, rootFolderId };
}

/**
 * Refresh (spec 6.5). The scanner looks for the selected folder by its path. Without a
 * `selectedFolderId` it looks for the same folder as before: the last scan had not found it yet.
 */
export function refreshRoot(
  db: Db,
  session: SessionRow,
  rootId: string,
  selectedFolderId?: string,
): RefreshResponse {
  return db
    .transaction((): RefreshResponse => {
      const active = sessionActive(db, session);
      const root = getRoot(db, rootId);
      if (!root || rootId !== active.sessionActiveRootId)
        throw new ApiError("root_changed", active);
      let { restorePath } = root;
      if (selectedFolderId) {
        const folder = db
          .prepare(
            "SELECT relativePath FROM folders WHERE id = ? AND rootId = ? AND generation = ?",
          )
          .get(selectedFolderId, rootId, root.activeGeneration) as
          { relativePath: string } | undefined;
        if (!folder) throw new ApiError("not_found");
        restorePath = folder.relativePath || null;
      }
      db.prepare("UPDATE roots SET restorePath = ? WHERE id = ?").run(restorePath, rootId);
      return { ...startGeneration(db, root), restorePath };
    })
    .immediate();
}

/** False when the folder is gone, for example because its drive was disconnected. */
export async function isReachable(folder: string): Promise<boolean> {
  try {
    const dir = await opendir(folder);
    await dir.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Called when a file could not be opened. Tells one missing file from a missing root, and in that
 * case records it, which shows the banner and holds back previews (spec 6.2, 9.7).
 */
export async function noteIfRootLost(
  db: Db,
  root: { rootId: string; generation: number; canonicalPath: string },
): Promise<boolean> {
  if (await isReachable(root.canonicalPath)) return false;
  db.prepare(
    `UPDATE roots SET failureCode = 'root_unavailable'
     WHERE id = ? AND activeGeneration = ? AND failureCode IS NULL`,
  ).run(root.rootId, root.generation);
  return true;
}

/**
 * Once the drive is back everything works as before, so the mark is taken away again. Only a scan
 * that stopped half-way needs a Refresh.
 */
export async function noteIfRootReturned(db: Db, rootId: string): Promise<void> {
  const root = getRoot(db, rootId);
  if (!root || root.status === "failed" || root.failureCode !== "root_unavailable") return;
  if (await isReachable(root.canonicalPath))
    db.prepare("UPDATE roots SET failureCode = NULL WHERE id = ? AND activeGeneration = ?").run(
      rootId,
      root.activeGeneration,
    );
}

/** Cancels a root's work and queues the removal of its rows. */
export function retireRoot(db: Db, rootId: string): void {
  db.prepare(
    "UPDATE jobs SET state = 'cancelled', updatedAtMs = ? WHERE rootId = ? AND state IN ('queued', 'running')",
  ).run(Date.now(), rootId);
  db.prepare("UPDATE roots SET status = 'cancelled' WHERE id = ? AND status = 'scanning'").run(
    rootId,
  );
  const root = getRoot(db, rootId);
  if (root) enqueueJob(db, rootId, root.activeGeneration, "purge", 9);
}

export function rememberFailedPick(db: Db, session: SessionRow, path: string): void {
  db.prepare("UPDATE sessions SET lastFailedPick = ? WHERE id = ?").run(path, session.id);
}

// Picker lock (spec 5.2): one open picker across the app, stored in service_state as
// "<server process id>:<expiry>". A lock left by a server that has stopped doesn't count.
function lockHeld(value: string | null, now: number): boolean {
  const [pid = 0, expiry = 0] = (value ?? "").split(":").map(Number);
  if (!pid || !(expiry > now)) return false;
  try {
    process.kill(pid, 0); // signal 0 only checks that the process exists
    return true;
  } catch {
    return false;
  }
}

export function acquirePickerLock(db: Db, ttlMs: number): boolean {
  return db
    .transaction(() => {
      const now = Date.now();
      if (lockHeld(getServiceValue(db, "pickerLock"), now)) return false;
      db.prepare(
        "INSERT INTO service_state (key, value) VALUES ('pickerLock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(`${process.pid}:${now + ttlMs}`);
      return true;
    })
    .immediate();
}

export function releasePickerLock(db: Db): void {
  db.prepare("DELETE FROM service_state WHERE key = 'pickerLock'").run();
}

export function workerAvailable(db: Db): boolean {
  const beat = Number(getServiceValue(db, "workerHeartbeatMs") ?? 0);
  return Date.now() - beat < WORKER_STALE_MS;
}

/** What the session has open now. A tab that shows something else is out of date (spec 9.8). */
function sessionActive(
  db: Db,
  session: SessionRow,
): Pick<StatusResponse, "sessionActiveRootId" | "sessionActiveGeneration"> {
  const current = (
    db.prepare("SELECT activeRootId FROM sessions WHERE id = ?").get(session.id) as {
      activeRootId: string | null;
    }
  ).activeRootId;
  const root = current ? getRoot(db, current) : null;
  return {
    sessionActiveRootId: root?.id ?? null,
    sessionActiveGeneration: root?.activeGeneration ?? null,
  };
}

export function scanStatus(db: Db, session: SessionRow, rootId: string): StatusResponse {
  const active = sessionActive(db, session);
  const root = getRoot(db, rootId);
  if (!root || root.id !== active.sessionActiveRootId) throw new ApiError("root_changed", active);

  const entries = db
    .prepare(
      `SELECT relativePath, entryKind, reason FROM skipped
       WHERE rootId = ? AND generation = ? ORDER BY id LIMIT 100`,
    )
    .all(root.id, root.activeGeneration) as SkippedEntry[];

  return {
    rootId: root.id,
    generation: root.activeGeneration,
    ...active,
    status: root.status,
    failureCode: root.failureCode,
    discoveredCount: root.discoveredCount,
    onlineOnlyCount: root.onlineOnlyCount,
    ranksReady: root.ranksReady === 1,
    datesState: root.datesState,
    datedCount: root.datedCount,
    restoreFolderId: root.restoreFolderId,
    workerAvailable: workerAvailable(db),
    skipped: { count: root.skippedCount, entries },
  };
}
