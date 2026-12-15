// U18: editing on the server, without the routes: project rules, target size, estimate, FFmpeg
// arguments, and the folder and name checks (spec 18.2 to 18.6, 18.8). The FFmpeg block runs the
// arguments on tiny generated videos.
import { execFile } from "node:child_process";
import { realpath } from "node:fs";
import { mkdir, mkdtemp, open, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isCopyable } from "@/shared/editing/formats";
import {
  canCopy,
  kindOf,
  Project,
  resultRanges,
  validateProject,
  type Operation,
} from "@/shared/editing/project";
import { isTrimOnly, keptRanges, mergeRanges } from "@/shared/editing/ranges";
import {
  bytesNeeded,
  checkDestination,
  folderLabel,
  freeBytes,
  freeName,
  nextName,
  validName,
} from "@/server/editing/destination";
import { estimateExport } from "@/server/editing/estimate";
import { stagePlan } from "@/server/editing/operations";
import { buildExportPlan, PlanError, type ExportSettings } from "@/server/editing/pipeline";
import type { EditSource } from "@/server/editing/source";
import { planTargetSize } from "@/server/editing/targetSize";
import { probeVideo } from "@/server/playback/probe";
import { ffmpeg, findFfmpeg, findFfprobe } from "../fixtures/tools";

const MEDIA = "m_aaaaaaaaaaaaaaaa";
const project = (...operations: Operation[]): Project => ({
  version: 1,
  mediaId: MEDIA,
  operations,
});
const cut = (...remove: [number, number][]): Operation => ({
  type: "cut",
  remove: remove.map(([startMs, endMs]) => ({ startMs, endMs })),
});
const compress = (targetBytes: number): Operation => ({ type: "compress", targetBytes });

/** A 100 s 1080p phone video at 10 Mbit/s. */
const source = (over: Partial<EditSource> = {}): EditSource => ({
  path: "C:\\Videos\\clip.mp4",
  fileName: "clip.mp4",
  sizeBytes: 125_000_000,
  container: "mov,mp4,m4a,3gp,3g2,mj2",
  durationMs: 100_000,
  width: 1920,
  height: 1080,
  frameRate: 30,
  bitRate: 10_000_000,
  videoBitRate: 9_800_000,
  audioBitRate: 192_000,
  hasAudio: true,
  interlaced: false,
  startSeconds: 0,
  ...over,
});

const H264: ExportSettings = { format: "mp4-h264", cutMode: "exact" };
const COPY: ExportSettings = { format: "original", cutMode: "copy" };

describe("time ranges", () => {
  it("merges ranges that touch or overlap, and drops empty ones", () => {
    const merged = mergeRanges([
      { startMs: 5000, endMs: 6000 },
      { startMs: 1000, endMs: 2000 },
      { startMs: 2000, endMs: 3000 },
      { startMs: 5500, endMs: 7000 },
      { startMs: 9000, endMs: 9000 },
    ]);
    expect(merged).toEqual([
      { startMs: 1000, endMs: 3000 },
      { startMs: 5000, endMs: 7000 },
    ]);
  });

  it("keeps what is between the removed sections", () => {
    const removed = [
      { startMs: 0, endMs: 1000 },
      { startMs: 4000, endMs: 5000 },
    ];
    expect(keptRanges(removed, 8000)).toEqual([
      { startMs: 1000, endMs: 4000 },
      { startMs: 5000, endMs: 8000 },
    ]);
    expect(keptRanges([{ startMs: 6000, endMs: 99_000 }], 8000)).toEqual([
      { startMs: 0, endMs: 6000 },
    ]);
  });

  it("tells a trim from a cut in the middle", () => {
    expect(isTrimOnly([{ startMs: 0, endMs: 1000 }], 8000)).toBe(true);
    expect(
      isTrimOnly(
        [
          { startMs: 0, endMs: 1000 },
          { startMs: 7000, endMs: 8000 },
        ],
        8000,
      ),
    ).toBe(true);
    expect(isTrimOnly([{ startMs: 3000, endMs: 4000 }], 8000)).toBe(false);
  });
});

