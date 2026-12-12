// Spike S3: byte-range streaming from an open file handle (spec 12.2).
import { open } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { parseRange } from "@/server/http/range";
import { SPIKE_DATA, spikeGuard } from "../../../guard";
import { handleStats } from "../../stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NAME = /^[a-z0-9-]+\.(mp4|mov|webm|bin)$/;
const MIME: Record<string, string> = {
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  bin: "application/octet-stream",
};

type Ctx = { params: Promise<{ name: string }> };

async function serve(request: Request, ctx: Ctx, headOnly: boolean): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const { name } = await ctx.params;
  if (!NAME.test(name)) return new Response("Not found", { status: 404 });

  const stats = handleStats();
  let handle;
  try {
    handle = await open(path.join(SPIKE_DATA, "s3", name), "r");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  stats.opened++;
  const close = async () => {
    stats.closed++;
    await handle.close().catch(() => undefined);
  };

  const size = (await handle.stat()).size;
  const ext = name.split(".").pop()!;
  const base: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Content-Type": MIME[ext]!,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const range = parseRange(request.headers.get("range"), size);

  if (range.kind === "unsatisfiable") {
    await close();
    return new Response(null, {
      status: 416,
      headers: { ...base, "Content-Range": `bytes */${size}` },
    });
  }

  const start = range.kind === "partial" ? range.start : 0;
  const end = range.kind === "partial" ? range.end : size - 1;
  const headers: Record<string, string> = {
    ...base,
    "Content-Length": String(size === 0 ? 0 : end - start + 1),
  };
  const status = range.kind === "partial" ? 206 : 200;
  if (range.kind === "partial") headers["Content-Range"] = `bytes ${start}-${end}/${size}`;

  if (headOnly || size === 0) {
    await close();
    return new Response(null, { status, headers });
  }

  // autoClose closes the handle when the stream ends or is destroyed.
  const stream = handle.createReadStream({
    start,
    end,
    autoClose: true,
    highWaterMark: 256 * 1024,
  });
  let closed = false;
  stream.once("close", () => {
    if (!closed) {
      closed = true;
      stats.closed++;
    }
  });
  request.signal.addEventListener("abort", () => {
    stats.aborts++;
    stream.destroy();
  });
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers });
}

export function GET(request: Request, ctx: Ctx) {
  return serve(request, ctx, false);
}

export function HEAD(request: Request, ctx: Ctx) {
  return serve(request, ctx, true);
}
