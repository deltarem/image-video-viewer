// GET and HEAD /api/media/{id}/content (plan T3.2) and PUT /api/session/viewer (T3.4), through the
// real route handlers.
import { execFileSync } from "node:child_process";
import {
  appendFile,
  copyFile,
  link,
  mkdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, HEAD } from "@/app/api/media/[mediaId]/content/route";
import { PUT } from "@/app/api/session/viewer/route";
import { VIEWER_LEASE_MS } from "@/server/session";
import { isOnlineOnlyAsync } from "@/shared/fileAttributes";
import { ThumbCache } from "@/server/thumbs/cache";
import { claimJob, type JobRow } from "@/worker/jobs";
import { runThumbnail } from "@/worker/thumbnails";
import { makeBasicFixture, type BasicFixture } from "../fixtures/make-basic";
import {
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

let basic: BasicFixture;
let cat: TempCatalogue;
let cookie: string;
let csrf: string;
let rootId: string;

beforeEach(async () => {
  basic = await makeBasicFixture();
  cat = await tempCatalogue();
  const s = sessionWithRoot(cat.db, basic.root);
  cookie = s.session.id;
  csrf = s.session.csrfToken;
  rootId = s.rootId;
});
afterEach(async () => {
  await cat.cleanup();
  await basic.remove();
});

const idOf = (relativePath: string) =>
  (
    cat.db
      .prepare(
        `SELECT m.id FROM media m JOIN folders f ON f.id = m.folderId
         WHERE m.name = ? AND f.relativePath = ?`,
      )
      .get(
        path.posix.basename(relativePath),
        path.posix.dirname(relativePath).replace(/^\.$/, ""),
      ) as { id: string }
  ).id;

function get(id: string, range?: string, options: { signal?: AbortSignal; method?: string } = {}) {
  const request = new Request(`http://127.0.0.1:3210/api/media/${id}/content`, {
    ...options,
    headers: { cookie: `lmv_session=${cookie}`, ...(range ? { range } : {}) },
  });
  const ctx = { params: Promise.resolve({ mediaId: id }) };
  return options.method === "HEAD" ? HEAD(request, ctx) : GET(request, ctx);
}
const failure = async (res: Response) => [
  res.status,
  ((await res.json()) as { error: { code: string } }).error.code,
];
const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());

/** Windows refuses to rename a folder while a file below it is open, whoever opened it. */
async function nothingOpen(): Promise<boolean> {
  const moved = `${basic.root}-moved`;
  try {
    await rename(basic.root, moved);
  } catch {
    return false;
  }
  await rename(moved, basic.root);
  return true;
}