describe("project", () => {
  it("accepts the example of spec 18.2", () => {
    expect(Project.safeParse(project(cut([12000, 31500]), compress(25_000_000))).success).toBe(
      true,
    );
  });

  it("refuses the same kind of edit twice, empty sections, too many, and unknown fields", () => {
    expect(Project.safeParse(project(cut([0, 1000]), cut([2000, 3000]))).success).toBe(false);
    expect(Project.safeParse(project(cut([2000, 2000]))).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => [i * 10, i * 10 + 5] as [number, number]);
    expect(Project.safeParse(project(cut(...many))).success).toBe(false);
    expect(Project.safeParse({ ...project(), extra: 1 }).success).toBe(false);
    expect(Project.safeParse({ ...project(), version: 2 }).success).toBe(false);
  });

  it("finds sections outside the video and a result under 1 second", () => {
    expect(validateProject(project(cut([1000, 9000])), { durationMs: 8000 })).toEqual([
      { code: "section_outside", section: 0 },
    ]);
    expect(validateProject(project(cut([0, 7500])), { durationMs: 8000 })).toEqual([
      { code: "nothing_left" },
    ]);
    expect(validateProject(project(cut([0, 7000])), { durationMs: 8000 })).toEqual([]);
  });

  it("describes each edit in one line", () => {
    expect(kindOf("cut").describe({ type: "cut", remove: [{ startMs: 0, endMs: 45_000 }] })).toBe(
      "Removes 1 section (0:45)",
    );
    expect(kindOf("compress").describe({ type: "compress", targetBytes: 25_000_000 })).toBe(
      "Compresses to 25 MB",
    );
  });

  it("allows copying only for a trim without a target size, from containers that copy in sync", () => {
    expect(canCopy(project(cut([0, 2000], [90_000, 100_000])), 100_000)).toBe(true);
    expect(canCopy(project(cut([10_000, 20_000])), 100_000)).toBe(false);
    expect(canCopy(project(cut([0, 2000]), compress(1e7)), 100_000)).toBe(false);
    expect(isCopyable("CLIP.MTS")).toBe(true);
    expect(isCopyable("old.avi")).toBe(false);
  });

  it("gives the kept parts in order", () => {
    expect(resultRanges(project(cut([20_000, 30_000], [0, 5000])), 40_000)).toEqual([
      { startMs: 5000, endMs: 20_000 },
      { startMs: 30_000, endMs: 40_000 },
    ]);
  });
});

describe("target size (spec 18.5)", () => {
  const hd = { width: 1920, height: 1080, frameRate: 30 };
  /** The target that gives this video bitrate for 6 s with sound at 128 kbit/s. */
  const forVideo = (bps: number) => ((bps + 128_000) * 6) / 8 / 0.97;

  it("keeps 1080p from 0.035 bits per pixel, as the S8 table suggests", () => {
    const plan = planTargetSize(forVideo(2_177_280), 6000, hd, true);
    expect(plan.videoBps).toBeCloseTo(2_177_280, -1);
    expect(plan.lines).toBeNull();
    expect(plan.bitsPerPixel).toBeCloseTo(0.035, 3);
  });

  it("steps down to the highest resolution that keeps 0.035", () => {
    const plan = planTargetSize(forVideo(2_000_000), 6000, hd, true);
    expect(plan).toMatchObject({ lines: 720, width: 1280, height: 720 });
    expect(planTargetSize(forVideo(300_000), 6000, hd, true)).toMatchObject({
      lines: 360,
      width: 640,
      height: 360,
    });
  });

  it("uses the lower sound rate below 1 Mbit/s, and none without sound", () => {
    expect(planTargetSize(forVideo(2_000_000), 6000, hd, true).audioBps).toBe(128_000);
    expect(planTargetSize(500_000, 6000, hd, true).audioBps).toBe(96_000);
    expect(planTargetSize(500_000, 6000, hd, false).audioBps).toBe(0);
  });

  it("keeps the shape of portrait and small videos, and never makes them larger", () => {
    const portrait = planTargetSize(
      forVideo(2_000_000),
      6000,
      { ...hd, width: 1080, height: 1920 },
      true,
    );
    expect(portrait).toMatchObject({ lines: 720, width: 720, height: 1280 });
    const small = planTargetSize(
      forVideo(100_000),
      6000,
      { width: 640, height: 360, frameRate: 30 },
      true,
    );
    expect(small).toMatchObject({ lines: null, width: 640, height: 360 });
  });

  it("warns about low quality and refuses below 150 kbit/s", () => {
    const low = planTargetSize(forVideo(200_000), 6000, hd, true);
    expect(low).toMatchObject({ lines: 360, qualityLow: true, tooSmall: false });
    // Below 1 Mbit/s the sound takes 96 kbit/s: 100 + 128 - 96 leaves 132 kbit/s for the picture.
    expect(planTargetSize(forVideo(100_000), 6000, hd, true).tooSmall).toBe(true);
    expect(planTargetSize(forVideo(2_000_000), 6000, hd, true).qualityLow).toBe(false);
  });

  it("gives about 7 MB as the smallest useful size of a 220 s video, as in the spec's message", () => {
    const plan = planTargetSize(1_000_000, 220_000, hd, true);
    expect(plan.smallestUsefulBytes / 1e6).toBeCloseTo(6.97, 2);
  });
});

