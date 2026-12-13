// U6 and U9 (scanner part): scanning the edge-case fixture (spec 6.1, 6.2, 6.7).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pathKey } from "@/shared/naturalKey";
import { runScan } from "@/worker/scanner";
import { makeEdgeFixture, removeEdgeFixture, type EdgeManifest } from "../fixtures/make-edge";
import {
  noOnlineOnly,
  sessionWithRoot,
  tempCatalogue,
  type TempCatalogue,
} from "../support/catalogue";

let base: string;
let manifest: EdgeManifest;

beforeAll(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "lmv-scan-"));
  manifest = await makeEdgeFixture(base);
});

afterAll(async () => {
  await removeEdgeFixture(base);
  await rm(base, { recursive: true, force: true });
});

type MediaRow = {
  relativePath: string;
  name: string;
  seq: number;
  availability: string;
  nameKey: string;
};

function mediaPaths(cat: TempCatalogue, rootId: string): MediaRow[] {
  return cat.db
    .prepare(
      `SELECT CASE f.relativePath WHEN '' THEN m.name ELSE f.relativePath || '/' || m.name END AS relativePath,
         m.name, m.seq, m.availability, m.nameKey
       FROM media m JOIN folders f ON f.id = m.folderId WHERE m.rootId = ? ORDER BY m.seq`,
    )
    .all(rootId) as MediaRow[];
}

