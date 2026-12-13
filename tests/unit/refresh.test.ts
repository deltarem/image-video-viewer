// Refresh, lost drives and clearing the cache (plan T4.1, T4.2, T4.6), through the route handlers
// and the worker's job functions.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as clearRoute } from "@/app/api/cache/clear/route";
import { GET as contentRoute } from "@/app/api/media/[mediaId]/content/route";
import { GET as thumbnailRoute } from "@/app/api/media/[mediaId]/thumbnail/route";
import { POST as refreshRoute } from "@/app/api/roots/[rootId]/refresh/route";
import { GET as statusRoute } from "@/app/api/roots/[rootId]/status/route";
import { serverThumbs, ThumbCache } from "@/server/thumbs/cache";
import type { RefreshRequest, RefreshResponse, StatusResponse } from "@/shared/api";
import { claimJob, finishJob, type JobRow } from "@/worker/jobs";
import { runPurge } from "@/worker/purge";
import { runScan } from "@/worker/scanner";
import { runThumbnail, type ThumbnailDeps } from "@/worker/thumbnails";
import { labelledImage } from "../fixtures/common";
import { makeBasicFixture, type BasicFixture } from "../fixtures/make-basic";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

const ORIGIN = "http://127.0.0.1:3210";

let basic: BasicFixture;
let cat: TempCatalogue;
let cookie: string;
let csrf: string;
let rootId: string;
let workerCache: ThumbCache;

beforeEach(async () => {
  basic = await makeBasicFixture();
  cat = await tempCatalogue();
  const s = sessionWithRoot(cat.db, basic.root);
  cookie = s.session.id;
  csrf = s.session.csrfToken;
  rootId = s.rootId;
  workerCache = new ThumbCache(cat.dataDir); // the worker has its own connection
});
afterEach(async () => {
  workerCache.close();
  await cat.cleanup();
  await basic.remove();
});

