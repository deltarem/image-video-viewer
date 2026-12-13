// Test helpers: a throwaway data folder and catalogue.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { commitNewRoot } from "@/server/catalogue/roots";
import { closeServerDb, openCatalogue, type Db } from "@/server/db/open";
import { displayNameFor } from "@/server/roots/validate";
import { createSession, type SessionRow } from "@/server/session";
import { closeServerThumbs } from "@/server/thumbs/cache";
import { runRanks } from "@/worker/ranks";
import { runScan, type ScanDeps } from "@/worker/scanner";

export type TempCatalogue = {
  dataDir: string;
  db: Db;
  cleanup: () => Promise<void>;
};

/** Points MEDIA_VIEWER_DATA_DIR at a new temp folder and opens its catalogue. */
export async function tempCatalogue(): Promise<TempCatalogue> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "lmv-data-"));
  process.env.MEDIA_VIEWER_DATA_DIR = dataDir;
  const db = openCatalogue(path.join(dataDir, "catalogue.db"));
  return {
    dataDir,
    db,
    cleanup: async () => {
      db.close();
      closeServerDb();
      closeServerThumbs();
      // An FFmpeg that was just stopped can hold its file for a moment longer.
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10 });
    },
  };
}

export function sessionWithRoot(
  db: Db,
  rootPath: string,
): { session: SessionRow; rootId: string; rootFolderId: string } {
  const session = createSession(db);
  const root = commitNewRoot(db, session, rootPath, displayNameFor(rootPath));
  return { session, rootId: root.rootId, rootFolderId: root.rootFolderId };
}

export const noOnlineOnly = async () => false;

/** Walks a root and ranks it, as the worker does with its two jobs (spec 6.4). */
export async function scanAndRank(
  db: Db,
  rootId: string,
  options: Partial<ScanDeps> & { generation?: number } = {},
): Promise<void> {
  const { generation = 1, ...deps } = options;
  const scan = await runScan(
    { db, isOnlineOnly: noOnlineOnly, appDataDir: path.join(os.tmpdir(), "lmv-none"), ...deps },
    rootId,
    generation,
  );
  if (scan !== "walked") throw new Error(`scan ended as ${scan}`);
  const ranks = await runRanks(db, rootId, generation);
  if (ranks !== "complete") throw new Error(`ranking ended as ${ranks}`);
}
