// Geometry of the date rail (spec 9.9), kept free of React so it can be tested directly.
import { PADDING } from "./gridLayout";
import type { GridRows, Month } from "./gridRows";

export type { Month } from "./gridRows";

/** Space above and below the track, so that the first and last labels are not cut off. */
export const TRACK_INSET = 16;
/** Distances below which a year or a dot is left out. */
const YEAR_SPACE = 20;
const DOT_SPACE = 6;

/** Scroll position that puts a month's heading at the top. */
export function monthTop(month: number, rows: GridRows, maxScroll: number): number {
  return Math.max(0, Math.min(maxScroll, rows.monthTop(month) - PADDING));
}

/**
 * The month shown for a scroll position: that of the first row wholly in view. At the very end it
 * is the last month, whose heading may never reach the top.
 */
export function monthAt(scrollTop: number, rows: GridRows, maxScroll: number): number {
  if (maxScroll > 0 && scrollTop >= maxScroll - 1) return rows.months!.length - 1;
  return rows.monthOfRow(rows.firstVisibleRow(scrollTop));
}

export type Mark = { month: number; y: number; year: string | null };

/** A label for each year and a dot for each other month, as far as there is room. */
export function railMarks(rows: GridRows, maxScroll: number, trackHeight: number): Mark[] {
  const months = rows.months;
  if (maxScroll <= 0 || !months) return [];
  const at = months.map((_, i) => (monthTop(i, rows, maxScroll) / maxScroll) * trackHeight);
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
