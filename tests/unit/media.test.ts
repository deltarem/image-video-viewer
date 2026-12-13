// Ranks, pages and cursors: U5, U7 and U8 (spec 6.4, 7, 8.4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor, isStale, type Cursor } from "@/server/catalogue/cursor";
import { mediaPage, type MediaPageArgs } from "@/server/catalogue/media";
import type { MediaOrder, MediaPageResponse } from "@/shared/api";
import { runRanks } from "@/worker/ranks";
import { tempCatalogue, type TempCatalogue } from "../support/catalogue";
import { syntheticRoot, type SyntheticRoot } from "../support/synthetic";

let cat: TempCatalogue;
beforeEach(async () => {
  cat = await tempCatalogue();
});
afterEach(async () => {
  await cat.cleanup();
});

const fullName = (i: { relativeFolder: string; name: string }) =>
  i.relativeFolder ? `${i.relativeFolder}/${i.name}` : i.name;

/** A shuffled but repeatable discovery order. */
function shuffled<T>(list: T[]): T[] {
  const out = [...list];
  let seed = 7;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const TREE = [
  "cover.jpg",
  ...Array.from({ length: 23 }, (_, i) => `Family/${i + 1}.jpg`),
  ...Array.from({ length: 12 }, (_, i) => `Trips/${i + 1}.mov`),
  ...Array.from({ length: 31 }, (_, i) => `Trips/Beach/${i + 1}.jpg`),
  ...Array.from({ length: 8 }, (_, i) => `Trips/Beach/Day 2/${i + 1}.jpg`),
  "Trips2/a.jpg",
  // Same natural key, different folders.
  ...["a", "c", "e"].map((n) => `img1/${n}.jpg`),
  ...["b", "d", "f"].map((n) => `img01/${n}.jpg`),
  "img1/sub/x.jpg",
  "img01/sub/y.jpg",
  "ties/1.jpg",
  "ties/01.jpg",
  "ties/001.jpg",
];

function page(root: SyntheticRoot, args: Partial<MediaPageArgs> = {}): MediaPageResponse {
  const res = mediaPage(cat.db, {
    sessionId: root.session.id,
    folderId: root.folders.get("")!,
    recursive: true,
    order: "discovery",
    limit: 100,
    ...args,
  });
  if (!res.ok) throw new Error(res.code);
  return res.page;
}
function code(root: SyntheticRoot, args: Partial<MediaPageArgs>): string | null {
  const res = mediaPage(cat.db, {
    sessionId: root.session.id,
    folderId: root.folders.get("")!,
    recursive: true,
    order: "discovery",
    limit: 100,
    ...args,
  });
  return res.ok ? null : res.code;
}

describe("rank builder (U7)", () => {
  it("gives dense ranks, contiguous subtrees and correct counts", async () => {
    const root = syntheticRoot(cat.db, shuffled(TREE), ["Empty", "Empty/Deeper"]);
    expect(await runRanks(cat.db, root.rootId, 1)).toBe("complete");

    const media = cat.db
      .prepare(
        `SELECT m.globalRank, m.localRank, m.folderId, f.relativePath AS folder, m.name
         FROM media m JOIN folders f ON f.id = m.folderId ORDER BY m.globalRank`,
      )
      .all() as {
      globalRank: number;
      localRank: number;
      folderId: string;
      folder: string;
      name: string;
    }[];
    expect(media.map((m) => m.globalRank)).toEqual(TREE.map((_, i) => i + 1));

    const folders = cat.db
      .prepare(
        "SELECT id, relativePath, subtreeStart, subtreeEnd, subtreeCount, directCount FROM folders",
      )
      .all() as {
      id: string;
      relativePath: string;
      subtreeStart: number | null;
      subtreeEnd: number | null;
      subtreeCount: number;
      directCount: number;
    }[];
    for (const f of folders) {
      const direct = media.filter((m) => m.folderId === f.id);
      expect(direct.map((m) => m.localRank)).toEqual(direct.map((_, i) => i + 1));
      expect(f.directCount).toBe(direct.length);

      const inside = media
        .filter(
          (m) =>
            f.relativePath === "" ||
            m.folder === f.relativePath ||
            m.folder.startsWith(`${f.relativePath}/`),
        )
        .map((m) => m.globalRank);
      expect(f.subtreeCount).toBe(inside.length);
      expect([f.subtreeStart, f.subtreeEnd]).toEqual(
        inside.length ? [inside[0], inside.at(-1)] : [null, null],
      );
      // Contiguous: the interval holds the subtree and nothing else.
      if (inside.length) expect(inside.at(-1)! - inside[0]! + 1).toBe(inside.length);
    }

    const names = media.map((m) => (m.folder ? `${m.folder}/${m.name}` : m.name));
    expect(names[0]).toBe("cover.jpg");
    expect(names.filter((n) => n.startsWith("Family/")).slice(0, 3)).toEqual([
      "Family/1.jpg",
      "Family/2.jpg",
      "Family/3.jpg",
    ]);
    // Equal natural keys fall back to the raw name.
    expect(names.filter((n) => n.startsWith("ties/"))).toEqual([
      "ties/001.jpg",
      "ties/01.jpg",
      "ties/1.jpg",
    ]);
    expect(names.indexOf("Trips/12.mov")).toBeLessThan(names.indexOf("Trips/Beach/1.jpg"));
    expect(names.indexOf("Trips/Beach/Day 2/8.jpg")).toBeLessThan(names.indexOf("Trips2/a.jpg"));
    expect(cat.db.prepare("SELECT status, ranksReady FROM roots").get()).toEqual({
      status: "complete",
      ranksReady: 1,
    });
  });

  it("publishes nothing when the root is switched", async () => {
    const root = syntheticRoot(cat.db, TREE);
    const running = runRanks(cat.db, root.rootId, 1);
    cat.db.prepare("UPDATE sessions SET activeRootId = NULL").run();
    expect(await running).toBe("cancelled");
    expect(cat.db.prepare("SELECT status, ranksReady FROM roots").get()).toEqual({
      status: "scanning",
      ranksReady: 0,
    });
  });
});

describe("media pages (U8)", () => {
  const ORDERS: MediaOrder[] = ["discovery", "natural"];

  it("returns every item exactly once in every order, mode, folder and paging style", async () => {
    const discovery = shuffled(TREE);
    const root = syntheticRoot(cat.db, discovery, ["Empty"]);
    await runRanks(cat.db, root.rootId, 1);
    const natural = (
      cat.db
        .prepare(
          `SELECT f.relativePath AS relativeFolder, m.name FROM media m
           JOIN folders f ON f.id = m.folderId ORDER BY m.globalRank`,
        )
        .all() as { relativeFolder: string; name: string }[]
    ).map(fullName);

    for (const order of ORDERS) {
      for (const recursive of [true, false]) {
        for (const [rel, folderId] of root.folders) {
          const expected = (order === "natural" ? natural : discovery).filter((f) => {
            const dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
            return dir === rel || (recursive && (rel === "" || dir.startsWith(`${rel}/`)));
          });
          const label = `${order} ${recursive ? "recursive" : "direct"} "${rel}"`;
          const args = { folderId, recursive, order, limit: 10 };

          // Forwards by cursor.
          const seen: string[] = [];
          const pages: MediaPageResponse[] = [page(root, args)];
          while (pages.at(-1)!.nextCursor)
            pages.push(page(root, { ...args, cursor: pages.at(-1)!.nextCursor! }));
          for (const p of pages) {
            expect(p.firstPosition, label).toBe(seen.length + 1);
            expect(p.totalFound, label).toBe(expected.length);
            seen.push(...p.items.map(fullName));
          }
          expect(seen, label).toEqual(expected);
          expect(pages[0]!.previousCursor, label).toBeNull();

          // Backwards by cursor from the last page.
          const back: string[] = [];
          let current: MediaPageResponse | null = pages.at(-1)!;
          while (current) {
            back.unshift(...current.items.map(fullName));
            current = current.previousCursor
              ? page(root, { ...args, cursor: current.previousCursor })
              : null;
          }
          expect(back, label).toEqual(expected);

          // By position, and by anchor.
          for (let start = 1; start <= expected.length; start += 10) {
            const p = page(root, { ...args, position: start });
            expect(p.items.map(fullName), label).toEqual(expected.slice(start - 1, start + 9));
            const item = p.items.at(-1)!;
            const anchored = page(root, { ...args, anchorId: item.id });
            expect(anchored.firstPosition, label).toBe(start);
            expect(anchored.anchorPosition, label).toBe(start + p.items.length - 1);
            expect(anchored.items, label).toEqual(p.items);
          }
        }
      }
    }
  });

  it("keeps a cursor at the temporary end while scanning, then continues from it", () => {
    const root = syntheticRoot(cat.db, TREE.slice(0, 15));
    const first = page(root, { limit: 10 });
    const second = page(root, { limit: 10, cursor: first.nextCursor! });
    expect(second.items).toHaveLength(5);
    const end = page(root, { limit: 10, cursor: second.nextCursor! });
    expect(end).toMatchObject({ items: [], totalFound: 15, scanState: "scanning" });
    expect(end.nextCursor).not.toBeNull();

    // A new file arrives.
    cat.db
      .prepare(
        `INSERT INTO media SELECT 'm_new', rootId, generation, folderId, 'new.jpg', nameKey, ext, kind,
           sizeBytes, mtimeMs, fileDev, 'new', 16, NULL, NULL, NULL, NULL, NULL, availability, thumbnailState, NULL, NULL, NULL
         FROM media WHERE seq = 1`,
      )
      .run();
    cat.db
      .prepare("UPDATE folders SET directCount = directCount + 1 WHERE relativePath = ''")
      .run();
    const more = page(root, { limit: 10, cursor: end.nextCursor! });
    expect(more.items.map((i) => i.name)).toEqual(["new.jpg"]);
    expect(more).toMatchObject({ firstPosition: 16, totalFound: 16 });
  });

  it("counts the whole subtree even when only direct files are listed", async () => {
    const root = syntheticRoot(cat.db, ["A/B/1.jpg", "A/B/2.jpg"]);
    const args = { folderId: root.folders.get("A")!, recursive: false };
    expect(page(root, args)).toMatchObject({ totalFound: 0, totalInSubtree: 2 });
    await runRanks(cat.db, root.rootId, 1);
    expect(page(root, { ...args, order: "natural" })).toMatchObject({
      totalFound: 0,
      totalInSubtree: 2,
    });
  });

  it("refuses natural order before ranks are ready, other sessions and foreign anchors", async () => {
    const root = syntheticRoot(cat.db, TREE);
    const item = page(root).items[0]!;
    expect(code(root, { order: "natural" })).toBe("order_not_ready");
    expect(code(root, { sessionId: "s_other" })).toBe("not_found");
    expect(code(root, { anchorId: "m_0000000000000000" })).toBe("not_found");
    expect(code(root, { folderId: root.folders.get("ties")!, anchorId: item.id })).toBe(
      "not_found",
    );
    await runRanks(cat.db, root.rootId, 1);
    expect(
      code(root, { folderId: root.folders.get("ties")!, anchorId: item.id, order: "natural" }),
    ).toBe("not_found");
  });
});

describe("cursors (U5)", () => {
  const cursor: Cursor = {
    rootId: "r_1",
    generation: 2,
    folderId: "f_1",
    recursive: true,
    order: "natural",
    key: 100,
    dir: "next",
  };

  it("round-trips and rejects anything else", () => {
    const text = encodeCursor(cursor);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(text)).toEqual(cursor);
    for (const bad of [
      "",
      "nonsense",
      Buffer.from("{}").toString("base64url"),
      Buffer.from(JSON.stringify({ ...cursor, key: "1" })).toString("base64url"),
      Buffer.from(JSON.stringify({ ...cursor, extra: 1 })).toString("base64url"),
    ])
      expect(decodeCursor(bad)).toBeNull();
  });

  it("is stale when any field of the selection differs", () => {
    const { rootId, generation, folderId, recursive, order } = cursor;
    const selection = { rootId, generation, folderId, recursive, order };
    expect(isStale(cursor, selection)).toBe(false);
    expect(isStale(cursor, { ...selection, rootId: "r_2" })).toBe(true);
    expect(isStale(cursor, { ...selection, generation: 3 })).toBe(true);
    expect(isStale(cursor, { ...selection, folderId: "f_2" })).toBe(true);
    expect(isStale(cursor, { ...selection, recursive: false })).toBe(true);
    expect(isStale(cursor, { ...selection, order: "discovery" })).toBe(true);
  });

  it("keeps discovery cursors valid after the scan completes (spec 7.3)", async () => {
    const root = syntheticRoot(cat.db, TREE);
    const { nextCursor } = page(root, { limit: 10 });
    await runRanks(cat.db, root.rootId, 1);
    expect(page(root, { limit: 10, cursor: nextCursor! }).firstPosition).toBe(11);
    expect(code(root, { order: "natural", cursor: nextCursor! })).toBe("stale_cursor");
    expect(code(root, { recursive: false, cursor: nextCursor! })).toBe("stale_cursor");
    expect(code(root, { cursor: "garbage" })).toBe("invalid_request");
  });
});