describe("scanner on the edge fixture (U6)", () => {
  it("lists media, skips links and locked folders, keeps empty folders", async () => {
    const cat = await tempCatalogue();
    try {
      const { rootId } = sessionWithRoot(cat.db, manifest.root);
      const outcome = await runScan(
        { db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir },
        rootId,
        1,
      );
      expect(outcome).toBe("walked");

      const rows = mediaPaths(cat, rootId);
      expect(rows.map((r) => r.relativePath).sort()).toEqual([...manifest.media].sort());
      // seq is a gap-free discovery sequence
      expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1));

      const skipped = cat.db
        .prepare(
          "SELECT relativePath AS path, entryKind, reason FROM skipped WHERE rootId = ? ORDER BY relativePath",
        )
        .all(rootId);
      expect(skipped).toEqual([...manifest.skipped].sort((a, b) => a.path.localeCompare(b.path)));

      const folders = cat.db
        .prepare(
          "SELECT relativePath, scanState, skipReason, hasChildren, directCount, pathKey FROM folders WHERE rootId = ?",
        )
        .all(rootId) as {
        relativePath: string;
        scanState: string;
        skipReason: string | null;
        hasChildren: number;
        directCount: number;
        pathKey: string;
      }[];
      const byPath = new Map(folders.map((f) => [f.relativePath, f]));
      for (const empty of manifest.emptyFolders)
        expect(byPath.get(empty)?.scanState).toBe("scanned");
      expect(byPath.get("empty-parent")?.hasChildren).toBe(1);
      expect(byPath.get("empty")?.hasChildren).toBe(0);
      expect(byPath.get("denied")).toMatchObject({
        scanState: "skipped",
        skipReason: "access_denied",
      });
      expect(byPath.get("boundary")?.directCount).toBe(250);
      expect(byPath.has("junction-out")).toBe(false); // links are never followed
      expect(byPath.has("ignored")).toBe(true);
      for (const f of folders) expect(f.pathKey).toBe(pathKey(f.relativePath));
      expect(folders.every((f) => f.scanState !== "pending")).toBe(true);

      const root = cat.db.prepare("SELECT * FROM roots WHERE id = ?").get(rootId) as Record<
        string,
        unknown
      >;
      expect(root).toMatchObject({
        status: "scanning", // the rank job completes it (spec 6.4)
        ranksReady: 0,
        discoveredCount: manifest.media.length,
        skippedCount: manifest.skipped.length,
        onlineOnlyCount: 0,
      });

      // One speculative thumbnail job per item, in discovery order, in the lane of its kind.
      const jobs = cat.db
        .prepare(
          `SELECT j.priority, j.lane = m.kind AS laneOk, m.seq FROM jobs j
           JOIN media m ON m.id = j.mediaId WHERE j.type = 'thumbnail' ORDER BY j.id`,
        )
        .all() as { priority: number; laneOk: number; seq: number }[];
      expect(jobs.map((j) => j.seq)).toEqual(rows.map((r) => r.seq));
      expect(jobs.every((j) => j.priority === 3 && j.laneOk === 1)).toBe(true);
      expect(cat.db.prepare("SELECT count(*) AS n FROM jobs WHERE type = 'rank'").get()).toEqual({
        n: 1,
      });
    } finally {
      await cat.cleanup();
    }
  });

  it("marks online-only files without reading them (U9, scanner part)", async () => {
    const cat = await tempCatalogue();
    try {
      const { rootId } = sessionWithRoot(cat.db, manifest.root);
      const checked: string[] = [];
      const isOnlineOnly = async (p: string) => {
        checked.push(p);
        return p.includes(`${path.sep}natural${path.sep}`);
      };
      await runScan({ db: cat.db, isOnlineOnly, appDataDir: cat.dataDir }, rootId, 1);
      const rows = mediaPaths(cat, rootId);
      const online = rows
        .filter((r) => r.availability === "online_only")
        .map((r) => r.relativePath);
      expect(online.sort()).toEqual(manifest.media.filter((m) => m.startsWith("natural/")).sort());
      expect(checked.length).toBe(manifest.media.length);
      const root = cat.db.prepare("SELECT onlineOnlyCount FROM roots WHERE id = ?").get(rootId) as {
        onlineOnlyCount: number;
      };
      expect(root.onlineOnlyCount).toBe(online.length);
      const jobs = cat.db
        .prepare(
          `SELECT count(*) AS n, sum(m.availability = 'online_only') AS online
           FROM jobs j JOIN media m ON m.id = j.mediaId WHERE j.type = 'thumbnail'`,
        )
        .get() as { n: number; online: number };
      expect(jobs).toEqual({ n: rows.length - online.length, online: 0 });
    } finally {
      await cat.cleanup();
    }
  });

  it("looks inside .ts and .ogg files, but never when they are online only", async () => {
    const cat = await tempCatalogue();
    const root = path.join(cat.dataDir, "mixed");
    try {
      await mkdir(root);
      const camera = Buffer.alloc(188 * 6, 0xff);
      for (let at = 0; at < camera.length; at += 188) camera[at] = 0x47;
      const theora = Buffer.from("OggS\0\x02............\x80theora", "latin1");
      const files: [string, Buffer][] = [
        ["camera.TS", camera],
        ["cloud.ts", camera],
        ["code.ts", Buffer.from("export const a = 1;\n".repeat(100))],
        ["empty.ts", Buffer.alloc(0)],
        ["film.ogg", theora],
        ["song.ogg", Buffer.from("OggS\0\x02............\x01vorbis", "latin1")],
        ["cloud.mts", camera],
      ];
      for (const [name, data] of files) await writeFile(path.join(root, name), data);
      const { rootId } = sessionWithRoot(cat.db, root);
      const isOnlineOnly = async (p: string) => path.basename(p).startsWith("cloud");
      await runScan({ db: cat.db, isOnlineOnly, appDataDir: "C:\\none" }, rootId, 1);
      const names = mediaPaths(cat, rootId).map((r) => r.name);
      expect(names.sort()).toEqual(["camera.TS", "cloud.mts", "film.ogg"]);
    } finally {
      await cat.cleanup();
    }
  });

  it("stops without writing when the root is switched mid-scan", async () => {
    const cat = await tempCatalogue();
    try {
      const { session, rootId } = sessionWithRoot(cat.db, manifest.root);
      let calls = 0;
      const isOnlineOnly = async () => {
        if (++calls === 20)
          cat.db.prepare("UPDATE sessions SET activeRootId = NULL WHERE id = ?").run(session.id);
        return false;
      };
      const outcome = await runScan(
        { db: cat.db, isOnlineOnly, appDataDir: cat.dataDir, batchSize: 5 },
        rootId,
        1,
      );
      expect(outcome).toBe("cancelled");
      const count = (
        cat.db.prepare("SELECT count(*) AS n FROM media WHERE rootId = ?").get(rootId) as {
          n: number;
        }
      ).n;
      expect(count).toBeLessThan(manifest.media.length);
      const root = cat.db.prepare("SELECT status FROM roots WHERE id = ?").get(rootId) as {
        status: string;
      };
      expect(root.status).toBe("scanning"); // not marked complete
    } finally {
      await cat.cleanup();
    }
  });

  it("skips the app data folder when it lies inside the root", async () => {
    const cat = await tempCatalogue();
    try {
      const { rootId } = sessionWithRoot(cat.db, manifest.root);
      const appData = path.join(manifest.root, "single");
      await runScan({ db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: appData }, rootId, 1);
      const rows = mediaPaths(cat, rootId).map((r) => r.relativePath);
      expect(rows).not.toContain("single/only.jpg");
      const folder = cat.db
        .prepare("SELECT 1 FROM folders WHERE rootId = ? AND relativePath = 'single'")
        .get(rootId);
      expect(folder).toBeUndefined();
    } finally {
      await cat.cleanup();
    }
  });

  it("fails with root_unavailable when the root cannot be read", async () => {
    const cat = await tempCatalogue();
    try {
      const { rootId } = sessionWithRoot(cat.db, path.join(base, "does-not-exist"));
      const outcome = await runScan(
        { db: cat.db, isOnlineOnly: noOnlineOnly, appDataDir: cat.dataDir },
        rootId,
        1,
      );
      expect(outcome).toBe("failed");
      const root = cat.db.prepare("SELECT status, failureCode FROM roots WHERE id = ?").get(rootId);
      expect(root).toEqual({ status: "failed", failureCode: "root_unavailable" });
    } finally {
      await cat.cleanup();
    }
  });
});
