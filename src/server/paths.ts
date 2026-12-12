// Windows path comparisons by component (spec 12.1). Case-insensitive, drive-aware.
import path from "node:path";

/** Splits an absolute Windows path into lower-cased components; the first is the drive or UNC share. */
export function pathComponents(p: string): string[] {
  let s = p.replace(/\//g, "\\");
  if (s.startsWith("\\\\?\\UNC\\")) s = `\\\\${s.slice(8)}`;
  else if (s.startsWith("\\\\?\\")) s = s.slice(4);
  s = path.win32.resolve(s);
  const root = path.win32.parse(s).root.replace(/\\+$/, "").toLowerCase();
  const rest = s.slice(path.win32.parse(s).root.length).split("\\").filter(Boolean);
  return [root, ...rest.map((c) => c.toLowerCase())];
}

/** True when `child` equals `parent` or lies inside it. `D:\Photos2` is not inside `D:\Photos`. */
export function isInsideOrEqual(child: string, parent: string): boolean {
  const c = pathComponents(child);
  const p = pathComponents(parent);
  if (p.length > c.length) return false;
  return p.every((part, i) => part === c[i]);
}

export function samePath(a: string, b: string): boolean {
  const x = pathComponents(a);
  const y = pathComponents(b);
  return x.length === y.length && x.every((part, i) => part === y[i]);
}

/** True for `C:\` style drive roots. */
export function isDriveRoot(p: string): boolean {
  return pathComponents(p).length === 1;
}
