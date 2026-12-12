// Test helpers: a throwaway data folder and catalogue.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { commitNewRoot } from "@/server/catalogue/roots";
import { closeServerDb, openCatalogue, type Db } from "@/server/db/open";
import { displayNameFor } from "@/server/roots/validate";
import { createSession, type SessionRow } from "@/server/session";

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
      await rm(dataDir, { recursive: true, force: true });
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
