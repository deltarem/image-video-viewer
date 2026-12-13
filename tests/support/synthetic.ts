// Fills a catalogue with made-up folders and files, for ranking and paging tests at any size.
import { newId } from "@/server/ids";
import type { Db } from "@/server/db/open";
import { nameKey, pathKey } from "@/shared/naturalKey";
import { extensionOf, mediaKind } from "@/shared/mediaTypes";
import { insertRootFolder } from "@/server/catalogue/roots";
import { createSession, type SessionRow } from "@/server/session";

export type SyntheticRoot = {
  session: SessionRow;
  rootId: string;
  /** Folder ids by relative path; "" is the root. */
  folders: Map<string, string>;
};

/** `files` are relative paths, inserted in the given (discovery) order. */
export function syntheticRoot(db: Db, files: string[], emptyFolders: string[] = []): SyntheticRoot {
  const session = createSession(db);
  const rootId = newId("r");
  const folders = new Map<string, string>();
  const insertFolder = db.prepare(
    `INSERT INTO folders (id, rootId, generation, parentId, name, relativePath, nameKey, pathKey, depth, scanState)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, 'scanned')`,
  );
  const folder = (rel: string): string => {
    const known = folders.get(rel);
    if (known) return known;
    const parts = rel.split("/");
    const name = parts.at(-1)!;
    const parent = folder(parts.slice(0, -1).join("/"));
    const id = newId("f");
    insertFolder.run(id, rootId, parent, name, rel, nameKey(name), pathKey(rel), parts.length);
    folders.set(rel, id);
    return id;
  };
  db.transaction(() => {
    db.prepare(
      `INSERT INTO roots (id, sessionId, canonicalPath, displayName, activeGeneration, status, discoveredCount)
       VALUES (?, ?, 'C:\\none', 'root', 1, 'scanning', ?)`,
    ).run(rootId, session.id, files.length);
    db.prepare("UPDATE sessions SET activeRootId = ? WHERE id = ?").run(rootId, session.id);
    folders.set("", insertRootFolder(db, rootId, 1, "root"));
    emptyFolders.forEach(folder);
    const insertMedia = db.prepare(
      `INSERT INTO media (id, rootId, generation, folderId, name, nameKey, ext, kind, sizeBytes, mtimeMs,
         fileDev, fileIno, seq, availability, thumbnailState)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, 1, 1, '1', ?, ?, 'local', 'pending')`,
    );
    const addDirect = db.prepare("UPDATE folders SET directCount = directCount + 1 WHERE id = ?");
    files.forEach((file, i) => {
      const slash = file.lastIndexOf("/");
      const name = file.slice(slash + 1);
      const folderId = folder(slash < 0 ? "" : file.slice(0, slash));
      insertMedia.run(
        newId("m"),
        rootId,
        folderId,
        name,
        nameKey(name),
        extensionOf(name),
        mediaKind(name) ?? "image",
        String(i + 1),
        i + 1,
      );
      addDirect.run(folderId);
    });
  })();
  return { session, rootId, folders };
}
