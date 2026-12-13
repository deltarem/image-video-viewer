// Streams an original with byte ranges (spec 12.2). Takes over the file handle and always closes it.
import type { FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";
import { parseRange } from "./range";

const CHUNK = 256 * 1024;

export async function contentResponse(
  request: Request,
  file: { handle: FileHandle; mime: string; size: number },
): Promise<Response> {
  const { handle, mime, size } = file;
  const headers: Record<string, string> = { "Accept-Ranges": "bytes", "Content-Type": mime };
  const range = parseRange(request.headers.get("range"), size);

  let status = 200;
  let [start, end] = [0, size - 1];
  if (range.kind === "unsatisfiable") {
    status = 416;
    headers["Content-Range"] = `bytes */${size}`;
  } else if (range.kind === "partial") {
    status = 206;
    ({ start, end } = range);
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  if (status === 416 || request.method === "HEAD" || size === 0) {
    await handle.close();
    return new Response(null, { status, headers });
  }

  // Closes the handle when the stream ends or is destroyed.
  const stream = handle.createReadStream({ start, end, autoClose: true, highWaterMark: CHUNK });
  // A file that fails half-way ends the response; without a listener it would end the process.
  stream.on("error", () => {});
  const body = Readable.toWeb(stream) as ReadableStream;
  // Browsers cancel many requests while seeking, often before this point. "abort" has then fired
  // already and a listener alone would never run. Nothing may be awaited between the check and
  // the listener (spike S3).
  if (request.signal.aborted) stream.destroy();
  else request.signal.addEventListener("abort", () => stream.destroy(), { once: true });
  return new Response(body, { status, headers });
}
