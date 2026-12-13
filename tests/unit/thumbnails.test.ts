// Thumbnail jobs (T2.8 to T2.10, spec 11): every file of the edge fixture ends in a final state,
// requests overtake speculative work, and online-only files are never read.
import { mkdtemp, rm, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { queueThumbnail, requestThumbnail } from "@/server/catalogue/thumbnails";
import { findSession } from "@/server/session";
import { ThumbCache } from "@/server/thumbs/cache";
import { claimJob, recoverInterrupted, type JobRow } from "@/worker/jobs";
import { runThumbnail, type ThumbnailDeps } from "@/worker/thumbnails";
import { makeBasicFixture } from "../fixtures/make-basic";
import { makeEdgeFixture, removeEdgeFixture, type EdgeManifest } from "../fixtures/make-edge";
import { findFfmpeg, findFfprobe } from "../fixtures/tools";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

const ffmpeg = findFfmpeg();
const ffprobe = findFfprobe();
const tools = ffmpeg && ffprobe ? { ffmpeg, ffprobe } : null;

let base: string;
let edge: EdgeManifest;
let cat: TempCatalogue;
let cache: ThumbCache;

beforeAll(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "lmv-thumbjobs-"));
  edge = await makeEdgeFixture(base);
});
afterAll(async () => {
  await removeEdgeFixture(base);
  await rm(base, { recursive: true, force: true });
});
beforeEach(async () => {
  cat = await tempCatalogue();
  cache = new ThumbCache(cat.dataDir);
});
afterEach(async () => {
  cache.close();
  await cat.cleanup();
});

const deps = (over: Partial<ThumbnailDeps> = {}): ThumbnailDeps => ({
  db: cat.db,
  cache,
  isOnlineOnly: noOnlineOnly,
  videoTools: tools,
  ...over,
});

type Item = {
  id: string;
  path: string;
  kind: string;
  thumbnailState: string;
  thumbKey: string | null;
  durationMs: number | null;
  detectedMime: string | null;
  availability: string;
};

function items(): Map<string, Item> {
  const rows = cat.db
    .prepare(
      `SELECT m.*, CASE f.relativePath WHEN '' THEN m.name ELSE f.relativePath || '/' || m.name END AS path
       FROM media m JOIN folders f ON f.id = m.folderId`,
    )
    .all() as Item[];
  return new Map(rows.map((r) => [r.path, r]));
}

async function drain(d: ThumbnailDeps): Promise<number> {
  let n = 0;
  for (const lane of ["image", "video"] as const) {
    let job: JobRow | null;
    while ((job = claimJob(cat.db, lane))) {
      await runThumbnail(d, job);
      n++;
    }
  }
  return n;
}

