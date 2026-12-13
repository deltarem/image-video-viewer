// Every supported container and codec through the real scan, thumbnail job and routes (spec 6.1,
// 11.4, 12.3), and the files that must end in a message.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GET as frameRoute } from "@/app/api/media/[mediaId]/frame/route";
import { GET as playbackRoute } from "@/app/api/media/[mediaId]/playback/route";
import { GET as partRoute } from "@/app/api/media/[mediaId]/stream/[part]/route";
import { DELETE as stopRoute } from "@/app/api/media/[mediaId]/stream/route";
import {
  availableEncoders,
  Conversion,
  convertedSegment,
  stopConversion,
} from "@/server/playback/conversion";
import { probeVideo } from "@/server/playback/probe";
import { ThumbCache } from "@/server/thumbs/cache";
import type { PlaybackResponse } from "@/shared/playback";
import { claimJob, type JobRow } from "@/worker/jobs";
import { runThumbnail } from "@/worker/thumbnails";
import {
  CUT_OFF,
  DAMAGED,
  FORMAT_SECONDS,
  makeFormatsFixture,
  NOT_VIDEO,
  PROTECTED,
  SAMPLES,
  SOUND_ONLY,
} from "../fixtures/make-formats";
import { ffmpeg, findFfmpeg, findFfprobe } from "../fixtures/tools";
import { archiveState, differences, type ArchiveState } from "../checks/archiveState";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

const tools = { ffmpeg: findFfmpeg()!, ffprobe: findFfprobe()! };
const SEGMENT_S = 4;

let dir: string;
let before: ArchiveState;
let cat: TempCatalogue;
let cache: ThumbCache;
let cookie: string;
let csrf: string;
let rootId: string;

type Row = {
  id: string;
  name: string;
  kind: string;
  thumbnailState: string;
  thumbKey: string;
  durationMs: number | null;
};
const row = (name: string) => cat.db.prepare("SELECT * FROM media WHERE name = ?").get(name) as Row;

beforeAll(async () => {
  // The routes look for the tools themselves; CI has them outside PATH.
  process.env.FFMPEG_PATH = tools.ffmpeg;
  process.env.FFPROBE_PATH = tools.ffprobe;
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-formats-"));
  await makeFormatsFixture(dir);
  before = await archiveState(dir);
  cat = await tempCatalogue();
  cache = new ThumbCache(cat.dataDir);
  const s = sessionWithRoot(cat.db, dir);
  cookie = s.session.id;
  csrf = s.session.csrfToken;
  rootId = s.rootId;
  await scanAndRank(cat.db, rootId);
  let job: JobRow | null;
  while ((job = claimJob(cat.db, "video")))
    await runThumbnail({ db: cat.db, cache, isOnlineOnly: noOnlineOnly, videoTools: tools }, job);
}, 300_000);
afterAll(async () => {
  cache?.close();
  await cat?.cleanup();
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });
});

const headers = () => ({ cookie: `lmv_session=${cookie}` });
const url = (id: string, rest: string) => `http://127.0.0.1:3210/api/media/${id}/${rest}`;

async function playback(name: string): Promise<PlaybackResponse> {
  const { id } = row(name);
  const res = await playbackRoute(new Request(url(id, "playback"), { headers: headers() }), {
    params: Promise.resolve({ mediaId: id }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as PlaybackResponse;
}
function part(name: string, wanted: string, signal?: AbortSignal) {
  const { id } = row(name);
  return partRoute(new Request(url(id, `stream/${wanted}`), { headers: headers(), signal }), {
    params: Promise.resolve({ mediaId: id, part: wanted }),
  });
}
/** The picture above the seek bar. */
function frame(name: string, at: string) {
  const { id } = row(name);
  return frameRoute(new Request(url(id, `frame?at=${at}`), { headers: headers() }), {
    params: Promise.resolve({ mediaId: id }),
  });
}
function leave(name: string, token = csrf) {
  const { id } = row(name);
  const request = new Request(url(id, "stream"), {
    method: "DELETE",
    headers: { ...headers(), origin: "http://127.0.0.1:3210", "x-csrf-token": token },
  });
  return stopRoute(request, { params: Promise.resolve({ mediaId: id }) });
}

/** FFmpeg processes started by this test. */
function running(): number {
  const script = `@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} and Name='ffmpeg.exe'").Count`;
  return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script]).toString());
}

