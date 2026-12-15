// Grid geometry (spec 9.5), kept free of React so it can be tested directly.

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
