"use client";

import { ErrorCircle48Regular, ImageMultiple32Regular } from "../ui/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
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
import { gridLayout, PADDING, retainPages } from "./gridLayout";
import { GridRows, moveIndex, pagesForRows, type Month } from "./gridRows";
import { DateRail } from "./DateRail";
import { monthName } from "./railLayout";
import { EmptyCard, MediaCard } from "./MediaCard";
import styles from "./MediaGrid.module.css";
import {
  loadAround,
  MAX_PAGES,
  PAGE_SIZE,
  timelineQuery,
  useMediaPages,
  type MediaSelection,
} from "./mediaPages";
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
  // In date order each month has a heading (spec 9.5). The grid waits for the months, but not
  // while they are tried again after a failure: then the headings come later, or not at all.
  const timeline = useQuery({ ...timelineQuery(selection), enabled: order === "date" });
  const months = order === "date" ? timeline.data?.months : undefined;
  const monthsSettled = order !== "date" || months !== undefined || timeline.failureCount > 0;
  const rows = useMemo(
    () => new GridRows({ columns, rowHeight }, total ?? 0, months),
    [columns, rowHeight, total, months],
  );
  const rowCount = width > 0 && monthsSettled ? rows.count : 0;
  const activeRow = rowCount ? rows.rowOf(activeIndex) : 0;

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
    estimateSize: (row) => rows.size(row),
    overscan: OVERSCAN,
    paddingStart: PADDING,
    paddingEnd: PADDING,
    rangeExtractor,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const range = virtualizer.range;

  const pagesAround = (firstRow: number, lastRow: number) =>
    pagesForRows(firstRow - OVERSCAN, lastRow + OVERSCAN, rows, PAGE_SIZE);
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
  const view = useRef({ layout, rows, total: 0, activeIndex: 0, itemAt: list.itemAt });
  const pendingScroll = useRef<number | null>(null);
  const focusPending = useRef(false);

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const before = view.current;
    view.current = { layout, rows, total: total ?? 0, activeIndex, itemAt: list.itemAt };

    if (pendingScroll.current !== null) {
      virtualizer.measure();
      el.scrollTop = pendingScroll.current;
      pendingScroll.current = null;
    } else if (
      before.layout.rowHeight !== layout.rowHeight ||
      before.layout.columns !== layout.columns ||
      before.rows.months !== rows.months
    ) {
      // A resize moves items between rows: keep the first visible one where it was.
      const old = before.rows;
      const row = old.rowAt(el.scrollTop);
      const share = Math.max(0, (el.scrollTop - old.top(row)) / old.size(row));
      let next = rows.rowOf(Math.min(old.firstItemFrom(row), Math.max(0, rows.total - 1)));
      // A heading stays a heading.
      if (old.row(row).kind === "month" && next > 0 && rows.row(next - 1).kind === "month") next--;
      virtualizer.measure();
      if (el.scrollTop > PADDING && rows.count)
        el.scrollTop = rows.top(next) + share * rows.size(next);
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
    const { rows: r } = view.current;
    const row = r.rowOf(index);
    const top = r.top(row);
    return top >= el.scrollTop && top + r.size(row) <= el.scrollTop + el.clientHeight;
  };

  /** The focused card if it is in view, otherwise the first fully visible one (spec 9.6). */
  const findAnchor = (): { index: number; item: MediaItem } | null => {
    const el = scrollRef.current!;
    const { rows: r, total: n, activeIndex: active, itemAt } = view.current;
    const focused = el.contains(document.activeElement) ? itemAt(active) : undefined;
    if (focused && rowInView(active)) return { index: active, item: focused };
    if (!r.count) return null;
    const firstItem = r.firstItemFrom(r.firstVisibleRow(el.scrollTop));
    const lastRow = r.rowAt(el.scrollTop + el.clientHeight);
    for (let i = firstItem; i < Math.min(r.firstItemFrom(lastRow + 1), n); i++) {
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
    // The rows in the new order: in date order with a heading for each month.
    let nextMonths: readonly Month[] | undefined;
    if (next === "date")
      nextMonths = await queryClient
        .fetchQuery(timelineQuery(selection))
        .then((t) => t.months)
        .catch(() => undefined);
    if (signal.aborted) return;
    const nextRows = () => new GridRows(view.current.layout, view.current.total, nextMonths);
    // Scrolling on while the pages load makes another card the anchor, so look again.
    for (let attempt = 0; attempt < 3 && !fromTop; attempt++) {
      const anchor = returning ?? findAnchor();
      if (!anchor) break;
      const centre = returning !== null && !rowInView(returning.index);
      const scrollFor = (index: number) => {
        const [from, to] = [view.current.rows, nextRows()];
        const row = to.rowOf(index);
        if (centre) return to.top(row) - (el.clientHeight - to.size(row)) / 2;
        return to.top(row) - from.top(from.rowOf(anchor.index)) + el.scrollTop;
      };
      try {
        const found = await loadAround(
          queryClient,
          selection,
          next,
          anchor.item.id,
          (index) => {
            const to = nextRows();
            const top = scrollFor(index);
            const [firstRow, lastRow] = [to.rowAt(top), to.rowAt(top + el.clientHeight)];
            return pagesForRows(firstRow - OVERSCAN, lastRow + OVERSCAN, to, PAGE_SIZE);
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
    else virtualizer.scrollToIndex(rows.rowOf(last.index), { align: "auto" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(activeIndex);
      return;
    }
    const viewport = scrollRef.current!.clientHeight;
    const next = moveIndex(e.key, activeIndex, rows, Math.floor(viewport / rowHeight));
    if (next === null) return;
    e.preventDefault();
    if (next === activeIndex) return;
    setActiveIndex(next);
    focusPending.current = true;
    virtualizer.scrollToIndex(rows.rowOf(next), { align: "auto" });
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
    const { rows: r } = view.current;
    const firstRow = r.row(r.rowOf(0));
    cardSettled(index, firstRow.kind === "cards" ? firstRow.count : 0, hasPicture);
  }, []);

  return (
    <div className={styles.area}>
      <div ref={scrollRef} className={styles.scroll} data-order={order}>
        {total && monthsSettled ? (
          <div
            role="grid"
            aria-label="Photos and videos"
            aria-rowcount={rowCount}
            aria-colcount={columns}
            className={styles.grid}
            style={
              {
                height: rowCount ? rows.height : 0,
                "--card-size": `${cardSize}px`,
              } as React.CSSProperties
            }
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onClick={onClick}
          >
            {virtualRows.map(({ index: row }) => {
              const content = rows.row(row);
              const transform = `translateY(${rows.top(row)}px)`;
              if (content.kind === "month")
                return (
                  <div
                    key={row}
                    role="row"
                    aria-rowindex={row + 1}
                    className={styles.monthRow}
                    style={{ transform }}
                  >
                    <div role="gridcell" aria-colspan={columns} className={styles.month}>
                      {monthName(content.month, "long")}
                    </div>
                  </div>
                );
              return (
                <div
                  key={row}
                  role="row"
                  aria-rowindex={row + 1}
                  className={styles.row}
                  style={{
                    transform,
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: content.count }, (_, column) => {
                    const index = content.first + column;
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
              );
            })}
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
          rows={rows}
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