type Packet = { codec_type: string; pts_time: string; flags: string };
/** The streams and packets of one segment, read on its own as a player would. */
async function inspect(segment: Buffer) {
  const file = path.join(cat.dataDir, "segment.bin");
  await writeFile(file, segment);
  // prettier-ignore
  const out = spawnSync(tools.ffprobe, ["-v", "error", "-show_entries",
    "stream=codec_name,width,height,pix_fmt:packet=codec_type,pts_time,flags", "-of", "json", file]);
  const parsed = JSON.parse(out.stdout.toString()) as {
    streams: { codec_name: string; width?: number; height?: number; pix_fmt?: string }[];
    packets: Packet[];
  };
  const pictures = parsed.packets.filter((p) => p.codec_type === "video");
  return { ...parsed, pictures, start: Math.min(...pictures.map((p) => Number(p.pts_time))) };
}

describe("pictures for the seek bar", () => {
  it.each(SAMPLES)("$file", async ({ file }) => {
    // At the end too, where a stream without an index has no keyframe left.
    for (const at of ["0", "5", "9"]) {
      const res = await frame(file, at);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      const picture = sharp(Buffer.from(await res.arrayBuffer()));
      expect(await picture.metadata()).toMatchObject({ format: "jpeg", width: 320, height: 180 });
    }
  });

  it("differ from one place to another", async () => {
    const bytes = async (at: string) =>
      Buffer.from(await (await frame("dv.avi", at)).arrayBuffer());
    const [first, later] = [await bytes("1"), await bytes("9")];
    expect(first.equals(later)).toBe(false);
    expect(first.equals(await bytes("1"))).toBe(true);
  });

  it.each([PROTECTED, SOUND_ONLY, DAMAGED])("do not exist for %s", async (name) => {
    const res = await frame(name, "1");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("thumbnail_failed");
  });

  it("need a full number of seconds", async () => {
    for (const at of ["", "-1", "1.5", "x", "1;2", "9999999"])
      expect((await frame("dv.avi", at)).status).toBe(400);
  });

  it("are refused for another session's files", async () => {
    const { id } = row("dv.avi");
    const res = await frameRoute(new Request(url(id, "frame?at=1")), {
      params: Promise.resolve({ mediaId: id }),
    });
    expect(res.status).toBe(401);
  });
});

describe("discovery, metadata and thumbnails", () => {
  it("lists every sample once, and neither source code nor music", async () => {
    const names = (cat.db.prepare("SELECT name FROM media").all() as Row[]).map((r) => r.name);
    const others = [PROTECTED, SOUND_ONLY, DAMAGED, CUT_OFF];
    expect(names.sort()).toEqual([...SAMPLES.map((s) => s.file), ...others].sort());
    expect(await readdir(dir)).toEqual(expect.arrayContaining(NOT_VIDEO));
    expect(cat.db.prepare("SELECT count(*) AS n FROM skipped").get()).toEqual({ n: 0 });
  });

  it.each(SAMPLES)("$file", async (s) => {
    const item = row(s.file);
    expect(item.thumbnailState).toBe("ready");
    expect(item.durationMs).toBeGreaterThan(FORMAT_SECONDS * 1000 - 300);
    expect(item.durationMs).toBeLessThan(FORMAT_SECONDS * 1000 + 300);
    const { info } = await playback(s.file);
    expect(info).toMatchObject({
      container: s.container,
      videoCodec: s.video,
      audioCodec: s.audio,
      protected: false,
    });
    const data = (await cache.read(item.thumbKey))!;
    const meta = await sharp(data).metadata();
    // Wide pictures stay wide, however the file stores them.
    expect(meta.width / meta.height).toBeCloseTo(16 / 9, 1);
    const { channels } = await sharp(data).stats();
    expect(Math.max(...channels.map((c) => c.stdev))).toBeGreaterThan(30);
  });

  it("says what is wrong with the others", async () => {
    expect((await playback(PROTECTED)).info).toMatchObject({ protected: true });
    expect((await playback(SOUND_ONLY)).info).toMatchObject({ videoCodec: null });
    expect((await playback(DAMAGED)).info).toBeNull();
    for (const name of [PROTECTED, SOUND_ONLY, DAMAGED]) {
      expect(row(name).thumbnailState, name).toBe("failed");
      for (const p of ["index.m3u8", "0.ts"]) expect((await part(name, p)).status).toBe(422);
    }
    expect(row(CUT_OFF).thumbnailState).toBe("ready");
  });
});

