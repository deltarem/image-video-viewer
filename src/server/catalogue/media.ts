// Media pages in discovery and natural order (spec 7, 8.4). Runs inside a read-pool thread;
// the page, the totals and the anchor position all come from one read transaction.
import type {
  MediaItem,
  MediaOrder,
  MediaPageResponse,
  ScanStatus,
  ThumbnailState,
} from "@/shared/api";
import type { ErrorCode } from "@/shared/errors";
import type { MediaKind } from "@/shared/mediaTypes";
import type { Db } from "../db/open";
import { decodeCursor, encodeCursor, isStale, type Selection } from "./cursor";

export type MediaPageArgs = {
  sessionId: string;
  folderId: string;
  recursive: boolean;
  order: MediaOrder;
  limit: number;
  cursor?: string;
  anchorId?: string;
  position?: number;
};

/** Plain data so it can cross the thread boundary. */
export type MediaPageResult =
  { ok: true; page: MediaPageResponse } | { ok: false; code: ErrorCode };

type Scope = {
  rootId: string;
  generation: number;
  relativePath: string;
  directCount: number;
  subtreeStart: number | null;
  subtreeCount: number;
  status: ScanStatus;
  ranksReady: number;
};

type Row = {
  key: number;
  id: string;
  folderId: string;
  name: string;
  relativeFolder: string;
  kind: MediaKind;
  durationMs: number | null;
  availability: MediaItem["availability"];
  thumbnailState: ThumbnailState;
};

/** The ways a page can be read, whatever the order. Keys are seq or rank values. */
type Reader = {
  total: number;
  subtreeTotal: number;
  from(position: number, limit: number): Row[];
  after(key: number, limit: number): Row[];
  before(key: number, limit: number): Row[];
  positionOf(key: number): number;
  anchorKey(mediaId: string): number | null;
  lastKey(): number;
};

const COLUMNS = `m.id, m.folderId, m.name, f.relativePath AS relativeFolder, m.kind, m.durationMs,
  m.availability, m.thumbnailState`;

// CROSS JOIN fixes the join order. Left to choose, SQLite reads every folder of the root again at
// each step of the recursion (580 ms instead of 4 ms for 900 folders).
const SUBTREE = `WITH RECURSIVE sub(id, directCount) AS (
    SELECT id, directCount FROM folders WHERE id = @folderId
    UNION ALL
    SELECT f.id, f.directCount FROM sub CROSS JOIN folders f
    WHERE f.rootId = @rootId AND f.generation = @generation AND f.parentId = sub.id
  )`;

function discoveryReader(db: Db, scope: Scope, folderId: string, recursive: boolean): Reader {
  const base = { rootId: scope.rootId, generation: scope.generation, folderId };
  const wholeRoot = recursive && scope.relativePath === "";
  const cte = recursive && !wholeRoot ? SUBTREE : "";
  // The whole root needs no folder filter, which keeps the most common query cheapest.
  const where = `m.rootId = @rootId AND m.generation = @generation ${
    wholeRoot
      ? ""
      : recursive
        ? "AND m.folderId IN (SELECT id FROM sub)"
        : "AND m.folderId = @folderId"
  }`;
  // Find the page's rows through the index first, then read the wide columns for those only.
  const page = (filter: string, direction: "ASC" | "DESC", params: object) =>
    db
      .prepare(
        `${cte} SELECT p.seq AS key, ${COLUMNS}
         FROM (SELECT m.rowid AS rid, m.seq FROM media m WHERE ${where} ${filter}) p
         JOIN media m ON m.rowid = p.rid JOIN folders f ON f.id = m.folderId
         ORDER BY p.seq ${direction}`,
      )
      .all({ ...base, ...params }) as Row[];

  // The scanner updates directCount in the same transaction as the media rows.
  const subtreeTotal = (
    db.prepare(`${SUBTREE} SELECT coalesce(sum(directCount), 0) AS n FROM sub`).get(base) as {
      n: number;
    }
  ).n;

  return {
    total: recursive ? subtreeTotal : scope.directCount,
    subtreeTotal,
    from: (position, limit) =>
      page("ORDER BY m.seq LIMIT @limit OFFSET @offset", "ASC", { limit, offset: position - 1 }),
    after: (key, limit) =>
      page("AND m.seq > @key ORDER BY m.seq LIMIT @limit", "ASC", { key, limit }),
    before: (key, limit) =>
      page("AND m.seq < @key ORDER BY m.seq DESC LIMIT @limit", "DESC", { key, limit }).reverse(),
    positionOf: (key) =>
      (
        db
          .prepare(`${cte} SELECT count(*) AS n FROM media m WHERE ${where} AND m.seq <= @key`)
          .get({ ...base, key }) as { n: number }
      ).n,
    anchorKey: (mediaId) =>
      (
        db
          .prepare(`${cte} SELECT m.seq AS key FROM media m WHERE ${where} AND m.id = @mediaId`)
          .get({ ...base, mediaId }) as { key: number } | undefined
      )?.key ?? null,
    lastKey: () =>
      (
        db
          .prepare(`${cte} SELECT coalesce(max(m.seq), 0) AS key FROM media m WHERE ${where}`)
          .get(base) as { key: number }
      ).key,
  };
}

