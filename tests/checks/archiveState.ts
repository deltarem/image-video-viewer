// What an archive looks like right now, to prove that the app changed nothing (spec 15.4, M2):
// every name, and for files the content, size, times and attributes. Last-access times are left
// out, because Windows updates those whenever a file is read.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, lstat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { getFileAttributes, isOnlineOnlyAttributes } from "@/shared/fileAttributes";

/** One line per entry: "folder", "link", or "<size> <modified> <created> <attributes> <hash>". */
export type ArchiveState = Record<string, string>;

async function contentHash(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file, { highWaterMark: 1 << 20 }), hash);
  return hash.digest("hex");
}

export async function archiveState(
  root: string,
  onProgress: (files: number) => void = () => {},
): Promise<ArchiveState> {
  const state: ArchiveState = {};
  let files = 0;
  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(
      () => null,
    );
    // A folder this account may not open is the same before and after.
    if (!entries) {
      state[folder] = "folder, cannot be opened";
      return;
    }
    for (const entry of entries) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      const full = path.join(root, name);
      if (entry.isSymbolicLink()) state[name] = "link";
      else if (entry.isDirectory()) {
        state[name] = "folder";
        await visit(name);
      } else {
        const attributes = getFileAttributes(full) ?? 0;
        const st = await lstat(full, { bigint: true });
        // Reading an online-only file would download it, which is what must not happen (M6).
        const content = isOnlineOnlyAttributes(attributes)
          ? "online-only"
          : await contentHash(full).catch((err: NodeJS.ErrnoException) => `unreadable ${err.code}`);
        state[name] = [st.size, st.mtimeNs, st.birthtimeNs, attributes, content].join(" ");
        onProgress(++files);
      }
    }
  };
  await visit("");
  return state;
}

/** The names that were added, removed or changed. Empty when the archive is untouched. */
export function differences(before: ArchiveState, after: ArchiveState): string[] {
  const found: string[] = [];
  for (const [name, entry] of Object.entries(before)) {
    if (!(name in after)) found.push(`removed: ${name}`);
    else if (after[name] !== entry) found.push(`changed: ${name} (${entry} -> ${after[name]})`);
  }
  for (const name of Object.keys(after)) if (!(name in before)) found.push(`added: ${name}`);
  return found;
}
