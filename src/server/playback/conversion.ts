// Converts a video while it is being watched (spec 12.3). One FFmpeg process writes H.264 and AAC
// to a pipe; nothing is written to disk and the original is only read. When enough is ready for
// the player, the pipe is no longer emptied, and FFmpeg waits by itself.
import { spawn, type ChildProcess } from "node:child_process";
import { runTool } from "./probe";
import { TsSegmenter } from "./tsSegments";

export const SEGMENT_S = 4;
/** Segments made in advance, and kept behind for a player that asks again. */
const AHEAD = 6;
const BEHIND = 2;
/** A request this far past the newest segment waits for it. Further away, a new start is quicker. */
const WORTH_WAITING = 2;
/** The player asks for nothing while it is paused. Going on later costs a second. */
const IDLE_MS = 30_000;
const LONGEST_SIDE = 1920;
/**
 * MPEG streams have no index, so a seek lands anywhere and the picture begins at the next
 * keyframe. Start earlier than any usual distance between keyframes, and cut: MPEG-1 and MPEG-2
 * have two a second, H.264 and H.265 often one in ten seconds.
 */
const NO_INDEX = new Set(["mpeg", "mpegts"]);
const prerollSeconds = (source: Source) =>
  !NO_INDEX.has(source.container) ? 0 : /^mpeg[12]video$/.test(source.videoCodec) ? 2 : 12;

export type Source = {
  ffmpeg: string;
  file: string;
  container: string;
  videoCodec: string;
  interlaced: boolean;
};

type Encoder = "h264_qsv" | "libx264";

const ENCODERS: Record<Encoder, string[]> = {
  // prettier-ignore
  h264_qsv: ["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "23", "-forced_idr", "1", "-bf", "0"],
  libx264: ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "21", "-sc_threshold", "0"],
};

/** Intel graphics leave the processor free, if this PC has them. */
export async function availableEncoders(ffmpeg: string): Promise<Encoder[]> {
  // prettier-ignore
  const test = ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "color=s=640x360:d=0.2",
    "-c:v", "h264_qsv", "-f", "null", "-"];
  return runTool(ffmpeg, test, 10_000).then(
    () => ["h264_qsv", "libx264"],
    () => ["libx264"],
  );
}

export function conversionArgs(source: Source, encoder: Encoder, segment: number): string[] {
  const at = segment * SEGMENT_S;
  const preroll = Math.min(at, prerollSeconds(source));
  const scale = `min(1,${LONGEST_SIDE}/max(iw*sar,ih))`;
  const filters = [
    // Browsers show the comb lines of interlaced video as they are.
    ...(source.interlaced ? ["bwdif=mode=send_frame"] : []),
    `scale=w='2*trunc(iw*sar*${scale}/2)':h='2*trunc(ih*${scale}/2)':flags=fast_bilinear:out_range=tv`,
    "setsar=1",
    "format=yuv420p",
  ];
  // prettier-ignore
  return [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
    ...(at - preroll > 0 ? ["-ss", String(at - preroll)] : []), "-i", source.file,
    ...(preroll > 0 ? ["-ss", String(preroll)] : []),
    // "V" leaves out cover pictures.
    "-map", "0:V:0", "-map", "0:a:0?",
    "-vf", filters.join(","), "-fpsmax", "60",
    ...ENCODERS[encoder], "-maxrate", "12M", "-bufsize", "24M",
    // Every segment starts with a keyframe, and there are no others.
    "-g", "99999", "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_S})`,
    "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000",
    "-muxdelay", "0", "-muxpreload", "0", "-output_ts_offset", String(at),
    "-f", "mpegts", "pipe:1",
  ];
}

type Waiter = { segment: number; resolve: (data: Buffer | null) => void };

