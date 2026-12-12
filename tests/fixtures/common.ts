// Helpers shared by the fixture generators.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

// Paths resolve from the repository root, the working directory of every test runner and npm script.
// (No import.meta: Playwright loads these files as CommonJS.)
export const REPO_ROOT = process.cwd();
export const ASSETS_DIR = path.join(REPO_ROOT, "tests", "fixtures", "assets");
// Outside the repository: the edge fixture contains a folder the user cannot list, which breaks
// tools that walk the project (Prettier, search), and the large sets need tens of gigabytes.
export const DEFAULT_OUT =
  process.env.LMV_FIXTURES_DIR ?? path.resolve(REPO_ROOT, "..", "lmv-fixtures");

/** True when the given generator is the script Node was started with, e.g. isMain("make-edge"). */
export function isMain(scriptName: string): boolean {
  const entry = process.argv[1];
  return !!entry && path.basename(entry).replace(/\.[cm]?[jt]s$/, "") === scriptName;
}

export function parseArgs(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out[key] = next;
      i++;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A labelled test image: flat colour background with large text. */
export async function labelledImage(
  label: string,
  opts: {
    width?: number;
    height?: number;
    hue?: number;
    format?: "jpeg" | "png" | "webp" | "gif";
  } = {},
): Promise<Buffer> {
  const width = opts.width ?? 640;
  const height = opts.height ?? 480;
  const hue = opts.hue ?? (label.length * 47) % 360;
  const fontSize = Math.round(Math.min(width, height) / 6);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="hsl(${hue},45%,55%)"/>
    <text x="50%" y="50%" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}"
      fill="#ffffff" text-anchor="middle" dominant-baseline="middle">${escapeXml(label)}</text>
  </svg>`;
  const img = sharp(Buffer.from(svg));
  switch (opts.format ?? "jpeg") {
    case "png":
      return img.png().toBuffer();
    case "webp":
      return img.webp({ quality: 80 }).toBuffer();
    case "gif":
      return img.gif().toBuffer();
    default:
      return img.jpeg({ quality: 85 }).toBuffer();
  }
}

export async function writeFileEnsured(file: string, data: Buffer | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

export function toPosix(rel: string): string {
  return rel.split(path.sep).join("/");
}
