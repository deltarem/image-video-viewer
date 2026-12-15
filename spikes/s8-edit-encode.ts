// Spike S8 (spec 18.11): encoder settings for video exports, on generated video only (the user's
// choice), so every figure is a rough estimate.
//
//   quality  Quick Sync against the software encoders for exports without a target size: size,
//            speed and VMAF against the source.
//   ladder   Two-pass libx264 at a few bitrates and resolutions: which resolution looks best for
//            a bitrate (VMAF after scaling back to 1080p). That gives the bits-per-pixel point
//            where the next lower resolution wins (spec 18.5).
//   speed    4K: frames per second of each way of encoding, to estimate a 30-minute export.
//   tune     libx265 at a few CRF values and VP9 at a few speed settings, next to libx264 CRF 18,
//            to find settings that match it in quality and run at a usable speed.
//
// Run: npx tsx spikes/s8-edit-encode.ts quality|ladder|speed|tune [--seconds 10]
import { execFile } from "node:child_process";
import { mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const arg = (name: string, fallback: string) =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1]! : fallback;
const SECONDS = Number(arg("--seconds", "10"));
const FPS = 30;
const DIR = path.join(os.tmpdir(), "lmv-s8");

/** Hard to compress: a zooming fractal full of fine detail, with grain like a camera sensor. */
const HARD = (size: string) =>
  `mandelbrot=s=${size}:r=${FPS}:start_scale=3:end_scale=0.01,noise=alls=8:allf=t+u`;
/** Easier: the test pattern, with light grain. */
const EASY = (size: string) => `testsrc2=s=${size}:r=${FPS},noise=alls=4:allf=t+u`;

function run(tool: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(tool, args, { maxBuffer: 1 << 26, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr || err.message)) : resolve(stdout + stderr),
    ),
  );
}
const ffmpeg = (args: string[]) => run("ffmpeg", ["-nostdin", "-hide_banner", ...args]);

/** A lossless source, so the scores only measure the encoder under test. */
async function source(name: string, graph: string): Promise<string> {
  const file = path.join(DIR, `${name}.mkv`);
  // prettier-ignore
  await ffmpeg(["-v", "error", "-f", "lavfi", "-i", `${graph},format=yuv420p`, "-t", String(SECONDS),
    "-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-y", file]);
  return file;
}

async function timed(args: string[]): Promise<number> {
  const started = performance.now();
  await ffmpeg(["-v", "error", ...args]);
  return (performance.now() - started) / 1000;
}

/**
 * VMAF of `encoded` against `reference`, after scaling it to the reference's size. Frames are
 * paired by their number: MKV and WebM round times to whole milliseconds, MP4 does not, and pairing
 * by time then puts some frames next to their neighbour.
 */
async function vmaf(encoded: string, reference: string, width: number, height: number) {
  // prettier-ignore
  const out = await ffmpeg(["-i", encoded, "-i", reference, "-lavfi",
    `[0:v]scale=${width}:${height}:flags=bicubic,setpts=N/(${FPS}*TB)[d];[1:v]setpts=N/(${FPS}*TB)[r];[d][r]libvmaf=n_threads=4`,
    "-f", "null", "-"]);
  return Number(/VMAF score: ([\d.]+)/.exec(out)?.[1] ?? NaN);
}

const mbps = async (file: string) => ((await stat(file)).size * 8) / SECONDS / 1e6;
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

type Way = { name: string; args: string[]; ext?: string };

async function quality() {
  await compare([
    { name: "libx264 crf 18 medium", args: ["-c:v", "libx264", "-crf", "18", "-preset", "medium"] },
    ...[18, 21, 24, 27].map((q) => ({
      name: `h264_qsv q ${q} medium`,
      args: ["-c:v", "h264_qsv", "-global_quality", String(q), "-preset", "medium"],
    })),
    {
      name: "libx265 crf 22 medium",
      args: [
        "-c:v",
        "libx265",
        "-crf",
        "22",
        "-preset",
        "medium",
        "-x265-params",
        "log-level=none",
      ],
    },
    ...[20, 24, 28].map((q) => ({
      name: `hevc_qsv q ${q} medium`,
      args: ["-c:v", "hevc_qsv", "-global_quality", String(q), "-preset", "medium"],
    })),
    {
      name: "libvpx-vp9 crf 31 good cpu-used 2",
      // prettier-ignore
      args: ["-c:v", "libvpx-vp9", "-crf", "31", "-b:v", "0", "-deadline", "good", "-cpu-used", "2", "-row-mt", "1"],
      ext: ".webm",
    },
  ]);
}

const vp9 = (crf: number, speed: number): Way => ({
  name: `libvpx-vp9 crf ${crf} good cpu-used ${speed}`,
  // prettier-ignore
  args: ["-c:v", "libvpx-vp9", "-crf", String(crf), "-b:v", "0", "-deadline", "good", "-cpu-used", String(speed), "-row-mt", "1"],
  ext: ".webm",
});