describe("streams without an index", () => {
  const source = (seconds: number) => [
    ...["-f", "lavfi", "-i", `testsrc2=size=320x180:rate=25:duration=${seconds}`],
    ...["-f", "lavfi", "-i", `sine=duration=${seconds}`],
  ];
  const convert = async (file: string, n: number) => {
    const handle = await open(file);
    try {
      const { size } = await handle.stat();
      const type = { mime: "video/mpeg" };
      const probe = await probeVideo(tools.ffprobe, { handle, path: file, type }, size);
      const { container, interlaced } = probe;
      const from = {
        ffmpeg: tools.ffmpeg,
        file,
        container,
        videoCodec: probe.videoCodec!,
        interlaced,
      };
      const data = await convertedSegment("m_test", from, n, new AbortController().signal);
      return { probe, segment: await inspect(data!) };
    } finally {
      stopConversion("m_test");
      await handle.close();
    }
  };

  it("finds the picture when keyframes are ten seconds apart", async () => {
    const file = path.join(cat.dataDir, "sparse.ts");
    // prettier-ignore
    await ffmpeg([...source(30), "-c:v", "libx264", "-preset", "ultrafast", "-g", "250",
      "-keyint_min", "250", "-sc_threshold", "0", "-c:a", "aac", file]);
    const { segment } = await convert(file, 7);
    expect(segment.start).toBeCloseTo(28, 1);
    // Two seconds. The sound starts 23 ms before the picture, which can make room for one more.
    expect([50, 51]).toContain(segment.pictures.length);
  });

  it("is not fooled by a DVD clock that starts again", async () => {
    const part = (n: number) => path.join(cat.dataDir, `part${n}.vob`);
    const codecs = ["-c:v", "mpeg2video", "-b:v", "1M", "-c:a", "ac3"];
    await ffmpeg([...source(10), ...codecs, "-output_ts_offset", "1500", "-f", "vob", part(1)]);
    await ffmpeg([...source(10), ...codecs, "-f", "vob", part(2)]);
    const file = path.join(cat.dataDir, "joined.vob");
    await writeFile(file, Buffer.concat([await readFile(part(1)), await readFile(part(2))]));
    const { probe, segment } = await convert(file, 1);
    expect(probe.durationMs).toBe(20_000);
    expect(segment.start).toBeCloseTo(4, 1);
  });
});

