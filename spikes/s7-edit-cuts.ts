// Spike S7 (spec 18.11): cutting several sections out of a video, copied ("Keep original
// quality") and encoded ("Exact"), for each container of spec 18.6.
//
// The source shows a different picture in every frame (testsrc2), and its sound is a tone that
// rises by 400 Hz a second, so any moment of the result tells where in the source it came from:
// the picture by matching frames, the sound by its pitch. That gives where each cut landed, for
// picture and sound separately, and how far they drift apart.
//
// Run: npx tsx spikes/s7-edit-cuts.ts [--out <folder>]
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const FPS = 30;
const LENGTH = 20;
/** Kept parts, in seconds. Removed: 3.3 to 7.7 and 12.2 to 15.9. */
/** `--keep 7.7-12.2` tries other parts. */
const keepArg = process.argv[process.argv.indexOf("--keep") + 1];
const KEEP: [number, number][] = process.argv.includes("--keep")
  ? keepArg!.split(",").map((r) => r.split("-").map(Number) as [number, number])
  : [
      [0, 3.3],
      [7.7, 12.2],
      [15.9, LENGTH],
    ];
const EXPECTED = KEEP.reduce((sum, [a, b]) => sum + b - a, 0);
const W = 16;
const H = 9;

type Case = { file: string; video: string[]; audio: string[]; extra?: string[] };
const x264 = ["-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-pix_fmt", "yuv420p"];
const CASES: Case[] = [
  { file: "h264.mp4", video: x264, audio: ["-c:a", "aac"] },
  { file: "h264.mov", video: x264, audio: ["-c:a", "aac"] },
  { file: "h264.m4v", video: x264, audio: ["-c:a", "aac"] },
  { file: "h264.3gp", video: x264, audio: ["-c:a", "aac"] },
  { file: "h264.mkv", video: x264, audio: ["-c:a", "aac"] },
  {
    file: "hevc.mkv",
    video: ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "keyint=60:log-level=none"],
    audio: ["-c:a", "aac"],
  },
  {
    file: "vp9.webm",
    video: ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-g", "60"],
    audio: ["-c:a", "libopus"],
  },
  { file: "camera.mts", video: x264, audio: ["-c:a", "ac3"] },
  { file: "camera.m2ts", video: x264, audio: ["-c:a", "ac3"], extra: ["-mpegts_m2ts_mode", "1"] },
];

function run(tool: string, args: string[]): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) =>
    execFile(
      tool,
      args,
      { encoding: "buffer", maxBuffer: 1 << 30, windowsHide: true },
      (err, stdout, stderr) =>
        err
          ? reject(new Error(stderr.toString() || err.message))
          : resolve({ stdout, stderr: stderr.toString() }),
    ),
  );
}
const ffmpeg = (args: string[]) =>
  run("ffmpeg", ["-nostdin", "-hide_banner", "-v", "error", ...args]);

async function makeSource(dir: string, c: Case): Promise<string> {
  const file = path.join(dir, c.file);
  // prettier-ignore
  await ffmpeg([
    "-f", "lavfi", "-i", `testsrc2=s=1280x720:r=${FPS}:d=${LENGTH}`,
    "-f", "lavfi", "-i", `aevalsrc=sin(2*PI*(300*t+200*t*t)):s=48000:d=${LENGTH}`,
    ...c.video, ...c.audio, "-b:a", "192k", ...(c.extra ?? []), "-y", file,
  ]);
  return file;
}

/** Every shown frame of a video as a tiny grey picture, with its time. */
async function frames(file: string): Promise<{ times: number[]; pictures: Buffer[] }> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "frame=pts_time",
    "-of",
    "csv=p=0",
    file,
  ]);
  const times = stdout.toString().trim().split(/\r?\n/).map(Number);
  // prettier-ignore
  const raw = (await ffmpeg(["-i", file, "-map", "0:v:0", "-fps_mode", "passthrough",
    "-vf", `scale=${W}:${H},format=gray`, "-f", "rawvideo", "pipe:1"])).stdout;
  const pictures: Buffer[] = [];
  for (let i = 0; i + W * H <= raw.length; i += W * H) pictures.push(raw.subarray(i, i + W * H));
  return { times: times.slice(0, pictures.length), pictures };
}

