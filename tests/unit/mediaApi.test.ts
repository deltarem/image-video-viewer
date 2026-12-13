// GET /api/folders/{id}/media (T2.5) and GET /api/media/{id}/thumbnail (T2.11), through the real
// route handlers and read pool.
import { rm } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as mediaRoute } from "@/app/api/folders/[folderId]/media/route";
import { GET as thumbnailRoute } from "@/app/api/media/[mediaId]/thumbnail/route";
import { GET as sessionRoute } from "@/app/api/session/route";
import type { ReadPool } from "@/server/readPool/pool";
import type { MediaPageResponse, SessionResponse } from "@/shared/api";
import { claimJob } from "@/worker/jobs";
import { runThumbnail } from "@/worker/thumbnails";
import { serverThumbs } from "@/server/thumbs/cache";
import { findFfmpeg, findFfprobe } from "../fixtures/tools";
import { makeBasicFixture, type BasicFixture } from "../fixtures/make-basic";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";
import { buildReadPool, installReadPool } from "../support/readPool";

let basic: BasicFixture;
let entry: string;
let cat: TempCatalogue;
let pool: ReadPool;
let cookie: string;
let rootId: string;
let folders: Map<string, string>;

beforeAll(async () => {
  basic = await makeBasicFixture();
  entry = await buildReadPool("media-api");
});
afterAll(async () => {
  await basic.remove();
});
beforeEach(async () => {
  cat = await tempCatalogue();
  pool = installReadPool(entry);
  const s = sessionWithRoot(cat.db, basic.root);
  cookie = s.session.id;
  rootId = s.rootId;
});
afterEach(async () => {
  await pool.close();
  await cat.cleanup();
});

async function scan(): Promise<void> {
  await scanAndRank(cat.db, rootId);
  folders = new Map(
    (
      cat.db.prepare("SELECT id, relativePath FROM folders").all() as {
        id: string;
        relativePath: string;
      }[]
    ).map((f) => [f.relativePath, f.id]),
  );
}

const request = (path: string, session: string | null = cookie) =>
  new Request(`http://127.0.0.1:3210${path}`, {
    headers: session ? { cookie: `lmv_session=${session}` } : {},
  });
const media = (folderId: string, query: string, session?: string | null) =>
  mediaRoute(request(`/api/folders/${folderId}/media?${query}`, session), {
    params: Promise.resolve({ folderId }),
  });
const thumbnail = (mediaId: string, query = "") =>
  thumbnailRoute(request(`/api/media/${mediaId}/thumbnail${query}`), {
    params: Promise.resolve({ mediaId }),
  });
const list = async (folder: string, query: string) => {
  const res = await media(folders.get(folder)!, query);
  expect(res.status).toBe(200);
  return (await res.json()) as MediaPageResponse;
};
const failure = async (res: Response) => [
  res.status,
  ((await res.json()) as { error: { code: string } }).error.code,
];

