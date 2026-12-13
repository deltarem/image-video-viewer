// Directory scanner (spec 6.1, 6.2, 6.7).
// Breadth-first, up to 4 directory reads in flight, batched inserts (200 rows or 100 ms).
// Checks that the root and generation are still active before each directory read and each batch.
import { opendir, stat } from "node:fs/promises";
import path from "node:path";
import type { SkipReason } from "@/shared/api";
import { detectFile } from "@/server/files/signature";
import { extensionOf, isAmbiguous, mediaKind } from "@/shared/mediaTypes";
import { nameKey, pathKey } from "@/shared/naturalKey";
import { enqueueJob, isReachable } from "@/server/catalogue/roots";
import type { Db } from "@/server/db/open";
import { newId } from "@/server/ids";
import { isDriveRoot, samePath } from "@/server/paths";

export type ScanDeps = {
  db: Db;
  isOnlineOnly: (fullPath: string) => Promise<boolean>;
  appDataDir: string;
  /** False when FFmpeg or FFprobe is missing: videos then get a generic card (spec 11.4). */
  videoTools?: boolean;
  batchSize?: number;
  batchMs?: number;
  concurrency?: number;
};

/** "walked": every folder was read and a rank job now finishes the scan (spec 6.4). */
export type ScanOutcome = "walked" | "cancelled" | "failed";

const DRIVE_ROOT_IGNORED = new Set(["$recycle.bin", "system volume information"]);

class Cancelled extends Error {}

type DirTask = { folderId: string; abs: string; rel: string; depth: number };

type FolderInsert = {
  id: string;
  parentId: string;
  name: string;
  relativePath: string;
  nameKey: string;
  pathKey: string;
  depth: number;
};

type MediaInsert = {
  id: string;
  folderId: string;
  name: string;
  nameKey: string;
  ext: string;
  kind: string;
  sizeBytes: number;
  mtimeMs: number;
  fileDev: string;
  fileIno: string;
  seq: number;
  availability: "local" | "online_only";
};

type SkippedInsert = { relativePath: string; entryKind: "folder" | "file"; reason: SkipReason };

function skipReasonFor(err: unknown): SkipReason {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EACCES" || code === "EPERM") return "access_denied";
  if (code === "ENAMETOOLONG" || code === "EINVAL") return "invalid_path";
  return "io_error";
}

function joinRel(rel: string, name: string): string {
  return rel ? `${rel}/${name}` : name;
}

