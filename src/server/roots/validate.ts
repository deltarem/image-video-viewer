// Root validation before a switch (spec 5.3).
import { realpath } from "node:fs";
import { opendir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { ErrorCode } from "@/shared/errors";
import { isDriveRoot, isInsideOrEqual } from "../paths";

// fs/promises has no realpath.native; the native variant resolves junctions and casing like Windows.
const realpathNative = promisify(realpath.native);

/**
 * All location rules in one place, so network support later means relaxing this function only.
 * Rejects UNC paths and drives Windows reports as Network. Fixed, removable and subst drives pass.
 */
export function isSupportedLocation(p: string, driveType?: string | null): boolean {
  const s = p.replace(/\//g, "\\");
  if (s.startsWith("\\\\?\\UNC\\")) return false;
  if (s.startsWith("\\\\") && !s.startsWith("\\\\?\\")) return false;
  if (driveType && driveType.toLowerCase() === "network") return false;
  return true;
}

export type ValidRoot = { ok: true; canonicalPath: string; displayName: string };
export type InvalidRoot = { ok: false; code: ErrorCode };

export function displayNameFor(canonicalPath: string): string {
  if (isDriveRoot(canonicalPath)) return path.win32.parse(canonicalPath).root;
  return path.win32.basename(canonicalPath);
}

export async function validateRoot(
  candidate: string,
  driveType: string | null | undefined,
  appDataDir: string,
): Promise<ValidRoot | InvalidRoot> {
  // Location first: never touch a network path.
  if (!isSupportedLocation(candidate, driveType)) return { ok: false, code: "root_not_local" };

  try {
    await stat(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return {
      ok: false,
      code: code === "ENOENT" || code === "ENOTDIR" ? "root_not_found" : "root_unreadable",
    };
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpathNative(candidate);
    if (!(await stat(canonicalPath)).isDirectory())
      return { ok: false, code: "root_not_directory" };
  } catch {
    return { ok: false, code: "root_unreadable" };
  }

  // A junction could resolve to a network share.
  if (!isSupportedLocation(canonicalPath, null)) return { ok: false, code: "root_not_local" };

  try {
    const dir = await opendir(canonicalPath);
    await dir.read();
    await dir.close();
  } catch {
    return { ok: false, code: "root_unreadable" };
  }

  if (isInsideOrEqual(canonicalPath, appDataDir)) return { ok: false, code: "root_is_app_data" };

  return { ok: true, canonicalPath, displayName: displayNameFor(canonicalPath) };
}
