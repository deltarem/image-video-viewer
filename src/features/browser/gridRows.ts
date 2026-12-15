// The rows of the grid (spec 9.5): cards in rows of `columns`, and in date order a heading before
// each month, which always starts on a row of its own. Kept free of React so it can be tested.
import type { TimelineResponse } from "@/shared/api";
import { PADDING, type GridLayout } from "./gridLayout";

export type Month = TimelineResponse["months"][number];

/** A month heading, with the gap below it. Matches `.monthRow` in MediaGrid.module.css. */
export const HEADING_HEIGHT = 40;

export type Row =
  { kind: "month"; month: string } | { kind: "cards"; first: number; count: number };

type Section = {
  month: string | null;
  first: number;
  count: number;
  /** Number of the section's first row, and that row's distance from the top of the grid. */
  row: number;
  top: number;
};

/** Index of the last entry whose value is at most `value`. The values ascend. */
function lastAtMost<T>(list: readonly T[], value: number, of: (entry: T) => number): number {
  let low = 0;
  for (let high = list.length - 1; low < high;) {
    const middle = Math.ceil((low + high) / 2);
    if (of(list[middle]!) <= value) low = middle;
    else high = middle - 1;
  }
  return low;
}

export class GridRows {
  readonly columns: number;
  readonly total: number;
  /** The months behind the headings, or null when there are none. */
  readonly months: readonly Month[] | null;
  readonly count: number;
  /** Height of the whole grid, padding included. */
  readonly height: number;
  private readonly rowHeight: number;
  private readonly sections: Section[];

  constructor(
    layout: Pick<GridLayout, "columns" | "rowHeight">,
    total: number,
    months?: readonly Month[] | null,
  ) {
    this.columns = layout.columns;
    this.rowHeight = layout.rowHeight;
    this.total = total;
    this.months = months?.length ? months : null;
    const starts = this.months
      ? this.months.map((m) => ({ month: m.month, first: Math.min(total, m.firstPosition - 1) }))
      : [{ month: null, first: 0 }];
    this.sections = [];
    let row = 0;
    let top = PADDING;
    starts.forEach(({ month, first }, i) => {
      const end = i + 1 < starts.length ? starts[i + 1]!.first : total;
      const count = Math.max(0, end - first);
      this.sections.push({ month, first, count, row, top });
      const cardRows = Math.ceil(count / this.columns);
      row += (month === null ? 0 : 1) + cardRows;
      top += (month === null ? 0 : HEADING_HEIGHT) + cardRows * this.rowHeight;
    });
    this.count = row;
    this.height = top + PADDING;
  }

  private headed(s: Section): number {
    return s.month === null ? 0 : 1;
  }

  private sectionOfRow(row: number): Section {
    return this.sections[lastAtMost(this.sections, row, (s) => s.row)]!;
  }

  private sectionOfItem(index: number): Section {
    // A month without items (there should be none) shares its first index with the next one.
    return this.sections[lastAtMost(this.sections, index, (s) => (s.count ? s.first : -1))]!;
  }

  row(row: number): Row {
    const s = this.sectionOfRow(row);
    const k = row - s.row - this.headed(s);
    if (k < 0) return { kind: "month", month: s.month! };
    const first = s.first + k * this.columns;
    return { kind: "cards", first, count: Math.min(this.columns, s.first + s.count - first) };
  }

  /** Distance of a row from the top of the grid, padding included. */
  top(row: number): number {
    const s = this.sectionOfRow(row);
    const k = row - s.row - this.headed(s);
    return k < 0 ? s.top : s.top + this.headed(s) * HEADING_HEIGHT + k * this.rowHeight;
  }

  size(row: number): number {
    return this.row(row).kind === "month" ? HEADING_HEIGHT : this.rowHeight;
  }

  /** The row that holds an item. */
  rowOf(index: number): number {
    const s = this.sectionOfItem(index);
    return s.row + this.headed(s) + Math.floor((index - s.first) / this.columns);
  }

  /** The row at a distance from the top of the grid. */
  rowAt(y: number): number {
    if (this.count === 0 || y < PADDING) return 0;
    const s = this.sections[lastAtMost(this.sections, y, (x) => x.top)]!;
    const headed = this.headed(s);
    if (headed && y < s.top + HEADING_HEIGHT) return s.row;
    const k = Math.floor((y - s.top - headed * HEADING_HEIGHT) / this.rowHeight);
    return Math.min(this.count - 1, s.row + headed + Math.max(0, k));
  }

  /** The first row that is wholly below a scroll position, with a pixel for rounding. */
  firstVisibleRow(scrollTop: number): number {
    const row = this.rowAt(scrollTop);
    return this.top(row) < scrollTop - 1 ? Math.min(this.count - 1, row + 1) : row;
  }

  /** The first item in a row or after it; `total` past the end. */
  firstItemFrom(row: number): number {
    if (row >= this.count) return this.total;
    const r = this.row(Math.max(0, row));
    return r.kind === "cards" ? r.first : this.sectionOfRow(row).first;
  }

  /** Which month a row belongs to, as an index into `months`. */
  monthOfRow(row: number): number {
    return lastAtMost(this.sections, row, (s) => s.row);
  }

  /** Distance of a month's heading from the top of the grid. */
  monthTop(month: number): number {
    return this.sections[month]!.top;
  }
}

/** Index after a key press, or null when the key does not move the focus. */
export function moveIndex(
  key: string,
  index: number,
  rows: GridRows,
  rowsPerPage: number,
): number | null {
  const { total } = rows;
  if (total === 0) return null;
  const last = total - 1;
  const from = rows.rowOf(index);
  const column = index - rows.firstItemFrom(from);
  /** The next row with cards, going up or down, or null at the end. */
  const nextCards = (row: number, step: 1 | -1) => {
    for (let r = row + step; r >= 0 && r < rows.count; r += step)
      if (rows.row(r).kind === "cards") return r;
    return null;
  };
  const sameColumn = (row: number) => {
    const r = rows.row(row) as Extract<Row, { kind: "cards" }>;
    return r.first + Math.min(column, r.count - 1);
  };
  const move = (count: number, step: 1 | -1) => {
    let row = from;
    for (let moved = 0; moved < count; moved++) {
      const next = nextCards(row, step);
      if (next === null) {
        // Past the end: the last item, unless the focus is already in the last row. Past the
        // start: the first row, in the same column.
        if (step === 1) return row === from ? index : last;
        return sameColumn(row);
      }
      row = next;
    }
    return sameColumn(row);
  };
  switch (key) {
    case "ArrowRight":
      return Math.min(index + 1, last);
    case "ArrowLeft":
      return Math.max(index - 1, 0);
    case "ArrowDown":
      return move(1, 1);
    case "ArrowUp":
      return move(1, -1);
    case "PageDown":
      return move(Math.max(1, rowsPerPage), 1);
    case "PageUp":
      return move(Math.max(1, rowsPerPage), -1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/** Pages (by index) that hold the rows from `firstRow` to `lastRow`. */
export function pagesForRows(
  firstRow: number,
  lastRow: number,
  rows: GridRows,
  pageSize: number,
): number[] {
  if (rows.total === 0) return [0];
  const first = Math.min(rows.firstItemFrom(Math.max(0, firstRow)), rows.total - 1);
  const last = Math.max(first, Math.min(rows.firstItemFrom(lastRow + 1), rows.total) - 1);
  const pages: number[] = [];
  for (let p = Math.floor(first / pageSize); p <= Math.floor(last / pageSize); p++) pages.push(p);
  return pages;
}
