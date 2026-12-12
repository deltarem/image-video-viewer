// Removes retired catalogue rows in small transactions so scanning keeps moving (spec 6.5, 6.6).
import type { Db } from "@/server/db/open";

const CHUNK = 5000;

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

  for (const table of ["media", "folders", "skipped"]) {
    const del = db.prepare(
      `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${CHUNK})`,
    );
    while (del.run(...params).changes > 0) {
      await new Promise((r) => setImmediate(r));
    }
  }
  db.prepare(
    `DELETE FROM jobs WHERE ${where} AND state IN ('done', 'failed', 'cancelled') AND type != 'purge'`,
  ).run(...params);
  if (whole) db.prepare("DELETE FROM roots WHERE id = ?").run(rootId);
}