describe("stage plan", () => {
  it("ignores a target above the size the result would have anyway", () => {
    // Half the video at 10 Mbit/s is 62.5 MB.
    const plan = stagePlan(project(cut([0, 50_000]), compress(70_000_000)), source());
    expect(plan).toMatchObject({ targetIgnored: true, size: null, lines: null });
    expect(
      stagePlan(project(cut([0, 50_000]), compress(20_000_000)), source()).size,
    ).not.toBeNull();
  });

  it("works out the target for the length after the cuts", () => {
    const plan = stagePlan(project(compress(10_000_000), cut([0, 50_000])), source());
    expect(plan.size!.videoBps + plan.size!.audioBps).toBeCloseTo((10e6 * 8 * 0.97) / 50, -2);
  });
});

describe("estimate", () => {
  it("shows the original and the result of a target size", () => {
    const e = estimateExport(project(compress(25_000_000)), H264, source(), []);
    expect(e.original).toMatchObject({ bytes: 125_000_000, width: 1920, durationMs: 100_000 });
    expect(e.result.bytes).toBeCloseTo(25_000_000 * 0.97, -3);
    expect(e.result.audioBitrate).toBe(128_000);
    expect(e.compressionPercent).toBe(81);
    expect(e.smallestUsefulBytes).toBeGreaterThan(0);
    expect(e.warnings).toEqual([]);
  });

  it("warns when the target is pointless, too small, or the export takes over an hour", () => {
    expect(estimateExport(project(compress(200e6)), H264, source(), []).warnings).toEqual([
      "already_small",
    ]);
    expect(estimateExport(project(compress(1e6)), H264, source(), []).warnings).toContain(
      "too_small",
    );
    const longFourK = source({ width: 3840, height: 2160, durationMs: 1_800_000 });
    const slow = estimateExport(project(), H264, longFourK, []);
    expect(slow.warnings).toEqual(["long_export"]);
    expect(estimateExport(project(), H264, longFourK, ["h264_qsv"]).seconds).toBeLessThan(
      slow.seconds / 5,
    );
  });

  it("counts a copied trim at the original's bitrate", () => {
    const e = estimateExport(project(cut([0, 50_000])), COPY, source(), []);
    expect(e.result.bytes).toBe(62_500_000);
    expect(e.compressionPercent).toBe(50);
    expect(e.seconds).toBeLessThan(2);
  });
});