/** The sound as mono samples at 48 kHz, and the time of its first sample. */
async function sound(file: string): Promise<{ start: number; samples: Float32Array }> {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-show_entries",
    "stream=start_time",
    "-of",
    "csv=p=0",
    file,
  ]);
  // prettier-ignore
  const raw = (await ffmpeg(["-i", file, "-map", "0:a:0", "-ac", "1", "-ar", "48000",
    "-f", "f32le", "pipe:1"])).stdout;
  const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  return { start: Number(stdout.toString().trim()) || 0, samples };
}

/** Source time of the tone around `at` seconds: from its pitch, over 50 ms. */
function toneTime(s: { start: number; samples: Float32Array }, at: number): number | null {
  const from = Math.round((at - s.start - 0.025) * 48000);
  const to = from + 2400;
  if (from < 0 || to >= s.samples.length) return null;
  const crossings: number[] = [];
  for (let i = from; i < to; i++) {
    const [a, b] = [s.samples[i]!, s.samples[i + 1]!];
    if (a <= 0 && b > 0) crossings.push(i + a / (a - b));
  }
  if (crossings.length < 3) return null;
  const hz = (crossings.length - 1) / ((crossings.at(-1)! - crossings[0]!) / 48000);
  return (hz - 300) / 400;
}

const nearest = (picture: Buffer, source: Buffer[]) => {
  let [best, bestDiff] = [0, Infinity];
  source.forEach((s, j) => {
    let diff = 0;
    for (let k = 0; k < picture.length; k++) diff += Math.abs(picture[k]! - s[k]!);
    if (diff < bestDiff) [best, bestDiff] = [j, diff];
  });
  return best;
};

type Result = {
  file: string;
  mode: string;
  ms: number;
  length: number;
  videoRanges: string;
  audioRanges: string;
  driftMs: { median: number; max: number };
  /** Median drift in each part of the result, in ms. */
  partDriftMs: number[];
  errors: string;
};

/** Ranges of source time found in a list of (result time, source time), split where it jumps. */
function ranges(points: [number, number][], tolerance: number): [number, number][] {
  const out: [number, number][] = [];
  let start = points[0]!;
  let last = points[0]!;
  for (const p of points.slice(1)) {
    if (Math.abs(p[1] - last[1] - (p[0] - last[0])) > tolerance) {
      out.push([start[1], last[1]]);
      start = p;
    }
    last = p;
  }
  out.push([start[1], last[1]]);
  return out;
}
const show = (r: [number, number][]) =>
  r.map(([a, b]) => `${a.toFixed(2)}-${b.toFixed(2)}`).join(" ");