export async function runScan(
  deps: ScanDeps,
  rootId: string,
  generation: number,
): Promise<ScanOutcome> {
  const { db } = deps;
  const batchSize = deps.batchSize ?? 200;
  const batchMs = deps.batchMs ?? 100;
  const concurrency = deps.concurrency ?? 4;
  const videoTools = deps.videoTools ?? true;

  const root = db
    .prepare("SELECT canonicalPath, restorePath FROM roots WHERE id = ? AND activeGeneration = ?")
    .get(rootId, generation) as { canonicalPath: string; restorePath: string | null } | undefined;
  const rootFolder = db
    .prepare("SELECT id FROM folders WHERE rootId = ? AND generation = ? AND relativePath = ''")
    .get(rootId, generation) as { id: string } | undefined;
  if (!root || !rootFolder) return "cancelled";

  const activeStmt = db.prepare(
    `SELECT 1 FROM roots r JOIN sessions s ON s.activeRootId = r.id
     WHERE r.id = ? AND r.activeGeneration = ? AND r.status = 'scanning' LIMIT 1`,
  );
  const isActive = () => activeStmt.get(rootId, generation) !== undefined;
  if (!isActive()) return "cancelled";

  const atDriveRoot = isDriveRoot(root.canonicalPath);
  let seq = 0;

  // Pending writes, flushed together.
  let folders: FolderInsert[] = [];
  let media: MediaInsert[] = [];
  let skipped: SkippedInsert[] = [];
  let scannedFolders: string[] = [];
  let skippedFolders: { id: string; reason: SkipReason }[] = [];
  let directCounts = new Map<string, number>();
  let parentsWithChildren = new Set<string>();
  let onlineOnly = 0;
  let lastFlush = Date.now();

  const insertFolder = db.prepare(
    `INSERT INTO folders (id, rootId, generation, parentId, name, relativePath, nameKey, pathKey, depth, scanState)
     VALUES (@id, @rootId, @generation, @parentId, @name, @relativePath, @nameKey, @pathKey, @depth, 'pending')`,
  );
  const insertMedia = db.prepare(
    `INSERT INTO media (id, rootId, generation, folderId, name, nameKey, ext, kind, sizeBytes, mtimeMs,
       fileDev, fileIno, seq, availability, thumbnailState)
     VALUES (@id, @rootId, @generation, @folderId, @name, @nameKey, @ext, @kind, @sizeBytes, @mtimeMs,
       @fileDev, @fileIno, @seq, @availability, @thumbnailState)`,
  );
  // Speculative thumbnail job (priority 3). Job ids follow discovery order (spec 11.1).
  const insertThumbnailJob = db.prepare(
    `INSERT INTO jobs (rootId, generation, mediaId, type, lane, priority, state, updatedAtMs)
     VALUES (?, ?, ?, 'thumbnail', ?, 3, 'queued', ?)`,
  );
  const insertSkipped = db.prepare(
    `INSERT INTO skipped (rootId, generation, relativePath, entryKind, reason) VALUES (?, ?, ?, ?, ?)`,
  );
  const markScanned = db.prepare(
    "UPDATE folders SET scanState = 'scanned' WHERE id = ? AND scanState = 'pending'",
  );
  const markSkipped = db.prepare(
    "UPDATE folders SET scanState = 'skipped', skipReason = ? WHERE id = ?",
  );
  const addDirect = db.prepare("UPDATE folders SET directCount = directCount + ? WHERE id = ?");
  const markHasChildren = db.prepare("UPDATE folders SET hasChildren = 1 WHERE id = ?");
  const addCounts = db.prepare(
    `UPDATE roots SET discoveredCount = discoveredCount + ?, skippedCount = skippedCount + ?,
       onlineOnlyCount = onlineOnlyCount + ? WHERE id = ?`,
  );
  const setRestore = db.prepare(
    "UPDATE roots SET restoreFolderId = ? WHERE id = ? AND restoreFolderId IS NULL",
  );

  const flushTx = db.transaction(() => {
    if (!isActive()) throw new Cancelled();
    for (const f of folders) {
      insertFolder.run({ ...f, rootId, generation });
      if (root.restorePath !== null && f.relativePath === root.restorePath)
        setRestore.run(f.id, rootId);
    }
    const now = Date.now();
    for (const m of media) {
      const noPreview = m.kind === "video" && !videoTools;
      insertMedia.run({
        ...m,
        rootId,
        generation,
        thumbnailState: noPreview ? "unavailable" : "pending",
      });
      if (m.availability === "local" && !noPreview)
        insertThumbnailJob.run(rootId, generation, m.id, m.kind, now);
    }
    for (const s of skipped)
      insertSkipped.run(rootId, generation, s.relativePath, s.entryKind, s.reason);
    for (const id of parentsWithChildren) markHasChildren.run(id);
    for (const [id, n] of directCounts) addDirect.run(n, id);
    for (const s of skippedFolders) markSkipped.run(s.reason, s.id);
    for (const id of scannedFolders) markScanned.run(id);
    addCounts.run(media.length, skipped.length, onlineOnly, rootId);
  });

  const flush = () => {
    const pending =
      folders.length +
      media.length +
      skipped.length +
      scannedFolders.length +
      skippedFolders.length;
    if (pending === 0) return;
    // Immediate: the transaction reads before it writes, and a write by the server in between
    // would otherwise fail it with SQLITE_BUSY_SNAPSHOT, which busy_timeout does not cover.
    flushTx.immediate();
    folders = [];
    media = [];
    skipped = [];
    scannedFolders = [];
    skippedFolders = [];
    directCounts = new Map();
    parentsWithChildren = new Set();
    onlineOnly = 0;
    lastFlush = Date.now();
  };
  const maybeFlush = () => {
    if (media.length + folders.length >= batchSize || Date.now() - lastFlush >= batchMs) flush();
  };

  let failure: unknown = null;
  // Flush on a timer too, so a slow directory still shows progress.
  const timer = setInterval(() => {
    try {
      if (Date.now() - lastFlush >= batchMs) flush();
    } catch (err) {
      failure ??= err;
    }
  }, batchMs);

  // A drive that was disconnected fails one read after the other. That is the end of the scan, not
  // a long list of skipped items (spec 6.2).
  const stopIfRootLost = async () => {
    if (!(await isReachable(root.canonicalPath)))
      throw Object.assign(new Error("root"), { rootLost: true });
  };

  const readDirectory = async (task: DirTask): Promise<DirTask[]> => {
    if (!isActive()) throw new Cancelled();
    const found: DirTask[] = [];
    let dir;
    try {
      dir = await opendir(task.abs);
    } catch (err) {
      if (task.rel === "") throw Object.assign(new Error("root"), { rootLost: true });
      await stopIfRootLost();
      const reason = skipReasonFor(err);
      skippedFolders.push({ id: task.folderId, reason });
      skipped.push({ relativePath: task.rel, entryKind: "folder", reason });
      return found;
    }
    try {
      for await (const entry of dir) {
        if (failure) throw failure;
        const name = entry.name;
        const rel = joinRel(task.rel, name);
        const full = path.join(task.abs, name);
        if (task.rel === "" && atDriveRoot && DRIVE_ROOT_IGNORED.has(name.toLowerCase())) continue;

        if (entry.isSymbolicLink()) {
          // Junctions report as links. Decide the kind by following it once (metadata only).
          let entryKind: "folder" | "file" = "file";
          try {
            if ((await stat(full)).isDirectory()) entryKind = "folder";
          } catch {
            // dangling link
          }
          skipped.push({ relativePath: rel, entryKind, reason: "link" });
          continue;
        }

        if (entry.isDirectory()) {
          if (samePath(full, deps.appDataDir)) continue;
          const id = newId("f");
          folders.push({
            id,
            parentId: task.folderId,
            name,
            relativePath: rel,
            nameKey: nameKey(name),
            pathKey: pathKey(rel),
            depth: task.depth + 1,
          });
          parentsWithChildren.add(task.folderId);
          found.push({ folderId: id, abs: full, rel, depth: task.depth + 1 });
          maybeFlush();
          continue;
        }

        if (!entry.isFile()) continue;
        const kind = mediaKind(name);
        if (!kind) continue;
        try {
          const [st, online] = await Promise.all([
            stat(full, { bigint: true }),
            deps.isOnlineOnly(full),
          ]);
          // Looking inside an online-only file would download it, so that stays out as well.
          if (isAmbiguous(name) && (online || !(await detectFile(full)))) continue;
          media.push({
            id: newId("m"),
            folderId: task.folderId,
            name,
            nameKey: nameKey(name),
            ext: extensionOf(name),
            kind,
            sizeBytes: Number(st.size),
            mtimeMs: Number(st.mtimeMs),
            fileDev: String(st.dev),
            fileIno: String(st.ino),
            seq: ++seq,
            availability: online ? "online_only" : "local",
          });
          directCounts.set(task.folderId, (directCounts.get(task.folderId) ?? 0) + 1);
          if (online) onlineOnly++;
        } catch (err) {
          await stopIfRootLost();
          skipped.push({ relativePath: rel, entryKind: "file", reason: skipReasonFor(err) });
        }
        maybeFlush();
      }
    } catch (err) {
      if (err instanceof Cancelled || (err as { rootLost?: boolean }).rootLost) throw err;
      await stopIfRootLost();
      const reason = skipReasonFor(err);
      skippedFolders.push({ id: task.folderId, reason });
      skipped.push({ relativePath: task.rel, entryKind: "folder", reason });
      return found;
    }
    scannedFolders.push(task.folderId);
    return found;
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const queue: DirTask[] = [
        { folderId: rootFolder.id, abs: root.canonicalPath, rel: "", depth: 0 },
      ];
      let active = 0;
      let stopped = false;
      const pump = () => {
        if (stopped) return;
        if (queue.length === 0 && active === 0) {
          resolve();
          return;
        }
        while (active < concurrency && queue.length) {
          const task = queue.shift()!;
          active++;
          readDirectory(task).then(
            (children) => {
              active--;
              queue.push(...children);
              pump();
            },
            (err) => {
              stopped = true;
              reject(err);
            },
          );
        }
      };
      pump();
    });
    if (failure) throw failure;
    flush();
    db.transaction(() => {
      if (!isActive()) throw new Cancelled();
      enqueueJob(db, rootId, generation, "rank", 0);
    }).immediate();
    return "walked";
  } catch (err) {
    if (err instanceof Cancelled) return "cancelled";
    if ((err as { rootLost?: boolean }).rootLost) {
      try {
        flush();
      } catch {
        // cancelled meanwhile; nothing more to record
      }
      db.prepare(
        "UPDATE roots SET status = 'failed', failureCode = 'root_unavailable' WHERE id = ? AND activeGeneration = ?",
      ).run(rootId, generation);
      return "failed";
    }
    throw err;
  } finally {
    clearInterval(timer);
  }
}
