// U16: dates from files, the date job, date order and the month list (spec 6.8, 7.4, 8.5).
import { mkdir, mkdtemp, open, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mediaPage, timeline } from "@/server/catalogue/media";
import { refreshRoot } from "@/server/catalogue/roots";
import { exifDate, takenDate, wallClock } from "@/server/files/takenDate";
import { findSession } from "@/server/session";
import { ThumbCache } from "@/server/thumbs/cache";
import { claimJob, recoverInterrupted } from "@/worker/jobs";
import { runDates, type DatesDeps } from "@/worker/dates";
import { ffmpeg } from "../fixtures/tools";
import {
  noOnlineOnly,
  scanAndRank,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-dates-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });
});

type ImageType = "jpeg" | "png" | "webp";

/** `tags` as in EXIF: DateTimeOriginal and DateTimeDigitized, and DateTime for the last change. */
async function photo(
  name: string,
  tags: { taken?: string; digitised?: string; changed?: string } = {},
  type: ImageType = "jpeg",
): Promise<string> {
  const file = path.join(dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  const image = sharp({ create: { width: 40, height: 30, channels: 3, background: "#287" } });
  const details = {
    ...(tags.taken ? { DateTimeOriginal: tags.taken } : {}),
    ...(tags.digitised ? { DateTimeDigitized: tags.digitised } : {}),
  };
  if (Object.keys(tags).length)
    image.withExif({
      IFD0: { Make: "Test", ...(tags.changed ? { DateTime: tags.changed } : {}) },
      ...(Object.keys(details).length ? { IFD2: details } : {}),
    });
  await image.toFormat(type).toFile(file);
  return file;
}

async function dateOf(file: string, mime: string): Promise<string | null> {
  const handle = await open(file);
  try {
    const ms = await takenDate(handle, mime, (await handle.stat()).size);
    return ms === null ? null : new Date(ms).toISOString().slice(0, 19);
  } finally {
    await handle.close();
  }
}

describe("the date inside a file", () => {
  it.each(["jpeg", "png", "webp"] as const)("is read from a %s", async (type) => {
    const file = await photo(`a.${type}`, { taken: "2002:04:17 20:15:03" }, type);
    expect(await dateOf(file, `image/${type}`)).toBe("2002-04-17T20:15:03");
  });

  it("prefers when it was taken over when it was digitised or changed", async () => {
    const all = { taken: "1999:01:02 03:04:05", digitised: "2005:01:01 00:00:00" };
    const changed = "2010:01:01 00:00:00";
    const jpeg = async (name: string, tags: object) =>
      dateOf(await photo(name, tags), "image/jpeg");
    expect(await jpeg("a.jpg", { ...all, changed })).toBe("1999-01-02T03:04:05");
    expect(await jpeg("b.jpg", { digitised: all.digitised, changed })).toBe("2005-01-01T00:00:00");
    expect(await jpeg("c.jpg", { changed })).toBe("2010-01-01T00:00:00");
    expect(await jpeg("d.jpg", { taken: "0000:00:00 00:00:00", changed })).toBe(
      "2010-01-01T00:00:00",
    );
  });

  it.each([
    ["no date", {}],
    ["zeros", { taken: "0000:00:00 00:00:00" }],
    ["a month that does not exist", { taken: "2002:13:45 00:00:00" }],
    ["a day that does not exist", { taken: "2002:02:30 00:00:00" }],
    ["the future", { taken: "2099:01:01 00:00:00" }],
    ["words", { taken: "yesterday evening...." }],
  ])("is unknown with %s", async (_what, tags) => {
    expect(await dateOf(await photo("x.jpg", tags), "image/jpeg")).toBeNull();
  });

  it("reads both byte orders, and survives damaged data", () => {
    const tiff = (little: boolean) => {
      const b = Buffer.alloc(60);
      const u16 = (v: number, at: number) =>
        little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at);
      const u32 = (v: number, at: number) =>
        little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at);
      b.write(little ? "II" : "MM", 0);
      u16(42, 2);
      u32(8, 4);
      u16(1, 8);
      u16(0x0132, 10);
      u16(2, 12);
      u32(20, 14);
      u32(30, 18);
      b.write("2003:05:06 07:08:09\0", 30);
      return b;
    };
    const expected = Date.UTC(2003, 4, 6, 7, 8, 9);
    expect(exifDate(tiff(true))).toBe(expected);
    expect(exifDate(tiff(false))).toBe(expected);
    for (let length = 0; length < 60; length++)
      for (const byte of [0, 0xff]) {
        const damaged = Buffer.concat([tiff(true).subarray(0, length), Buffer.alloc(40, byte)]);
        expect(() => exifDate(damaged)).not.toThrow();
        expect(() => exifDate(damaged.subarray(0, length))).not.toThrow();
      }
  });

  it("is read from the header of MP4 and MOV videos, as local time", async () => {
    const clip = ["-f", "lavfi", "-i", "color=s=64x64:d=0.2"];
    const when = ["-metadata", "creation_time=2015-07-04T10:00:00Z"];
    const local = new Date(wallClock(Date.UTC(2015, 6, 4, 10))).toISOString().slice(0, 19);
    for (const [name, mime] of [
      ["a.mp4", "video/mp4"],
      ["a.mov", "video/quicktime"],
    ] as const) {
      const file = path.join(dir, name);
      await ffmpeg([...clip, ...when, file]);
      expect(await dateOf(file, mime)).toBe(local);
    }
    const without = path.join(dir, "b.mp4");
    await ffmpeg([...clip, without]);
    expect(await dateOf(without, "video/mp4")).toBeNull();
  });
});

