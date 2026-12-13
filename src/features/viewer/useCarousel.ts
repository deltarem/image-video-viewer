"use client";

// Where the viewer is in the selection, and the pages around it (spec 10.4 to 10.6).
import { useEffect, useEffectEvent, useState } from "react";
import type { MediaItem, MediaOrder } from "@/shared/api";
import { PAGE_SIZE, useMediaPages, type MediaSelection } from "../browser/mediaPages";

/** Distance to a page edge at which the next page is loaded ahead. */
const PREFETCH = 5;

/**
 * Pages to hold: the current one and any neighbour that is close or already loaded. Never more
 * than three. Returns `kept` itself when nothing changes, so it can be used while rendering.
 */
export function carouselPages(
  kept: readonly number[],
  index: number,
  total: number,
): readonly number[] {
  const pageOf = (i: number) => Math.floor(Math.min(total - 1, Math.max(0, i)) / PAGE_SIZE);
  const current = pageOf(index);
  const wanted = new Set([current, pageOf(index - PREFETCH), pageOf(index + PREFETCH)]);
  for (const page of kept) if (Math.abs(page - current) <= 1) wanted.add(page);
  const next = [...wanted].sort((a, b) => a - b);
  return next.length === kept.length && next.every((p, i) => p === kept[i]) ? kept : next;
}

export type Carousel = {
  /** Zero-based position asked for last. It moves at once; its item may still be loading. */
  index: number;
  total: number;
  itemAt: (index: number) => MediaItem | undefined;
  go: (step: 1 | -1) => void;
  error: Error | null;
  retry: () => void;
};

/**
 * The selection and its order are the grid's at the moment of opening and stay fixed. Pages are
 * stored by position, so a late answer can only fill the place it was asked for (spec 10.6).
 */
export function useCarousel({
  selection,
  order,
  startIndex,
  gridTotal,
  scanning,
  discoveredCount,
}: {
  selection: MediaSelection;
  order: MediaOrder;
  startIndex: number;
  gridTotal: number;
  scanning: boolean;
  discoveredCount: number;
}): Carousel {
  const [index, setIndex] = useState(startIndex);
  const [total, setTotal] = useState(gridTotal);
  const [pages, setPages] = useState<readonly number[]>(() =>
    carouselPages([], startIndex, gridTotal),
  );
  const kept = carouselPages(pages, index, total);
  if (kept !== pages) setPages(kept);

  const list = useMediaPages(selection, order, pages);
  const known = Math.max(gridTotal, list.total ?? 0);
  if (known > total) setTotal(known);

  // Each status poll that found more lets the end of the list grow, as in the grid.
  const refreshEnd = useEffectEvent(() => {
    if (order === "discovery") list.refreshEnd();
  });
  useEffect(() => {
    refreshEnd();
  }, [discoveredCount, scanning]);

  return {
    index,
    total,
    itemAt: list.itemAt,
    go: (step) => setIndex((i) => Math.min(total - 1, Math.max(0, i + step))),
    error: list.error,
    retry: list.retry,
  };
}
