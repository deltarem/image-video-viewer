// When a photo or video was taken (spec 6.8), read from the file itself.
//
// Dates are kept as the clock on the wall showed them, written as if that were UTC. Cameras store
// no time zone, and a photo taken on 1 May stays in May wherever the app runs.
import type { FileHandle } from "node:fs/promises";
import { boxes, readAt } from "./boxes";

const HEAD_BYTES = 64 * 1024;
/** Photo data is split into many chunks. The date comes before or right after it. */
const MAX_CHUNKS = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Seconds between the start of 1904, where MP4 counts from, and 1970. */
const SINCE_1904 = 2_082_844_800;
/** Cameras without a set clock write 1904 or 1970. No digital video is older than this. */
const FIRST_VIDEO_MS = Date.UTC(1990, 0, 1);
const FIRST_PHOTO_YEAR = 1826;

/** The same moment on this PC's clock. */
export const wallClock = (ms: number): number => ms - new Date(ms).getTimezoneOffset() * 60_000;

/** "2002:04:17 20:15:00" */
function parseExifDate(text: string): number | null {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(text);
  if (!m) return null;
  const [year = 0, month = 0, day = 0, hour, minute, second] = m.slice(1).map(Number);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  // "0000:00:00" and "2002:13:45" are in real files, and so are dates in the future.
  const exists = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return exists && year >= FIRST_PHOTO_YEAR && ms < wallClock(Date.now()) + DAY_MS ? ms : null;
}

const EXIF_IFD = 0x8769;
/** Taken, digitised, changed: the first one that makes sense is used. */
const DATE_TAGS = [0x9003, 0x9004, 0x0132];

/** `tiff` starts at the byte order mark. */
export function exifDate(tiff: Buffer): number | null {
  const order = tiff.toString("latin1", 0, 2);
  if (tiff.length < 8 || (order !== "II" && order !== "MM")) return null;
  const little = order === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const found = new Map<number, number>();
  /** Returns where the directory with the camera's details is. */
  const directory = (at: number): number | null => {
    if (at + 2 > tiff.length) return null;
    let details: number | null = null;
    for (let i = u16(at), entry = at + 2; i > 0 && entry + 12 <= tiff.length; i--, entry += 12) {
      const tag = u16(entry);
      const value = u32(entry + 8);
      if (tag === EXIF_IFD) details = value;
      if (!DATE_TAGS.includes(tag)) continue;
      const date = parseExifDate(tiff.toString("latin1", value, value + 19));
      if (date !== null) found.set(tag, date);
    }
    return details;
  };
  const details = directory(u32(4));
  if (details !== null) directory(details);
  for (const tag of DATE_TAGS) if (found.has(tag)) return found.get(tag)!;
  return null;
}

const EXIF_MARK = "Exif\0\0";
const isMarked = (data: Buffer) => data.toString("latin1", 0, 6) === EXIF_MARK;

/** Walks the segments before the picture. */
async function jpegDate(handle: FileHandle): Promise<number | null> {
  const head = await readAt(handle, HEAD_BYTES, 0);
  for (let at = 2; at + 4 <= head.length && head[at] === 0xff;) {
    const marker = head[at + 1]!;
    if (marker === 0xda) break; // the picture itself
    const length = head.readUInt16BE(at + 2);
    const data = head.subarray(at + 4, at + 2 + length);
    if (marker === 0xe1 && isMarked(data)) return exifDate(data.subarray(6));
    at += 2 + length;
  }
  return null;
}

/** PNG and WebP both consist of named chunks. */
async function chunkDate(handle: FileHandle, png: boolean): Promise<number | null> {
  for (let at = png ? 8 : 12, n = 0; n < MAX_CHUNKS; n++) {
    const head = await readAt(handle, 8, at);
    if (head.length < 8) return null;
    const length = png ? head.readUInt32BE(0) : head.readUInt32LE(4);
    const type = png ? head.toString("latin1", 4, 8) : head.toString("latin1", 0, 4);
    if (type === (png ? "eXIf" : "EXIF")) {
      const data = await readAt(handle, Math.min(length, HEAD_BYTES), at + 8);
      return exifDate(isMarked(data) ? data.subarray(6) : data);
    }
    at += 8 + length + (png ? 4 : length & 1);
  }
  return null;
}

/** The movie header of an MP4 or QuickTime file. Its clock is meant to be UTC. */
async function movieDate(handle: FileHandle, sizeBytes: number): Promise<number | null> {
  for await (const movie of boxes(handle, 0, sizeBytes)) {
    if (movie.type !== "moov") continue;
    for await (const box of boxes(handle, movie.start, movie.end)) {
      if (box.type !== "mvhd") continue;
      const data = await readAt(handle, 12, box.start);
      if (data.length < 12) return null;
      const seconds = data[0] === 1 ? Number(data.readBigUInt64BE(4)) : data.readUInt32BE(4);
      const utc = (seconds - SINCE_1904) * 1000;
      return utc >= FIRST_VIDEO_MS && utc < Date.now() + DAY_MS ? wallClock(utc) : null;
    }
    return null;
  }
  return null;
}

/** Null when the file does not say. */
export async function takenDate(
  handle: FileHandle,
  mime: string,
  sizeBytes: number,
): Promise<number | null> {
  switch (mime) {
    case "image/jpeg":
      return jpegDate(handle);
    case "image/png":
    case "image/webp":
      return chunkDate(handle, mime === "image/png");
    case "video/mp4":
    case "video/quicktime":
      return movieDate(handle, sizeBytes);
    default:
      return null;
  }
}
