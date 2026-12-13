// The boxes ("atoms") that MP4 and QuickTime files are made of.
import type { FileHandle } from "node:fs/promises";

export type Box = { type: string; start: number; end: number };

/** Files with more than this at one level are not worth reading on. */
const MAX_BOXES = 2000;

export async function readAt(
  handle: FileHandle,
  length: number,
  position: number,
): Promise<Buffer> {
  const data = Buffer.alloc(length);
  const { bytesRead } = await handle.read(data, 0, length, position);
  return data.subarray(0, bytesRead);
}

/** The boxes between two positions. `start` and `end` are those of the content. */
export async function* boxes(handle: FileHandle, from: number, to: number): AsyncGenerator<Box> {
  for (let at = from, n = 0; at + 8 <= to && n < MAX_BOXES; n++) {
    const head = await readAt(handle, 16, at);
    if (head.length < 8) return;
    let length = head.readUInt32BE(0);
    let header = 8;
    if (length === 1 && head.length === 16) {
      length = Number(head.readBigUInt64BE(8));
      header = 16;
    } else if (length === 0) length = to - at;
    if (length < header) return;
    yield {
      type: head.toString("latin1", 4, 8),
      start: at + header,
      end: Math.min(at + length, to),
    };
    at += length;
  }
}
