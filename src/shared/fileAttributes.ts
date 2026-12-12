// Windows file attribute checks through GetFileAttributesW (spec 6.7).
// Reading attributes never opens the file, so it never makes a cloud provider download it.
import koffi from "koffi";

export const FILE_ATTRIBUTE_READONLY = 0x1;
export const FILE_ATTRIBUTE_HIDDEN = 0x2;
export const FILE_ATTRIBUTE_SYSTEM = 0x4;
export const FILE_ATTRIBUTE_DIRECTORY = 0x10;
export const FILE_ATTRIBUTE_OFFLINE = 0x1000;
export const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
export const FILE_ATTRIBUTE_PINNED = 0x80000;
export const FILE_ATTRIBUTE_UNPINNED = 0x100000;
export const FILE_ATTRIBUTE_RECALL_ON_OPEN = 0x40000;
export const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x400000;

const INVALID_FILE_ATTRIBUTES = 0xffffffff;

type GetAttrs = ((path: string) => number) & {
  async: (path: string, cb: (err: unknown, value: number) => void) => void;
};
let getAttrs: GetAttrs | null = null;

function load(): GetAttrs {
  if (!getAttrs) {
    const kernel32 = koffi.load("kernel32.dll");
    getAttrs = kernel32.func("uint32 __stdcall GetFileAttributesW(str16 lpFileName)") as GetAttrs;
  }
  return getAttrs;
}

/** Adds the \\?\ prefix so paths over 260 characters work. */
function toWin32Path(p: string): string {
  if (p.startsWith("\\\\?\\")) return p;
  const abs = p.replace(/\//g, "\\");
  if (abs.length < 248) return abs;
  return abs.startsWith("\\\\") ? `\\\\?\\UNC\\${abs.slice(2)}` : `\\\\?\\${abs}`;
}

/** Returns the raw attribute bits, or null if the path cannot be queried. */
export function getFileAttributes(p: string): number | null {
  const value = load()(toWin32Path(p)) >>> 0;
  return value === INVALID_FILE_ATTRIBUTES ? null : value;
}

export function isOnlineOnlyAttributes(attrs: number): boolean {
  return (attrs & (FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_OFFLINE)) !== 0;
}

/** True for cloud placeholders whose contents are not on the disk. */
export function isOnlineOnly(p: string): boolean {
  const attrs = getFileAttributes(p);
  return attrs !== null && isOnlineOnlyAttributes(attrs);
}

/** Same as getFileAttributes, but runs on a koffi worker thread so calls overlap (spike S5). */
export function getFileAttributesAsync(p: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    load().async(toWin32Path(p), (err, value) => {
      if (err) reject(err);
      else resolve(value >>> 0 === INVALID_FILE_ATTRIBUTES ? null : value >>> 0);
    });
  });
}

export async function isOnlineOnlyAsync(p: string): Promise<boolean> {
  const attrs = await getFileAttributesAsync(p);
  return attrs !== null && isOnlineOnlyAttributes(attrs);
}
