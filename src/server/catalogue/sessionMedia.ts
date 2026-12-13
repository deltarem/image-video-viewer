// Finds a media item for a request. Only items of the session's current root and generation exist
// as far as a browser is concerned (spec 8.1).
import type { ThumbnailState } from "@/shared/api";
import type { MediaKind } from "@/shared/mediaTypes";
import type { Db } from "../db/open";
import type { CatalogueFile } from "../files/openOriginal";
import type { SessionRow } from "../session";

export type SessionMedia = CatalogueFile & {
  id: string;
  rootId: string;
  generation: number;
  kind: MediaKind;
  availability: "local" | "online_only";
  thumbnailState: ThumbnailState;
  thumbKey: string | null;
  durationMs: number | null;
  /** VideoProbe as JSON, once the file has been looked at. */
  probe: string | null;
};

export function findSessionMedia(
  db: Db,
  session: SessionRow,
  mediaId: string,
): SessionMedia | null {
  const row = db
    .prepare(
      `SELECT m.id, m.rootId, m.generation, m.kind, m.name, r.canonicalPath,
         f.relativePath AS relativeFolder, m.sizeBytes, m.mtimeMs, m.fileDev, m.fileIno,
         m.availability, m.thumbnailState, m.thumbKey, m.durationMs, m.probe
       FROM media m
       JOIN folders f ON f.id = m.folderId
       JOIN roots r ON r.id = m.rootId AND r.activeGeneration = m.generation
       JOIN sessions s ON s.activeRootId = r.id
       WHERE m.id = ? AND s.id = ?`,
    )
    .get(mediaId, session.id) as SessionMedia | undefined;
  return row ?? null;
}

/** The file has been made available offline since the scan (spec 6.7). */
export function markLocal(db: Db, item: Pick<SessionMedia, "id" | "rootId">): void {
  const changed = db
    .prepare(
      "UPDATE media SET availability = 'local' WHERE id = ? AND availability = 'online_only'",
    )
    .run(item.id).changes;
  if (changed)
    db.prepare("UPDATE roots SET onlineOnlyCount = onlineOnlyCount - 1 WHERE id = ?").run(
      item.rootId,
    );
}