async function measure(file: string, mode: string, ms: number, source: Buffer[]): Promise<Result> {
  const { times, pictures } = await frames(file);
  const tone = await sound(file);
  const video: [number, number][] = pictures.map((p, i) => [times[i]!, nearest(p, source) / FPS]);
  const audio: [number, number][] = [];
  for (let t = tone.start + 0.03; t < tone.start + tone.samples.length / 48000 - 0.03; t += 0.02) {
    const at = toneTime(tone, t);
    if (at !== null) audio.push([t, at]);
  }
  // Drift: tone time minus picture time at the same moment, away from the joins.
  const videoJumps = ranges(video, 0.1);
  const drift: number[] = [];
  for (const [t, v] of video) {
    const a = toneTime(tone, t);
    // The 50 ms window of the tone needs both sides of it from one part.
    const nearJoin = videoJumps.some(
      ([start, end]) => Math.abs(v - end) < 0.1 || Math.abs(v - start) < 0.1,
    );
    if (a !== null && !nearJoin && v > 0.1) drift.push(Math.abs(a - v) * 1000);
  }
  const partDriftMs = videoJumps
    .filter(([s, e]) => e - s > 0.5)
    .map(([s, e]) => {
      const inPart = video
        .filter(([, v]) => v > s + 0.1 && v < e - 0.1)
        .map(([t, v]) => toneTime(tone, t)! - v)
        .filter((d) => !Number.isNaN(d))
        .sort((x, y) => x - y);
      return Math.round((inPart[inPart.length >> 1] ?? NaN) * 1000);
    });
  drift.sort((x, y) => x - y);
  const { stderr } = await ffmpeg(["-v", "error", "-i", file, "-f", "null", "-"]).catch(
    (e: Error) => ({ stderr: e.message }),
  );
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    file,
  ]);
  return {
    file: path.basename(file),
    mode,
    ms,
    length: Number(stdout.toString()),
    videoRanges: show(videoJumps),
    audioRanges: show(ranges(audio, 0.15)),
    partDriftMs,
    driftMs: {
      median: Math.round(drift[drift.length >> 1] ?? NaN),
      max: Math.round(drift.at(-1) ?? NaN),
    },
    errors: stderr.trim().split(/\r?\n/).filter(Boolean).length
      ? stderr.trim().split(/\r?\n/)[0]!.slice(0, 80)
      : "",
  };
}

async function startTime(file: string): Promise<number> {
  // prettier-ignore
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=start_time",
    "-of", "csv=p=0", file]);
  return Number(stdout.toString()) || 0;
}

/** Times of the video's keyframes, from the start of the file as `inpoint` counts. */
async function keyframes(file: string): Promise<number[]> {
  const start = Number(
    (
      await run("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format=start_time",
        "-of",
        "csv=p=0",
        file,
      ])
    ).stdout.toString(),
  );
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts_time,flags",
    "-of",
    "csv=p=0",
    file,
  ]);
  return stdout
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.split(",")[1]?.startsWith("K"))
    .map((l) => Math.round((Number(l.split(",")[0]) - start) * 1000) / 1000)
    .sort((a, b) => a - b);
}

/** Display and decoding times of the keyframes, in the file's own clock. */
async function keyframeTimes(file: string): Promise<{ pts: number; dts: number }[]> {
  // prettier-ignore
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "packet=pts_time,dts_time,flags", "-of", "csv=p=0", file]);
  return stdout
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(","))
    .filter((f) => f[2]?.startsWith("K"))
    .map((f) => ({ pts: Number(f[0]), dts: Number(f[1]) }));
}

/** Each kept part starts, and with `ends` also ends, at the keyframe nearest to the time chosen. */
async function snapped(source: string, ends: boolean): Promise<[number, number][]> {
  const keys = await keyframes(source);
  const near = (t: number) =>
    keys.reduce((best, k) => (Math.abs(k - t) < Math.abs(best - t) ? k : best));
  return KEEP.map(([a, b]) => [a === 0 ? a : near(a), ends && b < LENGTH ? near(b) : b]);
}

async function copyCut(source: string, out: string, keep = KEEP): Promise<number> {
  const list = out + ".ffconcat";
  const name = source.replaceAll("\\", "/").replaceAll("'", "'\\''");
  const lines = ["ffconcat version 1.0"];
  // `--absolute`: both points in the file's own clock, which starts at 1.4 s in MPEG-TS, and
  // `inpoint` just before the keyframe's decoding time. The concat demuxer drops a keyframe whose
  // decoding time is before `inpoint`, and with B-frames that is earlier than its display time.
  const absolute = process.argv.includes("--absolute");
  const offset = absolute ? await startTime(source) : 0;
  const keys = absolute ? await keyframeTimes(source) : [];
  const inpoint = (t: number) => {
    if (!absolute) return t;
    const key = keys.reduce((best, k) =>
      Math.abs(k.pts - t - offset) < Math.abs(best.pts - t - offset) ? k : best,
    );
    return key.dts - 0.001;
  };
  for (const [a, b] of keep)
    lines.push(
      `file '${name}'`,
      ...(a > 0 || !absolute ? [`inpoint ${inpoint(a).toFixed(6)}`] : []),
      ...(b < LENGTH ? [`outpoint ${(b + offset).toFixed(6)}`] : []),
    );
  await writeFile(list, lines.join("\n") + "\n");
  const started = performance.now();
  // prettier-ignore
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-map", "0:a:0",
    "-c", "copy", "-y", out]);
  return performance.now() - started;
}

