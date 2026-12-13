// File type detection from the first bytes (spec 11.5). The extension is never trusted.
import { open } from "node:fs/promises";
import type { MediaKind } from "@/shared/mediaTypes";

export type DetectedType = { mime: string; kind: MediaKind };

/** Enough for five packets of a transport stream and the first pages of an Ogg file. */
export const SIGNATURE_BYTES = 4096;

const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const ASF = Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex");
/** The first partition of an MXF file. Other data may come before it. */
const MXF = Buffer.from("060e2b34020501010d01020101", "hex");
const MPEG_PROGRAM = Buffer.from([0x00, 0x00, 0x01, 0xba]);
const MPEG_VIDEO = Buffer.from([0x00, 0x00, 0x01, 0xb3]);
const QUICKTIME_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip"]);
/** First bytes of the video streams that can be in an Ogg file: Theora, VP8 and Dirac. */
const OGG_VIDEO = ["\x80theora", "OVP80", "BBCD"];

const startsWith = (head: Buffer, magic: Buffer) =>
  head.length >= magic.length && head.subarray(0, magic.length).equals(magic);

const video = (mime: string): DetectedType => ({ mime, kind: "video" });

/** Every packet starts with the letter G. Cameras put a time code of 4 bytes before each. */
function isTransportStream(head: Buffer): boolean {
  for (const size of [188, 192])
    for (let start = 0; start < size && start + 4 * size < head.length; start++)
      if ([0, 1, 2, 3, 4].every((i) => head[start + i * size] === 0x47)) return true;
  return false;
}

/** Returns null for anything outside the spec's table. */
export function detectType(head: Buffer): DetectedType | null {
  if (startsWith(head, JPEG)) return { mime: "image/jpeg", kind: "image" };
  if (startsWith(head, PNG)) return { mime: "image/png", kind: "image" };
  const ascii = head.toString("latin1");
  if (ascii.startsWith("RIFF")) {
    const form = ascii.slice(8, 12);
    if (form === "WEBP") return { mime: "image/webp", kind: "image" };
    return form === "AVI " ? video("video/x-msvideo") : null;
  }
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a"))
    return { mime: "image/gif", kind: "image" };
  if (startsWith(head, EBML))
    return video(ascii.slice(0, 64).includes("matroska") ? "video/x-matroska" : "video/webm");
  const atom = ascii.slice(4, 8);
  if (atom === "ftyp" && head.length >= 12)
    return video(ascii.slice(8, 12) === "qt  " ? "video/quicktime" : "video/mp4");
  if (QUICKTIME_ATOMS.has(atom)) return video("video/quicktime");
  if (startsWith(head, ASF)) return video("video/x-ms-asf");
  if (startsWith(head, MPEG_PROGRAM) || startsWith(head, MPEG_VIDEO)) return video("video/mpeg");
  if (ascii.startsWith("FLV\x01")) return video("video/x-flv");
  if (ascii.startsWith("OggS"))
    return OGG_VIDEO.some((codec) => ascii.includes(codec)) ? video("video/ogg") : null;
  if (head.includes(MXF)) return video("application/mxf");
  if (isTransportStream(head)) return video("video/mp2t");
  return null;
}

/** For the scan, which has not opened the file. */
export async function detectFile(file: string): Promise<DetectedType | null> {
  const handle = await open(file, "r");
  try {
    const head = Buffer.alloc(SIGNATURE_BYTES);
    const { bytesRead } = await handle.read(head, 0, SIGNATURE_BYTES, 0);
    return detectType(head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