describe("FFmpeg arguments (spec 18.6)", () => {
  const out = "C:\\Out\\.clip (edited).mp4.x.lmv-export";
  const argOf = (run: string[], name: string) => run[run.indexOf(name) + 1];

  it("cuts in one filter graph, encodes for quality, and keeps the recording date", () => {
    const plan = buildExportPlan(
      project(cut([10_000, 20_000], [50_000, 60_000])),
      H264,
      source(),
      out,
      [],
    );
    expect(plan.attempts.map((a) => a.encoder)).toEqual(["libx264"]);
    const [run] = plan.attempts[0]!.runs;
    expect(argOf(run!, "-filter_complex")).toBe(
      "[0:v:0]trim=start=0.000:end=10.000,setpts=PTS-STARTPTS[v0];" +
        "[0:a:0]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS[a0];" +
        "[0:v:0]trim=start=20.000:end=50.000,setpts=PTS-STARTPTS[v1];" +
        "[0:a:0]atrim=start=20.000:end=50.000,asetpts=PTS-STARTPTS[a1];" +
        "[0:v:0]trim=start=60.000,setpts=PTS-STARTPTS[v2];" +
        "[0:a:0]atrim=start=60.000,asetpts=PTS-STARTPTS[a2];" +
        "[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[vt][at];" +
        "[vt]format=yuv420p[v];[at]anull[a]",
    );
    expect(argOf(run!, "-crf")).toBe("18");
    expect(argOf(run!, "-b:a")).toBe("192k");
    expect(argOf(run!, "-map_metadata")).toBe("0");
    expect(run!.at(-1)).toBe(out);
    expect(plan.resultMs).toBe(80_000);
  });

  it("tries Quick Sync first without a target size, and never with one", () => {
    const quick = buildExportPlan(project(), H264, source(), out, ["h264_qsv", "hevc_qsv"]);
    expect(quick.attempts.map((a) => a.encoder)).toEqual(["h264_qsv", "libx264"]);
    expect(argOf(quick.attempts[0]!.runs[0]!, "-global_quality")).toBe("21");
    const hevc = buildExportPlan(project(), { ...H264, format: "mp4-h265" }, source(), out, [
      "hevc_qsv",
    ]);
    expect(hevc.attempts.map((a) => a.encoder)).toEqual(["hevc_qsv", "libx265"]);
    const sized = buildExportPlan(project(compress(20e6)), H264, source(), out, ["h264_qsv"]);
    expect(sized.attempts.map((a) => a.encoder)).toEqual(["libx264"]);
  });

  it("runs two passes for a target size; the first writes only its log", () => {
    const plan = buildExportPlan(project(compress(10e6)), H264, source(), out, []);
    const [first, second] = plan.attempts[0]!.runs;
    expect(first!.slice(-3)).toEqual(["-f", "null", "-"]);
    expect(first).toContain("-an");
    expect(argOf(first!, "-pass")).toBe("1");
    expect(argOf(second!, "-pass")).toBe("2");
    expect(argOf(second!, "-b:v")).toBe(argOf(first!, "-b:v"));
    expect(argOf(second!, "-filter_complex")).toContain("scale=");
  });

  it("uses each format's own encoders and settings", () => {
    const h265 = buildExportPlan(
      project(compress(10e6)),
      { ...H264, format: "mp4-h265" },
      source(),
      out,
      [],
    );
    expect(argOf(h265.attempts[0]!.runs[1]!, "-x265-params")).toBe(
      "pass=2:stats=x265.log:log-level=error",
    );
    const vp9 = buildExportPlan(project(), { ...H264, format: "webm-vp9" }, source(), out, []);
    const run = vp9.attempts[0]!.runs[0]!;
    expect(argOf(run, "-crf")).toBe("28");
    expect(argOf(run, "-cpu-used")).toBe("4");
    expect(argOf(run, "-c:a")).toBe("libopus");
    expect(argOf(run, "-b:a")).toBe("160k");
    expect(argOf(run, "-f")).toBe("webm");
    expect(vp9.extension).toBe(".webm");
  });

  it("handles videos without sound and interlaced videos", () => {
    const run = buildExportPlan(
      project(cut([0, 1000], [5000, 6000])),
      H264,
      source({ hasAudio: false, interlaced: true }),
      out,
      [],
    ).attempts[0]!.runs[0]!;
    const graph = argOf(run, "-filter_complex")!;
    expect(graph).toContain("concat=n=2:v=1:a=0[vt]");
    expect(graph).toContain("bwdif=mode=send_frame");
    expect(graph).not.toContain("[0:a:0]");
    expect(run).toContain("-an");
  });

  it("copies a trim with inpoint at the keyframe, by decoding time for MTS", () => {
    const keyframe = { pts: 9.466667, dts: 9.4 };
    const mp4 = buildExportPlan(
      project(cut([0, 8000], [90_000, 100_000])),
      COPY,
      source(),
      out,
      [],
      keyframe,
    );
    expect(mp4.files[0]!.content).toBe(
      "ffconcat version 1.0\nfile 'C:/Videos/clip.mp4'\ninpoint 9.466667\noutpoint 90.000000\n",
    );
    expect(mp4.extension).toBe(".mp4");
    const mts = buildExportPlan(
      project(cut([0, 8000])),
      COPY,
      source({ fileName: "a.MTS", path: "D:\\it's.MTS", startSeconds: 1.4 }),
      out,
      [],
      keyframe,
    );
    expect(mts.files[0]!.content).toBe(
      "ffconcat version 1.0\nfile 'D:/it'\\''s.MTS'\ninpoint 9.399000\n",
    );
    expect(mts.attempts[0]!.runs[0]).toContain("-mpegts_m2ts_mode");
    // Only the end removed: no inpoint, and the outpoint counts in the file's own clock.
    const end = buildExportPlan(
      project(cut([60_000, 100_000])),
      COPY,
      source({ fileName: "a.mts", startSeconds: 1.4 }),
      out,
      [],
    );
    expect(end.files[0]!.content).toContain("outpoint 61.400000");
    expect(end.files[0]!.content).not.toContain("inpoint");
  });

  it("refuses what cannot be done", () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as PlanError).code;
      }
      return "none";
    };
    expect(
      code(() => buildExportPlan(project(cut([10_000, 20_000])), COPY, source(), out, [])),
    ).toBe("edit_invalid");
    expect(
      code(() =>
        buildExportPlan(project(), { format: "original", cutMode: "exact" }, source(), out, []),
      ),
    ).toBe("edit_invalid");
    expect(
      code(() =>
        buildExportPlan(project(cut([0, 1000])), COPY, source({ fileName: "a.avi" }), out, [], {
          pts: 1,
          dts: 1,
        }),
      ),
    ).toBe("edit_invalid");
    expect(code(() => buildExportPlan(project(cut([0, 1000])), COPY, source(), out, []))).toBe(
      "edit_invalid",
    );
    expect(code(() => buildExportPlan(project(compress(100_000)), H264, source(), out, []))).toBe(
      "target_too_small",
    );
  });
});

