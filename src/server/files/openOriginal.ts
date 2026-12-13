// Opens an original safely (spec 12.1). Every read of an original goes through here, in the
// server and in the worker: the path comes from the catalogue and the file must still be the one
// that was scanned.
import { realpath } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isInsideOrEqual, samePath } from "../paths";
import { detectType, SIGNATURE_BYTES, type DetectedType } from "./signature";

// fs/promises has no realpath.native; the native variant resolves junctions like Windows does.
const realpathNative = promisify(realpath.native);

export type CatalogueFile = {
  canonicalPath: string;
  relativeFolder: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  fileDev: string;
  fileIno: string;
};

export type FileErrorCode = "online_only" | "file_unavailable" | "unsupported_media";

export class FileError extends Error {
  constructor(readonly code: FileErrorCode) {
    super(code);
    this.name = "FileError";
  }
}

export type OpenedOriginal = { handle: FileHandle; path: string; type: DetectedType };

export function originalPath(
  file: Pick<CatalogueFile, "canonicalPath" | "relativeFolder" | "name">,
): string {
  return path.join(
    file.canonicalPath,
    ...file.relativeFolder.split("/").filter(Boolean),
    file.name,
  );
}

/** The caller closes the returned handle. Throws FileError, with nothing left open. */
export async function openOriginal(
  file: CatalogueFile,
  isOnlineOnly: (fullPath: string) => Promise<boolean>,
): Promise<OpenedOriginal> {
  const full = originalPath(file);
  // Attributes first: opening a cloud placeholder would download it (spec 6.7).
  if (await isOnlineOnly(full)) throw new FileError("online_only");

  let handle: FileHandle | null = null;
  try {
    const real = await realpathNative(full);
    if (!samePath(real, full) || !isInsideOrEqual(real, file.canonicalPath))
      throw new FileError("file_unavailable");

    handle = await open(full, "r");
    const st = await handle.stat({ bigint: true });
    if (
      !st.isFile() ||
      String(st.dev) !== file.fileDev ||
      String(st.ino) !== file.fileIno ||
      Number(st.size) !== file.sizeBytes ||
      Number(st.mtimeMs) !== file.mtimeMs
    )
      throw new FileError("file_unavailable");

    const head = Buffer.alloc(SIGNATURE_BYTES);
    const { bytesRead } = await handle.read(head, 0, SIGNATURE_BYTES, 0);
    const type = detectType(head.subarray(0, bytesRead));
    if (!type) throw new FileError("unsupported_media");
    return { handle, path: full, type };
  } catch (err) {
    await handle?.close().catch(() => {});
    // Any file system error means the file cannot be reached right now.
    throw err instanceof FileError ? err : new FileError("file_unavailable");
  }
}
