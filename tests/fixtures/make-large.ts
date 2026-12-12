// Large archive generator for scale and performance tests (plan T0.8, spec 14.3).
// Usage:
//   npx tsx tests/fixtures/make-large.ts --count 30000 --layout nested [--out <dir>] [--stress] [--smooth] [--force]
//
// About 80% 12 MP JPEGs and 20% 1080p H.264 MP4 clips. A pool of unique sources is generated once
// (500 images, 100 clips) and real copies are made from it, so every file has its own identity
// (no hard links: the thumbnail cache keys on file identity, spec 11.2).
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { DEFAULT_OUT, isMain, parseArgs } from "./common";
import { ffmpeg, requireFfmpeg } from "./tools";

export type LargeOptions = {
  count: number;
  layout: "flat" | "nested";
  out: string;
  stress?: boolean;
  /** Smooth images (about 0.5 MB) instead of grained ones (about 1.8 MB). */
  smooth?: boolean;
  force?: boolean;
  uniqueImages?: number;
  uniqueVideos?: number;
};

export type LargeManifest = {
  count: number;
  layout: "flat" | "nested";
  stress: boolean;
  images: number;
  videos: number;
  folders: number;
  bytes: number;
  buildMs: number;
  root: string;
};

const ITEMS_PER_LEAF = 40;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function makeSourceImage(file: string, index: number, smooth: boolean): Promise<void> {
  const rand = rng(index + 1);
  const w = 16;
  const h = 12;
  const seed = Buffer.alloc(w * h * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.floor(rand() * 256);
  let img = sharp(seed, { raw: { width: w, height: h, channels: 3 } }).resize(4000, 3000, {
    kernel: "cubic",
  });
  if (!smooth) {
    const base = await img.raw().toBuffer();
    for (let i = 0; i < base.length; i++)
      base[i] = Math.max(0, Math.min(255, base[i]! + ((rand() * 24) | 0) - 12));
    img = sharp(base, { raw: { width: 4000, height: 3000, channels: 3 } });
  }
  const label = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000">
      <text x="200" y="2800" font-family="Segoe UI, Arial" font-size="360" fill="#ffffff">source ${index}</text>
    </svg>`,
  );
  await img
    .composite([{ input: label }])
    .jpeg({ quality: 85 })
    .toFile(file);
}

async function makeSourceVideo(
  file: string,
  index: number,
  kind: "hd" | "4k" | "mov",
): Promise<void> {
  const size = kind === "4k" ? "3840x2160" : "1920x1080";
  await ffmpeg([
    "-f",
    "lavfi",
    "-i",
    `testsrc2=size=${size}:rate=30:duration=3`,
    "-vf",
    `hue=h=${(index * 37) % 360}`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    ...(kind === "mov" ? ["-f", "mov"] : ["-movflags", "+faststart"]),
    file,
  ]);
}

async function ensureSources(
  dir: string,
  opts: Required<Pick<LargeOptions, "uniqueImages" | "uniqueVideos" | "smooth" | "stress">>,
) {
  const imgDir = path.join(dir, opts.smooth ? "images-smooth" : "images");
  const vidDir = path.join(dir, "videos");
  await mkdir(imgDir, { recursive: true });
  await mkdir(vidDir, { recursive: true });
  const have = new Set([...(await readdir(imgDir)), ...(await readdir(vidDir))]);

  const images: string[] = [];
  const pending: Promise<void>[] = [];
  for (let i = 0; i < opts.uniqueImages; i++) {
    const name = `src-${String(i).padStart(4, "0")}.jpg`;
    images.push(path.join(imgDir, name));
    if (!have.has(name)) pending.push(makeSourceImage(path.join(imgDir, name), i, opts.smooth));
    if (pending.length >= 4) await Promise.all(pending.splice(0));
  }
  await Promise.all(pending);
  console.log(`  sources: ${images.length} images ready`);

  requireFfmpeg();
  const videos: { hd: string[]; k4: string[]; mov: string[] } = { hd: [], k4: [], mov: [] };
  const want: [keyof typeof videos, "hd" | "4k" | "mov", string, number][] = [
    ["hd", "hd", "mp4", opts.uniqueVideos],
  ];
  if (opts.stress) want.push(["k4", "4k", "mp4", 20], ["mov", "mov", "mov", 20]);
  for (const [key, kind, ext, n] of want) {
    for (let i = 0; i < n; i++) {
      const name = `${kind}-${String(i).padStart(4, "0")}.${ext}`;
      const file = path.join(vidDir, name);
      if (!have.has(name)) await makeSourceVideo(file, i, kind);
      videos[key].push(file);
    }
  }
  console.log(`  sources: ${videos.hd.length + videos.k4.length + videos.mov.length} videos ready`);
  return { images, videos };
}

/** Folder (relative) for item i. Nested: year / month / event, with some items directly in year folders. */
export function folderFor(i: number, count: number, layout: "flat" | "nested"): string {
  if (layout === "flat") return "";
  const leaves = Math.ceil(count / ITEMS_PER_LEAF);
  const eventsPerMonth = Math.max(1, Math.ceil(leaves / (12 * 12)));
  const leaf = Math.floor(i / ITEMS_PER_LEAF);
  const year = 2014 + Math.floor(leaf / (12 * eventsPerMonth));
  const month = String((Math.floor(leaf / eventsPerMonth) % 12) + 1).padStart(2, "0");
  const event = (leaf % eventsPerMonth) + 1;
  if (i % 25 === 0) return `${year}`;
  return `${year}/${month}/Event ${event}`;
}

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(path.join(entry.parentPath, entry.name))).size;
  }
  return total;
}

export async function makeLargeFixture(options: LargeOptions): Promise<LargeManifest> {
  const opts = {
    uniqueImages: 500,
    uniqueVideos: 100,
    stress: false,
    smooth: false,
    force: false,
    ...options,
  };
  const name = `large-${opts.count}-${opts.layout}${opts.stress ? "-stress" : ""}${opts.smooth ? "-smooth" : ""}`;
  const root = path.join(opts.out, name);
  const manifestFile = path.join(opts.out, `${name}.json`);
  if (!opts.force && existsSync(manifestFile)) {
    console.log(`${name} already exists; use --force to rebuild.`);
    return JSON.parse(await readFile(manifestFile, "utf8")) as LargeManifest;
  }

  const started = Date.now();
  console.log(`Building ${name} in ${opts.out}`);
  const sources = await ensureSources(path.join(opts.out, "_sources"), opts);
  await rm(root, { recursive: true, force: true });

  const folders = new Set<string>();
  let images = 0;
  let videos = 0;
  const queue: Promise<void>[] = [];
  for (let i = 0; i < opts.count; i++) {
    const isVideo = i % 5 === 4;
    const folder = folderFor(i, opts.count, opts.layout);
    let src: string;
    let file: string;
    if (isVideo) {
      const v = videos++;
      if (opts.stress && v % 10 === 0 && sources.videos.k4.length) {
        src = sources.videos.k4[v % sources.videos.k4.length]!;
        file = `VID_${i + 1}_4K.mp4`;
      } else if (opts.stress && v % 7 === 0 && sources.videos.mov.length) {
        src = sources.videos.mov[v % sources.videos.mov.length]!;
        file = `VID_${i + 1}.MOV`;
      } else {
        src = sources.videos.hd[v % sources.videos.hd.length]!;
        file = `VID_${i + 1}.mp4`;
      }
    } else {
      src = sources.images[images++ % sources.images.length]!;
      file = `IMG_${i + 1}.jpg`;
    }
    const dir = path.join(root, folder);
    if (!folders.has(folder)) {
      await mkdir(dir, { recursive: true });
      folders.add(folder);
    }
    queue.push(copyFile(src, path.join(dir, file)));
    if (queue.length >= 16) await Promise.all(queue.splice(0));
    if ((i + 1) % 2000 === 0) console.log(`  ${i + 1} / ${opts.count} files`);
  }
  await Promise.all(queue);

  // Count every folder level, not only the leaves.
  const allFolders = new Set<string>([""]);
  for (const f of folders) {
    const parts = f.split("/").filter(Boolean);
    for (let k = 1; k <= parts.length; k++) allFolders.add(parts.slice(0, k).join("/"));
  }

  const manifest: LargeManifest = {
    count: opts.count,
    layout: opts.layout,
    stress: opts.stress,
    images,
    videos,
    folders: allFolders.size,
    bytes: await dirSize(root),
    buildMs: Date.now() - started,
    root,
  };
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  console.log(
    `Done: ${manifest.count} files, ${manifest.folders} folders, ${(manifest.bytes / 1e9).toFixed(1)} GB, ${(manifest.buildMs / 1000).toFixed(0)} s`,
  );
  return manifest;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const count = Number(args.count ?? 10001);
  const layout = args.layout === "flat" ? "flat" : "nested";
  if (!Number.isInteger(count) || count < 1) {
    console.error("--count must be a positive integer");
    process.exit(1);
  }
  makeLargeFixture({
    count,
    layout,
    out: path.resolve(typeof args.out === "string" ? args.out : DEFAULT_OUT),
    stress: args.stress === true,
    smooth: args.smooth === true,
    force: args.force === true,
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
