// What is inside a video: container, codecs, size and length (spec 11.4).
import { execFile } from "node:child_process";
import type { FileHandle } from "node:fs/promises";
import type { VideoInfo } from "@/shared/playback";
import { isProtected } from "../files/protection";

const PROBE_TIMEOUT_MS = 10_000;
/** Counting the frames of a bare video stream reads the whole file. */
const COUNT_TIMEOUT_MS = 30_000;

/** Bits per second and frames per second are null when the file does not say. */
export type VideoProbe = VideoInfo & {
  interlaced: boolean;
  /** Time of the first packet in the file's own clock. MPEG-TS files often start at 1.4 s. */
  startSeconds: number;
  bitRate: number | null;
  videoBitRate: number | null;
  audioBitRate: number | null;
  frameRate: number | null;
  /** The picture as shown: rotation and the shape of its pixels applied. */
  displayWidth: number | null;
  displayHeight: number | null;
};

type Output = {
  format?: { format_name?: string; duration?: string; start_time?: string; bit_rate?: string };
  streams?: {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    field_order?: string;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    bit_rate?: string;
    nb_read_packets?: string;
    /** Matroska keeps bitrates here. */
    tags?: { BPS?: string };
    sample_aspect_ratio?: string;
    side_data_list?: { rotation?: number }[];
    disposition?: { attached_pic?: number };
  }[];
};

/** The error text can contain the path, so callers only ever see that it failed. */
export function runTool(
  exe: string,
  args: string[],
  timeout: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      /*turbopackIgnore: true*/ exe,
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
      (err, stdout) => (err ? reject(new Error("Video tool failed")) : resolve(stdout)),
    );
  });
}

async function ffprobe(
  exe: string,
  args: string[],
  file: string,
  ms: number,
  signal?: AbortSignal,
) {
  const out = await runTool(
    exe,
    ["-v", "error", "-protocol_whitelist", "file", ...args, "-of", "json", file],
    ms,
    signal,
  );
  return JSON.parse(out.toString("utf8")) as Output;
}

/**
 * Below this many bits per second, the stated length is wrong. The clock of a DVD can start again
 * in the middle of a file, which then seems to last 26 hours.
 */
const LOWEST_BIT_RATE = 50_000;

/** The number of frames at their rate, for streams without a usable clock. */
async function countedDuration(exe: string, file: string, signal?: AbortSignal) {
  const { streams } = await ffprobe(
    exe,
    [
      "-count_packets",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=nb_read_packets,avg_frame_rate",
    ],
    file,
    COUNT_TIMEOUT_MS,
    signal,
  );
  const [frames, per] = (streams?.[0]?.avg_frame_rate ?? "").split("/").map(Number);
  return (Number(streams?.[0]?.nb_read_packets) * (per ?? NaN)) / (frames ?? NaN);
}

/** Rejects for files that cannot be read as media. */
export async function probeVideo(
  exe: string,
  opened: { handle: FileHandle; path: string; type: { mime: string } },
  sizeBytes: number,
  signal?: AbortSignal,
): Promise<VideoProbe> {
  const { format, streams = [] } = await ffprobe(
    exe,
    [
      "-show_entries",
      "format=format_name,duration,start_time,bit_rate:stream=codec_type,codec_name,width,height,field_order,avg_frame_rate,r_frame_rate,bit_rate,sample_aspect_ratio:stream_tags=BPS:stream_side_data=rotation:stream_disposition=attached_pic",
    ],
    opened.path,
    PROBE_TIMEOUT_MS,
    signal,
  );
  // The cover of an audio file is stored as a video stream.
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === "audio");
  // FFprobe accepts a file whose first bytes are right even if nothing after them is.
  if (!video && !audio) throw new Error("No streams");
  const container = format?.format_name ?? "";
  let seconds = Number(format?.duration);
  const noClock =
    container === "mpegvideo" ||
    (["mpeg", "mpegts"].includes(container) && (sizeBytes * 8) / seconds < LOWEST_BIT_RATE);
  // On a slow drive this can take too long. The length is then unknown; the rest still holds.
  if (noClock) seconds = await countedDuration(exe, opened.path, signal).catch(() => NaN);
  return {
    container,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio ? (audio.codec_name ?? "unknown") : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
    durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
    protected: await isProtected(opened.handle, opened.type.mime, sizeBytes),
    interlaced: !["progressive", "unknown", undefined].includes(video?.field_order),
    startSeconds: positive(Number(format?.start_time)) ?? 0,
    bitRate: positive(Number(format?.bit_rate)),
    videoBitRate: video ? streamBitRate(video) : null,
    audioBitRate: audio ? streamBitRate(audio) : null,
    frameRate: video ? (rate(video.avg_frame_rate) ?? rate(video.r_frame_rate)) : null,
    ...shown(video),
  };
}

/** FFmpeg turns the picture before any filter, so this is the size that filters see. */
function shown(video: NonNullable<Output["streams"]>[number] | undefined) {
  if (!video?.width || !video.height) return { displayWidth: null, displayHeight: null };
  const [x, y] = (video.sample_aspect_ratio ?? "").split(":").map(Number);
  const pixel = x && y ? x / y : 1;
  const width = Math.round(video.width * pixel);
  const turned = video.side_data_list?.some((d) => Math.abs(d.rotation ?? 0) % 180 === 90);
  return turned
    ? { displayWidth: video.height, displayHeight: width }
    : { displayWidth: width, displayHeight: video.height };
}

const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : null);

const streamBitRate = (s: { bit_rate?: string; tags?: { BPS?: string } }) =>
  positive(Number(s.bit_rate)) ?? positive(Number(s.tags?.BPS));

/** "30000/1001" as 29.97. "0/0" and rates above 240 are not usable. */
function rate(text: string | undefined): number | null {
  const [frames, per] = (text ?? "").split("/").map(Number);
  const fps = positive((frames ?? NaN) / (per ?? NaN));
  return fps !== null && fps <= 240 ? fps : null;
}
