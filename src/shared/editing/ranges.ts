// Time ranges of a video in whole milliseconds, from the start of the original (spec 18.3, 18.4).

export type TimeRange = { startMs: number; endMs: number };

/** Sorted, and ranges that touch or overlap become one. Empty ranges are dropped. */
export function mergeRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const sorted = ranges
    .filter((r) => r.endMs > r.startMs)
    .map((r) => ({ ...r }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.startMs <= last.endMs) last.endMs = Math.max(last.endMs, range.endMs);
    else merged.push(range);
  }
  return merged;
}

/** The parts of a video of `durationMs` that remain when `removed` is taken out. */
export function keptRanges(removed: readonly TimeRange[], durationMs: number): TimeRange[] {
  const kept: TimeRange[] = [];
  let from = 0;
  for (const r of mergeRanges(removed)) {
    const start = Math.min(r.startMs, durationMs);
    if (start > from) kept.push({ startMs: from, endMs: start });
    from = Math.max(from, Math.min(r.endMs, durationMs));
  }
  if (durationMs > from) kept.push({ startMs: from, endMs: durationMs });
  return kept;
}

export const totalMs = (ranges: readonly TimeRange[]) =>
  ranges.reduce((sum, r) => sum + r.endMs - r.startMs, 0);

/**
 * Whether one continuous part remains: sections removed only at the start and the end. Only then
 * can a video be copied without encoding (spec 18.4).
 */
export const isTrimOnly = (removed: readonly TimeRange[], durationMs: number) =>
  keptRanges(removed, durationMs).length <= 1;
