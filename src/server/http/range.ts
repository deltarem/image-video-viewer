// HTTP Range parsing for single byte ranges (spec 12.2).

export type RangeResult =
  { kind: "full" } | { kind: "partial"; start: number; end: number } | { kind: "unsatisfiable" };

const SPEC = /^bytes=(\d*)-(\d*)$/;

/**
 * - No header, malformed header or several ranges: serve the full body (200).
 * - One satisfiable range: 206 with inclusive start/end, end clamped to size - 1.
 * - One unsatisfiable range: 416.
 */
export function parseRange(header: string | null | undefined, size: number): RangeResult {
  if (!header) return { kind: "full" };
  const value = header.trim();
  if (value.includes(",")) return { kind: "full" };
  const m = SPEC.exec(value);
  if (!m) return { kind: "full" };
  const [, a = "", b = ""] = m;

  if (a === "" && b === "") return { kind: "full" };

  if (a === "") {
    // Suffix range: last n bytes.
    const n = Number(b);
    if (!Number.isSafeInteger(n)) return { kind: "full" };
    if (n === 0 || size === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", start: Math.max(0, size - n), end: size - 1 };
  }

  const start = Number(a);
  if (!Number.isSafeInteger(start)) return { kind: "full" };
  if (b === "") {
    if (start >= size) return { kind: "unsatisfiable" };
    return { kind: "partial", start, end: size - 1 };
  }

  const end = Number(b);
  if (!Number.isSafeInteger(end) || end < start) return { kind: "full" };
  if (start >= size) return { kind: "unsatisfiable" };
  return { kind: "partial", start, end: Math.min(end, size - 1) };
}