/** Copies each kept part into a file of its own, then joins the files, as LosslessCut does. */
async function segmentCut(source: string, out: string, keep: [number, number][]): Promise<number> {
  const ext = path.extname(out);
  const started = performance.now();
  const parts: string[] = [];
  for (const [i, [a, b]] of keep.entries()) {
    const part = `${out}.part${i}${ext}`;
    // prettier-ignore
    // Half a frame past the keyframe: in MKV, seeking to the keyframe's own time lands on the one before.
    await ffmpeg([...(a > 0 ? ["-ss", String(a + 0.5 / FPS)] : []), "-i", source,
      ...(b < LENGTH ? ["-t", String(b - a)] : []), "-map", "0:v:0", "-map", "0:a:0",
      "-c", "copy", "-avoid_negative_ts", "make_zero", "-y", part]);
    parts.push(part);
  }
  const list = out + ".ffconcat";
  const lines = ["ffconcat version 1.0", ...parts.map((p) => `file '${p.replaceAll("\\", "/")}'`)];
  await writeFile(list, lines.join("\n") + "\n");
  // prettier-ignore
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-map", "0:v:0", "-map", "0:a:0",
    "-c", "copy", "-y", out]);
  return performance.now() - started;
}

async function exactCut(source: string, out: string): Promise<number> {
  const parts = KEEP.map(([a, b], i) => {
    const end = b < LENGTH ? `:end=${b}` : "";
    return `[0:v]trim=start=${a}${end},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=start=${a}${end},asetpts=PTS-STARTPTS[a${i}]`;
  });
  const joined = KEEP.map((_, i) => `[v${i}][a${i}]`).join("");
  const graph = `${parts.join(";")};${joined}concat=n=${KEEP.length}:v=1:a=1[v][a]`;
  const started = performance.now();
  // prettier-ignore
  await ffmpeg(["-i", source, "-filter_complex", graph, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-c:a", "aac", "-b:a", "192k", "-y", out]);
  return performance.now() - started;
}

async function main() {
  const at = process.argv.indexOf("--out");
  const dir = at > 0 ? process.argv[at + 1]! : path.join(os.tmpdir(), "lmv-s7");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  console.log(`Expected: ${show(KEEP)}, ${EXPECTED.toFixed(1)} s\n`);
  const only = process.argv.includes("--only")
    ? process.argv[process.argv.indexOf("--only") + 1]!
    : "";
  for (const c of CASES.filter((x) => x.file.includes(only))) {
    const source = await makeSource(dir, c);
    const reference = (await frames(source)).pictures;
    const ext = path.extname(c.file);
    const name = (mode: string, e = ext) =>
      path.join(dir, `${mode}-${path.basename(c.file, ext)}${e}`);
    const starts = await snapped(source, false);
    const both = await snapped(source, true);
    const modes: [string, (out: string) => Promise<number>, string?][] = [
      ["copy", (o) => copyCut(source, o)],
      ["concat-keyed", (o) => copyCut(source, o, starts)],
      ["parts-keyed", (o) => segmentCut(source, o, starts)],
      ["parts-both", (o) => segmentCut(source, o, both)],
      ["exact", (o) => exactCut(source, o), ".mp4"],
    ];
    for (const [mode, cut, e] of modes) {
      const out = name(mode, e);
      const r = await measure(out, mode, await cut(out), reference);
      console.log(
        JSON.stringify({
          ...r,
          plan: show(mode.endsWith("both") ? both : mode.endsWith("keyed") ? starts : KEEP),
        }),
      );
    }
  }
  await rm(dir, { recursive: true, force: true });
}

void main();
