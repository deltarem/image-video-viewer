// U19: video exports end to end, through the real routes and the worker's export runner, on every
// format sample (spec 18.6 to 18.9).
import { execFileSync } from "node:child_process";
import { realpath } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DELETE as cancelRoute, GET as statusRoute } from "@/app/api/exports/[exportId]/route";
import { POST as checkRoute } from "@/app/api/exports/check/route";
import { POST as destinationRoute } from "@/app/api/exports/destination/route";
import { POST as estimateRoute } from "@/app/api/exports/estimate/route";
import { POST as createRoute } from "@/app/api/exports/route";
import { GET as keyframeRoute } from "@/app/api/media/[mediaId]/keyframe/route";
import { acquirePickerLock, releasePickerLock } from "@/server/catalogue/roots";
import { setServiceValue } from "@/server/db/open";
import type { HardwareEncoder } from "@/server/editing/encoders";
import { isCopyable } from "@/shared/editing/formats";
import type {
  CheckResponse,
  DestinationResponse,
  EstimateResponse,
  ExportCreated,
  ExportStatus,
  KeyframeResponse,
} from "@/shared/editing/api";
import type { Operation, Project } from "@/shared/editing/project";
import { createSession } from "@/server/session";
import {
  claimExport,
  cleanUpExports,
  detectHardware,
  exportsDir,
  runExport,
  withoutPaths,
  type ExportDeps,
} from "@/worker/exports";
import { makeFormatsFixture, SAMPLES } from "../fixtures/make-formats";
import { ffmpeg, findFfmpeg, findFfprobe } from "../fixtures/tools";
import { archiveState, differences, type ArchiveState } from "../checks/archiveState";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

// Free space is the drive's own; one test needs a full drive.
const space = vi.hoisted(() => ({ free: null as number | null }));
vi.mock("@/server/editing/destination", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/editing/destination")>();
  return { ...real, freeBytes: async (f: string) => space.free ?? real.freeBytes(f) };
});

const tools = { ffmpeg: findFfmpeg()!, ffprobe: findFfprobe()! };
// Temp folders can have short 8.3 names; the folder checks compare real paths.
const realpathNative = promisify(realpath.native);
const tempFolder = async (prefix: string) =>
  realpathNative(await mkdtemp(path.join(os.tmpdir(), prefix)));
const BASE = "http://127.0.0.1:3210";
/** Files the tests change on purpose live here, outside the archive check. */
const CHANGING = "changing";

let dir: string;
let out: string;
let stubFile: string;
let before: ArchiveState;
let cat: TempCatalogue;
let cookie: string;
let csrf: string;
let hardware: HardwareEncoder[];
let destinationId: string;
const media = new Map<string, string>();
const bodies: string[] = [];
const logs: string[] = [];

beforeAll(async () => {
  process.env.FFMPEG_PATH = tools.ffmpeg;
  process.env.FFPROBE_PATH = tools.ffprobe;
  dir = await tempFolder("lmv-exports-");
  out = await tempFolder("lmv-exports-out-");
  await makeFormatsFixture(dir);
  const changing = path.join(dir, CHANGING);
  await mkdir(changing);
  // prettier-ignore
  const clip = (seconds: number, size: string, name: string, quality: string[] = []) => ffmpeg([
    "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30:duration=${seconds}`,
    "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${seconds}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", ...quality, "-c:a", "aac",
    path.join(changing, name)]);
  // Long enough to be stopped halfway; too small for Quick Sync; large enough to compress (the
  // format samples are already smaller than any useful target).
  await Promise.all([
    clip(30, "1280x720", "long.mp4"),
    clip(3, "16x16", "tiny.mp4"),
    clip(3, "320x180", "victim.mp4"),
    clip(3, "320x180", "home.mp4"),
    clip(10, "640x360", "sized.mp4", ["-crf", "8"]),
  ]);
  // An unfinished export from before; the scan must not list it (spec 6.1).
  await copyFile(
    path.join(dir, "h264.mp4"),
    path.join(dir, ".h264 (edited).mp4.x_AAAAAAAAAAAAAAAA.lmv-export"),
  );
  before = await archiveState(dir);

  cat = await tempCatalogue();
  const s = sessionWithRoot(cat.db, dir);
  cookie = s.session.id;
  csrf = s.session.csrfToken;
  await scanAndRank(cat.db, s.rootId);
  for (const row of cat.db.prepare("SELECT id, name FROM media").all() as {
    id: string;
    name: string;
  }[])
    media.set(row.name, row.id);

  hardware = await detectHardware(tools.ffmpeg);
  setServiceValue(cat.db, "hardwareEncoders", hardware.join(","));

  process.env.MEDIA_VIEWER_PICKER = "stub";
  stubFile = path.join(cat.dataDir, "picker-stub.json");
  process.env.MEDIA_VIEWER_PICKER_STUB_FILE = stubFile;
  destinationId = (await chooseFolder(out)).destinationId;
}, 600_000);