async function tune() {
  await compare([
    { name: "libx264 crf 18 medium", args: ["-c:v", "libx264", "-crf", "18", "-preset", "medium"] },
    ...[18, 20, 22].map((crf) => ({
      name: `libx265 crf ${crf} medium`,
      // prettier-ignore
      args: ["-c:v", "libx265", "-crf", String(crf), "-preset", "medium", "-x265-params", "log-level=none"],
    })),
    vp9(31, 3),
    vp9(31, 4),
    vp9(31, 5),
    vp9(28, 4),
  ]);
}

/** Size, speed and VMAF of each way, on both sources at 1080p. */
async function compare(ways: Way[]) {
  for (const [label, graph] of [
    ["hard", HARD("1920x1080")],
    ["easy", EASY("1920x1080")],
  ] as const) {
    const src = await source(`q-${label}`, graph);
    for (const way of ways) {
      const out = path.join(DIR, `q-${label}${way.ext ?? ".mp4"}`);
      const s = await timed(["-i", src, ...way.args, "-an", "-y", out]);
      const score = await vmaf(out, src, 1920, 1080);
      // prettier-ignore
      console.log(JSON.stringify({ source: label, way: way.name, mbps: round(await mbps(out), 2),
        fps: round((SECONDS * FPS) / s), vmaf: round(score) }));
    }
  }
}

const HEIGHTS = [1080, 720, 540, 360];

async function ladder() {
  for (const [label, graph] of [
    ["hard", HARD("1920x1080")],
    ["easy", EASY("1920x1080")],
  ] as const) {
    const src = await source(`l-${label}`, graph);
    // Bitrates that give these bits per pixel at 1080p.
    for (const bpp1080 of [0.02, 0.035, 0.05, 0.08]) {
      const kbps = Math.round((bpp1080 * 1920 * 1080 * FPS) / 1000);
      for (const h of HEIGHTS) {
        const w = Math.round((h * 16) / 9 / 2) * 2;
        const out = path.join(DIR, `l-${label}.mp4`);
        const log = path.join(DIR, "pass");
        // prettier-ignore
        const common = ["-i", src, "-vf", `scale=${w}:${h}:flags=bicubic`, "-c:v", "libx264",
          "-preset", "medium", "-b:v", `${kbps}k`, "-passlogfile", log, "-an"];
        await timed([...common, "-pass", "1", "-f", "null", "-"]);
        await timed([...common, "-pass", "2", "-y", out]);
        const score = await vmaf(out, src, 1920, 1080);
        // prettier-ignore
        console.log(JSON.stringify({ source: label, kbps, height: h,
          bpp: round(kbps * 1000 / (w * h * FPS), 3), vmaf: round(score) }));
      }
    }
  }
}

async function speed() {
  const src = await source("s-hard-4k", HARD("3840x2160"));
  const kbps = 20_000;
  const log = path.join(DIR, "pass");
  const ways: [string, string[][]][] = [
    [
      "libx264 two-pass medium 20 Mbps",
      [
        [
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-b:v",
          `${kbps}k`,
          "-pass",
          "1",
          "-passlogfile",
          log,
          "-f",
          "null",
          "-",
        ],
        [
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-b:v",
          `${kbps}k`,
          "-pass",
          "2",
          "-passlogfile",
          log,
        ],
      ],
    ],
    ["libx264 crf 18 medium", [["-c:v", "libx264", "-crf", "18", "-preset", "medium"]]],
    [
      "libx265 two-pass medium 20 Mbps",
      [
        // prettier-ignore
        ["-c:v", "libx265", "-preset", "medium", "-b:v", `${kbps}k`, "-x265-params", `pass=1:stats=${log.replaceAll("\\", "/").replace(":", "\\:")}.x265:log-level=none`, "-f", "null", "-"],
        // prettier-ignore
        ["-c:v", "libx265", "-preset", "medium", "-b:v", `${kbps}k`, "-x265-params", `pass=2:stats=${log.replaceAll("\\", "/").replace(":", "\\:")}.x265:log-level=none`],
      ],
    ],
    ["h264_qsv q 21 medium", [["-c:v", "h264_qsv", "-global_quality", "21", "-preset", "medium"]]],
    ["hevc_qsv q 24 medium", [["-c:v", "hevc_qsv", "-global_quality", "24", "-preset", "medium"]]],
  ];
  for (const [name, passes] of ways) {
    let seconds = 0;
    for (const p of passes) {
      const output = p.at(-1) === "-" ? [] : ["-y", path.join(DIR, "s.mp4")];
      seconds += await timed(["-i", src, ...p, "-an", ...output]);
    }
    const fps = (SECONDS * FPS) / seconds;
    // prettier-ignore
    console.log(JSON.stringify({ way: name, fps: round(fps), thirtyMinutes: `${round((30 * 60 * FPS) / fps / 60)} min` }));
  }
}

async function main() {
  const what = process.argv[2];
  await rm(DIR, { recursive: true, force: true });
  await mkdir(DIR, { recursive: true });
  if (what === "quality") await quality();
  else if (what === "ladder") await ladder();
  else if (what === "speed") await speed();
  else if (what === "tune") await tune();
  else
    console.log("Usage: npx tsx spikes/s8-edit-encode.ts quality|ladder|speed|tune [--seconds 10]");
  await rm(DIR, { recursive: true, force: true });
}

void main();