// The arguments above, run by FFmpeg on small generated videos.
const tools = { ffmpeg: findFfmpeg(), ffprobe: findFfprobe() };
describe.skipIf(!tools.ffmpeg || !tools.ffprobe)("FFmpeg runs the plans", () => {
  const run = promisify(execFile);
  let dir: string;
  let mp4: EditSource;

  const probe = async (file: string, mime = "video/mp4") => {
    const handle = await open(file, "r");
    try {
      return await probeVideo(tools.ffprobe!, { handle, path: file, type: { mime } }, 1);
    } finally {
      await handle.close();
    }
  };
  /** Seconds of each stream. WebM keeps them as a tag ("00:00:06.000000000"). */
  const lengths = async (file: string) => {
    // prettier-ignore
    const { stdout } = await run(tools.ffprobe!, ["-v", "error", "-show_entries",
      "stream=codec_type,duration:stream_tags=DURATION", "-of", "json", file]);
    const { streams } = JSON.parse(stdout) as {
      streams: { codec_type: string; duration?: string; tags?: { DURATION?: string } }[];
    };
    const seconds = (s: (typeof streams)[number]) => {
      if (s.duration) return Number(s.duration);
      const [h, m, sec] = (s.tags?.DURATION ?? "").split(":").map(Number);
      return h! * 3600 + m! * 60 + sec!;
    };
    return Object.fromEntries(streams.map((s) => [s.codec_type, seconds(s)]));
  };
  const execute = async (plan: ReturnType<typeof buildExportPlan>) => {
    for (const f of plan.files) await writeFile(path.join(dir, f.name), f.content);
    for (const args of plan.attempts.at(-1)!.runs) await run(tools.ffmpeg!, args, { cwd: dir });
  };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "lmv-edit-"));
    const file = path.join(dir, "it's a clip.mp4");
    // prettier-ignore
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=6", "-f", "lavfi", "-i", "sine=d=6",
      "-c:v", "libx264", "-g", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-y", file]);
    const info = await probe(file);
    mp4 = source({
      path: file,
      fileName: path.basename(file),
      sizeBytes: 100_000,
      durationMs: info.durationMs!,
      width: 320,
      height: 240,
      bitRate: info.bitRate!,
      startSeconds: info.startSeconds,
    });
  }, 60_000);

  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("records bitrates, frame rate, and the picture as shown", async () => {
    const turned = path.join(dir, "turned.mp4");
    // prettier-ignore
    await ffmpeg(["-display_rotation", "90", "-i", mp4.path, "-c", "copy", "-y", turned]);
    expect(await probe(turned)).toMatchObject({
      width: 320,
      height: 240,
      displayWidth: 240,
      displayHeight: 320,
      frameRate: 30,
      startSeconds: 0,
    });
    const wide = path.join(dir, "wide.mkv");
    // prettier-ignore
    await ffmpeg(["-i", mp4.path, "-c:v", "libx264", "-vf", "setsar=4/3", "-c:a", "copy", "-y", wide]);
    const info = await probe(wide, "video/x-matroska");
    expect(info).toMatchObject({ displayWidth: 427, displayHeight: 240 });
    // FFmpeg's own MKV files state no bitrate per stream; the whole file's is still known.
    expect(info.bitRate).toBeGreaterThan(0);
    expect((await probe(mp4.path)).audioBitRate).toBeGreaterThan(0);
  });

  it("joins three parts in sync", async () => {
    const output = path.join(dir, "cut.mp4");
    await execute(buildExportPlan(project(cut([1000, 2000], [4000, 5000])), H264, mp4, output, []));
    const { video, audio } = await lengths(output);
    expect(video).toBeCloseTo(4, 1);
    expect(Math.abs(video! - audio!)).toBeLessThan(0.05);
  });

  it("makes a target size in two passes, in H.265 and VP9 too", async () => {
    for (const format of ["mp4-h264", "mp4-h265", "webm-vp9"] as const) {
      const output = path.join(dir, `sized-${format}`);
      const plan = buildExportPlan(
        project(compress(300_000)),
        { format, cutMode: "exact" },
        { ...mp4, bitRate: 1e6 },
        output,
        [],
      );
      await execute(plan);
      const { video } = await lengths(output);
      expect(video, format).toBeCloseTo(6, 0);
    }
  });

  it("copies a trim from the keyframe", async () => {
    const output = path.join(dir, "trim.mp4");
    // Keyframes every second: the one at 2 s.
    await execute(
      buildExportPlan(project(cut([0, 2000], [5000, 6000])), COPY, mp4, output, [], {
        pts: 2,
        dts: 1.933,
      }),
    );
    const { video } = await lengths(output);
    // The end can be a frame or two late (spikes.md S7).
    expect(video).toBeGreaterThanOrEqual(2.99);
    expect(video).toBeLessThan(3.1);
  });
});