afterAll(async () => {
  delete process.env.MEDIA_VIEWER_PICKER;
  delete process.env.MEDIA_VIEWER_PICKER_STUB_FILE;
  await cat.cleanup();
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });
  await rm(out, { recursive: true, force: true, maxRetries: 10 });
});

// --- Requests ------------------------------------------------------------------------------------

const headers = (session = cookie, token = csrf) => ({
  cookie: `lmv_session=${session}`,
  origin: BASE,
  "x-csrf-token": token,
  "content-type": "application/json",
});

async function kept(res: Response): Promise<Response> {
  bodies.push(await res.clone().text());
  return res;
}

const post = (
  handler: (r: Request) => Promise<Response>,
  route: string,
  body: unknown,
  session?: string,
  token?: string,
) =>
  handler(
    new Request(BASE + route, {
      method: "POST",
      headers: headers(session, token),
      body: JSON.stringify(body),
    }),
  ).then(kept);

const status = (exportId: string, session = cookie) =>
  statusRoute(new Request(`${BASE}/api/exports/${exportId}`, { headers: headers(session) }), {
    params: Promise.resolve({ exportId }),
  }).then(kept);

const cancel = (exportId: string, session = cookie, token = csrf) =>
  cancelRoute(
    new Request(`${BASE}/api/exports/${exportId}`, {
      method: "DELETE",
      headers: headers(session, token),
    }),
    { params: Promise.resolve({ exportId }) },
  ).then(kept);

const keyframe = (mediaId: string, near: string) =>
  keyframeRoute(
    new Request(`${BASE}/api/media/${mediaId}/keyframe?near=${near}`, { headers: headers() }),
    { params: Promise.resolve({ mediaId }) },
  ).then(kept);

const codeOf = async (res: Response) => [
  res.status,
  ((await res.json()) as { error: { code: string } }).error.code,
];

