// One short video per supported container and codec (spec 6.1, 10.4), and files that must fail.
// Needs an FFmpeg with the usual encoders, such as Gyan.FFmpeg.
// By hand: npm run fixtures:formats [-- --out <folder>]
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_OUT, isMain, parseArgs } from "./common";
import { ffmpeg } from "./tools";

export const FORMAT_SECONDS = 10;

/** How the viewer plays it: as it is, converted, or converted only in browsers without AC-3. */
export type Expected = "original" | "converted" | "ac3";

export type Sample = {
  file: string;
  container: string;
  video: string;
  audio: string | null;
  expected: Expected;
  args: string[];
};

const pcm = ["-c:a", "pcm_s16le"];
const aac = ["-c:a", "aac"];
const x264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "50"];
// prettier-ignore
const x265 = ["-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-x265-params", "log-level=none"];
const av1 = ["-c:v", "libsvtav1", "-preset", "12"];
// prettier-ignore
const vp9 = ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "300k"];
/** Standard definition, stored as 720 x 576 pixels that are wider than they are high. */
const pal = ["-s", "720x576", "-pix_fmt", "yuv420p"];
const hd = ["-s", "1280x720", "-pix_fmt", "yuv422p"];
const cif = ["-s", "352x288"];

const sample = (
  file: string,
  container: string,
  video: string,
  audio: string | null,
  expected: Expected,
  ...args: string[][]
): Sample => ({ file, container, video, audio, expected, args: args.flat() });

const MP4 = "mov,mp4,m4a,3gp,3g2,mj2";
const MKV = "matroska,webm";