describe("generation over the edge fixture", () => {
  it("ends every item in ready or failed, with correct pictures", async () => {
    const { rootId } = sessionWithRoot(cat.db, edge.root);
    await scanAndRank(cat.db, rootId, { videoTools: tools !== null });
    await drain(deps());
    const all = items();
    expect([...all.values()].filter((i) => i.thumbnailState === "pending")).toEqual([]);
    const failed = [...all.values()]
      .filter((i) => i.thumbnailState === "failed")
      .map((i) => i.path)
      .sort();
    expect(failed).toEqual([...edge.broken].sort());

    const picture = async (name: string) =>
      sharp((await cache.read(all.get(name)!.thumbKey!))!).metadata();
    expect(await picture("natural/1.jpg")).toMatchObject({
      format: "webp",
      width: 360,
      height: 270,
    });
    // Small pictures are not enlarged, and animations give one frame.
    for (const name of ["animated/anim.gif", "animated/anim.webp"]) {
      const meta = await picture(name);
      expect(meta).toMatchObject({ width: 64, height: 64 });
      expect(meta.pages ?? 1).toBe(1);
    }
    expect(all.get("broken/png-named.jpg")).toMatchObject({
      thumbnailState: "ready",
      detectedMime: "image/png",
    });
    const long = [...all.keys()].find((p) => p.startsWith("long/"));
    if (long) expect(all.get(long)!.thumbnailState).toBe("ready");
    if (tools) {
      expect(all.get("video/long-10min.mp4")!.durationMs).toBeGreaterThan(599_000);
      expect(await picture("video/h264.mov")).toMatchObject({ format: "webp" });
    }
  }, 120_000);

  it("applies EXIF orientation", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lmv-exif-"));
    try {
      await sharp({ create: { width: 400, height: 200, channels: 3, background: "#808080" } })
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toFile(path.join(dir, "rotated.jpg"));
      const { rootId } = sessionWithRoot(cat.db, dir);
      await scanAndRank(cat.db, rootId);
      await drain(deps());
      const meta = await sharp(
        (await cache.read(items().get("rotated.jpg")!.thumbKey!))!,
      ).metadata();
      expect([meta.width, meta.height]).toEqual([180, 360]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!tools)("reuses the cache in the next session, including durations", async () => {
    const fixture = await makeBasicFixture();
    try {
      const first = sessionWithRoot(cat.db, fixture.root);
      await scanAndRank(cat.db, first.rootId);
      await drain(deps());
      const duration = items().get("Trips/001.MOV")!.durationMs;
      expect(duration).toBeGreaterThan(1500);

      cat.db.exec("DELETE FROM media; DELETE FROM folders; DELETE FROM jobs; DELETE FROM roots;");
      const second = sessionWithRoot(cat.db, fixture.root);
      await scanAndRank(cat.db, second.rootId);
      // Tools that cannot run: only the cache can make the video ready.
      await drain(deps({ videoTools: { ffmpeg: "missing.exe", ffprobe: "missing.exe" } }));
      expect(items().get("Trips/001.MOV")).toMatchObject({
        thumbnailState: "ready",
        durationMs: duration,
      });
    } finally {
      await fixture.remove();
    }
  });

  it("marks videos unavailable without FFmpeg, and still makes image previews (M4)", async () => {
    const fixture = await makeBasicFixture();
    try {
      const { rootId } = sessionWithRoot(cat.db, fixture.root);
      await scanAndRank(cat.db, rootId, { videoTools: false });
      expect(claimJob(cat.db, "video")).toBeNull();
      await drain(deps({ videoTools: null }));
      expect(items().get("Trips/001.MOV")!.thumbnailState).toBe("unavailable");
      expect(items().get("cover.jpg")!.thumbnailState).toBe("ready");
    } finally {
      await fixture.remove();
    }
  });
});

describe("scheduling (T2.10)", () => {
  it("lets a visible card overtake 1,000 speculative jobs", async () => {
    const { rootId } = sessionWithRoot(cat.db, "C:\\none");
    const insertMedia = cat.db.prepare(
      `INSERT INTO media (id, rootId, generation, folderId, name, nameKey, ext, kind, sizeBytes, mtimeMs,
         fileDev, fileIno, seq, availability, thumbnailState)
       VALUES (@id, @rootId, 1, 'f', @id, @id, '.jpg', 'image', 1, 1, '1', @id, @seq, 'local', 'pending')`,
    );
    const item = (n: number) => ({ id: `m_${n}`, rootId, generation: 1, kind: "image" as const });
    cat.db.transaction(() => {
      for (let n = 1; n <= 1001; n++) {
        insertMedia.run({ id: `m_${n}`, rootId, seq: n });
        queueThumbnail(cat.db, item(n), 3);
      }
    })();
    expect(claimJob(cat.db, "image")!.mediaId).toBe("m_1");
    queueThumbnail(cat.db, item(1001), 2);
    queueThumbnail(cat.db, item(900), 0);
    queueThumbnail(cat.db, item(900), 2); // never lowered again
    queueThumbnail(cat.db, item(1), 0); // already running: not queued twice
    const next = Array.from({ length: 4 }, () => claimJob(cat.db, "image")!.mediaId);
    expect(next).toEqual(["m_900", "m_1001", "m_2", "m_3"]);
  });

  it("drops results for a root that was switched away", async () => {
    const { session, rootId } = sessionWithRoot(cat.db, edge.root);
    await scanAndRank(cat.db, rootId);
    const id = items().get("natural/1.jpg")!.id;
    const job = claimJob(cat.db, "image")!;
    const outcome = await runThumbnail(
      deps({
        isOnlineOnly: async () => {
          cat.db.prepare("UPDATE sessions SET activeRootId = NULL WHERE id = ?").run(session.id);
          return false;
        },
      }),
      job,
    );
    expect(outcome).toBe("cancelled");
    expect(items().get("natural/1.jpg")).toMatchObject({ id, thumbnailState: "pending" });
  });

  it("gives up on a file after two crashes, and retries the first time", async () => {
    const { rootId } = sessionWithRoot(cat.db, edge.root);
    await scanAndRank(cat.db, rootId);
    const first = claimJob(cat.db, "image")!;
    recoverInterrupted(cat.db);
    const again = claimJob(cat.db, "image")!;
    expect(again.id).toBe(first.id);
    recoverInterrupted(cat.db);
    expect(claimJob(cat.db, "image")!.id).not.toBe(first.id);
    const state = cat.db.prepare("SELECT thumbnailState AS s FROM media WHERE id = ?");
    expect(state.get(first.mediaId)).toEqual({ s: "failed" });
  });
});

describe("requests (spec 6.7, 8.2)", () => {
  async function basic() {
    const fixture = await makeBasicFixture();
    const { session, rootId } = sessionWithRoot(cat.db, fixture.root);
    const request = (id: string, isOnlineOnly: (p: string) => Promise<boolean> = noOnlineOnly) =>
      requestThumbnail(
        { db: cat.db, cache, isOnlineOnly },
        findSession(cat.db, session.id)!,
        id,
        "visible",
      );
    return { fixture, rootId, request };
  }
  const onlineCount = () =>
    (cat.db.prepare("SELECT onlineOnlyCount AS n FROM roots").get() as { n: number }).n;

  it("refuses an online-only file, then serves it once it is local (U9)", async () => {
    const { fixture, rootId, request } = await basic();
    try {
      const online = async (p: string) => p.endsWith("cover.jpg");
      await scanAndRank(cat.db, rootId, { isOnlineOnly: online });
      const id = items().get("cover.jpg")!.id;
      expect(await request(id, online)).toEqual({ state: "error", code: "online_only" });
      expect(onlineCount()).toBe(1);

      expect(await request(id)).toEqual({ state: "queued" });
      expect(items().get("cover.jpg")!.availability).toBe("local");
      expect(onlineCount()).toBe(0);
      await drain(deps());
      expect((await request(id)).state).toBe("ready");
    } finally {
      await fixture.remove();
    }
  });

  it("does not read a file that became online-only after the scan", async () => {
    const { fixture, rootId } = await basic();
    try {
      await scanAndRank(cat.db, rootId);
      await drain(deps({ isOnlineOnly: async () => true }));
      for (const item of items().values())
        expect(item).toMatchObject({ availability: "online_only", thumbnailState: "pending" });
      expect(onlineCount()).toBe(4);
      expect(cache.sizeBytes()).toBe(0);
    } finally {
      await fixture.remove();
    }
  });

  it("reports a deleted file, and remakes an evicted thumbnail", async () => {
    const { fixture, rootId, request } = await basic();
    try {
      await scanAndRank(cat.db, rootId);
      await unlink(path.join(fixture.root, "Family", "001.jpg"));
      await drain(deps());
      expect(await request(items().get("Family/001.jpg")!.id)).toEqual({
        state: "error",
        code: "file_unavailable",
      });

      const cover = items().get("cover.jpg")!;
      await rm(cache.file(cover.thumbKey!));
      expect(await request(cover.id)).toEqual({ state: "queued" });
      await drain(deps());
      expect((await request(cover.id)).state).toBe("ready");
    } finally {
      await fixture.remove();
    }
  });
});