async function chooseFolder(folder: string, driveType = "Fixed") {
  await writeFile(stubFile, JSON.stringify({ status: "selected", path: folder, driveType }));
  const res = await post(destinationRoute, "/api/exports/destination", {
    mediaId: id("h264.mp4"),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as DestinationResponse;
}

const id = (name: string) => {
  const found = media.get(name);
  if (!found) throw new Error(`${name} was not scanned`);
  return found;
};

const project = (name: string, ...operations: Operation[]): Project => ({
  version: 1,
  mediaId: id(name),
  operations,
});
const cut = (...remove: [number, number][]): Operation => ({
  type: "cut",
  remove: remove.map(([startMs, endMs]) => ({ startMs, endMs })),
});
const compress = (targetBytes: number): Operation => ({ type: "compress", targetBytes });

// --- Running ---------------------------------------------------------------------------------------

const deps = (found: readonly HardwareEncoder[] = hardware): ExportDeps => ({
  db: cat.db,
  tools,
  appDataDir: cat.dataDir,
  hardware: found,
  isOnlineOnly: noOnlineOnly,
  log: (m) => logs.push(m),
});

type Body = {
  project: Project;
  format: string;
  cutMode?: string;
  name: string;
  destinationId?: string | null;
};

async function start(body: Body): Promise<ExportCreated> {
  const res = await post(createRoute, "/api/exports", {
    cutMode: "exact",
    ...body,
    destinationId: body.destinationId === null ? undefined : (body.destinationId ?? destinationId),
  });
  expect(res.status, await res.clone().text()).toBe(202);
  return (await res.json()) as ExportCreated;
}

/** What the worker does with the next queued export. */
async function work(found?: readonly HardwareEncoder[]) {
  const row = claimExport(cat.db);
  expect(row).not.toBeNull();
  await runExport(deps(found), row!);
  return row!.id;
}

async function finished(exportId: string): Promise<ExportStatus> {
  const res = await status(exportId);
  expect(res.status).toBe(200);
  return (await res.json()) as ExportStatus;
}

async function exported(body: Body, found?: readonly HardwareEncoder[]) {
  const { exportId } = await start(body);
  await work(found);
  const result = await finished(exportId);
  expect(result.state, `${result.errorCode} ${logs.slice(-3).join(" / ")}`).toBe("done");
  return { exportId, ...result, file: path.join(out, result.fileName) };
}

type Stream = { codec: string; seconds: number };
type Inspected = { seconds: number; video: Stream; audio: Stream | null; width: number };

/**
 * Lengths as FFprobe reads them; Matroska keeps them as tags. The Matroska tag runs to the last
 * timestamp, so it counts a picture that starts late (B-frames) as length: count frames there.
 */
function inspect(file: string): Inspected {
  // prettier-ignore
  const json = JSON.parse(execFileSync(tools.ffprobe, ["-v", "error", "-show_entries",
    "format=duration:stream=codec_type,codec_name,duration,width:stream_tags=DURATION",
    "-of", "json", file]).toString("utf8")) as {
    format: { duration: string };
    streams: { codec_type: string; codec_name: string; duration?: string; width?: number;
      tags?: { DURATION?: string } }[];
  };
  const seconds = (s: (typeof json.streams)[number]) => {
    if (s.duration) return Number(s.duration);
    const [h, m, sec] = (s.tags?.DURATION ?? "").split(":").map(Number);
    return h! * 3600 + m! * 60 + sec!;
  };
  const v = json.streams.find((s) => s.codec_type === "video")!;
  const a = json.streams.find((s) => s.codec_type === "audio");
  return {
    seconds: Number(json.format.duration),
    video: { codec: v.codec_name, seconds: seconds(v) },
    audio: a ? { codec: a.codec_name, seconds: seconds(a) } : null,
    width: v.width ?? 0,
  };
}

/** Pictures in the first video stream. */
const frames = (file: string) =>
  // prettier-ignore
  Number(execFileSync(tools.ffprobe, ["-v", "error", "-select_streams", "v:0", "-count_packets",
    "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file]).toString("utf8").trim());

/** The length of the original, as the editor knows it. */
async function lengthMs(file: string): Promise<number> {
  const res = await post(estimateRoute, "/api/exports/estimate", {
    project: project(file),
    format: "mp4-h264",
    cutMode: "exact",
  });
  return ((await res.json()) as EstimateResponse).original.durationMs;
}

const left = async (folder: string) =>
  (await readdir(folder)).filter((n) => n.endsWith(".lmv-export"));

// --- Tests -----------------------------------------------------------------------------------------

// First: once a route has found FFmpeg, it is remembered for the rest of the file.
it("refuses with video_tools_unavailable without FFmpeg", async () => {
  const saved = [process.env.PATH, process.env.FFMPEG_PATH, process.env.FFPROBE_PATH];
  try {
    delete process.env.FFMPEG_PATH;
    delete process.env.FFPROBE_PATH;
    process.env.PATH = "";
    const res = await post(estimateRoute, "/api/exports/estimate", {
      project: project("h264.mp4", cut([0, 2000])),
      format: "mp4-h264",
      cutMode: "exact",
    });
    expect(await codeOf(res)).toEqual([422, "video_tools_unavailable"]);
  } finally {
    [process.env.PATH, process.env.FFMPEG_PATH, process.env.FFPROBE_PATH] = saved;
  }
});

describe("every format sample", () => {
  it("is listed, and the unfinished export is not", () => {
    for (const s of SAMPLES) expect(media.has(s.file), s.file).toBe(true);
    expect([...media.keys()].some((n) => n.endsWith(".lmv-export"))).toBe(false);
  });

  // Two sections out of ten seconds: 7 s left, cut by the same times in picture and sound.
  it.each(SAMPLES.map((s) => [s.file, s] as const))(
    "%s: exact cut to H.264",
    async (file, sample) => {
      const result = await exported({
        project: project(file, cut([2000, 4000], [6000, 7000])),
        format: "mp4-h264",
        name: `${file} exact`,
      });
      const got = inspect(result.file);
      expect(got.video.codec).toBe("h264");
      expect(Math.abs(got.video.seconds - 7)).toBeLessThan(0.1);
      if (sample.audio) {
        expect(got.audio?.codec).toBe("aac");
        expect(Math.abs(got.audio!.seconds - got.video.seconds)).toBeLessThan(0.05);
      } else expect(got.audio).toBeNull();
    },
  );

  // A trim at both ends, copied. It starts at the keyframe the timeline would show, and ends up to
  // three frames late (spikes.md S7). The samples run at 25 frames a second.
  it.each(SAMPLES.filter((s) => isCopyable(s.file)).map((s) => [s.file, s] as const))(
    "%s: copied trim",
    async (file, sample) => {
      const res = await keyframe(id(file), "3000");
      expect(res.status).toBe(200);
      const { ms } = (await res.json()) as KeyframeResponse;
      const ends: [number, number][] = [[8000, await lengthMs(file)]];
      if (ms > 0) ends.unshift([0, ms]);
      const result = await exported({
        project: project(file, cut(...ends)),
        format: "original",
        cutMode: "copy",
        name: `${file} copy`,
      });
      expect(path.extname(result.fileName).toLowerCase()).toBe(path.extname(file).toLowerCase());
      const got = inspect(result.file);
      expect(got.video.codec).toBe(sample.video);
      const wanted = (8000 - ms) / 40;
      const count = frames(result.file);
      expect(count).toBeGreaterThanOrEqual(wanted);
      expect(count).toBeLessThanOrEqual(wanted + 3);
      if (sample.audio) expect(Math.abs(got.audio!.seconds - count * 0.04)).toBeLessThan(0.1);
    },
  );
});

describe("formats and encoders", () => {
  it.each([
    ["mp4-h264", "h264", "aac", ".mp4"],
    ["mp4-h265", "hevc", "aac", ".mp4"],
    ["webm-vp9", "vp9", "opus", ".webm"],
  ])("%s with a target size: two passes, close to the size", async (format, video, audio, ext) => {
    const target = 600_000;
    const result = await exported(
      {
        project: project("sized.mp4", cut([0, 2000]), compress(target)),
        format,
        name: `two-pass ${format}`,
      },
      [],
    );
    expect(path.extname(result.fileName)).toBe(ext);
    const got = inspect(result.file);
    expect([got.video.codec, got.audio?.codec]).toEqual([video, audio]);
    expect(Math.abs(got.video.seconds - 8)).toBeLessThan(0.1);
    // Measured here: H.264 0.9 %, H.265 1.8 %, VP9 8.8 % under the target. Never over it.
    const bytes = (await stat(result.file)).size;
    expect(bytes).toBeLessThanOrEqual(target);
    expect(bytes).toBeGreaterThan(target * 0.85);
  });

  it("uses Quick Sync without a target size, when the worker found it", async () => {
    if (!hardware.includes("h264_qsv")) return; // CI has no Intel graphics
    const result = await exported({
      project: project("h264.mp4", cut([0, 1000])),
      format: "mp4-h264",
      name: "quick sync",
    });
    expect(logs.at(-1)).toMatch(/done with h264_qsv/);
    expect(inspect(result.file).video.codec).toBe("h264");
  });

  it("falls back to software when Quick Sync refuses the file before its first frame", async () => {
    // Quick Sync refuses a 16 x 16 picture when it opens; x264 does not.
    const result = await exported(
      { project: project("tiny.mp4", cut([0, 500])), format: "mp4-h264", name: "tiny" },
      ["h264_qsv"],
    );
    expect(logs.some((m) => /h264_qsv failed at start, trying the next encoder/.test(m))).toBe(
      true,
    );
    expect(logs.at(-1)).toMatch(/done with libx264/);
    expect(Math.abs(inspect(result.file).video.seconds - 2.5)).toBeLessThan(0.1);
  });

  it("saves next to the original when no folder was chosen", async () => {
    const result = await exported({
      project: project("home.mp4", cut([0, 1000])),
      format: "mp4-h264",
      name: "home (edited)",
      destinationId: null,
    });
    expect(result.label).toBe(CHANGING);
    expect(result.insideRoot).toBe(true);
    await stat(path.join(dir, CHANGING, "home (edited).mp4"));
  });
});

describe("stopping and failing", () => {
  const longBody = (name: string): Body => ({
    project: project("long.mp4", cut([0, 1000])),
    format: "mp4-h265",
    name,
  });

  /** Starts the long export in software and waits until FFmpeg reports progress. */
  async function running(name: string) {
    const { exportId } = await start(longBody(name));
    const row = claimExport(cat.db)!;
    const done = runExport(deps([]), row);
    await vi.waitFor(async () => expect((await finished(exportId)).percent).toBeGreaterThan(0), {
      timeout: 30_000,
      interval: 200,
    });
    return { exportId, done };
  }

  it("cancels, deleting the unfinished file and the work folder", async () => {
    const { exportId, done } = await running("cancel me");
    expect(await left(out)).toHaveLength(1);
    const now = await finished(exportId);
    expect(now.state).toBe("running");
    expect(now.remainingMs === null || now.remainingMs > 0).toBe(true);
    expect((await cancel(exportId)).status).toBe(202);
    expect((await finished(exportId)).state).toBe("cancelling");
    await done;
    expect((await finished(exportId)).state).toBe("cancelled");
    expect(await left(out)).toEqual([]);
    expect(await readdir(exportsDir(cat.dataDir)).catch(() => [])).toEqual([]);
  });

  it("stops when no page has asked for 30 seconds", async () => {
    const { exportId, done } = await running("forgotten");
    cat.db.prepare("UPDATE exports SET leaseUntilMs = 0 WHERE id = ?").run(exportId);
    await done;
    expect((await finished(exportId)).state).toBe("cancelled");
    expect(await left(out)).toEqual([]);
  });

  it("cancels a queued export at once, and drops one whose page has gone", async () => {
    const first = await start(longBody("queued"));
    expect((await cancel(first.exportId)).status).toBe(202);
    expect((await finished(first.exportId)).state).toBe("cancelled");
    const second = await start(longBody("gone"));
    cat.db.prepare("UPDATE exports SET leaseUntilMs = 0 WHERE id = ?").run(second.exportId);
    expect(claimExport(cat.db)).toBeNull();
    expect((await finished(second.exportId)).state).toBe("cancelled");
  });

  it("fails when the original changed after the request", async () => {
    const { exportId } = await start({
      project: project("victim.mp4", cut([0, 500])),
      format: "mp4-h264",
      name: "victim",
    });
    await utimes(path.join(dir, CHANGING, "victim.mp4"), new Date(), new Date());
    await work();
    expect(await finished(exportId)).toMatchObject({
      state: "failed",
      errorCode: "file_unavailable",
    });
    expect(await left(out)).toEqual([]);
  });

  it("fails when the folder is gone", async () => {
    const gone = await tempFolder("lmv-exports-gone-");
    const chosen = await chooseFolder(gone);
    const { exportId } = await start({
      project: project("h264.mp4", cut([0, 500])),
      format: "mp4-h264",
      name: "nowhere",
      destinationId: chosen.destinationId,
    });
    await rm(gone, { recursive: true });
    await work();
    expect(await finished(exportId)).toMatchObject({
      state: "failed",
      errorCode: "destination_unavailable",
    });
  });

  it("takes the next free name if the name was taken meanwhile", async () => {
    const { exportId, fileName } = await start({
      project: project("h264.mp4", cut([0, 500])),
      format: "mp4-h264",
      name: "race",
    });
    expect(fileName).toBe("race.mp4");
    await writeFile(path.join(out, "race.mp4"), "someone else's");
    await work();
    const result = await finished(exportId);
    expect(result).toMatchObject({ state: "done", fileName: "race (2).mp4" });
    expect((await stat(path.join(out, "race.mp4"))).size).toBe(14);
  });

  it("cleans up after a crash", async () => {
    const part = path.join(out, ".crash.mp4.x_BBBBBBBBBBBBBBBB.lmv-export");
    const other = path.join(out, "not-ours.mp4");
    await writeFile(part, "half");
    await writeFile(other, "keep");
    for (const [name, partPath] of [
      ["x_BBBBBBBBBBBBBBBB", part],
      ["x_CCCCCCCCCCCCCCCC", other],
    ] as const) {
      await mkdir(path.join(exportsDir(cat.dataDir), name), { recursive: true });
      await writeFile(
        path.join(exportsDir(cat.dataDir), name, "job.json"),
        JSON.stringify({ partPath }),
      );
    }
    const { exportId } = await start(longBody("interrupted"));
    cat.db.prepare("UPDATE exports SET state = 'running' WHERE id = ?").run(exportId);

    expect(await cleanUpExports(cat.db, cat.dataDir)).toBe(1);
    await expect(stat(part)).rejects.toThrow();
    expect((await stat(other)).size).toBe(4);
    expect(await readdir(exportsDir(cat.dataDir))).toEqual([]);
    expect(await finished(exportId)).toMatchObject({
      state: "failed",
      errorCode: "interrupted",
    });
  });
});

describe("routes", () => {
  const exactBody = (name: string) => ({
    project: project("h264.mp4", cut([0, 1000])),
    format: "mp4-h264",
    cutMode: "exact",
    name,
    destinationId,
  });

  it("estimate: figures, and refusals", async () => {
    const estimate = async (name: string, targetBytes: number) => {
      const res = await post(estimateRoute, "/api/exports/estimate", {
        project: project(name, cut([0, 2000]), compress(targetBytes)),
        format: "mp4-h264",
        cutMode: "exact",
      });
      expect(res.status).toBe(200);
      return (await res.json()) as EstimateResponse;
    };
    const figures = await estimate("sized.mp4", 600_000);
    expect(figures.result.durationMs).toBe(8000);
    // 97 % of the target; the rest is the container.
    expect(figures.result.bytes).toBe(582_000);
    expect(figures.original.width).toBe(640);
    expect(figures.warnings).toEqual([]);
    // The sample is about 320 KB for these 8 seconds: a larger target changes nothing.
    const small = await estimate("h264.mp4", 400_000);
    expect(small.warnings).toEqual(["already_small"]);
    expect(small.result.width).toBe(320);

    const refused = async (body: unknown) =>
      codeOf(await post(estimateRoute, "/api/exports/estimate", body));
    const outside = project("h264.mp4", cut([0, 20_000]));
    expect(await refused({ project: outside, format: "mp4-h264", cutMode: "exact" })).toEqual([
      422,
      "edit_invalid",
    ]);
    const twoParts = project("h264.mp4", cut([1000, 2000]));
    expect(await refused({ project: twoParts, format: "original", cutMode: "copy" })).toEqual([
      422,
      "edit_invalid",
    ]);
    const trim = project("h264.mp4", cut([0, 2000]));
    expect(await refused({ project: trim, format: "mp4-h264", cutMode: "copy" })).toEqual([
      422,
      "edit_invalid",
    ]);
    // An AVI is encoded, never copied.
    const avi = project("h264.avi", cut([0, 2000]));
    expect(await refused({ project: avi, format: "original", cutMode: "copy" })).toEqual([
      422,
      "edit_invalid",
    ]);
    const sound = { ...trim, mediaId: id("sound-only.mkv") };
    expect(await refused({ project: sound, format: "mp4-h264", cutMode: "exact" })).toEqual([
      422,
      "not_editable",
    ]);
    const unknown = { ...trim, mediaId: "m_AAAAAAAAAAAAAAAA" };
    expect(await refused({ project: unknown, format: "mp4-h264", cutMode: "exact" })).toEqual([
      404,
      "not_found",
    ]);
    expect(await refused({ project: trim, format: "mp4-h264" })).toEqual([400, "invalid_request"]);
    const body = { project: trim, format: "mp4-h264", cutMode: "exact" };
    expect(
      await codeOf(await post(estimateRoute, "/api/exports/estimate", body, cookie, "wrong")),
    ).toEqual([403, "csrf_failed"]);
    expect(
      await codeOf(await post(estimateRoute, "/api/exports/estimate", body, "s_nobody")),
    ).toEqual([401, "unauthorized"]);
  });

  it("keyframe: the nearest one, and refusals", async () => {
    const res = await keyframe(id("h264.mp4"), "2900");
    expect(res.status).toBe(200);
    // The sample has a keyframe every 2 seconds.
    expect(((await res.json()) as KeyframeResponse).ms).toBe(2000);
    expect(await codeOf(await keyframe(id("h264.mp4"), "99000"))).toEqual([400, "invalid_request"]);
    expect(await codeOf(await keyframe(id("h264.mp4"), "-5"))).toEqual([400, "invalid_request"]);
    expect(await codeOf(await keyframe(id("sound-only.mkv"), "0"))).toEqual([422, "not_editable"]);
  });

  it("check: a free default name, typed names, and taken ones", async () => {
    const check = (body: object) =>
      post(checkRoute, "/api/exports/check", {
        mediaId: id("h264.mov"),
        format: "mp4-h264",
        destinationId,
        ...body,
      });
    const first = (await (await check({})).json()) as CheckResponse;
    expect(first.fileName).toBe("h264 (edited).mp4");
    expect(first.insideRoot).toBe(false);
    expect(first.label).toBe(`${path.basename(out)} (${out.slice(0, 2)})`);
    await writeFile(path.join(out, "h264 (edited).mp4"), "");
    expect(((await (await check({})).json()) as CheckResponse).fileName).toBe(
      "h264 (edited 2).mp4",
    );
    expect(((await (await check({ format: "original" })).json()) as CheckResponse).fileName).toBe(
      "h264 (edited).mov",
    );

    const taken = await check({ name: "h264 (edited)" });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({
      error: { code: "file_exists", fileName: "h264 (edited 2).mp4" },
    });
    expect(((await (await check({ name: "fine name" })).json()) as CheckResponse).fileName).toBe(
      "fine name.mp4",
    );
    for (const name of [
      "a/b",
      "a:b",
      "what?",
      'say "hi"',
      "trailing.",
      "trailing ",
      "CON",
      "lpt1",
      "nul.backup",
      "x".repeat(201),
    ])
      expect(await codeOf(await check({ name })), name).toEqual(
        name.length > 200 ? [400, "invalid_request"] : [422, "invalid_name"],
      );
    expect(await codeOf(await check({ destinationId: "d_AAAAAAAAAAAAAAAA" }))).toEqual([
      404,
      "not_found",
    ]);
    // The original's own folder, inside the root.
    const home = (await (await check({ destinationId: undefined })).json()) as CheckResponse;
    expect(home).toMatchObject({ label: path.basename(dir), insideRoot: true });
  });

  it("destination: the picker for exports, and folders that are refused", async () => {
    const calls = `${stubFile}.calls`;
    await rm(calls, { force: true });
    const chosen = await chooseFolder(out);
    expect(chosen.label).toBe(`${path.basename(out)} (${out.slice(0, 2)})`);
    const inside = await chooseFolder(path.join(dir, CHANGING));
    expect(inside).toMatchObject({ label: CHANGING, insideRoot: true });
    // It starts in the original's folder, or in the folder chosen before.
    await post(destinationRoute, "/api/exports/destination", {
      mediaId: id("h264.mp4"),
      startAt: chosen.destinationId,
    });
    const asked = (await readFile(calls, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { startAt: string; purpose: string });
    expect(asked.map((a) => a.purpose)).toEqual(["export", "export", "export"]);
    expect(asked[0]!.startAt.toLowerCase()).toBe(dir.toLowerCase());
    expect(asked[2]!.startAt.toLowerCase()).toBe(out.toLowerCase());

    const refused = async (answer: object) => {
      await writeFile(stubFile, JSON.stringify(answer));
      return codeOf(
        await post(destinationRoute, "/api/exports/destination", { mediaId: id("h264.mp4") }),
      );
    };
    const unavailable = [422, "destination_unavailable"];
    const selected = (p: string, driveType = "Fixed") => ({
      status: "selected",
      path: p,
      driveType,
    });
    expect(await refused(selected(out, "Network"))).toEqual(unavailable);
    expect(await refused(selected("\\\\server\\share"))).toEqual(unavailable);
    expect(await refused(selected(cat.dataDir))).toEqual(unavailable);
    expect(await refused(selected(path.join(out, "missing")))).toEqual(unavailable);
    const junction = path.join(os.tmpdir(), `lmv-junction-${process.pid}`);
    await symlink(out, junction, "junction");
    try {
      expect(await refused(selected(junction))).toEqual(unavailable);
    } finally {
      await rm(junction, { recursive: true, force: true });
    }
    expect(await refused({ status: "error", message: "broken" })).toEqual([
      500,
      "picker_unavailable",
    ]);

    await writeFile(stubFile, JSON.stringify({ status: "cancelled" }));
    const none = await post(destinationRoute, "/api/exports/destination", {
      mediaId: id("h264.mp4"),
    });
    expect(none.status).toBe(204);

    expect(acquirePickerLock(cat.db, 60_000)).toBe(true);
    try {
      expect(await refused(selected(out))).toEqual([409, "picker_busy"]);
    } finally {
      releasePickerLock(cat.db);
    }
    expect(
      await codeOf(
        await post(destinationRoute, "/api/exports/destination", { mediaId: "m_AAAAAAAAAAAAAAAA" }),
      ),
    ).toEqual([404, "not_found"]);
    expect(
      await codeOf(await post(destinationRoute, "/api/exports/destination", { startAt: "x" })),
    ).toEqual([400, "invalid_request"]);
  });

  it("create: one at a time, and every refusal", async () => {
    const create = (body: object) => post(createRoute, "/api/exports", body);
    expect(await codeOf(await create({ ...exactBody("bad?") }))).toEqual([422, "invalid_name"]);
    await writeFile(path.join(out, "taken.mp4"), "");
    const taken = await create(exactBody("taken"));
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({
      error: { code: "file_exists", fileName: "taken (2).mp4" },
    });
    expect(
      await codeOf(
        await create({
          ...exactBody("tiny target"),
          project: project("h264.mp4", compress(5_000)),
        }),
      ),
    ).toEqual([422, "target_too_small"]);
    expect(
      await codeOf(
        await create({ ...exactBody("outside"), project: project("h264.mp4", cut([0, 60_000])) }),
      ),
    ).toEqual([422, "edit_invalid"]);
    expect(
      await codeOf(
        await create({
          ...exactBody("sound"),
          project: { ...project("h264.mp4"), mediaId: id("sound-only.mkv") },
        }),
      ),
    ).toEqual([422, "not_editable"]);
    const gone = await tempFolder("lmv-exports-gone-");
    const chosen = await chooseFolder(gone);
    await rm(gone, { recursive: true });
    expect(
      await codeOf(await create({ ...exactBody("gone"), destinationId: chosen.destinationId })),
    ).toEqual([422, "destination_unavailable"]);
    space.free = 50e6;
    try {
      expect(await codeOf(await create(exactBody("full")))).toEqual([422, "not_enough_space"]);
    } finally {
      space.free = null;
    }

    const first = await create(exactBody("first"));
    expect(first.status).toBe(202);
    const { exportId } = (await first.json()) as ExportCreated;
    expect(await codeOf(await create(exactBody("second")))).toEqual([409, "export_busy"]);

    // Another session sees none of it.
    const other = createSession(cat.db);
    expect(await codeOf(await status(exportId, other.id))).toEqual([404, "not_found"]);
    expect(await codeOf(await cancel(exportId, other.id, other.csrfToken))).toEqual([
      404,
      "not_found",
    ]);
    expect(await codeOf(await cancel(exportId, cookie, "wrong"))).toEqual([403, "csrf_failed"]);
    expect(await codeOf(await status("x_short"))).toEqual([400, "invalid_request"]);
    expect((await cancel(exportId)).status).toBe(202);
    expect((await finished(exportId)).state).toBe("cancelled");
  });
});

describe("privacy", () => {
  it("no response holds a path, and logs hold none either", () => {
    const paths = [dir, out, cat.dataDir, os.tmpdir()].flatMap((p) => [
      p.toLowerCase(),
      p.toLowerCase().replaceAll("\\", "/"),
    ]);
    for (const body of bodies) {
      for (const p of paths) expect(body.toLowerCase()).not.toContain(p);
      expect(body).not.toMatch(/[A-Za-z]:\\\\/);
    }
    for (const line of logs) expect(line).not.toMatch(/[A-Za-z]:[\\/]/);
  });

  it("removes paths from FFmpeg's messages", () => {
    const text = `Error opening input file C:\\Users\\me\\My Videos\\a.mp4.\n[in#0 @ 0] 'D:/clips/b c.mov': No such file`;
    expect(withoutPaths(text, ["C:\\Users\\me\\My Videos"])).toBe(
      "Error opening input file <path>\n[in#0 @ 0] '<path>': No such file",
    );
  });
});

it("has left every original as it was (M2)", async () => {
  const changed = differences(before, await archiveState(dir)).filter(
    (d) => !d.includes(`${CHANGING}/`),
  );
  expect(changed).toEqual([]);
});
