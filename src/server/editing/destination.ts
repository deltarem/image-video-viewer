// Where an export may be written, and under what name (spec 18.8).
import { randomBytes } from "node:crypto";
import { realpath } from "node:fs";
import { access, open, stat, statfs, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { isDriveRoot, isInsideOrEqual, samePath } from "../paths";
import { isSupportedLocation } from "../roots/validate";

const realpathNative = promisify(realpath.native);

/**
 * The folder, if an export may be written there: it exists, is on a supported local drive, has no
 * junction or link on the way, is not the app's own data folder, and takes a new file.
 */
export async function checkDestination(
  candidate: string,
  driveType: string | null,
  appDataDir: string,
): Promise<string | null> {
  if (!isSupportedLocation(candidate, driveType)) return null;
  try {
    const real = await realpathNative(candidate);
    if (!samePath(real, candidate) || !isSupportedLocation(real, null)) return null;
    if (!(await stat(real)).isDirectory()) return null;
    const appData = await realpathNative(appDataDir).catch(() => appDataDir);
    if (isInsideOrEqual(real, appData)) return null;
    // A read-only drive or a folder without permission only shows when writing.
    const test = path.join(real, `.lmv-write-test-${randomBytes(6).toString("hex")}`);
    await (await open(test, "wx")).close();
    await unlink(test);
    return real;
  } catch {
    return null;
  }
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const NOT_ALLOWED = /[\\/:*?"<>|\u0000-\u001f]/;

/** A name Windows accepts, without the extension (spec 18.8). */
export function validName(name: string): boolean {
  return (
    name.length >= 1 &&
    name.length <= 200 &&
    !NOT_ALLOWED.test(name) &&
    !/[. ]$/.test(name) &&
    !RESERVED.test(name.split(".")[0]!.trim())
  );
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** "clip (edited)" becomes "clip (edited 2)", "clip (edited 2)" becomes "clip (edited 3)", "clip" becomes "clip (2)". */
export function nextName(name: string): string {
  const edited = /^(.*) \(edited(?: (\d+))?\)$/.exec(name);
  if (edited) return `${edited[1]} (edited ${Number(edited[2] ?? 1) + 1})`;
  const numbered = /^(.*) \((\d+)\)$/.exec(name);
  if (numbered) return `${numbered[1]} (${Number(numbered[2]) + 1})`;
  return `${name} (2)`;
}

/** The first name from `name` on that is not taken in `folder`. */
export async function freeName(folder: string, name: string, extension: string): Promise<string> {
  let candidate = name;
  for (let i = 0; i < 1000 && (await exists(path.join(folder, candidate + extension))); i++)
    candidate = nextName(candidate);
  return candidate;
}

/** Free bytes on the folder's drive. */
export async function freeBytes(folder: string): Promise<number> {
  const s = await statfs(folder);
  return Number(s.bavail) * Number(s.bsize);
}

/** The estimate plus 10 %, and 100 MB to spare (spec 18.8). */
export const bytesNeeded = (estimate: number) => estimate * 1.1 + 100e6;

/**
 * How the folder is shown: its path inside the root ("Trips/Beach"), or its name and drive
 * ("Videos (C:)") outside it. Never the whole path.
 */
export function folderLabel(
  folder: string,
  root: { canonicalPath: string; displayName: string } | null,
): { label: string; insideRoot: boolean } {
  if (root && isInsideOrEqual(folder, root.canonicalPath)) {
    const inside = path.win32.relative(root.canonicalPath, folder).split("\\").filter(Boolean);
    return { label: inside.length ? inside.join("/") : root.displayName, insideRoot: true };
  }
  const drive = path.win32.parse(folder).root.replace(/\\$/, "");
  return {
    label: isDriveRoot(folder) ? `${drive}\\` : `${path.win32.basename(folder)} (${drive})`,
    insideRoot: false,
  };
}
