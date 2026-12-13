"use client";

import { ErrorCircle48Regular, ImageMultiple32Regular } from "../ui/icons";
import { useQueryClient } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { MediaItem, MediaOrder } from "@/shared/api";
import { Button, Spinner } from "../ui/controls";
import { MediaCarouselDialog, type Viewed } from "../viewer/MediaCarouselDialog";
import { errorMessage, isRootChanged } from "./api";
import { gridLayout, moveIndex, PADDING, pagesForRows, retainPages } from "./gridLayout";
import { DateRail } from "./DateRail";
import { EmptyCard, MediaCard } from "./MediaCard";
import styles from "./MediaGrid.module.css";
import { loadAround, MAX_PAGES, PAGE_SIZE, useMediaPages, type MediaSelection } from "./mediaPages";
import { cardSettled, markViewer } from "./perf";

const OVERSCAN = 2;

export type MediaGridProps = MediaSelection & {
  scanning: boolean;
  /** Natural order has been published (spec 6.4). */
  ranksReady: boolean;
  /** Show the newest first with the date rail, as soon as the dates are known (spec 9.9). */
  byDate: boolean;
  /** Items found so far; a change means the lists may have grown. */
  discoveredCount: number;
  onIncludeSubfolders: () => void;
  onRefresh: () => void;
  onChangeRoot: () => void;
  /** Goes into the viewer while it is open. */
  banner: ReactNode;
};

/**
 * Virtualised grid of one selection (spec 9.5, 9.6). Mount it with a key per folder, `recursive`
 * value and choice of sorting: everything in here belongs to that one list.
 */