/** Ranks are dense, so every lookup is a range on one index (spec 7.2). */
function naturalReader(db: Db, scope: Scope, folderId: string, recursive: boolean): Reader {
  const column = recursive ? "globalRank" : "localRank";
  const total = recursive ? scope.subtreeCount : scope.directCount;
  const first = recursive ? (scope.subtreeStart ?? 1) : 1;
  const last = first + total - 1;
  const inFolder = recursive ? "" : "AND m.folderId = @folderId";
  const params = { rootId: scope.rootId, generation: scope.generation, folderId };
  const range = (lo: number, hi: number) =>
    db
      .prepare(
        `SELECT m.${column} AS key, ${COLUMNS}
         FROM media m JOIN folders f ON f.id = m.folderId
         WHERE m.rootId = @rootId AND m.generation = @generation ${inFolder}
           AND m.${column} BETWEEN @lo AND @hi
         ORDER BY m.${column}`,
      )
      .all({ ...params, lo: Math.max(lo, first), hi: Math.min(hi, last) }) as Row[];
  return {
    total,
    subtreeTotal: scope.subtreeCount,
    from: (position, limit) => range(first + position - 1, first + position + limit - 2),
    after: (key, limit) => range(key + 1, key + limit),
    before: (key, limit) => range(key - limit, key - 1),
    positionOf: (key) => key - first + 1,
    anchorKey: (mediaId) => {
      const row = db
        .prepare(
          `SELECT ${column} AS key, folderId FROM media
           WHERE id = @mediaId AND rootId = @rootId AND generation = @generation`,
        )
        .get({ ...params, mediaId }) as { key: number | null; folderId: string } | undefined;
      if (!row || row.key === null || row.key < first || row.key > last) return null;
      if (!recursive && row.folderId !== folderId) return null;
      return row.key;
    },
    lastKey: () => last,
  };
}

export function mediaPage(db: Db, args: MediaPageArgs): MediaPageResult {
  return db.transaction((): MediaPageResult => {
    // The folder must belong to the session's active root and generation (spec 8.1).
    const scope = db
      .prepare(
        `SELECT f.rootId, f.generation, f.relativePath, f.directCount, f.subtreeStart, f.subtreeCount,
           r.status, r.ranksReady
         FROM folders f
         JOIN roots r ON r.id = f.rootId AND r.activeGeneration = f.generation
         JOIN sessions s ON s.activeRootId = r.id
         WHERE f.id = ? AND s.id = ?`,
      )
      .get(args.folderId, args.sessionId) as Scope | undefined;
    if (!scope) return { ok: false, code: "not_found" };

    const selection: Selection = {
      rootId: scope.rootId,
      generation: scope.generation,
      folderId: args.folderId,
      recursive: args.recursive,
      order: args.order,
    };
    const cursor = args.cursor === undefined ? null : decodeCursor(args.cursor);
    if (args.cursor !== undefined) {
      if (!cursor) return { ok: false, code: "invalid_request" };
      if (isStale(cursor, selection)) return { ok: false, code: "stale_cursor" };
    }
    if (args.order === "natural" && scope.ranksReady !== 1)
      return { ok: false, code: "order_not_ready" };

    const reader = (args.order === "natural" ? naturalReader : discoveryReader)(
      db,
      scope,
      args.folderId,
      args.recursive,
    );

    let rows: Row[];
    let firstPosition: number;
    let anchorPosition: number | null = null;
    if (cursor) {
      rows =
        cursor.dir === "next"
          ? reader.after(cursor.key, args.limit)
          : reader.before(cursor.key, args.limit);
      firstPosition = rows[0] ? reader.positionOf(rows[0].key) : reader.total + 1;
    } else {
      if (args.anchorId !== undefined) {
        const key = reader.anchorKey(args.anchorId);
        if (key === null) return { ok: false, code: "not_found" };
        anchorPosition = reader.positionOf(key);
        firstPosition = anchorPosition - ((anchorPosition - 1) % args.limit);
      } else {
        firstPosition = args.position ?? 1;
      }
      rows = reader.from(firstPosition, args.limit);
    }

    const scanning = scope.status === "scanning";
    const lastPosition = firstPosition + rows.length - 1;
    const firstKey = rows[0]?.key ?? reader.lastKey() + 1;
    const lastKey = rows.at(-1)?.key ?? reader.lastKey();
    return {
      ok: true,
      page: {
        items: rows.map((row) => ({
          id: row.id,
          folderId: row.folderId,
          name: row.name,
          relativeFolder: row.relativeFolder,
          kind: row.kind,
          durationMs: row.durationMs,
          availability: row.availability,
          thumbnailState: row.thumbnailState,
        })),
        firstPosition,
        totalFound: reader.total,
        totalInSubtree: reader.subtreeTotal,
        // While scanning there may be more later, so the end is only temporary (spec 8.4).
        nextCursor:
          scanning || lastPosition < reader.total
            ? encodeCursor({ ...selection, key: lastKey, dir: "next" })
            : null,
        previousCursor:
          firstPosition > 1 && reader.total > 0
            ? encodeCursor({ ...selection, key: firstKey, dir: "prev" })
            : null,
        order: args.order,
        scanState: scope.status,
        anchorPosition,
        rootId: scope.rootId,
        generation: scope.generation,
      },
    };
  })();
}