describe("the converted stream", () => {
  afterEach(async () => {
    for (const s of SAMPLES) await leave(s.file);
  });

  it.each(SAMPLES.filter((s) => s.expected === "converted"))("$file", async (s) => {
    const list = await (await part(s.file, "index.m3u8")).text();
    expect(list.match(/^\d+\.ts$/gm)!.slice(0, 3)).toEqual(["0.ts", "1.ts", "2.ts"]);
    const total = [...list.matchAll(/EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    expect(total).toBeCloseTo(row(s.file).durationMs! / 1000, 2);

    // From the middle first, as after a seek, then from the start.
    for (const n of [1, 0]) {
      const res = await part(s.file, `${n}.ts`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("video/mp2t");
      const segment = await inspect(Buffer.from(await res.arrayBuffer()));
      const [picture, sound] = [segment.streams[0]!, segment.streams[1]];
      expect(picture).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p" });
      expect(picture.width! / picture.height!).toBeCloseTo(16 / 9, 1);
      expect(sound?.codec_name ?? null).toBe(s.audio ? "aac" : null);
      expect(segment.pictures[0]!.flags).toContain("K");
      expect(segment.start).toBeGreaterThan(n * SEGMENT_S - 0.05);
      expect(segment.start).toBeLessThan(n * SEGMENT_S + 0.1);
      expect(segment.pictures.length).toBeGreaterThanOrEqual(99);
    }
  });

  it("works without Intel graphics, and when they refuse a file", async () => {
    const tiny = path.join(cat.dataDir, "tiny.avi");
    // prettier-ignore
    await ffmpeg(["-f", "lavfi", "-i", "testsrc=size=16x16:rate=25:duration=5",
      "-c:v", "mpeg4", tiny]);
    const signal = new AbortController().signal;
    for (const [file, encoders] of [
      [path.join(dir, "xvid.avi"), ["libx264"]],
      [tiny, await availableEncoders(tools.ffmpeg)],
    ] as const) {
      const conversion = new Conversion(
        { ffmpeg: tools.ffmpeg, file, container: "avi", videoCodec: "mpeg4", interlaced: false },
        [...encoders],
        0,
      );
      const segment = await inspect((await conversion.get(0, signal))!);
      conversion.stop();
      expect(segment.streams[0]).toMatchObject({ codec_name: "h264" });
      expect(segment.pictures).toHaveLength(100);
    }
  });

  it("plays a file that was cut off as far as it goes", async () => {
    expect((await part(CUT_OFF, "0.ts")).status).toBe(200);
    const list = await (await part(CUT_OFF, "index.m3u8")).text();
    const last = list.match(/^\d+\.ts$/gm)!.length - 1;
    expect((await part(CUT_OFF, `${last}.ts`)).status).toBe(200);
    expect((await part(CUT_OFF, `${last + 1}.ts`)).status).toBe(404);
    await leave(CUT_OFF);
  });

  it("runs one FFmpeg at a time, and none after the viewer has left", async () => {
    expect((await part("prores.mov", "0.ts")).status).toBe(200);
    expect((await part("xvid.avi", "0.ts")).status).toBe(200);
    expect(running()).toBeLessThanOrEqual(1);
    expect((await leave("xvid.avi", "wrong")).status).toBe(403);
    expect((await leave("prores.mov")).status).toBe(204);
    expect((await leave("xvid.avi")).status).toBe(204);
    await expect.poll(running).toBe(0);
  });

  it("drops requests that were given up", async () => {
    const abort = new AbortController();
    const pending = part("prores.mov", "0.ts", abort.signal);
    setTimeout(() => abort.abort(), 20);
    expect((await pending).status).not.toBe(200);
    expect((await part("prores.mov", "1.ts")).status).toBe(200);
  });

  it("checks the request like every other route", async () => {
    for (const bad of ["x.ts", "-1.ts", "1.mp4", "index.m3u", "..", "1234567.ts"])
      expect((await part("xvid.avi", bad)).status, bad).toBe(400);
    const { id } = row("xvid.avi");
    const anonymous = await partRoute(new Request(url(id, "stream/0.ts")), {
      params: Promise.resolve({ mediaId: id, part: "0.ts" }),
    });
    expect(anonymous.status).toBe(401);
  });

  it("notices a file that is gone, and one that was replaced", async () => {
    const [file, away] = [path.join(dir, "xvid.avi"), path.join(dir, "xvid.away")];
    await rename(file, away);
    try {
      expect((await part("xvid.avi", "0.ts")).status).toBe(404);
      await writeFile(file, await readFile(path.join(dir, "h264.avi")));
      expect((await part("xvid.avi", "0.ts")).status).toBe(404);
    } finally {
      await rm(file, { force: true });
      await rename(away, file);
    }
  });
});

it("has left every original as it was (M2)", async () => {
  expect(differences(before, await archiveState(dir))).toEqual([]);
});