export const SAMPLES: Sample[] = [
  sample("h264.mp4", MP4, "h264", "aac", "original", x264, aac),
  sample("UPPER.M4V", MP4, "h264", "aac", "original", x264, aac, ["-f", "mp4"]),
  sample("plain.m4p", MP4, "h264", "aac", "original", x264, aac, ["-f", "mp4"]),
  sample("hevc.mp4", MP4, "hevc", "aac", "original", x265, ["-tag:v", "hvc1"], aac),
  sample("av1.mp4", MP4, "av1", "opus", "original", av1, ["-c:a", "libopus"]),
  sample("h264-ac3.mp4", MP4, "h264", "ac3", "ac3", x264, ["-c:a", "ac3"]),
  sample("mpeg4-part2.mp4", MP4, "mpeg4", "aac", "converted", ["-c:v", "mpeg4"], aac),
  sample("h264.mov", MP4, "h264", "pcm_s16le", "original", x264, pcm),
  sample("h264.qt", MP4, "h264", "aac", "original", x264, aac, ["-f", "mov"]),
  sample("prores.mov", MP4, "prores", "pcm_s16le", "converted", ["-c:v", "prores_ks"], pcm),
  // prettier-ignore
  sample("dnxhd.mov", MP4, "dnxhd", "pcm_s16le", "converted", ["-c:v", "dnxhd", "-b:v", "60M"], hd, pcm),
  // prettier-ignore
  sample("dnxhr.mov", MP4, "dnxhd", "pcm_s16le", "converted", ["-c:v", "dnxhd", "-profile:v", "dnxhr_lb"], hd, pcm),
  // prettier-ignore
  sample("mjpeg.mov", MP4, "mjpeg", "pcm_s16le", "converted", ["-c:v", "mjpeg", "-pix_fmt", "yuvj420p"], pcm),
  sample("dv.mov", MP4, "dvvideo", "pcm_s16le", "converted", ["-c:v", "dvvideo"], pal, pcm),
  sample("yuv10.mov", MP4, "v210", "pcm_s16le", "converted", ["-c:v", "v210"], pcm),
  // prettier-ignore
  sample("rgb.mov", MP4, "rawvideo", "pcm_s16le", "converted", ["-c:v", "rawvideo", "-pix_fmt", "rgb24"], pcm),
  // prettier-ignore
  sample("vp8.webm", MKV, "vp8", "vorbis", "original", ["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "300k", "-c:a", "libvorbis"]),
  sample("vp9.webm", MKV, "vp9", "opus", "original", vp9, ["-c:a", "libopus"]),
  sample("av1.webm", MKV, "av1", "opus", "original", av1, ["-c:a", "libopus"]),
  sample("h264.mkv", MKV, "h264", "aac", "original", x264, aac),
  sample("hevc.mkv", MKV, "hevc", "aac", "original", x265, aac),
  sample("h264-dts.mkv", MKV, "h264", "dts", "converted", x264, ["-c:a", "dca", "-strict", "-2"]),
  sample("h264-alac.mov", MP4, "h264", "alac", "converted", x264, ["-c:a", "alac"]),
  sample("silent.mk3d", MKV, "h264", null, "original", x264, ["-an", "-f", "matroska"]),
  // prettier-ignore
  sample("mpeg2.mkv", MKV, "mpeg2video", "ac3", "converted", ["-c:v", "mpeg2video", "-c:a", "ac3"]),
  // prettier-ignore
  sample("mpeg2.mxf", "mxf", "mpeg2video", "pcm_s16le", "converted", ["-c:v", "mpeg2video", "-b:v", "8M"], pcm),
  // prettier-ignore
  sample("dnxhd.mxf", "mxf", "dnxhd", "pcm_s16le", "converted", ["-c:v", "dnxhd", "-b:v", "60M"], hd, pcm),
  sample("h264.mxf", "mxf", "h264", "pcm_s16le", "converted", x264, pcm),
  // prettier-ignore
  sample("avchd.mts", "mpegts", "h264", "ac3", "converted", x264, ["-c:a", "ac3", "-f", "mpegts", "-mpegts_m2ts_mode", "1"]),
  sample("avchd.m2ts", "mpegts", "h264", "ac3", "converted", x264, ["-c:a", "ac3"]),
  sample("hevc.ts", "mpegts", "hevc", "aac", "converted", x265, aac, ["-f", "mpegts"]),
  // prettier-ignore
  sample("mpeg2.ts", "mpegts", "mpeg2video", "mp2", "converted", ["-c:v", "mpeg2video", "-c:a", "mp2", "-f", "mpegts"]),
  sample("h264.3gp", MP4, "h264", "aac", "original", x264, aac),
  sample("h264.3g2", MP4, "h264", "aac", "original", x264, aac),
  // prettier-ignore
  sample("h263.3gp", MP4, "h263", "amr_nb", "converted", ["-c:v", "h263"], cif, ["-c:a", "libopencore_amrnb", "-ar", "8000", "-ac", "1"]),
  // prettier-ignore
  sample("xvid.avi", "avi", "mpeg4", "mp3", "converted", ["-c:v", "libxvid", "-c:a", "libmp3lame"]),
  sample("h264.avi", "avi", "h264", "mp3", "converted", x264, ["-c:a", "libmp3lame"]),
  // prettier-ignore
  sample("mjpeg.avi", "avi", "mjpeg", "pcm_s16le", "converted", ["-c:v", "mjpeg", "-pix_fmt", "yuvj420p"], pcm),
  sample("dv.avi", "avi", "dvvideo", "pcm_s16le", "converted", ["-c:v", "dvvideo"], pal, pcm),
  // prettier-ignore
  sample("yuv.avi", "avi", "rawvideo", "pcm_s16le", "converted", ["-c:v", "rawvideo", "-pix_fmt", "yuv420p"], pcm),
  sample("wmv2.wmv", "asf", "wmv2", "wmav2", "converted", ["-c:v", "wmv2", "-c:a", "wmav2"]),
  sample("wmv1.asf", "asf", "wmv1", "wmav2", "converted", ["-c:v", "wmv1", "-c:a", "wmav2"]),
  // prettier-ignore
  sample("mpeg1.mpg", "mpeg", "mpeg1video", "mp2", "converted", ["-c:v", "mpeg1video", "-c:a", "mp2", "-f", "mpeg"]),
  // prettier-ignore
  sample("mpeg2.mpeg", "mpeg", "mpeg2video", "mp2", "converted", ["-c:v", "mpeg2video", "-c:a", "mp2", "-f", "vob"]),
  // prettier-ignore
  sample("mpeg2.vob", "mpeg", "mpeg2video", "ac3", "converted", ["-c:v", "mpeg2video", "-c:a", "ac3", "-f", "vob"], pal),
  // prettier-ignore
  sample("bare.m2v", "mpegvideo", "mpeg2video", null, "converted", ["-c:v", "mpeg2video", "-an", "-f", "mpeg2video"]),
  // prettier-ignore
  sample("flv1.flv", "flv", "flv1", "mp3", "converted", ["-c:v", "flv", "-c:a", "libmp3lame", "-ar", "44100"]),
  sample("h264.flv", "flv", "h264", "aac", "converted", x264, aac),
  sample("h264.f4v", MP4, "h264", "aac", "original", x264, aac, ["-f", "f4v"]),
  // prettier-ignore
  sample("theora.ogv", "ogg", "theora", "vorbis", "converted", ["-c:v", "libtheora", "-c:a", "libvorbis"]),
  // prettier-ignore
  sample("theora.ogg", "ogg", "theora", "vorbis", "converted", ["-c:v", "libtheora", "-c:a", "libvorbis", "-f", "ogg"]),
];

/** Listed, but shown with a message. The last two must not be listed at all. */
export const PROTECTED = "protected.mp4";
export const SOUND_ONLY = "sound-only.mkv";
export const DAMAGED = "damaged.avi";
export const CUT_OFF = "cut-off.avi";
export const NOT_VIDEO = ["source-code.ts", "music.ogg"];

const picture = (seconds: number) => [
  ...["-f", "lavfi", "-i", `testsrc2=size=320x180:rate=25:duration=${seconds}`],
  ...["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${seconds}`],
];

/** Writes the samples, or only those named in `files`, and the files that must fail. */
export async function makeFormatsFixture(dir: string, files?: string[]): Promise<void> {
  await mkdir(dir, { recursive: true });
  const wanted = SAMPLES.filter((s) => !files || files.includes(s.file));
  const make = async (s: Sample) =>
    ffmpeg([
      ...picture(FORMAT_SECONDS),
      "-map",
      "0:v",
      "-map",
      "1:a",
      ...s.args,
      path.join(dir, s.file),
    ]);
  for (let i = 0; i < wanted.length; i += 4) await Promise.all(wanted.slice(i, i + 4).map(make));

  // prettier-ignore
  await ffmpeg([...picture(5), ...x264, ...aac, "-encryption_scheme", "cenc-aes-ctr",
    "-encryption_key", "76a6c65c5ea762046bd749a2e632ccbb",
    "-encryption_kid", "a7e61c373e219033c21091fa607bf3b8", path.join(dir, PROTECTED)]);
  const tone = ["-f", "lavfi", "-i", "sine=duration=5"];
  await ffmpeg([...tone, "-c:a", "libopus", path.join(dir, SOUND_ONLY)]);
  await ffmpeg([...tone, "-c:a", "libvorbis", path.join(dir, "music.ogg")]);
  await writeFile(path.join(dir, "source-code.ts"), "export const answer = 42;\n".repeat(200));
  // The first bytes say AVI; the rest is nonsense.
  const nonsense = Buffer.alloc(50_000, 7);
  nonsense.write("RIFF\0\0\0\0AVI LIST", "latin1");
  await writeFile(path.join(dir, DAMAGED), nonsense);
  const whole = path.join(dir, "whole.avi");
  await ffmpeg([...picture(20), "-c:v", "libxvid", "-c:a", "libmp3lame", whole]);
  const data = await readFile(whole);
  await rm(whole);
  await writeFile(path.join(dir, CUT_OFF), data.subarray(0, Math.floor(data.length * 0.6)));
}

if (isMain("make-formats")) {
  const args = parseArgs(process.argv.slice(2));
  const out = typeof args.out === "string" ? args.out : path.join(DEFAULT_OUT, "formats");
  makeFormatsFixture(path.resolve(out))
    .then(() => console.log(`${SAMPLES.length} samples written to ${out}`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