const request = (url: string, method = "GET", body?: unknown, token = csrf) =>
  new Request(`${ORIGIN}${url}`, {
    method,
    headers: { cookie: `lmv_session=${cookie}`, origin: ORIGIN, "x-csrf-token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const failure = async (res: Response) => [
  res.status,
  ((await res.json()) as { error: { code: string } }).error.code,
];

const refresh = (body: RefreshRequest = {}, id = rootId) =>
  refreshRoute(request(`/api/roots/${id}/refresh`, "POST", body), params({ rootId: id }));
const status = async () =>
  (await (
    await statusRoute(request(`/api/roots/${rootId}/status`), params({ rootId }))
  ).json()) as StatusResponse;
const folderId = (relativePath: string) =>
  (
    cat.db
      .prepare(
        `SELECT f.id FROM folders f JOIN roots r ON r.id = f.rootId AND r.activeGeneration = f.generation
         WHERE f.relativePath = ?`,
      )
      .get(relativePath) as { id: string } | undefined
  )?.id;
const mediaId = (name: string) =>
  (
    cat.db
      .prepare(
        `SELECT m.id FROM media m JOIN roots r ON r.id = m.rootId AND r.activeGeneration = m.generation
         WHERE m.name = ?`,
      )
      .get(name) as { id: string }
  ).id;
const content = (id: string) =>
  contentRoute(request(`/api/media/${id}/content`), params({ mediaId: id }));
const thumbnail = (id: string) =>
  thumbnailRoute(request(`/api/media/${id}/thumbnail`), params({ mediaId: id }));

const deps = (): ThumbnailDeps => ({
  db: cat.db,
  cache: workerCache,
  isOnlineOnly: noOnlineOnly,
  videoTools: null,
});
async function drain(): Promise<string[]> {
  const outcomes: string[] = [];
  let job: JobRow | null;
  while ((job = claimJob(cat.db, "image"))) outcomes.push(await runThumbnail(deps(), job));
  return outcomes;
}

describe("POST /api/roots/{id}/refresh (spec 6.5)", () => {
  it("scans again as a new generation and finds the selected folder", async () => {
    await scanAndRank(cat.db, rootId);
    const beach = folderId("Trips/Beach")!;
    await writeFile(path.join(basic.root, "Trips", "Beach", "new.jpg"), await labelledImage("new"));
    const res = await refresh({ selectedFolderId: beach });
    expect(res.status).toBe(202);
    const body = (await res.json()) as RefreshResponse;
    expect(body).toEqual({
      generation: 2,
      rootFolderId: folderId(""),
      restorePath: "Trips/Beach",
    });
    expect(await status()).toMatchObject({
      generation: 2,
      sessionActiveGeneration: 2,
      status: "scanning",
      discoveredCount: 0,
      ranksReady: false,
      restoreFolderId: null,
    });
    // The old ids are gone for the browser at once, and its queued previews are cancelled.
    expect(
      cat.db
        .prepare("SELECT DISTINCT state FROM jobs WHERE generation = 1 AND type = 'thumbnail'")
        .all(),
    ).toEqual([{ state: "cancelled" }]);

    await scanAndRank(cat.db, rootId, { generation: 2 });
    const found = folderId("Trips/Beach")!;
    expect(found).not.toBe(beach);
    expect(await status()).toMatchObject({
      status: "complete",
      discoveredCount: 5,
      ranksReady: true,
      restoreFolderId: found,
    });

    await runPurge(cat.db, rootId);
    for (const table of ["folders", "media"])
      expect(cat.db.prepare(`SELECT DISTINCT generation AS g FROM ${table}`).all()).toEqual([
        { g: 2 },
      ]);
  });

  it("leaves restoreFolderId empty when the folder is gone", async () => {
    await scanAndRank(cat.db, rootId);
    const beach = folderId("Trips/Beach")!;
    await rm(path.join(basic.root, "Trips", "Beach"), { recursive: true });
    await refresh({ selectedFolderId: beach });
    await scanAndRank(cat.db, rootId, { generation: 2 });
    expect(await status()).toMatchObject({ status: "complete", restoreFolderId: null });
  });

  it("has nothing to look for when the root itself was selected", async () => {
    await scanAndRank(cat.db, rootId);
    const res = await refresh({ selectedFolderId: folderId("")! });
    expect(await res.json()).toMatchObject({ restorePath: null });
  });

  it("goes on looking when refreshed again before the folder was found", async () => {
    await scanAndRank(cat.db, rootId);
    await refresh({ selectedFolderId: folderId("Trips/Beach")! });
    const again = (await (await refresh()).json()) as RefreshResponse;
    expect(again).toMatchObject({ generation: 3, restorePath: "Trips/Beach" });
    // The scan of generation 2 stops by itself.
    const outcome = await runScan(
      { db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir },
      rootId,
      2,
    );
    expect(outcome).toBe("cancelled");
    await scanAndRank(cat.db, rootId, { generation: 3 });
    expect((await status()).restoreFolderId).toBe(folderId("Trips/Beach"));
  });

  it("refuses folders of another generation, other roots, bad input and a wrong token", async () => {
    await scanAndRank(cat.db, rootId);
    const beach = folderId("Trips/Beach")!;
    await refresh({ selectedFolderId: beach });
    expect(await failure(await refresh({ selectedFolderId: beach }))).toEqual([404, "not_found"]);
    expect(await failure(await refresh({}, "r_0000000000000000"))).toEqual([409, "root_changed"]);
    expect(await failure(await refresh({}, "nope"))).toEqual([400, "invalid_request"]);
    expect(await failure(await refresh({ path: "C:\\" } as RefreshRequest))).toEqual([
      400,
      "invalid_request",
    ]);
    const blocked = await refreshRoute(
      request(`/api/roots/${rootId}/refresh`, "POST", {}, "wrong"),
      params({ rootId }),
    );
    expect(await failure(blocked)).toEqual([403, "csrf_failed"]);
    expect((await status()).generation).toBe(2);
  });
});

describe("a drive that is disconnected (spec 6.2, 9.7)", () => {
  // Renaming the root has the same effect on every call as pulling the drive.
  const away = () => `${basic.root}-away`;
  afterEach(async () => {
    if (existsSync(away())) await rename(away(), basic.root);
  });

  it("is noticed when a file cannot be opened, and forgotten once it is back", async () => {
    await scanAndRank(cat.db, rootId);
    const cover = mediaId("cover.jpg");

    // One missing file says nothing about the drive.
    await rename(path.join(basic.root, "cover.jpg"), path.join(basic.root, "cover.txt"));
    expect(await failure(await content(cover))).toEqual([404, "file_unavailable"]);
    expect((await status()).failureCode).toBeNull();
    await rename(path.join(basic.root, "cover.txt"), path.join(basic.root, "cover.jpg"));

    await rename(basic.root, away());
    expect(await failure(await content(cover))).toEqual([404, "file_unavailable"]);
    expect(await status()).toMatchObject({
      status: "complete",
      failureCode: "root_unavailable",
      discoveredCount: 4,
    });

    await rename(away(), basic.root);
    expect((await status()).failureCode).toBeNull();
    const back = await content(cover);
    expect(back.status).toBe(200);
    await back.arrayBuffer();
  });

  it("holds back previews instead of marking them all as failed", async () => {
    await scanAndRank(cat.db, rootId);
    await rename(basic.root, away());
    expect(await drain()).toEqual(["postponed"]);
    expect(
      cat.db.prepare("SELECT DISTINCT thumbnailState FROM media WHERE kind = 'image'").all(),
    ).toEqual([{ thumbnailState: "pending" }]);
    expect((await status()).failureCode).toBe("root_unavailable");

    await rename(away(), basic.root);
    await status(); // the page asks every 5 s
    cat.db.prepare("UPDATE jobs SET notBeforeMs = 0").run(); // and 5 s have passed
    expect(await drain()).toEqual(["ready", "ready", "ready"]);
  });

  it("stops the scan, also while reading files of the last folder", async () => {
    // A single folder: no later directory read could notice it.
    const flat = path.join(basic.root, "Family");
    for (let i = 0; i < 40; i++) await writeFile(path.join(flat, `x${i}.jpg`), "x");
    const s = sessionWithRoot(cat.db, flat);
    let seen = 0;
    const gone = `${flat}-away`;
    const outcome = await runScan(
      {
        db: cat.db,
        appDataDir: cat.dataDir,
        // The first file is read normally; then the drive goes.
        isOnlineOnly: async () => {
          if (++seen === 1) await rename(flat, gone);
          return false;
        },
        concurrency: 1,
      },
      s.rootId,
      1,
    );
    expect(outcome).toBe("failed");
    expect(
      cat.db
        .prepare("SELECT status, failureCode, skippedCount FROM roots WHERE id = ?")
        .get(s.rootId),
    ).toEqual({ status: "failed", failureCode: "root_unavailable", skippedCount: 0 });
  });

  it("needs a Refresh after a scan that stopped half-way", async () => {
    await rename(basic.root, away());
    const run = (generation: number) =>
      runScan(
        { db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir },
        rootId,
        generation,
      );
    expect(await run(1)).toBe("failed");
    await rename(away(), basic.root);
    expect(await status()).toMatchObject({ status: "failed", failureCode: "root_unavailable" });
    await refresh();
    expect(await run(2)).toBe("walked");
    expect((await status()).failureCode).toBeNull();
  });
});

describe("POST /api/cache/clear (spec 11.2)", () => {
  const clear = (token = csrf) => clearRoute(request("/api/cache/clear", "POST", undefined, token));

  it("deletes the files and the index, and previews are made again on request", async () => {
    await scanAndRank(cat.db, rootId);
    await drain();
    const cover = mediaId("cover.jpg");
    expect((await thumbnail(cover)).status).toBe(200);
    expect(serverThumbs().sizeBytes()).toBeGreaterThan(0);

    expect((await clear()).status).toBe(204);
    expect(serverThumbs().sizeBytes()).toBe(0);
    const thumbs = path.join(cat.dataDir, "thumbs");
    expect(await readdir(thumbs)).toEqual(["tmp"]);
    await expect.poll(() => readdir(path.join(thumbs, "tmp"))).toEqual([]);

    expect((await thumbnail(cover)).status).toBe(202);
    expect(await drain()).toEqual(["ready"]);
    expect((await thumbnail(cover)).status).toBe(200);
  });

  it("needs the token and takes no input", async () => {
    expect(await failure(await clear("wrong"))).toEqual([403, "csrf_failed"]);
    const body = await clearRoute(request("/api/cache/clear", "POST", { all: true }));
    expect(await failure(body)).toEqual([400, "invalid_request"]);
  });

  it("never disturbs a worker that is writing, and loses track of nothing", async () => {
    const cache = serverThumbs();
    // Few folders, so that a write often meets its folder just as it is being cleared.
    const key = () => `000${randomBytes(31).toString("hex").slice(1)}0`;
    const written: string[] = [];
    let writing = true;
    const writer = (async () => {
      while (writing) {
        const keys = Array.from({ length: 3 }, key);
        await Promise.all(keys.map((k) => workerCache.write(k, Buffer.from("data"))));
        written.push(...keys);
      }
    })();
    const clears: Promise<void>[] = [];
    for (let i = 0; i < 25 || written.length < 30; i++) {
      await new Promise((r) => setTimeout(r, 10));
      clears.push(new Promise((done) => void cache.clear(done)));
    }
    writing = false;
    await writer; // a write that failed would be thrown here
    await Promise.all(clears);

    const left = written.filter((k) => existsSync(cache.file(k)));
    expect(written.length).toBeGreaterThan(20);
    expect(left.length).toBeLessThan(written.length);
    // Every file has its row, so it counts and can be evicted.
    for (const k of left) expect(await cache.lookup(k)).not.toBeNull();
    for (const k of written) await cache.lookup(k); // drops rows whose file was cleared
    expect(cache.sizeBytes()).toBe(left.length * 4);
  });
});

it("a recovered worker keeps looking for the folder (spec 3.1)", async () => {
  const { recoverInterrupted } = await import("@/worker/jobs");
  await scanAndRank(cat.db, rootId);
  await refresh({ selectedFolderId: folderId("Trips/Beach")! });
  const scan = claimJob(cat.db)!;
  expect(scan.type).toBe("scan");
  expect(recoverInterrupted(cat.db).restarted).toEqual([rootId]);
  finishJob(cat.db, scan.id, "done"); // too late: it was cancelled
  await scanAndRank(cat.db, rootId, { generation: 3 });
  expect((await status()).restoreFolderId).toBe(folderId("Trips/Beach"));
});
