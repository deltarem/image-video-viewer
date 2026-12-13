// File type detection from the first bytes (spec 11.5). The extension is never trusted.
import type { MediaKind } from "@/shared/mediaTypes";

export type DetectedType = { mime: string; kind: MediaKind };

export const SIGNATURE_BYTES = 16;

const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const QUICKTIME_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip"]);

const startsWith = (head: Buffer, magic: Buffer) =>
  head.length >= magic.length && head.subarray(0, magic.length).equals(magic);

/** Returns null for anything outside the spec's table. */
export function detectType(head: Buffer): DetectedType | null {
  if (startsWith(head, JPEG)) return { mime: "image/jpeg", kind: "image" };
  if (startsWith(head, PNG)) return { mime: "image/png", kind: "image" };
  const ascii = head.toString("latin1");
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP")
    return { mime: "image/webp", kind: "image" };
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a"))
    return { mime: "image/gif", kind: "image" };
  if (startsWith(head, EBML)) return { mime: "video/webm", kind: "video" };
  const atom = ascii.slice(4, 8);
  if (atom === "ftyp" && head.length >= 12)
    return {
      mime: ascii.slice(8, 12) === "qt  " ? "video/quicktime" : "video/mp4",
      kind: "video",
    };
  if (QUICKTIME_ATOMS.has(atom)) return { mime: "video/quicktime", kind: "video" };
  return null;
}