export class Conversion {
  private child: ChildProcess | null = null;
  private readonly segments = new Map<number, Buffer>();
  private readonly waiters = new Set<Waiter>();
  private next: number;
  private wanted: number;
  private state: "running" | "ended" | "failed" | "stopped" = "running";
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly source: Source,
    private readonly encoders: Encoder[],
    private readonly first: number,
  ) {
    this.next = first;
    this.wanted = first;
    this.start();
  }

  get stopped(): boolean {
    return this.state === "stopped";
  }

  /** Whether the segment is here or will be soon. */
  covers(segment: number): boolean {
    if (this.state === "stopped") return false;
    if (this.segments.has(segment)) return true;
    if (segment < this.next) return false;
    return this.state !== "running" || segment < this.next + WORTH_WAITING;
  }

  /**
   * The segment; an empty one past the end, when the sound is longer than the picture; or null
   * when it cannot be made or is no longer wanted.
   */
  get(segment: number, signal: AbortSignal): Promise<Buffer | null> {
    this.wanted = segment;
    this.keepAlive();
    for (const n of this.segments.keys()) if (n < segment - BEHIND) this.segments.delete(n);
    this.child?.stdout?.resume();
    const ready = this.answer(segment);
    if (ready !== undefined) return Promise.resolve(ready);
    return new Promise((resolve) => {
      const waiter: Waiter = { segment, resolve };
      this.waiters.add(waiter);
      signal.addEventListener(
        "abort",
        () => {
          this.waiters.delete(waiter);
          resolve(null);
        },
        { once: true },
      );
    });
  }

  stop(): void {
    this.state = "stopped";
    clearTimeout(this.idle);
    this.child?.kill();
    this.segments.clear();
    this.settle();
  }

  private answer(segment: number): Buffer | null | undefined {
    const data = this.segments.get(segment);
    if (data) return data;
    if (this.state === "running") return undefined;
    return this.state === "ended" ? Buffer.alloc(0) : null;
  }

  private settle(): void {
    for (const waiter of this.waiters) {
      const data = this.answer(waiter.segment);
      if (data === undefined) continue;
      this.waiters.delete(waiter);
      waiter.resolve(data);
    }
  }

  private keepAlive(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref();
  }

  private start(attempt = 0): void {
    this.keepAlive();
    const segmenter = new TsSegmenter();
    const child = spawn(
      /*turbopackIgnore: true*/ this.source.ffmpeg,
      conversionArgs(this.source, this.encoders[attempt]!, this.first),
      { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] },
    );
    this.child = child;
    const add = (data: Buffer) => {
      this.segments.set(this.next++, data);
      this.settle();
      if (this.next > this.wanted + AHEAD) child.stdout.pause();
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (this.state === "running") segmenter.push(chunk).forEach(add);
    });
    child.on("error", () => {}); // "close" follows
    child.on("close", (code) => {
      if (this.state !== "running") return;
      const last = segmenter.end();
      if (last) add(last);
      const nothing = this.next === this.first;
      if (nothing && code !== 0 && attempt + 1 < this.encoders.length)
        return this.start(attempt + 1);
      // A damaged file is played as far as it goes. Nothing at all after a seek is just the end.
      this.state = nothing && (code !== 0 || this.first === 0) ? "failed" : "ended";
      this.settle();
    });
  }
}

// One conversion for the whole app, on globalThis like the catalogue connection (spec 3.2).
type Running = { mediaId: string; conversion: Conversion };
const g = globalThis as unknown as {
  __lmvConversion?: Running;
  __lmvEncoders?: { ffmpeg: string; encoders: Promise<Encoder[]> };
};

export async function convertedSegment(
  mediaId: string,
  source: Source,
  segment: number,
  signal: AbortSignal,
): Promise<Buffer | null> {
  if (g.__lmvEncoders?.ffmpeg !== source.ffmpeg)
    g.__lmvEncoders = { ffmpeg: source.ffmpeg, encoders: availableEncoders(source.ffmpeg) };
  const encoders = await g.__lmvEncoders.encoders;
  if (signal.aborted) return null;
  let running = g.__lmvConversion;
  if (running?.mediaId !== mediaId || !running.conversion.covers(segment)) {
    running?.conversion.stop();
    running = { mediaId, conversion: new Conversion(source, encoders, segment) };
    g.__lmvConversion = running;
  }
  return running.conversion.get(segment, signal);
}

/** The viewer has left the video. */
export function stopConversion(mediaId: string): void {
  if (g.__lmvConversion?.mediaId !== mediaId) return;
  g.__lmvConversion.conversion.stop();
  g.__lmvConversion = undefined;
}
