// Supported formats (spec 6.1). The one list of file extensions, matched case-insensitively.
// An extension only says which files to look at. What a file really is comes from its first bytes
// (signature.ts), and whether it can be played from the codecs inside it (playback.ts).

export type MediaKind = "image" | "video";

type Format = { name: string; kind: MediaKind; extensions: string[] };

export const FORMATS: readonly Format[] = [
  { name: "JPEG", kind: "image", extensions: [".jpg", ".jpeg", ".jpe"] },
  { name: "PNG", kind: "image", extensions: [".png"] },
  { name: "WebP", kind: "image", extensions: [".webp"] },
  { name: "GIF", kind: "image", extensions: [".gif"] },
  { name: "MP4", kind: "video", extensions: [".mp4", ".m4v", ".m4p"] },
  { name: "QuickTime", kind: "video", extensions: [".mov", ".qt"] },
  { name: "WebM", kind: "video", extensions: [".webm"] },
  { name: "Matroska", kind: "video", extensions: [".mkv", ".mk3d"] },
  { name: "MXF", kind: "video", extensions: [".mxf"] },
  { name: "MPEG transport stream", kind: "video", extensions: [".mts", ".m2ts", ".ts"] },
  { name: "3GP", kind: "video", extensions: [".3gp", ".3g2"] },
  { name: "AVI", kind: "video", extensions: [".avi"] },
  { name: "Windows Media", kind: "video", extensions: [".wmv", ".asf"] },
  { name: "MPEG", kind: "video", extensions: [".mpg", ".mpeg", ".m2v", ".vob"] },
  { name: "Flash Video", kind: "video", extensions: [".flv", ".f4v"] },
  { name: "Ogg", kind: "video", extensions: [".ogv", ".ogg"] },
];

const KINDS: ReadonlyMap<string, MediaKind> = new Map(
  FORMATS.flatMap((f) => f.extensions.map((ext) => [ext, f.kind] as const)),
);

/** Mostly something else: TypeScript source code and music. Listed only if it really is video. */
const AMBIGUOUS: ReadonlySet<string> = new Set([".ts", ".ogg"]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

/** macOS keeps metadata next to each file on foreign drives: "._IMG_1.jpg" holds no picture. */
const MACOS_SIDECAR = "._";

export function mediaKind(name: string): MediaKind | null {
  if (name.startsWith(MACOS_SIDECAR)) return null;
  return KINDS.get(extensionOf(name)) ?? null;
}

/** The scan must look inside the file before listing it. */
export const isAmbiguous = (name: string): boolean => AMBIGUOUS.has(extensionOf(name));
