// Natural sort keys (spec 6.3). Plain binary comparison of these keys gives natural order,
// so SQLite can sort with its default collation.

const DIGITS = /[0-9]+/g;
export const PATH_SEPARATOR_KEY = "\u0001";

/** NFC, locale-independent lower case, digit runs left-padded to 20 characters. */
export function nameKey(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replace(DIGITS, (run) => (run.length > 20 ? run : run.padStart(20, "0")));
}

/** Joins the name keys of each segment with U+0001. The root folder ("") has key "". */
export function pathKey(relativePath: string): string {
  if (!relativePath) return "";
  return relativePath.split("/").map(nameKey).join(PATH_SEPARATOR_KEY);
}

function binaryCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Natural comparison: by key, then by raw name (binary), as spec 6.3 requires. */
export function compareNames(a: string, b: string): number {
  return binaryCompare(nameKey(a), nameKey(b)) || binaryCompare(a, b);
}

export function comparePaths(a: string, b: string): number {
  return binaryCompare(pathKey(a), pathKey(b)) || binaryCompare(a, b);
}
