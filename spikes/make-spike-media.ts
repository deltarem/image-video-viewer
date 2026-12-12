// Generates the media used by spikes S3 (browser seeking) and S4 (codec playback).
// Output: .spike-data/s3/<name>, served by /api/spike/s3/media/<name>.
// Usage: npx tsx spikes/make-spike-media.ts [--skip-big]
import { existsSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { ffmpeg, ffmpegEncoders } from "../tests/fixtures/tools";

const OUT = path.resolve(".spike-data/s3");

type Clip = { name: string; encoder: string; args: string[]; note: string };

const src = (size = "1280x720", seconds = 3) => [
  "-f",
  "lavfi",
  "-i",
  `testsrc2=size=${size}:rate=30:duration=${seconds}`,
  "-f",
  "lavfi",
  "-i",
  `sine=frequency=440:duration=${seconds}`,
];

// S4 clips: one per container/codec pair that cameras and phones commonly produce.
const CLIPS: Clip[] = [
  {
    name: "h264-aac.mp4",
    encoder: "libx264",
    note: "H.264 + AAC in MP4",
    args: [
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
    ],
  },
  {
    name: "h264-aac.mov",
    encoder: "libx264",
    note: "H.264 + AAC in MOV (served as video/quicktime)",
    args: [
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-f",
      "mov",
    ],
  },
  {
    name: "h264-high10.mp4",
    encoder: "libx264",
    note: "H.264 High 10-bit (some cameras)",
    args: ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p10le", "-c:a", "aac"],
  },
  {
    name: "hevc-aac.mov",
    encoder: "libx265",
    note: "HEVC (hvc1) + AAC in MOV, like iPhone video",
    args: [
      "-c:v",
      "libx265",
      "-preset",
      "ultrafast",
      "-tag:v",
      "hvc1",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-f",
      "mov",
    ],
  },
  {
    name: "hevc-aac.mp4",
    encoder: "libx265",
    note: "HEVC (hvc1) + AAC in MP4",
    args: [
      "-c:v",
      "libx265",
      "-preset",
      "ultrafast",
      "-tag:v",
      "hvc1",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
    ],
  },
  {
    name: "vp9-opus.webm",
    encoder: "libvpx-vp9",
    note: "VP9 + Opus in WebM",
    args: ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-b:v", "1M", "-c:a", "libopus"],
  },
  {
    name: "av1-opus.webm",
    encoder: "libaom-av1",
    note: "AV1 + Opus in WebM",
    args: ["-c:v", "libaom-av1", "-cpu-used", "8", "-b:v", "1M", "-c:a", "libopus"],
  },
  {
    name: "av1-aac.mp4",
    encoder: "libaom-av1",
    note: "AV1 + AAC in MP4",
    args: ["-c:v", "libaom-av1", "-cpu-used", "8", "-b:v", "1M", "-c:a", "aac"],
  },
  {
    name: "mpeg4-mp3.mp4",
    encoder: "mpeg4",
    note: "MPEG-4 Part 2 (older cameras)",
    args: ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "libmp3lame"],
  },
  {
    name: "prores.mov",
    encoder: "prores_ks",
    note: "ProRes in MOV (editing exports)",
    args: ["-c:v", "prores_ks", "-profile:v", "0", "-c:a", "pcm_s16le", "-f", "mov"],
  },
];

async function main() {
  await mkdir(OUT, { recursive: true });
  const encoders = await ffmpegEncoders();
  // libsvtav1 is an alternative AV1 encoder in some builds.
  const av1Alt = encoders.has("libsvtav1");

  for (const clip of CLIPS) {
    const file = path.join(OUT, clip.name);
    let args = clip.args;
    let encoder = clip.encoder;
    if (!encoders.has(encoder) && encoder === "libaom-av1" && av1Alt) {
      encoder = "libsvtav1";
      args = args
        .map((a) => (a === "libaom-av1" ? "libsvtav1" : a))
        .filter((a, i, all) => !(a === "-cpu-used" || all[i - 1] === "-cpu-used"));
      args.push("-preset", "12");
    }
    if (!encoders.has(encoder)) {
      console.log(`skip ${clip.name}: encoder ${clip.encoder} not in this FFmpeg build`);
      continue;
    }
    if (!existsSync(file)) await ffmpeg([...src(), ...args, "-shortest", file]);
    console.log(
      `${clip.name.padEnd(18)} ${(await stat(file)).size.toString().padStart(9)} bytes  ${clip.note}`,
    );
  }

  // S3: a 2+ GB 1080p H.264 file with the moov atom at the end (no faststart), so the browser
  // must range-request the end of the file before it can play.
  if (!process.argv.includes("--skip-big")) {
    const big = path.join(OUT, "big-2gb.mp4");
    if (!existsSync(big)) {
      console.log("encoding big-2gb.mp4 (about 2.2 GB, a few minutes)...");
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1920x1080:rate=30:duration=420",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=420",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-b:v",
        "40M",
        "-maxrate",
        "40M",
        "-bufsize",
        "80M",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        big,
      ]);
    }
    console.log(`big-2gb.mp4 ${((await stat(big)).size / 1e9).toFixed(2)} GB`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
