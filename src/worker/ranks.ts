// Rank builder (spec 6.4): gives every item its place in natural order, across the root and
// within its folder, and gives every folder the rank interval of its subtree.
import { enqueueJob } from "@/server/catalogue/roots";
import type { Db } from "@/server/db/open";

const BATCH = 2000;

export type RankOutcome = "complete" | "cancelled";

type FolderNode = {
  rowid: number;
  id: string;
  parentId: string | null;
};

const nextTick = () => new Promise<void>((r) => setImmediate(r));

/**
 * Walks the folder tree depth first instead of sorting by pathKey: two sibling folders can share a
 * natural key ("img1" and "img01"), and sorting by key alone would mix their files and break the
 * rule that every subtree is one contiguous range.
 */
export async function runRanks(db: Db, rootId: string, generation: number): Promise<RankOutcome> {
  const activeStmt = db.prepare(
    `SELECT 1 FROM roots r JOIN sessions s ON s.activeRootId = r.id
     WHERE r.id = ? AND r.activeGeneration = ? AND r.status = 'scanning' LIMIT 1`,
  );
  const isActive = () => activeStmt.get(rootId, generation) !== undefined;
  if (!isActive()) return "cancelled";

  // SQLite does the sorting, so ranks agree with every ORDER BY in the queries (spec 6.3).
  const children = new Map<string, FolderNode[]>();
  let root: FolderNode | null = null;
  for (const folder of db
    .prepare(
      `SELECT rowid, id, parentId FROM folders WHERE rootId = ? AND generation = ?
       ORDER BY nameKey, name, id`,
    )
    .all(rootId, generation) as FolderNode[]) {
    if (folder.parentId === null) root = folder;
    else if (children.has(folder.parentId)) children.get(folder.parentId)!.push(folder);
    else children.set(folder.parentId, [folder]);
  }
  if (!root) return "cancelled";
  const mediaByFolder = new Map<string, number[]>();
  for (const item of db
    .prepare(
      `SELECT rowid, folderId FROM media WHERE rootId = ? AND generation = ?
       ORDER BY nameKey, name, id`,
    )
    .all(rootId, generation) as { rowid: number; folderId: string }[]) {
    const list = mediaByFolder.get(item.folderId);
    if (list) list.push(item.rowid);
    else mediaByFolder.set(item.folderId, [item.rowid]);
  }

  // [rowid, globalRank, localRank] and [rowid, start, end, subtreeCount, directCount]
  const mediaRanks: [number, number, number][] = [];
  const folderRanges: [number, number | null, number | null, number, number][] = [];
  type Step = { folder: FolderNode; leaving: boolean; before: number };
  const stack: Step[] = [{ folder: root, leaving: false, before: 0 }];
  while (stack.length) {
    const { folder, leaving, before } = stack.pop()!;
    const direct = mediaByFolder.get(folder.id) ?? [];
    if (leaving) {
      const count = mediaRanks.length - before;
      folderRanges.push([
        folder.rowid,
        count ? before + 1 : null,
        count ? mediaRanks.length : null,
        count,
        direct.length,
      ]);
      continue;
    }
    stack.push({ folder, leaving: true, before: mediaRanks.length });
    // A folder's own files come first, then each child subtree.
    direct.forEach((rowid, i) => mediaRanks.push([rowid, mediaRanks.length + 1, i + 1]));
    const kids = children.get(folder.id) ?? [];
    for (let i = kids.length - 1; i >= 0; i--)
      stack.push({ folder: kids[i]!, leaving: false, before: 0 });
  }

  // Short transactions, so the server is never locked out. Nobody reads ranks before ranksReady.
  const writeBatches = async <T>(rows: T[], write: (row: T) => void): Promise<boolean> => {
    const batch = db.transaction((from: number) => {
      if (!isActive()) return false;
      for (const row of rows.slice(from, from + BATCH)) write(row);
      return true;
    });
    for (let from = 0; from < rows.length; from += BATCH) {
      if (!batch.immediate(from)) return false;
      await nextTick();
    }
    return true;
  };
  // In table order each batch touches neighbouring pages only: three times faster than rank order.
  mediaRanks.sort((a, b) => a[0] - b[0]);
  const setMedia = db.prepare("UPDATE media SET globalRank = ?, localRank = ? WHERE rowid = ?");
  const setFolder = db.prepare(
    `UPDATE folders SET subtreeStart = ?, subtreeEnd = ?, subtreeCount = ?, directCount = ?
     WHERE rowid = ?`,
  );
  if (!(await writeBatches(mediaRanks, ([id, global, local]) => setMedia.run(global, local, id))))
    return "cancelled";
  if (
    !(await writeBatches(folderRanges, ([id, start, end, subtree, direct]) =>
      setFolder.run(start, end, subtree, direct, id),
    ))
  )
    return "cancelled";

  // Publishing is one update: clients see natural order only from here on.
  return db
    .transaction((): RankOutcome => {
      if (!isActive()) return "cancelled";
      db.prepare(
        "UPDATE roots SET ranksReady = 1, status = 'complete', scanCompletedAtMs = ? WHERE id = ?",
      ).run(Date.now(), rootId);
      enqueueJob(db, rootId, generation, "dates", 5);
      return "complete";
    })
    .immediate();
}
