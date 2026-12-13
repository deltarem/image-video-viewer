// Removes retired catalogue rows in small transactions so scanning keeps moving (spec 6.5, 6.6).
import type { Db } from "@/server/db/open";

// Small enough that a delete never holds up the scan of the next root for long.
const CHUNK = 1000;

function rootIsActive(db: Db, rootId: string): boolean {
  return (
    db.prepare("SELECT 1 FROM sessions WHERE activeRootId = ? LIMIT 1").get(rootId) !== undefined
  );
}

/**
 * For a root no session uses: deletes all of its rows, then the root itself.
 * For an active root: deletes rows of generations older than the active one.
 */
export async function runPurge(db: Db, rootId: string): Promise<void> {
  const root = db.prepare("SELECT activeGeneration FROM roots WHERE id = ?").get(rootId) as
    { activeGeneration: number } | undefined;
  if (!root) return;
  const whole = !rootIsActive(db, rootId);
  const where = whole ? "rootId = ?" : "rootId = ? AND generation < ?";
  const params = whole ? [rootId] : [rootId, root.activeGeneration];

  const finished = `${where} AND state IN ('done', 'failed', 'cancelled') AND type != 'purge'`;
  for (const [table, filter] of [
    ["media", where],
    ["folders", where],
    ["skipped", where],
    ["jobs", finished],
  ]) {
    const del = db.prepare(
      `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${filter} LIMIT ${CHUNK})`,
    );
    while (del.run(...params).changes > 0) {
      await new Promise((r) => setImmediate(r));
    }
  }
  if (whole) db.prepare("DELETE FROM roots WHERE id = ?").run(rootId);
}
