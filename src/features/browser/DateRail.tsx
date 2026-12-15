"use client";

// The years along the right edge in date order (spec 9.9). It takes the place of the scrollbar:
// click or drag to go to a date, or use the arrow keys.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { monthAt, monthName, monthTop, moveMonth, railMarks, TRACK_INSET } from "./railLayout";
import styles from "./DateRail.module.css";
import type { GridRows } from "./gridRows";

export function DateRail({
  rows,
  scrollRef,
  onJump,
}: {
  /** The grid's rows, with the months. */
  rows: GridRows;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** Called with the index of the item that is now at the top. */
  onJump: (index: number) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  /** Where the pointer is, from the top of the track. */
  const [pointer, setPointer] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const el = railRef.current!;
    const update = () => setHeight(el.clientHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = scrollRef.current!;
    const update = () => setScrollTop(el.scrollTop);
    update();
    el.addEventListener("scroll", update, { passive: true });
    return () => el.removeEventListener("scroll", update);
  }, [scrollRef]);

  const months = rows.months ?? [];
  // The rail is as high as the scroll area beside it.
  const maxScroll = rows.height - height;
  const trackHeight = Math.max(1, height - 2 * TRACK_INSET);
  // Nothing to go to when everything is on screen.
  if (!months.length || maxScroll <= 0 || height === 0)
    return <div ref={railRef} className={styles.rail} />;

  const current = monthAt(scrollTop, rows, maxScroll);
  const scrollFor = (y: number) => (y / trackHeight) * maxScroll;

  const scrollTo = (top: number) => {
    const el = scrollRef.current!;
    el.scrollTop = top;
    onJump(rows.firstItemFrom(rows.firstVisibleRow(top)));
  };
  const goToMonth = (index: number) => {
    scrollRef.current!.scrollTop = monthTop(index, rows, maxScroll);
    onJump(months[index]!.firstPosition - 1);
  };

  const trackY = (e: PointerEvent<HTMLDivElement>) => {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top - TRACK_INSET;
    return Math.min(trackHeight, Math.max(0, y));
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const y = trackY(e);
    setDragging(true);
    setPointer(y);
    // One pixel can be many rows, so a year goes exactly to its first item.
    const label = (e.target as HTMLElement).closest<HTMLElement>("[data-month]");
    if (label) goToMonth(Number(label.dataset.month));
    else scrollTo(scrollFor(y));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const y = trackY(e);
    if (dragging && y !== pointer) scrollTo(scrollFor(y));
    setPointer(y);
  };
  const stop = () => setDragging(false);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const next = moveMonth(e.key, current, months);
    if (next === null) return;
    e.preventDefault();
    goToMonth(next);
  };

  const marker = (scrollTop / maxScroll) * trackHeight;
  // While dragging, the marker is under the pointer already.
  const preview = pointer !== null && !dragging ? pointer : null;

  return (
    <div
      ref={railRef}
      className={styles.rail}
      role="slider"
      tabIndex={0}
      aria-label="Go to date"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={months.length - 1}
      aria-valuenow={current}
      aria-valuetext={monthName(months[current]!.month, "long")}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={() => setPointer(null)}
      onKeyDown={onKeyDown}
    >
      <div className={styles.track} style={{ top: TRACK_INSET }} aria-hidden="true">
        {railMarks(rows, maxScroll, trackHeight).map(({ month, y, year }) => (
          <span
            key={month}
            className={year ? styles.year : styles.dot}
            data-month={year ? month : undefined}
            style={{ top: y }}
          >
            {year}
          </span>
        ))}
        {preview !== null ? (
          <span className={styles.preview} style={{ top: preview }}>
            {monthName(months[monthAt(scrollFor(preview), rows, maxScroll)]!.month, "short")}
          </span>
        ) : null}
        <span className={styles.current} style={{ top: marker }}>
          {monthName(months[current]!.month, "short")}
        </span>
      </div>
    </div>
  );
}
