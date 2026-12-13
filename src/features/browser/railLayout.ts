// Geometry of the date rail (spec 9.9), kept free of React so it can be tested directly.
import type { TimelineResponse } from "@/shared/api";
import { PADDING, type GridLayout } from "./gridLayout";

export type Month = TimelineResponse["months"][number];

/** Space above and below the track, so that the first and last labels are not cut off. */
export const TRACK_INSET = 16;
/** Distances below which a year or a dot is left out. */
const YEAR_SPACE = 20;
const DOT_SPACE = 6;

/** Scroll position that puts the first item of a month in the top row. */
export function monthTop(month: Month, layout: GridLayout, maxScroll: number): number {
  const row = Math.floor((month.firstPosition - 1) / layout.columns);
  return Math.min(maxScroll, row * layout.rowHeight);
}

/**
 * The month shown for a scroll position: that of the last item in the top row, because a month
 * often begins in the middle of one. At the very end it is the last month, which can never reach
 * the top.
 */
export function monthAt(
  scrollTop: number,
  months: readonly Month[],
  layout: GridLayout,
  maxScroll: number,
): number {
  if (maxScroll > 0 && scrollTop >= maxScroll - 1) return months.length - 1;
  // A pixel of tolerance: browsers round scroll positions.
  const row = Math.max(0, Math.ceil((scrollTop - PADDING - 1) / layout.rowHeight));
  const position = (row + 1) * layout.columns;
  let low = 0;
  for (let high = months.length - 1; low < high;) {
    const middle = Math.ceil((low + high) / 2);
    if (months[middle]!.firstPosition <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

export type Mark = { month: number; y: number; year: string | null };

/** A label for each year and a dot for each other month, as far as there is room. */
export function railMarks(
  months: readonly Month[],
  layout: GridLayout,
  maxScroll: number,
  trackHeight: number,
): Mark[] {
  if (maxScroll <= 0) return [];
  const at = months.map((m) => (monthTop(m, layout, maxScroll) / maxScroll) * trackHeight);
  const years: Mark[] = [];
  months.forEach(({ month }, i) => {
    const year = month.slice(0, -3);
    if (i > 0 && months[i - 1]!.month.slice(0, -3) === year) return;
    if (years.length && at[i]! - years.at(-1)!.y < YEAR_SPACE) return;
    years.push({ month: i, y: at[i]!, year });
  });
  const marks: Mark[] = [];
  let nextYear = 0;
  for (let i = 0; i < months.length; i++) {
    const y = at[i]!;
    if (years[nextYear]?.month === i) {
      marks.push(years[nextYear++]!);
      continue;
    }
    const before = marks.at(-1);
    const free = before ? y - before.y >= (before.year ? YEAR_SPACE / 2 : DOT_SPACE) : true;
    const after = years[nextYear];
    if (free && (!after || after.y - y >= YEAR_SPACE / 2)) marks.push({ month: i, y, year: null });
  }
  return marks;
}

/** Month after a key press, or null when the key does nothing here. */
export function moveMonth(key: string, current: number, months: readonly Month[]): number | null {
  const last = months.length - 1;
  const yearOf = (i: number) => months[i]!.month.slice(0, -3);
  switch (key) {
    case "ArrowDown":
    case "ArrowRight":
      return Math.min(last, current + 1);
    case "ArrowUp":
    case "ArrowLeft":
      return Math.max(0, current - 1);
    case "PageDown": {
      const next = months.findIndex((_, i) => i > current && yearOf(i) !== yearOf(current));
      return next < 0 ? last : next;
    }
    case "PageUp": {
      let i = Math.max(0, current - 1);
      while (i > 0 && yearOf(i - 1) === yearOf(i)) i--;
      return i;
    }
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

const SHORT = new Intl.DateTimeFormat("en", { month: "short", year: "numeric", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });

/** "2002-04" as "Apr 2002", or "April 2002" for screen readers. */
export function monthName(month: string, style: "short" | "long"): string {
  return (style === "short" ? SHORT : LONG).format(new Date(`${month}-01T00:00:00Z`));
}
