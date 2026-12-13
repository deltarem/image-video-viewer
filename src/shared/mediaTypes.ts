// Supported formats (spec 6.1). Extensions are matched case-insensitively.

export type MediaKind = "image" | "video";

export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".jpg",
  ".jpeg",
  ".jpe",
  ".png",
  ".webp",
  ".gif",
]);
export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([".mp4", ".m4v", ".webm", ".mov"]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

/** macOS keeps metadata next to each file on foreign drives: "._IMG_1.jpg" holds no picture. */
const MACOS_SIDECAR = "._";

export function mediaKind(name: string): MediaKind | null {
  if (name.startsWith(MACOS_SIDECAR)) return null;
  const ext = extensionOf(name);
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  return null;
}
