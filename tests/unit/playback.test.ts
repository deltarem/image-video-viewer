// Which videos need converting (spec 10.4), and cutting the converted stream (spec 12.3).
import { describe, expect, it } from "vitest";
import { TsSegmenter } from "@/server/playback/tsSegments";
import { extensionOf, FORMATS, isAmbiguous, mediaKind } from "@/shared/mediaTypes";
import { playsDirectly, type VideoInfo } from "@/shared/playback";
import { SAMPLES } from "../fixtures/make-formats";

/** What Edge and Chrome 159 answered on Windows 11. Edge also has AC-3. */
const yes = /avc1|hvc1|av01|vp8|vp9|mp4a|mpeg$|opus|vorbis|flac|codecs="1"/;
const chrome = (type: string) => (yes.test(type) ? "probably" : "");
const edge = (type: string) => (/ac-3|ec-3/.test(type) ? "probably" : chrome(type));

const info = (container: string, videoCodec: string, audioCodec: string | null): VideoInfo => ({
  container,
  videoCodec,
  audioCodec,
  width: 320,
  height: 180,
  durationMs: 1000,
  protected: false,
});

describe("file extensions", () => {
  it("knows every requested extension, whatever its case", () => {
    const requested =
      ".mp4 .m4v .m4p .mov .qt .webm .mkv .mk3d .mxf .mts .m2ts .ts .3gp .3g2 .avi .wmv .asf .mpg .mpeg .m2v .vob .flv .f4v .ogv .ogg";
    for (const ext of requested.split(" ")) {
      expect(mediaKind(`clip${ext}`), ext).toBe("video");
      expect(mediaKind(`CLIP${ext.toUpperCase()}`), ext).toBe("video");
    }
    const all = FORMATS.flatMap((f) => f.extensions);
    expect(new Set(all).size).toBe(all.length);
    for (const s of SAMPLES) expect(all).toContain(extensionOf(s.file));
  });

  it("treats only .ts and .ogg as doubtful", () => {
    const doubtful = FORMATS.flatMap((f) => f.extensions).filter((ext) => isAmbiguous(`x${ext}`));
    expect(doubtful.sort()).toEqual([".ogg", ".ts"]);
    expect(isAmbiguous("INDEX.TS")).toBe(true);
    expect(mediaKind("._clip.mkv")).toBeNull();
  });
});

describe("playing the original or a converted stream", () => {
  it.each(SAMPLES)("$file", (s) => {
    const inside = info(s.container, s.video, s.audio);
    expect(playsDirectly(inside, edge)).toBe(s.expected !== "converted");
    expect(playsDirectly(inside, chrome)).toBe(s.expected === "original");
  });

  it("follows the browser when a codec is missing on this PC", () => {
    const noHevc = (type: string) => (type.includes("hvc1") ? "" : chrome(type));
    expect(playsDirectly(info("mov,mp4", "hevc", "aac"), noHevc)).toBe(false);
  });

  it.each(["dts", "truehd", "alac", "mp2", "unknown"])("converts silent %s sound", (codec) => {
    expect(playsDirectly(info("matroska,webm", "h264", codec), edge)).toBe(false);
  });
});

describe("cutting the stream", () => {
  const packet = (pid: number, mark: number, keyframe = false) => {
    const p = Buffer.alloc(188, mark);
    p[0] = 0x47;
    p[1] = (keyframe ? 0x40 : 0) | (pid >> 8);
    p[2] = pid & 0xff;
    p[3] = keyframe ? 0x30 : 0x10;
    if (keyframe) [p[4], p[5]] = [1, 0x40];
    return p;
  };
  const PAT = packet(0, 1);
  const PMT = packet(0x1000, 2);
  const stream = Buffer.concat([
    ...[PAT, PMT, packet(0x100, 10, true), packet(0x101, 11), packet(0x100, 12)],
    ...[packet(0x100, 20, true), PAT, packet(0x101, 21)],
    packet(0x100, 30, true),
  ]);

  it.each([1, 100, 188, 500, 5000])("gives the same segments from chunks of %i bytes", (size) => {
    const segmenter = new TsSegmenter();
    const out: Buffer[] = [];
    for (let at = 0; at < stream.length; at += size)
      out.push(...segmenter.push(stream.subarray(at, at + size)));
    out.push(segmenter.end()!);
    const marks = out.map((s) =>
      Array.from({ length: s.length / 188 }, (_, i) => s[i * 188 + 187]),
    );
    expect(marks).toEqual([
      [1, 2, 10, 11, 12],
      [1, 2, 20, 1, 21],
      [1, 2, 30],
    ]);
    expect(segmenter.end()).toBeNull();
  });

  it("has nothing to give for a stream without a picture, and refuses anything else", () => {
    const segmenter = new TsSegmenter();
    expect(segmenter.push(Buffer.concat([PAT, PMT, packet(0x101, 5)]))).toEqual([]);
    expect(segmenter.end()).toBeNull();
    expect(() => new TsSegmenter().push(Buffer.alloc(188))).toThrow();
  });
});
