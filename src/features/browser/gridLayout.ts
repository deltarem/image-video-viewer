// Grid geometry and keyboard movement (spec 9.5), kept free of React so it can be tested directly.

export const GAP = 8;
export const PADDING = 12;
const MIN_CARD = 168;
/** Space under the thumbnail box: gap, filename line, folder line. Matches MediaCard.module.css. */
const NAME_LINE = 4 + 18;
const FOLDER_LINE = 16;

export type GridLayout = { columns: number; cardSize: number; rowHeight: number };

/** `width` is the inner width of the scroll area. Row height includes the gap below the row. */
export function gridLayout(width: number, recursive: boolean): GridLayout {
  const inner = Math.max(0, width - PADDING * 2);
  const columns = Math.max(1, Math.floor((inner + GAP) / (MIN_CARD + GAP)));
  const cardSize = Math.max(1, Math.floor((inner - GAP * (columns - 1)) / columns));
  return {
    columns,
    cardSize,
    rowHeight: cardSize + NAME_LINE + (recursive ? FOLDER_LINE : 0) + GAP,
  };
}

/** Index after a key press, or null when the key does not move the focus. */
export function moveIndex(
  key: string,
  index: number,
  total: number,
  columns: number,
  rowsPerPage: number,
): number | null {
  if (total === 0) return null;
  const last = total - 1;
  const down = (rows: number) => {
    const target = index + rows * columns;
    if (target <= last) return target;
    // Below the last full row: the last item, unless the focus is already in the last row.
    return Math.floor(index / columns) === Math.floor(last / columns) ? index : last;
  };
  const up = (rows: number) => {
    const target = index - rows * columns;
    return target >= 0 ? target : index % columns;
  };
  switch (key) {
    case "ArrowRight":
      return Math.min(index + 1, last);
    case "ArrowLeft":
      return Math.max(index - 1, 0);
    case "ArrowDown":
      return down(1);
    case "ArrowUp":
      return up(1);
    case "PageDown":
      return down(Math.max(1, rowsPerPage));
    case "PageUp":
      return up(Math.max(1, rowsPerPage));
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
  columns: number,
  total: number,
  pageSize: number,
): number[] {
  if (total === 0) return [0];
  const first = Math.min(Math.max(0, firstRow) * columns, total - 1);
  const last = Math.min((lastRow + 1) * columns - 1, total - 1);
  const pages: number[] = [];
  for (let p = Math.floor(first / pageSize); p <= Math.floor(last / pageSize); p++) pages.push(p);
  return pages;
}

/**
 * Least-recently-viewed list of loaded pages, most recent last. Returns `kept` itself when nothing
 * changes, so it can be used while rendering.
 */
export function retainPages(kept: readonly number[], needed: number[], max: number) {
  if (needed.length && needed.every((p) => kept.includes(p))) {
    const tail = kept.slice(-needed.length);
    if (needed.every((p) => tail.includes(p))) return kept;
  }
  const next = [...kept.filter((p) => !needed.includes(p)), ...needed];
  // A very large, zoomed-out window can need more than the limit at once.
  return next.slice(-Math.max(max, needed.length));
}