describe("GET and HEAD /api/media/{id}/content", () => {
  it("sends the original bytes, whole or in part", async () => {
    await scanAndRank(cat.db, rootId);
    const id = idOf("Trips/001.MOV");
    const file = await readFile(path.join(basic.root, "Trips", "001.MOV"));
    const size = file.length;

    const full = await get(id);
    expect(full.status).toBe(200);
    expect(Object.fromEntries(full.headers)).toMatchObject({
      "accept-ranges": "bytes",
      "content-type": "video/quicktime",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    expect((await bytes(full)).equals(file)).toBe(true);

    for (const [range, start, end] of [
      ["bytes=0-99", 0, 99],
      ["bytes=500-", 500, size - 1],
      ["bytes=-300", size - 300, size - 1],
    ] as const) {
      const part = await get(id, range);
      expect(part.status, range).toBe(206);
      expect(part.headers.get("content-range")).toBe(`bytes ${start}-${end}/${size}`);
      expect((await bytes(part)).equals(file.subarray(start, end + 1)), range).toBe(true);
    }
    for (const range of ["bytes=0-1,5-6", "pages=1-2"]) {
      const whole = await get(id, range);
      expect([whole.status, (await bytes(whole)).length], range).toEqual([200, size]);
    }
    const beyond = await get(id, `bytes=${size}-`);
    expect([beyond.status, beyond.headers.get("content-range")]).toEqual([416, `bytes */${size}`]);
    expect(beyond.body).toBeNull();

    const head = await get(id, "bytes=0-99", { method: "HEAD" });
    expect([head.status, head.headers.get("content-range")]).toEqual([206, `bytes 0-99/${size}`]);
    expect(head.body).toBeNull();
    expect(await nothingOpen()).toBe(true);
  });

  it("goes by the signature, not the extension", async () => {
    await writeFile(path.join(basic.root, "text.mp4"), "this is plain text, not a video\n");
    await writeFile(path.join(basic.root, "empty.jpg"), "");
    await writeFile(
      path.join(basic.root, "movie.jpg"),
      await readFile(path.join(basic.root, "Trips", "001.MOV")),
    );
    await scanAndRank(cat.db, rootId);
    expect(await failure(await get(idOf("text.mp4")))).toEqual([415, "unsupported_media"]);
    expect(await failure(await get(idOf("empty.jpg")))).toEqual([415, "unsupported_media"]);
    const disguised = await get(idOf("movie.jpg"), undefined, { method: "HEAD" });
    expect(disguised.headers.get("content-type")).toBe("video/quicktime");
    expect(await nothingOpen()).toBe(true);
  });

  it("refuses files that moved, changed or turned into a link, and other people's ids", async () => {
    await scanAndRank(cat.db, rootId);
    const unavailable = [404, "file_unavailable"];
    await appendFile(path.join(basic.root, "cover.jpg"), "more");
    expect(await failure(await get(idOf("cover.jpg")))).toEqual(unavailable);

    await rm(path.join(basic.root, "Family", "001.jpg"));
    expect(await failure(await get(idOf("Family/001.jpg")))).toEqual(unavailable);

    const elsewhere = `${basic.root}-elsewhere`;
    await rename(path.join(basic.root, "Trips"), elsewhere);
    try {
      await symlink(elsewhere, path.join(basic.root, "Trips"), "junction");
      const through = await get(idOf("Trips/001.MOV"));
      const text = await through.clone().text();
      expect(await failure(through)).toEqual(unavailable);
      expect(text).not.toContain(path.basename(basic.root));
    } finally {
      await rm(path.join(basic.root, "Trips"), { force: true });
      await rm(elsewhere, { recursive: true, force: true });
    }

    expect(await failure(await get("m_0000000000000000"))).toEqual([404, "not_found"]);
    expect(await failure(await get("..%2f..%2fsecret"))).toEqual([400, "invalid_request"]);
    const id = idOf("cover.jpg");
    cat.db.prepare("UPDATE sessions SET activeRootId = NULL").run();
    expect(await failure(await get(id))).toEqual([404, "not_found"]);
  });

  it("never reaches outside the root, for the original or the preview (T4.5)", async (t) => {
    await scanAndRank(cat.db, rootId);
    const outside = `${basic.root}-outside`;
    const cover = path.join(basic.root, "cover.jpg");
    const family = path.join(basic.root, "Family");
    const beach = path.join(basic.root, "Trips", "Beach");
    await mkdir(outside);
    const secret = path.join(outside, "001.jpg");
    await copyFile(cover, secret); // a real photo, so only the checks can refuse it
    try {
      // A folder and its file replaced by another folder with the same names.
      await rm(family, { recursive: true });
      await symlink(outside, family, "junction");
      // A file replaced by a second name of an outside file, and by a link to it.
      await rm(cover);
      await link(secret, cover);
      const linked = path.join(beach, "001.jpg");
      await rm(linked);
      await symlink(secret, linked, "file").catch(async (err: NodeJS.ErrnoException) => {
        if (err.code !== "EPERM") throw err;
        // Windows only allows file links in developer mode. The other two cases still count.
        t.annotate("file links are not allowed on this PC");
        await link(secret, linked);
      });

      const cache = new ThumbCache(cat.dataDir);
      let job: JobRow | null;
      const outcomes: string[] = [];
      while ((job = claimJob(cat.db, "image")))
        outcomes.push(
          await runThumbnail(
            { db: cat.db, cache, isOnlineOnly: async () => false, videoTools: null },
            job,
          ),
        );
      expect(outcomes).toEqual(["failed", "failed", "failed"]);
      expect(cache.sizeBytes()).toBe(0);
      cache.close();
      for (const name of ["cover.jpg", "Family/001.jpg", "Trips/Beach/001.jpg"])
        expect(await failure(await get(idOf(name))), name).toEqual([404, "file_unavailable"]);

      // The whole root replaced by a junction to itself under another name.
      const moved = `${basic.root}-moved`;
      await rename(basic.root, moved);
      await symlink(moved, basic.root, "junction");
      try {
        expect(await failure(await get(idOf("Trips/001.MOV")))).toEqual([404, "file_unavailable"]);
      } finally {
        await rm(basic.root);
        await rename(moved, basic.root);
      }
      const intact = await get(idOf("Trips/001.MOV"));
      expect(intact.status).toBe(200);
      await intact.arrayBuffer();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses an online-only file, then serves it once it is local (U9)", async () => {
    const cover = path.join(basic.root, "cover.jpg");
    const attrib = path.join(process.env.SystemRoot!, "System32", "attrib.exe");
    execFileSync(attrib, ["+O", cover]);
    await scanAndRank(cat.db, rootId, { isOnlineOnly: isOnlineOnlyAsync });
    const count = () => cat.db.prepare("SELECT onlineOnlyCount AS n FROM roots").get();
    expect(await failure(await get(idOf("cover.jpg")))).toEqual([422, "online_only"]);
    expect(count()).toEqual({ n: 1 });
    execFileSync(attrib, ["-O", cover]);
    const res = await get(idOf("cover.jpg"));
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    expect(count()).toEqual({ n: 0 });
  });

  it("closes the file however a request ends, over 1,000 of them", async () => {
    // Larger than the stream's buffer, so an unread answer keeps its file open.
    await writeFile(
      path.join(basic.root, "long.mp4"),
      Buffer.concat([Buffer.from("000000186674797069736f6d", "hex"), Buffer.alloc(8_000_000)]),
    );
    await scanAndRank(cat.db, rootId);
    const id = idOf("long.mp4");

    // The check itself works: an answer nobody reads holds the file.
    const held = new AbortController();
    const open = await get(id, undefined, { signal: held.signal });
    expect(open.status).toBe(200);
    expect(await nothingOpen()).toBe(false);
    held.abort();
    await expect.poll(nothingOpen).toBe(true);

    for (let batch = 0; batch < 50; batch++)
      await Promise.all(
        Array.from({ length: 20 }, async (_, i) => {
          const abort = new AbortController();
          const start = (batch * 20 + i) * 7_000;
          // One in four each: aborted before, aborted while opening, cancelled by the reader
          // half-way, and read to the end.
          if (i % 4 === 0) abort.abort();
          const pending = get(id, `bytes=${start}-`, { signal: abort.signal });
          if (i % 4 === 1) setImmediate(() => abort.abort());
          const res = await pending;
          if (i % 4 === 2) {
            const reader = res.body!.getReader();
            await reader.read();
            await reader.cancel();
          } else if (i % 4 === 3) await res.arrayBuffer();
        }),
      );
    await expect.poll(nothingOpen).toBe(true);
  }, 60_000);
});

describe("PUT /api/session/viewer", () => {
  const put = (body: unknown, token = csrf) =>
    PUT(
      new Request("http://127.0.0.1:3210/api/session/viewer", {
        method: "PUT",
        headers: {
          cookie: `lmv_session=${cookie}`,
          origin: "http://127.0.0.1:3210",
          "x-csrf-token": token,
        },
        body: JSON.stringify(body),
      }),
    );
  const lease = () =>
    (cat.db.prepare("SELECT viewerLeaseUntilMs AS ms FROM sessions").get() as { ms: number }).ms;

  it("holds back background previews while a viewer is open, and only those", async () => {
    await scanAndRank(cat.db, rootId); // queues three background jobs in the image lane
    expect((await put({ open: true })).status).toBe(204);
    expect(lease() - Date.now()).toBeGreaterThan(VIEWER_LEASE_MS - 2000);
    expect(lease() - Date.now()).toBeLessThanOrEqual(VIEWER_LEASE_MS);

    expect(claimJob(cat.db, "image")).toBeNull();
    const wanted = idOf("Family/001.jpg");
    cat.db.prepare("UPDATE jobs SET priority = 1 WHERE mediaId = ?").run(wanted);
    expect(claimJob(cat.db, "image")?.mediaId).toBe(wanted);
    expect(claimJob(cat.db, "image")).toBeNull();

    // A tab that crashed stops renewing.
    cat.db.prepare("UPDATE sessions SET viewerLeaseUntilMs = ?").run(Date.now() - 1);
    expect(claimJob(cat.db, "image")).not.toBeNull();

    await put({ open: true });
    expect((await put({ open: false })).status).toBe(204);
    expect(lease()).toBe(0);
    expect(claimJob(cat.db, "image")).not.toBeNull();
  });

  it("checks the token and the body", async () => {
    expect(await failure(await put({ open: true }, "wrong"))).toEqual([403, "csrf_failed"]);
    for (const body of [{}, { open: "yes" }, { open: true, more: 1 }])
      expect(await failure(await put(body))).toEqual([400, "invalid_request"]);
  });
});
