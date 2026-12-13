// Recognises copy protection (spec 11.4), so that the viewer can say so. Nothing is decrypted.
import type { FileHandle } from "node:fs/promises";
import { boxes, readAt } from "./boxes";

/** Entries of the sample table that stand for encrypted data: standard (enc*) and iTunes (drm*). */
const PROTECTED_ENTRIES = new Set(["encv", "enca", "drmi", "drms"]);
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

/** The two encryption objects in the header of a Windows Media file. */
const ASF_ENCRYPTION = [
  "fbb31122 23bd d211 b4b7 00a0c955fc6e",
  "14e68a29 2226 174c b935 dae07ee9289c",
].map((id) => Buffer.from(id.replaceAll(" ", ""), "hex"));
const ASF_HEADER_BYTES = 64 * 1024;

/** Goes down to the codec entries of an MP4 or QuickTime file. */
async function hasProtectedEntry(handle: FileHandle, from: number, to: number): Promise<boolean> {
  for await (const { type, start, end } of boxes(handle, from, to)) {
    if (PROTECTED_ENTRIES.has(type)) return true;
    // The entries follow a version and a count, 8 bytes together.
    if (type === "stsd" && (await hasProtectedEntry(handle, start + 8, end))) return true;
    if (CONTAINERS.has(type) && (await hasProtectedEntry(handle, start, end))) return true;
  }
  return false;
}

export async function isProtected(
  handle: FileHandle,
  mime: string,
  sizeBytes: number,
): Promise<boolean> {
  if (mime === "video/mp4" || mime === "video/quicktime")
    return hasProtectedEntry(handle, 0, sizeBytes);
  if (mime === "video/x-ms-asf") {
    const header = await readAt(handle, ASF_HEADER_BYTES, 0);
    return ASF_ENCRYPTION.some((id) => header.includes(id));
  }
  return false;
}
