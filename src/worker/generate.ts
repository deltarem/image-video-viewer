// Thumbnail generators (spec 11.3, 11.4). Both return a WebP of at most 360 x 360 pixels.
import { execFile } from "node:child_process";
import type { FileHandle } from "node:fs/promises";
import sharp from "sharp";

const SIZE = 360;
const WEBP_QUALITY = 75;
const IMAGE_TIMEOUT_S = 15;
const PROBE_TIMEOUT_MS = 10_000;
const EXTRACT_TIMEOUT_MS = 20_000;
/** Compressed size. Sharp's own limit of 268 million pixels bounds the decoded size. */
const MAX_IMAGE_BYTES = 512 * 1024 * 1024;

export type VideoTools = { ffmpeg: string; ffprobe: string };

function encode(input: Buffer): Promise<Buffer> {
  // A photo that was cut off while copying still shows the part that is there, as in the browser.
  // Files without any picture data are rejected whatever this says.
  return sharp(input, { failOn: "none" })
    .timeout({ seconds: IMAGE_TIMEOUT_S })
    .autoOrient()
    .resize(SIZE, SIZE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();
}

/** Reads through the verified handle, so the bytes decoded are the bytes that were checked. */
export async function imageThumbnail(handle: FileHandle, sizeBytes: number): Promise<Buffer> {
  if (sizeBytes > MAX_IMAGE_BYTES) throw new Error("Image file too large");
  const data = Buffer.allocUnsafe(sizeBytes);
  let offset = 0;
  while (offset < sizeBytes) {
    const { bytesRead } = await handle.read(data, offset, sizeBytes - offset, offset);
    if (bytesRead === 0) throw new Error("Image file ended early");
    offset += bytesRead;
  }
  return encode(data);
}

function run(exe: string, args: string[], timeout: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      args,
      {
        encoding: "buffer",
        windowsHide: true,
        shell: false,
        timeout,
        signal,
        killSignal: "SIGKILL",
        maxBuffer: 32 * 1024 * 1024,
      },
      // The error text can contain the path, so callers only ever see that it failed.
      (err, stdout) => (err ? reject(new Error("Video tool failed")) : resolve(stdout)),
    );
  });
}

/** Duration in ms, or null when the container does not state one. Rejects for unreadable files. */
export async function probeDuration(
  ffprobe: string,
  file: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const out = await run(
    ffprobe,
    // prettier-ignore
    ["-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=duration", "-of", "json", file],
    PROBE_TIMEOUT_MS,
    signal,
  );
  const parsed = JSON.parse(out.toString("utf8")) as { format?: { duration?: string } };
  const seconds = Number(parsed.format?.duration);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
}

async function extractFrame(
  ffmpeg: string,
  file: string,
  seconds: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  const frame = await run(
    ffmpeg,
    // prettier-ignore
    [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
      "-ss", seconds.toFixed(3), "-i", file, "-frames:v", "1",
      "-vf", `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease`,
      "-f", "image2pipe", "-c:v", "png", "-",
    ],
    EXTRACT_TIMEOUT_MS,
    signal,
  );
  // Seeking past the last frame succeeds with no output.
  if (!frame.length) throw new Error("No frame");
  return frame;
}

export async function videoThumbnail(
  tools: VideoTools,
  file: string,
  durationMs: number | null,
  signal?: AbortSignal,
): Promise<Buffer> {
  const at = durationMs ? Math.min((durationMs / 1000) * 0.1, 5) : 0;
  let frame: Buffer;
  try {
    frame = await extractFrame(tools.ffmpeg, file, at, signal);
  } catch (err) {
    if (at === 0 || signal?.aborted) throw err;
    frame = await extractFrame(tools.ffmpeg, file, 0, signal);
  }
  return encode(frame);
}