describe("sorting by date", () => {
  let cat: TempCatalogue;
  let cache: ThumbCache;
  beforeEach(async () => {
    cat = await tempCatalogue();
    cache = new ThumbCache(cat.dataDir);
  });
  afterEach(async () => {
    cache.close();
    await cat.cleanup();
  });

  /** Three photos with dates inside, one with only a file date, and two taken at once. */
  async function archive() {
    await photo("new.jpg", { taken: "2020:06:01 12:00:00" });
    await photo("Old/old.jpg", { taken: "2002:04:17 20:15:00" });
    await photo("Old/Deep/middle.jpg", { taken: "2002:05:01 00:00:00" });
    await photo("Old/burst 2.jpg", { taken: "2010:01:01 00:00:00" });
    await photo("Old/burst 10.jpg", { taken: "2010:01:01 00:00:00" });
    const plain = await photo("plain.jpg");
    await utimes(plain, new Date(2015, 6, 15, 12), new Date(2015, 6, 15, 12));
    const s = sessionWithRoot(cat.db, dir);
    await scanAndRank(cat.db, s.rootId);
    return s;
  }
  const deps = (isOnlineOnly: DatesDeps["isOnlineOnly"] = noOnlineOnly) => ({
    db: cat.db,
    cache,
    isOnlineOnly,
  });
  const folderId = (relativePath: string) =>
    (
      cat.db
        .prepare("SELECT id FROM folders WHERE relativePath = ? ORDER BY generation DESC")
        .get(relativePath) as { id: string }
    ).id;
  const state = () =>
    cat.db.prepare("SELECT datesState, datedCount, failureCode FROM roots").get() as {
      datesState: string;
      datedCount: number;
      failureCode: string | null;
    };
  const names = (sessionId: string, folder = "", recursive = true, more: object = {}) => {
    const res = mediaPage(cat.db, {
      sessionId,
      folderId: folderId(folder),
      recursive,
      order: "date",
      limit: 100,
      ...more,
    });
    if (!res.ok) throw new Error(res.code);
    return res.page;
  };
  const NEWEST_FIRST = [
    "new.jpg",
    "plain.jpg",
    "burst 2.jpg",
    "burst 10.jpg",
    "middle.jpg",
    "old.jpg",
  ];

  it("puts the newest first, in the whole archive and in one folder", async () => {
    const { session, rootId } = await archive();
    expect(() => names(session.id)).toThrow("order_not_ready");
    expect(state()).toMatchObject({ datesState: "pending", datedCount: 0 });
    expect(claimJob(cat.db, "dates")).toMatchObject({ type: "dates", rootId });
    expect(await runDates(deps(), rootId, 1)).toBe("complete");
    expect(state()).toMatchObject({ datesState: "ready", datedCount: 6 });

    const all = names(session.id);
    expect(all.items.map((i) => i.name)).toEqual(NEWEST_FIRST);
    expect(all).toMatchObject({ totalFound: 6, order: "date", nextCursor: null });
    expect(names(session.id, "Old").items.map((i) => i.name)).toEqual(NEWEST_FIRST.slice(2));
    expect(names(session.id, "Old", false)).toMatchObject({ totalFound: 3, totalInSubtree: 4 });
    expect(names(session.id, "Old", false).items.map((i) => i.name)).toEqual([
      "burst 2.jpg",
      "burst 10.jpg",
      "old.jpg",
    ]);
  });

  it("pages forwards, backwards, by position and around an item", async () => {
    const { session, rootId } = await archive();
    await runDates(deps(), rootId, 1);
    const first = names(session.id, "", true, { limit: 4 });
    const second = names(session.id, "", true, { limit: 4, cursor: first.nextCursor! });
    expect([...first.items, ...second.items].map((i) => i.name)).toEqual(NEWEST_FIRST);
    expect(second).toMatchObject({ firstPosition: 5, nextCursor: null });
    const back = names(session.id, "", true, { limit: 4, cursor: second.previousCursor! });
    expect(back.items).toEqual(first.items);
    expect(names(session.id, "", true, { limit: 4, position: 5 }).items).toEqual(second.items);
    const around = names(session.id, "", true, { limit: 4, anchorId: second.items[1]!.id });
    expect(around).toMatchObject({ anchorPosition: 6, firstPosition: 5 });
  });

  it("lists the months of a selection", async () => {
    const { session, rootId } = await archive();
    const months = (folder: string, recursive: boolean) => {
      const res = timeline(cat.db, {
        sessionId: session.id,
        folderId: folderId(folder),
        recursive,
      });
      return res.ok ? res.timeline.months.map((m) => `${m.month}@${m.firstPosition}`) : res.code;
    };
    expect(months("", true)).toBe("order_not_ready");
    await runDates(deps(), rootId, 1);
    expect(months("", true)).toEqual([
      "2020-06@1",
      "2015-07@2",
      "2010-01@3",
      "2002-05@5",
      "2002-04@6",
    ]);
    expect(months("Old", false)).toEqual(["2010-01@1", "2002-04@3"]);
    expect(months("Old/Deep", true)).toEqual(["2002-05@1"]);
    expect(timeline(cat.db, { sessionId: "s_x", folderId: folderId(""), recursive: true })).toEqual(
      { ok: false, code: "not_found" },
    );
  });

  it("remembers dates, so a second visit opens no file", async () => {
    const { session, rootId } = await archive();
    await runDates(deps(), rootId, 1);
    refreshRoot(cat.db, findSession(cat.db, session.id)!, rootId);
    expect(state()).toMatchObject({ datesState: "pending", datedCount: 0 });
    await scanAndRank(cat.db, rootId, { generation: 2 });
    const opened: string[] = [];
    const watch = async (file: string) => {
      opened.push(file);
      return false;
    };
    expect(await runDates(deps(watch), rootId, 2)).toBe("complete");
    expect(opened).toEqual([]);
    expect(names(session.id).items.map((i) => i.name)).toEqual(NEWEST_FIRST);
    await cache.clear();
    expect(cache.takenMs("anything")).toBeUndefined();
  });

  it("uses the file date of an online-only file and never opens it", async () => {
    await photo("cloud.jpg", { taken: "1999:01:01 00:00:00" });
    const s = sessionWithRoot(cat.db, dir);
    await scanAndRank(cat.db, s.rootId, { isOnlineOnly: async () => true });
    const refuse = async () => {
      throw new Error("looked at");
    };
    await runDates(deps(refuse), s.rootId, 1);
    const { mtimeMs } = await stat(path.join(dir, "cloud.jpg"));
    const row = cat.db.prepare("SELECT takenMs FROM media").get() as { takenMs: number };
    expect(Math.abs(row.takenMs - wallClock(mtimeMs))).toBeLessThan(2);
    // Not remembered: once the file is here, its own date counts.
    cat.db.prepare("UPDATE media SET availability = 'local', takenMs = NULL").run();
    await runDates(deps(), s.rootId, 1);
    expect(cat.db.prepare("SELECT takenMs FROM media").get()).toEqual({
      takenMs: Date.UTC(1999, 0, 1),
    });
  });

  it("waits while something is open in the viewer, and stops for another folder", async () => {
    const { session, rootId } = await archive();
    const lease = (until: number) =>
      cat.db.prepare("UPDATE sessions SET viewerLeaseUntilMs = ?").run(until);
    lease(Date.now() + 60_000);
    // It is not even started, and takes no place in the queue of the scans.
    expect(claimJob(cat.db, "dates")).toBeNull();
    while (claimJob(cat.db)) expect(claimJob(cat.db)?.type).not.toBe("dates");
    const job = runDates(deps(), rootId, 1);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(state().datedCount).toBe(0);
    lease(0);
    expect(await job).toBe("complete");

    lease(Date.now() + 60_000);
    refreshRoot(cat.db, findSession(cat.db, session.id)!, rootId);
    expect(await runDates(deps(), rootId, 1)).toBe("cancelled");
  });

  it("does not give every file a wrong date when the drive is gone", async () => {
    const { rootId } = await archive();
    const away = `${dir}-away`;
    await rename(dir, away);
    try {
      await expect(runDates(deps(), rootId, 1)).rejects.toThrow("Root lost");
      expect(state()).toEqual({
        datesState: "pending",
        datedCount: 0,
        failureCode: "root_unavailable",
      });
    } finally {
      await rename(away, dir);
    }
    expect(await runDates(deps(), rootId, 1)).toBe("complete");
    expect(state()).toMatchObject({ datesState: "ready", datedCount: 6 });
  });

  it("carries on after a crash, but not for ever", async () => {
    const { rootId } = await archive();
    expect(claimJob(cat.db, "dates")!.type).toBe("dates");
    recoverInterrupted(cat.db);
    expect(claimJob(cat.db, "dates")).toMatchObject({ type: "dates", rootId, attempts: 2 });
    recoverInterrupted(cat.db);
    expect(claimJob(cat.db, "dates")).toBeNull();
    expect(state().datesState).toBe("failed");
  });

  it("falls back to the file date for files without a readable one", async () => {
    await writeFile(path.join(dir, "broken.jpg"), "not a picture");
    const s = sessionWithRoot(cat.db, dir);
    await scanAndRank(cat.db, s.rootId);
    expect(await runDates(deps(), s.rootId, 1)).toBe("complete");
    expect(names(s.session.id).items).toHaveLength(1);
  });
});
