// Generates the small committed video assets in tests/fixtures/assets/ (needs FFmpeg once).
// Usage: npx tsx tests/fixtures/make-assets.ts
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { ASSETS_DIR, isMain } from "./common";
import { ffmpeg } from "./tools";

export const SAMPLE_MOV = path.join(ASSETS_DIR, "sample-h264.mov");
export const SAMPLE_MP4 = path.join(ASSETS_DIR, "sample-h264.mp4");

const testsrc = (seconds: number, size = "320x240") => [
  "-f",
  "lavfi",
  "-i",
  `testsrc2=size=${size}:rate=25:duration=${seconds}`,
];
const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p"];

export async function makeAssets(): Promise<void> {
  await mkdir(ASSETS_DIR, { recursive: true });
  await ffmpeg([...testsrc(2), ...h264, "-f", "mov", SAMPLE_MOV]);
  await ffmpeg([...testsrc(2), ...h264, "-movflags", "+faststart", SAMPLE_MP4]);
  for (const f of [SAMPLE_MOV, SAMPLE_MP4]) {
    console.log(`${path.basename(f)}  ${(await stat(f)).size} bytes`);
  }
}

if (isMain(import.meta.url)) {
  makeAssets().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