export function MediaGrid({
  rootId,
  generation,
  folderId,
  recursive,
  scanning,
  ranksReady,
  byDate,
  discoveredCount,
  onIncludeSubfolders,
  onRefresh,
  onChangeRoot,
  banner,
}: MediaGridProps) {
  const wantedOrder: MediaOrder = byDate ? "date" : ranksReady ? "natural" : "discovery";
  const selection: MediaSelection = { rootId, generation, folderId, recursive };
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [order, setOrder] = useState(wantedOrder);
  const [total, setTotal] = useState<number | null>(null);
  const [pages, setPages] = useState<readonly number[]>([0]);
  const [activeIndex, setActiveIndex] = useState(0);
  /** The card the viewer was opened from, while it is open (spec 10.1). */
  const [opener, setOpener] = useState<(Viewed & { scrollTop: number }) | null>(null);
  /** The item to show once the order changes after the viewer closed (spec 10.9). */
  const returnTo = useRef<Viewed | null>(null);

  const viewing = opener !== null;

  const layout = gridLayout(width, recursive);
  const { columns, cardSize, rowHeight } = layout;
  const rowCount = width > 0 ? Math.ceil((total ?? 0) / columns) : 0;
  const activeRow = Math.floor(activeIndex / columns);

  // The focused card stays in the DOM when it scrolls away, so keyboard focus is never lost and
  // the grid always has its one tab stop.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const rows = defaultRangeExtractor(range);
      if (activeRow >= range.count || rows.includes(activeRow)) return rows;
      return [...rows, activeRow].sort((a, b) => a - b);
    },
    [activeRow],
  );
  // The React Compiler is not enabled; TanStack Virtual is the virtualiser the spec chose (9.5).
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
    paddingStart: PADDING,
    paddingEnd: PADDING,
    rangeExtractor,
  });
  const rows = virtualizer.getVirtualItems();
  const range = virtualizer.range;

  const pagesAround = (firstRow: number, lastRow: number) =>
    pagesForRows(firstRow - OVERSCAN, lastRow + OVERSCAN, columns, total ?? 0, PAGE_SIZE);
  const needed = range ? pagesAround(range.startIndex, range.endIndex) : [0];
  const kept = retainPages(pages, needed, MAX_PAGES);
  if (kept !== pages) setPages(kept);

  const list = useMediaPages(selection, order, pages);
  if (list.total !== null && (total === null || list.total > total)) setTotal(list.total);

  // Inner width of the scroll area, without its scrollbar.
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Everything asynchronous code needs to see as it is on screen now.
  const view = useRef({ layout, total: 0, activeIndex: 0, itemAt: list.itemAt });
  const pendingScroll = useRef<number | null>(null);
  const focusPending = useRef(false);

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const before = view.current.layout;
    view.current = { layout, total: total ?? 0, activeIndex, itemAt: list.itemAt };

    if (pendingScroll.current !== null) {
      virtualizer.measure();
      el.scrollTop = pendingScroll.current;
      pendingScroll.current = null;
    } else if (before.rowHeight !== layout.rowHeight || before.columns !== layout.columns) {
      // A resize moves items between rows: keep the first visible one where it was.
      const row = Math.max(0, (el.scrollTop - PADDING) / before.rowHeight);
      const item = Math.floor(row) * before.columns;
      virtualizer.measure();
      if (el.scrollTop > PADDING)
        el.scrollTop = PADDING + (Math.floor(item / layout.columns) + (row % 1)) * layout.rowHeight;
    }
    if (focusPending.current) {
      const cell = el.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
      if (cell) {
        focusPending.current = false;
        cell.focus({ preventScroll: true });
      }
    }
  });

  // While scanning, every status poll that found more lets the end of the list grow.
  const refreshEnd = useEffectEvent(() => {
    if (order === "discovery") list.refreshEnd();
  });
  useEffect(() => {
    refreshEnd();
  }, [discoveredCount, scanning]);

  const rowInView = (index: number) => {
    const el = scrollRef.current!;
    const { columns: c, rowHeight: h } = view.current.layout;
    const top = PADDING + Math.floor(index / c) * h;
    return top >= el.scrollTop && top + h <= el.scrollTop + el.clientHeight;
  };

  /** The focused card if it is in view, otherwise the first fully visible one (spec 9.6). */
  const findAnchor = (): { index: number; item: MediaItem } | null => {
    const el = scrollRef.current!;
    const { layout: l, total: n, activeIndex: active, itemAt } = view.current;
    const focused = el.contains(document.activeElement) ? itemAt(active) : undefined;
    if (focused && rowInView(active)) return { index: active, item: focused };
    const firstRow = Math.max(0, Math.ceil((el.scrollTop - PADDING) / l.rowHeight));
    const lastRow = Math.floor((el.scrollTop + el.clientHeight - PADDING) / l.rowHeight);
    for (let i = firstRow * l.columns; i < Math.min((lastRow + 1) * l.columns, n); i++) {
      const item = itemAt(i);
      if (item) return { index: i, item };
    }
    return null;
  };

  /**
   * Moves the grid to another order with the anchor card at the same height on screen. After the
   * viewer the anchor is the item seen last, centred if it was out of view.
   */
  const switchTo = useEffectEvent(async (next: MediaOrder, signal: AbortSignal) => {
    const el = scrollRef.current!;
    const returning = returnTo.current;
    // Nobody has scrolled yet, so the newest items are what there is to see in date order.
    const fromTop = next === "date" && !returning && el.scrollTop === 0;
    let target: { index: number; pages: number[]; scrollTop: number } | null = null;
    // Scrolling on while the pages load makes another card the anchor, so look again.
    for (let attempt = 0; attempt < 3 && !fromTop; attempt++) {
      const anchor = returning ?? findAnchor();
      if (!anchor) break;
      const centre = returning !== null && !rowInView(returning.index);
      const scrollFor = (index: number) => {
        const { columns: c, rowHeight: h } = view.current.layout;
        if (centre) return PADDING + Math.floor(index / c) * h - (el.clientHeight - h) / 2;
        return (Math.floor(index / c) - Math.floor(anchor.index / c)) * h + el.scrollTop;
      };
      try {
        const found = await loadAround(
          queryClient,
          selection,
          next,
          anchor.item.id,
          (index) => {
            const { columns: c, rowHeight: h } = view.current.layout;
            const firstRow = Math.floor((scrollFor(index) - PADDING) / h);
            const lastRow = firstRow + Math.ceil(el.clientHeight / h);
            return pagesForRows(
              firstRow - OVERSCAN,
              lastRow + OVERSCAN,
              c,
              view.current.total,
              PAGE_SIZE,
            );
          },
          signal,
        );
        if (signal.aborted) return;
        target = { ...found, scrollTop: scrollFor(found.index) };
      } catch {
        if (signal.aborted) return;
        break; // Switch without an anchor; the grid loads its pages as usual.
      }
      if (returning || findAnchor()?.item.id === anchor.item.id) break;
    }
    returnTo.current = null;
    focusPending.current = returning !== null || el.contains(document.activeElement);
    if (target) {
      pendingScroll.current = Math.max(0, target.scrollTop);
      setActiveIndex(target.index);
    } else if (fromTop) setActiveIndex(0);
    setPages(target?.pages ?? [0]);
    setOrder(next);
  });
  useEffect(() => {
    // The order stays fixed while the viewer is open (spec 9.6, 10.9).
    if (order === wantedOrder || viewing) return;
    const abort = new AbortController();
    void switchTo(wantedOrder, abort.signal);
    return () => abort.abort();
  }, [wantedOrder, order, viewing]);

  const open = (index: number) => {
    const item = list.itemAt(index);
    if (!item) return;
    markViewer("open");
    setActiveIndex(index);
    setOpener({ index, item, scrollTop: scrollRef.current!.scrollTop });
  };
  const onViewerClose = (last: Viewed) => {
    setOpener(null);
    setActiveIndex(last.index);
    focusPending.current = true;
    if (order !== wantedOrder) returnTo.current = last;
    else if (last.item.id === opener!.item.id) scrollRef.current!.scrollTop = opener!.scrollTop;
    else virtualizer.scrollToIndex(Math.floor(last.index / columns), { align: "auto" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(activeIndex);
      return;
    }
    const viewport = scrollRef.current!.clientHeight;
    const next = moveIndex(
      e.key,
      activeIndex,
      total ?? 0,
      columns,
      Math.floor(viewport / rowHeight),
    );
    if (next === null) return;
    e.preventDefault();
    if (next === activeIndex) return;
    setActiveIndex(next);
    focusPending.current = true;
    virtualizer.scrollToIndex(Math.floor(next / columns), { align: "auto" });
  };
  const indexOf = (target: EventTarget) => {
    const cell = (target as HTMLElement).closest<HTMLElement>("[data-index]");
    return cell ? Number(cell.dataset.index) : null;
  };
  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const index = indexOf(e.target);
    if (index !== null) setActiveIndex(index);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const index = indexOf(e.target);
    if (index !== null) open(index);
  };

  const onSettled = useCallback((index: number, hasPicture: boolean) => {
    const { layout: l, total: n } = view.current;
    cardSettled(index, Math.min(l.columns, n), hasPicture);
  }, []);

  return (
    <div className={styles.area}>
      <div ref={scrollRef} className={styles.scroll} data-order={order}>
        {total ? (
          <div
            role="grid"
            aria-label="Photos and videos"
            aria-rowcount={rowCount}
            aria-colcount={columns}
            className={styles.grid}
            style={
              {
                height: PADDING * 2 + rowCount * rowHeight,
                "--card-size": `${cardSize}px`,
              } as React.CSSProperties
            }
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onClick={onClick}
          >
            {rows.map(({ index: row }) => (
              <div
                key={row}
                role="row"
                aria-rowindex={row + 1}
                className={styles.row}
                style={{
                  transform: `translateY(${PADDING + row * rowHeight}px)`,
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                }}
              >
                {Array.from({ length: Math.min(columns, total - row * columns) }, (_, column) => {
                  const index = row * columns + column;
                  const item = list.itemAt(index);
                  return (
                    <div
                      key={index}
                      role="gridcell"
                      aria-colindex={column + 1}
                      aria-label={item ? cardLabel(item, recursive) : "Loading"}
                      tabIndex={index === activeIndex ? 0 : -1}
                      data-index={index}
                      className={styles.cell}
                    >
                      {item ? (
                        <MediaCard
                          key={item.id}
                          item={item}
                          index={index}
                          showFolder={recursive}
                          scrolling={virtualizer.isScrolling}
                          onSettled={onSettled}
                        />
                      ) : (
                        <EmptyCard showFolder={recursive} />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        ) : total === 0 ? (
          <EmptyState
            scanning={scanning}
            hiddenInSubfolders={!recursive && list.subtreeTotal > 0}
            onIncludeSubfolders={onIncludeSubfolders}
          />
        ) : list.error && !isRootChanged(list.error) ? (
          <div className={styles.empty} role="alert">
            <ErrorCircle48Regular className={styles.emptyIcon} aria-hidden="true" />
            <p className={styles.emptyTitle}>{errorMessage(list.error)}</p>
            <Button onClick={list.retry}>Retry</Button>
          </div>
        ) : null}
      </div>
      {order === "date" ? (
        <DateRail
          selection={selection}
          layout={layout}
          contentHeight={PADDING * 2 + rowCount * rowHeight}
          scrollRef={scrollRef}
          onJump={(index) => setActiveIndex(Math.min(index, (total ?? 1) - 1))}
        />
      ) : null}
      {opener ? (
        <MediaCarouselDialog
          selection={selection}
          order={order}
          opener={opener}
          gridTotal={total ?? 1}
          scanning={scanning}
          discoveredCount={discoveredCount}
          onClose={onViewerClose}
          onRefresh={onRefresh}
          onChangeRoot={onChangeRoot}
          banner={banner}
        />
      ) : null}
    </div>
  );
}

function cardLabel(item: MediaItem, recursive: boolean): string {
  const parts = [item.name];
  if (item.kind === "video") parts.push("video");
  if (recursive && item.relativeFolder) parts.push(`in ${item.relativeFolder}`);
  if (item.availability === "online_only") parts.push("online only");
  return parts.join(", ");
}

/** Empty selections (spec 9.7, wording from brand 10). */
function EmptyState({
  scanning,
  hiddenInSubfolders,
  onIncludeSubfolders,
}: {
  scanning: boolean;
  hiddenInSubfolders: boolean;
  onIncludeSubfolders: () => void;
}) {
  return (
    <div className={styles.empty} role="status">
      {scanning ? (
        <Spinner />
      ) : (
        <ImageMultiple32Regular className={styles.emptyIcon} aria-hidden="true" />
      )}
      <p className={styles.emptyTitle}>
        {scanning
          ? "Scanning… no media found here yet"
          : hiddenInSubfolders
            ? "No media found in this folder"
            : "No media found"}
      </p>
      {hiddenInSubfolders ? (
        <Button onClick={onIncludeSubfolders}>Include subfolders</Button>
      ) : null}
    </div>
  );
}
