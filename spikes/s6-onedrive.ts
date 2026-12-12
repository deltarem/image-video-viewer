// Spike S6: OneDrive online-only files (spec 6.7).
// Read-only. Prints counts only, never file names.
//  1. Walks the OneDrive folder (up to a file limit) reading attributes with GetFileAttributesW.
//  2. Checks how Node's Dirent reports placeholders (are they mistaken for links?).
//  3. Calls fs.stat on the 3 smallest online-only files and checks they are still online-only
//     afterwards (stat must not trigger a download).
// Usage: npx tsx spikes/s6-onedrive.ts [--limit 20000]
import { opendir, stat } from "node:fs/promises";
import path from "node:path";
import koffi from "koffi";
import {
  FILE_ATTRIBUTE_OFFLINE,
  FILE_ATTRIBUTE_PINNED,
  FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
  FILE_ATTRIBUTE_RECALL_ON_OPEN,
  FILE_ATTRIBUTE_REPARSE_POINT,
  FILE_ATTRIBUTE_UNPINNED,
  getFileAttributes,
  isOnlineOnlyAttributes,
} from "../src/shared/fileAttributes";

const kernel32 = koffi.load("kernel32.dll");
const FILETIME = koffi.struct("FILETIME", { lo: "uint32", hi: "uint32" });
// Registered by name for use in the function signature below.
koffi.struct("WIN32_FILE_ATTRIBUTE_DATA", {
  attrs: "uint32",
  created: FILETIME,
  accessed: FILETIME,
  written: FILETIME,
  sizeHigh: "uint32",
  sizeLow: "uint32",
});
const GetFileAttributesExW = kernel32.func(
  "int __stdcall GetFileAttributesExW(str16 path, int level, _Out_ WIN32_FILE_ATTRIBUTE_DATA* data)",
);

function sizeWithoutOpening(p: string): number | null {
  const data: Record<string, number> = {};
  if (!GetFileAttributesExW(p, 0, data)) return null;
  return data.sizeHigh! * 2 ** 32 + data.sizeLow!;
}

async function main() {
  const root = process.env.OneDrive;
  if (!root) {
    console.log("No OneDrive folder (OneDrive env var not set).");
    return;
  }
  const limitArg = process.argv.indexOf("--limit");
  const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : 20000;

  const counts = {
    files: 0,
    dirs: 0,
    onlineOnly: 0,
    recallOnOpen: 0,
    pinned: 0,
    unpinned: 0,
    reparse: 0,
    attrUnreadable: 0,
    onlineOnlyDirentIsFile: 0,
    onlineOnlyDirentIsSymlink: 0,
    localDirentIsSymlink: 0,
  };
  const onlineOnlyFiles: string[] = [];
  const queue = [root];
  const started = Date.now();
  while (queue.length && counts.files < limit) {
    const dir = queue.shift()!;
    let handle;
    try {
      handle = await opendir(dir);
    } catch {
      continue;
    }
    for await (const entry of handle) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        counts.dirs++;
        queue.push(full);
        continue;
      }
      counts.files++;
      const attrs = getFileAttributes(full);
      if (attrs === null) {
        counts.attrUnreadable++;
        continue;
      }
      const online = isOnlineOnlyAttributes(attrs);
      if (online) {
        counts.onlineOnly++;
        onlineOnlyFiles.push(full);
        if (entry.isFile()) counts.onlineOnlyDirentIsFile++;
        if (entry.isSymbolicLink()) counts.onlineOnlyDirentIsSymlink++;
      } else if (entry.isSymbolicLink()) {
        counts.localDirentIsSymlink++;
      }
      if (attrs & FILE_ATTRIBUTE_RECALL_ON_OPEN) counts.recallOnOpen++;
      if (attrs & FILE_ATTRIBUTE_PINNED) counts.pinned++;
      if (attrs & FILE_ATTRIBUTE_UNPINNED) counts.unpinned++;
      if (attrs & FILE_ATTRIBUTE_REPARSE_POINT) counts.reparse++;
      if (counts.files >= limit) break;
    }
  }
  const walkMs = Date.now() - started;

  // stat() check on the three smallest online-only files.
  const sized = onlineOnlyFiles
    .map((p) => ({ p, size: sizeWithoutOpening(p) }))
    .filter((x): x is { p: string; size: number } => x.size !== null)
    .sort((a, b) => a.size - b.size)
    .slice(0, 3);
  const statChecks = [];
  for (const { p, size } of sized) {
    const before = getFileAttributes(p)!;
    const t = performance.now();
    const st = await stat(p, { bigint: true });
    const ms = Math.round(performance.now() - t);
    const after = getFileAttributes(p)!;
    statChecks.push({
      size,
      statSizeMatches: Number(st.size) === size,
      statMs: ms,
      onlineOnlyBefore: isOnlineOnlyAttributes(before),
      onlineOnlyAfter: isOnlineOnlyAttributes(after),
      offlineBit: (after & FILE_ATTRIBUTE_OFFLINE) !== 0,
      recallOnDataAccessBit: (after & FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) !== 0,
      hasIno: st.ino !== 0n,
    });
  }

  console.log(JSON.stringify({ walkMs, limit, counts, statChecks }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
