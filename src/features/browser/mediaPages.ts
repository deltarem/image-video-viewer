"use client";

// Pages of media for the grid (spec 9.5, 6.6). Every key names the root, generation, folder,
// recursion and order, so a late answer can only land in the list it was asked for.
import { queryOptions, useQueries, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { MediaItem, MediaOrder, MediaPageResponse, TimelineResponse } from "@/shared/api";
import { apiGet, ClientApiError } from "./api";

export const PAGE_SIZE = 100;
export const MAX_PAGES = 5;
/** Pages of folders no longer on screen are dropped after this time (spec 9.5). */
const INACTIVE_MS = 30_000;

export type MediaSelection = {
  rootId: string;
  generation: number;
  folderId: string;
  recursive: boolean;
};

const selectionKey = (s: MediaSelection) =>
  ["media", s.rootId, s.generation, s.folderId, s.recursive] as const;
const pageKey = (s: MediaSelection, order: MediaOrder, page: number) =>
  [...selectionKey(s), order, page] as const;

async function fetchPage(
  s: MediaSelection,
  order: MediaOrder,
  where: string,
  signal?: AbortSignal,
): Promise<MediaPageResponse> {
  const page = await apiGet<MediaPageResponse>(
    `/api/folders/${s.folderId}/media?recursive=${s.recursive}&order=${order}&limit=${PAGE_SIZE}&${where}`,
    signal,
  );
  if (page.rootId !== s.rootId || page.generation !== s.generation)
    throw new ClientApiError(409, "stale_cursor");
  return page;
}

function pageOptions(s: MediaSelection, order: MediaOrder, page: number) {
  return {
    queryKey: pageKey(s, order, page),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      fetchPage(s, order, `position=${page * PAGE_SIZE + 1}`, signal),
    gcTime: INACTIVE_MS,
    // Discovery order grows until the scan ends. The others are final for this generation.
    staleTime: order === "discovery" ? 0 : Infinity,
  };
}

/** Where each month begins in date order (spec 8.5), for the headings and the date rail. */
export function timelineQuery({ rootId, generation, folderId, recursive }: MediaSelection) {
  return queryOptions({
    queryKey: ["timeline", rootId, generation, folderId, recursive],
    queryFn: ({ signal }) =>
      apiGet<TimelineResponse>(`/api/folders/${folderId}/timeline?recursive=${recursive}`, signal),
    // Dates are final for this generation.
    staleTime: Infinity,
  });
}

export type MediaPages = {
  /** The largest totals seen so far, or null before the first answer. They only ever grow. */
  total: number | null;
  subtreeTotal: number;
  itemAt: (index: number) => MediaItem | undefined;
  error: Error | null;
  retry: () => void;
  /** Reads the pages again that could have grown during a scan. */
  refreshEnd: () => void;
};

/** Loads `pages` and forgets every other page of this selection. */
export function useMediaPages(
  selection: MediaSelection,
  order: MediaOrder,
  pages: readonly number[],
): MediaPages {
  const queryClient = useQueryClient();
  const results = useQueries({ queries: pages.map((p) => pageOptions(selection, order, p)) });

  const wanted = JSON.stringify(pages.map((p) => pageKey(selection, order, p)));
  const prefix = JSON.stringify(selectionKey(selection));
  useEffect(() => {
    const keep = new Set((JSON.parse(wanted) as unknown[]).map((k) => JSON.stringify(k)));
    const cache = queryClient.getQueryCache();
    for (const query of cache.findAll({ queryKey: JSON.parse(prefix) as unknown[] }))
      if (query.getObserversCount() === 0 && !keep.has(JSON.stringify(query.queryKey)))
        cache.remove(query);
  }, [queryClient, wanted, prefix]);

  const loaded = results.flatMap((r) => (r.data ? [r.data] : []));
  return {
    total: loaded.length ? Math.max(...loaded.map((d) => d.totalFound)) : null,
    subtreeTotal: Math.max(0, ...loaded.map((d) => d.totalInSubtree)),
    itemAt: (index) =>
      results[pages.indexOf(Math.floor(index / PAGE_SIZE))]?.data?.items[index % PAGE_SIZE],
    error: results.find((r) => r.isError)?.error ?? null,
    retry: () => {
      for (const r of results) if (r.isError) void r.refetch();
    },
    refreshEnd: () => {
      const open = results.filter((r) => !r.data || r.data.items.length < PAGE_SIZE);
      // Any page reports the new total, so one is enough when all of them are full.
      for (const r of open.length ? open : results.slice(-1)) void r.refetch();
    },
  };
}

/**
 * Finds an item's place in another order and loads the pages around it, so the grid can switch
 * order without showing an empty screen (spec 9.6). Returns the item's new index.
 */
export async function loadAround(
  queryClient: QueryClient,
  selection: MediaSelection,
  order: MediaOrder,
  mediaId: string,
  pagesNear: (index: number) => number[],
  signal: AbortSignal,
): Promise<{ index: number; pages: number[] }> {
  const page = await fetchPage(selection, order, `anchorId=${mediaId}`, signal);
  queryClient.setQueryData(
    pageKey(selection, order, Math.floor((page.firstPosition - 1) / PAGE_SIZE)),
    page,
  );
  const index = page.anchorPosition! - 1;
  const pages = pagesNear(index);
  await Promise.all(
    pages.map((p) => queryClient.ensureQueryData(pageOptions(selection, order, p))),
  );
  return { index, pages };
}