describe("folders and names (spec 18.8)", () => {
  let base: string;
  let appData: string;
  beforeAll(async () => {
    // Real paths: a temp folder can have a short 8.3 name.
    base = await promisify(realpath.native)(await mkdtemp(path.join(os.tmpdir(), "lmv-dest-")));
    appData = path.join(base, "AppData");
    await mkdir(path.join(base, "Videos", "Beach"), { recursive: true });
    await mkdir(appData);
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("takes a local folder that it can write to, and leaves no test file", async () => {
    const folder = path.join(base, "Videos");
    expect(await checkDestination(folder, "Fixed", appData)).toBe(folder);
    expect((await readdir(folder)).sort()).toEqual(["Beach"]);
  });

  it("refuses network drives and shares, missing folders, files and the app's data", async () => {
    const folder = path.join(base, "Videos");
    expect(await checkDestination(folder, "Network", appData)).toBeNull();
    expect(await checkDestination("\\\\server\\share\\Videos", null, appData)).toBeNull();
    expect(await checkDestination("\\\\?\\UNC\\server\\share", null, appData)).toBeNull();
    expect(await checkDestination(path.join(base, "missing"), "Fixed", appData)).toBeNull();
    const file = path.join(base, "file.txt");
    await writeFile(file, "x");
    expect(await checkDestination(file, "Fixed", appData)).toBeNull();
    expect(await checkDestination(appData, "Fixed", appData)).toBeNull();
    await mkdir(path.join(appData, "inside"));
    expect(await checkDestination(path.join(appData, "inside"), "Fixed", appData)).toBeNull();
  });

  it("refuses a junction on the way", async () => {
    const junction = path.join(base, "link");
    await symlink(path.join(base, "Videos"), junction, "junction");
    expect(await checkDestination(junction, "Fixed", appData)).toBeNull();
    expect(await checkDestination(path.join(junction, "Beach"), "Fixed", appData)).toBeNull();
  });

  it("accepts names Windows accepts", () => {
    for (const name of [
      "clip (edited)",
      "Ünïcödé 日本",
      "a.b",
      "x".repeat(200),
      "CONSOLE",
      "com10",
    ])
      expect(validName(name), name).toBe(true);
    // prettier-ignore
    for (const name of ["", "a\\b", "a/b", "a:b", "a*b", "a?b", 'a"b', "a<b", "a>b", "a|b",
      "tab\there", "dot.", "space ", "CON", "con", "Prn", "AUX", "NUL", "COM1", "com9", "LPT1",
      "lpt9", "nul.txt", "CON .x", "x".repeat(201)])
      expect(validName(name), JSON.stringify(name)).toBe(false);
  });

  it("finds the next free name", async () => {
    expect(nextName("clip (edited)")).toBe("clip (edited 2)");
    expect(nextName("clip (edited 9)")).toBe("clip (edited 10)");
    expect(nextName("clip")).toBe("clip (2)");
    expect(nextName("clip (2)")).toBe("clip (3)");
    const folder = path.join(base, "Videos", "Beach");
    expect(await freeName(folder, "clip (edited)", ".mp4")).toBe("clip (edited)");
    await writeFile(path.join(folder, "clip (edited).mp4"), "");
    await writeFile(path.join(folder, "clip (edited 2).mp4"), "");
    // Another extension is another name.
    await writeFile(path.join(folder, "clip (edited 3).webm"), "");
    expect(await freeName(folder, "clip (edited)", ".mp4")).toBe("clip (edited 3)");
  });

  it("shows a folder by its place in the root, or by name and drive", () => {
    const root = { canonicalPath: "D:\\Photos", displayName: "Photos" };
    expect(folderLabel("D:\\Photos\\Trips\\Beach", root)).toEqual({
      label: "Trips/Beach",
      insideRoot: true,
    });
    expect(folderLabel("d:\\photos", root)).toEqual({ label: "Photos", insideRoot: true });
    expect(folderLabel("D:\\Photos2", root)).toEqual({ label: "Photos2 (D:)", insideRoot: false });
    expect(folderLabel("C:\\Users\\me\\Videos", null)).toEqual({
      label: "Videos (C:)",
      insideRoot: false,
    });
    expect(folderLabel("E:\\", root)).toEqual({ label: "E:\\", insideRoot: false });
  });

  it("asks for the estimate plus 10 % and 100 MB, and reads the drive's free space", async () => {
    expect(bytesNeeded(1e9)).toBe(1.2e9);
    expect(await freeBytes(base)).toBeGreaterThan(0);
  });
});