describe("GET /api/folders/{id}/media", () => {
  it.each([
    ["", true, ["cover.jpg", "Family/001.jpg", "Trips/001.MOV", "Trips/Beach/001.jpg"]],
    ["Trips", true, ["Trips/001.MOV", "Trips/Beach/001.jpg"]],
    ["Trips", false, ["Trips/001.MOV"]],
    ["", false, ["cover.jpg"]],
  ])('lists "%s" with recursive=%s as in spec 9.4', async (folder, recursive, expected) => {
    await scan();
    const page = await list(folder, `recursive=${recursive}&order=natural`);
    expect(
      page.items.map((i) => (i.relativeFolder ? `${i.relativeFolder}/${i.name}` : i.name)),
    ).toEqual(expected);
    expect(page).toMatchObject({
      firstPosition: 1,
      totalFound: expected.length,
      nextCursor: null,
      previousCursor: null,
      order: "natural",
      scanState: "complete",
      anchorPosition: null,
      rootId,
      generation: 1,
    });
    // Discovery order holds the same items.
    const discovery = await list(folder, `recursive=${recursive}&order=discovery`);
    expect(discovery.items.map((i) => i.id).sort()).toEqual(page.items.map((i) => i.id).sort());
  });

  it("describes an item without any absolute path", async () => {
    await scan();
    const res = await media(folders.get("Trips")!, "recursive=false&order=natural");
    const text = await res.text();
    expect((JSON.parse(text) as MediaPageResponse).items).toEqual([
      {
        id: expect.stringMatching(/^m_/),
        folderId: folders.get("Trips"),
        name: "001.MOV",
        relativeFolder: "Trips",
        kind: "video",
        durationMs: null,
        availability: "local",
        thumbnailState: "pending",
      },
    ]);
    expect(text).not.toContain(basic.root);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("pages by cursor, position and anchor", async () => {
    await scan();
    const q = "recursive=true&order=natural&limit=2";
    const first = await list("", q);
    const second = await list("", `${q}&cursor=${first.nextCursor}`);
    expect(second.firstPosition).toBe(3);
    expect(await list("", `${q}&position=3`)).toEqual(second);
    const anchored = await list("", `${q}&anchorId=${second.items[1]!.id}`);
    expect(anchored).toEqual({ ...second, anchorPosition: 4 });
    const back = await list("", `${q}&cursor=${second.previousCursor}`);
    expect(back.items).toEqual(first.items);
  });

  it("rejects bad parameters with 400", async () => {
    await scan();
    const root = folders.get("")!;
    const ok = "recursive=true&order=natural";
    for (const query of [
      "",
      "recursive=true",
      "order=natural",
      "recursive=1&order=natural",
      "recursive=true&order=random",
      `${ok}&limit=0`,
      `${ok}&limit=251`,
      `${ok}&limit=abc`,
      `${ok}&limit=10&position=5`,
      `${ok}&position=0`,
      `${ok}&position=1&anchorId=m_0000000000000000`,
      `${ok}&cursor=garbage`,
      `${ok}&anchorId=nope`,
      `${ok}&extra=1`,
      `${ok}&limit=10&limit=20`,
    ])
      expect(await failure(await media(root, query)), query).toEqual([400, "invalid_request"]);
    expect(await failure(await media("nope", ok))).toEqual([400, "invalid_request"]);
  });

  it("returns 401, 404 and 409 where they belong", async () => {
    const early = cat.db.prepare("SELECT id FROM folders").get() as { id: string };
    const ok = "recursive=true&order=natural";
    expect(await failure(await media(early.id, ok))).toEqual([409, "order_not_ready"]);
    await scan();
    const root = folders.get("")!;
    expect(await failure(await media(root, ok, null))).toEqual([401, "unauthorized"]);
    expect(await failure(await media("f_0000000000000000", ok))).toEqual([404, "not_found"]);
    const { nextCursor } = await list("", `${ok}&limit=1`);
    expect(
      await failure(
        await media(root, `recursive=false&order=natural&limit=1&cursor=${nextCursor}`),
      ),
    ).toEqual([409, "stale_cursor"]);
    // After a root switch, ids of the old root are gone.
    cat.db.prepare("UPDATE sessions SET activeRootId = NULL").run();
    expect(await failure(await media(root, ok))).toEqual([404, "not_found"]);
  });
});

describe("GET /api/media/{id}/thumbnail", () => {
  const ffmpeg = findFfmpeg();
  const ffprobe = findFfprobe();
  const run = async () => {
    for (const lane of ["image", "video"] as const)
      for (let job = claimJob(cat.db, lane); job; job = claimJob(cat.db, lane))
        await runThumbnail(
          {
            db: cat.db,
            cache: serverThumbs(),
            isOnlineOnly: noOnlineOnly,
            videoTools: ffmpeg && ffprobe ? { ffmpeg, ffprobe } : null,
          },
          job,
        );
  };
  const idOf = async (folder: string) =>
    (await list(folder, "recursive=false&order=natural")).items[0]!.id;
  const priorityOf = (id: string) =>
    (cat.db.prepare("SELECT priority FROM jobs WHERE mediaId = ?").get(id) as { priority: number })
      .priority;

  it("answers 202 and raises the priority, then 200 with the picture", async () => {
    await scan();
    const id = await idOf("");
    expect(priorityOf(id)).toBe(3);
    const queued = await thumbnail(id);
    expect([queued.status, queued.headers.get("retry-after")]).toEqual([202, "1"]);
    expect(priorityOf(id)).toBe(2);
    await thumbnail(id, "?priority=active");
    expect(priorityOf(id)).toBe(0);
    await thumbnail(id, "?priority=neighbour");
    expect(priorityOf(id)).toBe(0);

    await run();
    const ready = await thumbnail(id);
    expect([ready.status, ready.headers.get("content-type")]).toEqual([200, "image/webp"]);
    expect(ready.headers.get("cache-control")).toBe("private, no-store");
    expect(ready.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ready.headers.get("x-duration-ms")).toBeNull();
    expect(Buffer.from(await ready.arrayBuffer()).toString("latin1", 8, 12)).toBe("WEBP");

    const session = (await (await sessionRoute(request("/api/session"))).json()) as SessionResponse;
    expect(session.thumbnailCacheBytes).toBe(serverThumbs().sizeBytes());
    expect(session.thumbnailCacheBytes).toBeGreaterThan(0);
  });

  it.skipIf(!ffmpeg || !ffprobe)("sends the duration along with a video's picture", async () => {
    await scan();
    const id = await idOf("Trips");
    await run();
    expect(Number((await thumbnail(id)).headers.get("x-duration-ms"))).toBeGreaterThan(1500);
    const [item] = (await list("Trips", "recursive=false&order=natural")).items;
    expect(item).toMatchObject({ thumbnailState: "ready", durationMs: expect.any(Number) });
  });

  it("answers 422 and 404 for items without a preview", async () => {
    await scan();
    const id = await idOf("");
    const set = (state: string, error: string | null) => {
      cat.db.prepare("UPDATE media SET thumbnailState = ? WHERE id = ?").run(state, id);
      cat.db.prepare("UPDATE jobs SET lastErrorCode = ? WHERE mediaId = ?").run(error, id);
    };
    set("failed", "thumbnail_failed");
    expect(await failure(await thumbnail(id))).toEqual([422, "thumbnail_failed"]);
    set("failed", "file_unavailable");
    expect(await failure(await thumbnail(id))).toEqual([404, "file_unavailable"]);
    set("unavailable", null);
    expect(await failure(await thumbnail(id))).toEqual([422, "video_tools_unavailable"]);
    expect(await failure(await thumbnail("m_0000000000000000"))).toEqual([404, "not_found"]);
    expect(await failure(await thumbnail("nope"))).toEqual([400, "invalid_request"]);
    expect(await failure(await thumbnail(id, "?priority=urgent"))).toEqual([
      400,
      "invalid_request",
    ]);
    cat.db.prepare("UPDATE sessions SET activeRootId = NULL").run();
    expect(await failure(await thumbnail(id))).toEqual([404, "not_found"]);
  });

  it("sees a real Windows offline attribute (U9)", async () => {
    // attrib +O sets FILE_ATTRIBUTE_OFFLINE, one of the two bits of spec 6.7.
    const { execFileSync } = await import("node:child_process");
    const other = await makeBasicFixture();
    try {
      const cover = `${other.root}\\cover.jpg`;
      const attrib = `${process.env.SystemRoot}\\System32\\attrib.exe`;
      execFileSync(attrib, ["+O", cover]);
      const { isOnlineOnlyAsync } = await import("@/shared/fileAttributes");
      const s = sessionWithRoot(cat.db, other.root);
      cookie = s.session.id;
      rootId = s.rootId;
      await scanAndRank(cat.db, rootId, { isOnlineOnly: isOnlineOnlyAsync });
      const item = cat.db
        .prepare("SELECT id, availability FROM media WHERE rootId = ? AND name = 'cover.jpg'")
        .get(rootId) as { id: string; availability: string };
      expect(item.availability).toBe("online_only");
      expect(await failure(await thumbnail(item.id))).toEqual([422, "online_only"]);
      execFileSync(attrib, ["-O", cover]);
      expect((await thumbnail(item.id)).status).toBe(202);
    } finally {
      await rm(other.root, { recursive: true, force: true });
    }
  });
});
