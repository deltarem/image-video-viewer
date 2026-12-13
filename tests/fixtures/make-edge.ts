// Edge-case archive for scanner, sorting, safety and viewer tests (plan T0.7).
// Usage: npx tsx tests/fixtures/make-edge.ts [--out <dir>] [--remove]
//
// Layout: <out>/root is the archive; <out>/outside holds the target of a junction that points
// out of the root, so path-containment checks can be tested without touching real data.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { DEFAULT_OUT, isMain, labelledImage, parseArgs, toPosix, writeFileEnsured } from "./common";
import { SAMPLE_MOV, SAMPLE_MP4 } from "./make-assets";
import { ffmpeg, ffmpegEncoders, findFfmpeg } from "./tools";

const execFileAsync = promisify(execFile);

export type EdgeManifest = {
  root: string;
  outside: string;
  /** Media files the scanner should list, relative to root, posix separators. */
  media: string[];
  /** Media entries whose thumbnail or playback is expected to fail. */
  broken: string[];
  skipped: { path: string; entryKind: "folder" | "file"; reason: "access_denied" | "link" }[];
  ignored: string[];
  emptyFolders: string[];
  capabilities: {
    video: boolean;
    hevc: boolean;
    vp9: boolean;
    symlink: boolean;
    deniedAcl: boolean;
    longPath: boolean;
  };
};

const MANIFEST = "edge-manifest.json";

// Full paths: under Git Bash, "whoami" on PATH is the Unix coreutils tool, not whoami.exe.
const SYSTEM32 = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");

async function currentUserSid(): Promise<string> {
  const { stdout } = await execFileAsync(
    path.join(SYSTEM32, "whoami.exe"),
    ["/user", "/fo", "csv", "/nh"],
    {
      windowsHide: true,
    },
  );
  const sid = /"(S-1-[\d-]+)"/.exec(stdout)?.[1];
  if (!sid) throw new Error("Could not read the current user's SID from whoami.");
  return sid;
}

async function icacls(args: string[]): Promise<void> {
  await execFileAsync(path.join(SYSTEM32, "icacls.exe"), args, { windowsHide: true });
}

export async function makeEdgeFixture(base: string): Promise<EdgeManifest> {
  await removeEdgeFixture(base);
  const root = path.join(base, "root");
  const outside = path.join(base, "outside");
  const media: string[] = [];
  const broken: string[] = [];
  const skipped: EdgeManifest["skipped"] = [];
  const ignored: string[] = [];
  const emptyFolders: string[] = [];

  const img = async (
    rel: string,
    label = path.basename(rel),
    opts: Parameters<typeof labelledImage>[1] = {},
  ) => {
    await writeFileEnsured(path.join(root, rel), await labelledImage(label, opts));
    media.push(toPosix(rel));
  };

  // Empty folders, including a nested chain.
  for (const rel of ["empty", "empty-parent/empty-child"]) {
    await mkdir(path.join(root, rel), { recursive: true });
    emptyFolders.push(rel);
  }
  emptyFolders.push("empty-parent");

  // Duplicate names in different folders.
  await img("dupes/a/001.jpg", "dupe a");
  await img("dupes/b/001.jpg", "dupe b");

  // Mixed-case and alias extensions.
  await img("case/UPPER.JPG");
  await img("case/Mixed.JpEg");
  await img("case/alias.jpe");
  await img("case/photo.PNG", "PNG", { format: "png" });
  await img("case/pic.WebP", "WebP", { format: "webp" });
  await img("case/still.GIF", "GIF", { format: "gif" });

  // Natural ordering.
  for (const n of ["2.jpg", "10.jpg", "001.jpg", "1.jpg", "img9.jpg", "img10.jpg"])
    await img(`natural/${n}`);

  // Non-ASCII names.
  await img("unicode/Ünïcödé fötö.jpg", "Unicode");
  await img("unicode/фото/写真.jpg", "CJK");

  // Single-item folder.
  await img("single/only.jpg");

  // 250 images in one folder for the 100/101 page boundary.
  const small = await labelledImage("page", { width: 320, height: 240 });
  for (let i = 1; i <= 250; i++) {
    const rel = `boundary/img-${String(i).padStart(3, "0")}.jpg`;
    await writeFileEnsured(
      path.join(root, rel),
      i % 50 === 0 ? await labelledImage(`#${i}`, { width: 320, height: 240 }) : small,
    );
    media.push(rel);
  }

  // Animated images: thumbnails must use the first frame only.
  const frame = (hue: number) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background: `hsl(${hue},60%,50%)` } })
      .png()
      .toBuffer();
  const frames = await Promise.all([frame(0), frame(120), frame(240)]);
  const animated = sharp(frames, { join: { animated: true } });
  await writeFileEnsured(
    path.join(root, "animated/anim.gif"),
    await animated.clone().gif({ delay: 200 }).toBuffer(),
  );
  await writeFileEnsured(
    path.join(root, "animated/anim.webp"),
    await animated.clone().webp({ delay: 200 }).toBuffer(),
  );
  media.push("animated/anim.gif", "animated/anim.webp");

  // Broken and mismatched files. They are listed as media by extension; reads must fail safely.
  const jpeg = await labelledImage("truncated");
  await writeFileEnsured(
    path.join(root, "broken/truncated.jpg"),
    jpeg.subarray(0, Math.floor(jpeg.length / 3)),
  );
  await writeFileEnsured(path.join(root, "broken/zero.jpg"), Buffer.alloc(0));
  await writeFileEnsured(
    path.join(root, "broken/png-named.jpg"),
    await labelledImage("PNG as JPG", { format: "png" }),
  );
  await writeFileEnsured(
    path.join(root, "broken/not-video.mp4"),
    "this is plain text, not a video\n",
  );
  media.push(
    "broken/truncated.jpg",
    "broken/zero.jpg",
    "broken/png-named.jpg",
    "broken/not-video.mp4",
  );
  // truncated.jpg is not among them: the part that is there can be shown.
  broken.push("broken/zero.jpg", "broken/not-video.mp4");

  // Files the scanner must ignore.
  await writeFileEnsured(path.join(root, "ignored/readme.txt"), "not media\n");
  await writeFileEnsured(path.join(root, "ignored/raw.CR2"), Buffer.from("not supported"));
  await writeFileEnsured(path.join(root, "ignored/photo.heic"), Buffer.from("not supported"));
  // What macOS leaves next to a photo on a drive it did not format.
  await writeFileEnsured(
    path.join(root, "ignored/._photo.jpg"),
    Buffer.concat([Buffer.from("0005160700020000", "hex"), Buffer.alloc(4088)]),
  );
  ignored.push(
    "ignored/readme.txt",
    "ignored/raw.CR2",
    "ignored/photo.heic",
    "ignored/._photo.jpg",
  );

  // A path longer than 260 characters.
  let longPath = false;
  {
    const segment = "a-fairly-long-folder-name-for-path-length-tests";
    const rel = path.join(
      "long",
      ...Array.from({ length: 6 }, (_, i) => `${segment}-${i}`),
      "deep.jpg",
    );
    try {
      await writeFileEnsured(path.join(root, rel), await labelledImage("deep"));
      longPath = path.join(root, rel).length > 260;
      media.push(toPosix(rel));
    } catch (err) {
      console.warn(`Long path not created: ${(err as Error).message}`);
    }
  }

  // Videos (need FFmpeg).
  const caps = { video: false, hevc: false, vp9: false };
  if (findFfmpeg() && existsSync(SAMPLE_MOV) && existsSync(SAMPLE_MP4)) {
    caps.video = true;
    const encoders = await ffmpegEncoders();
    await mkdir(path.join(root, "video"), { recursive: true });
    await copyFile(SAMPLE_MP4, path.join(root, "case/clip.Mp4"));
    await copyFile(SAMPLE_MP4, path.join(root, "case/movie.m4v"));
    await copyFile(SAMPLE_MOV, path.join(root, "video/h264.mov"));
    media.push("case/clip.Mp4", "case/movie.m4v", "video/h264.mov");
    await mkdir(path.join(root, "single-video"), { recursive: true });
    await copyFile(SAMPLE_MP4, path.join(root, "single-video/only.mp4"));
    media.push("single-video/only.mp4");
    // Ten-minute clip for seeking tests; low resolution keeps generation fast.
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=5:duration=600",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=600",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "32",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "64k",
      "-movflags",
      "+faststart",
      "-shortest",
      path.join(root, "video/long-10min.mp4"),
    ]);
    media.push("video/long-10min.mp4");
    if (encoders.has("libx265")) {
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=640x360:rate=25:duration=2",
        "-c:v",
        "libx265",
        "-preset",
        "ultrafast",
        "-tag:v",
        "hvc1",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "mov",
        path.join(root, "video/hevc.mov"),
      ]);
      media.push("video/hevc.mov");
      caps.hevc = true;
    }
    if (encoders.has("libvpx-vp9")) {
      await ffmpeg([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=640x360:rate=25:duration=2",
        "-c:v",
        "libvpx-vp9",
        "-deadline",
        "realtime",
        "-b:v",
        "500k",
        path.join(root, "video/vp9.webm"),
      ]);
      media.push("video/vp9.webm");
      caps.vp9 = true;
    }
    // Sound plays but no picture appears, and no error event fires (spike S4, test E10).
    const tone = ["-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-shortest"];
    const clip = ["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=3"];
    const unplayable = {
      "mpeg4.mp4": ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "aac"],
      "prores.mov": ["-c:v", "prores_ks", "-c:a", "pcm_s16le"],
    };
    for (const [name, codecs] of Object.entries(unplayable)) {
      await mkdir(path.join(root, "unplayable"), { recursive: true });
      await ffmpeg([...clip, ...tone, ...codecs, path.join(root, "unplayable", name)]);
      media.push(`unplayable/${name}`);
    }
    // Pages of 100 that begin and end with a video (test E4).
    for (let i = 1; i <= 205; i++) {
      const name = `mixed/item-${String(i).padStart(3, "0")}`;
      const video = i === 101 || i === 200;
      const rel = `${name}.${video ? "mp4" : "jpg"}`;
      if (video) await copyFile(SAMPLE_MP4, path.join(root, rel));
      else
        await writeFileEnsured(
          path.join(root, rel),
          i === 100 || i === 201 ? await labelledImage(`#${i}`) : small,
        );
      media.push(rel);
    }
  } else {
    console.warn("FFmpeg or sample assets missing: video entries skipped.");
  }

  // Junction to a folder outside the root (no admin needed).
  await writeFileEnsured(path.join(outside, "secret.jpg"), await labelledImage("outside"));
  await symlink(outside, path.join(root, "junction-out"), "junction");
  skipped.push({ path: "junction-out", entryKind: "folder", reason: "link" });

  // File symlink (needs Developer Mode or admin).
  let symlinkOk = false;
  try {
    await mkdir(path.join(root, "links"), { recursive: true });
    await symlink(
      path.join(root, "natural", "2.jpg"),
      path.join(root, "links", "link.jpg"),
      "file",
    );
    symlinkOk = true;
  } catch (err) {
    console.warn(`File symlink not created: ${(err as Error).message}`);
  }
  if (symlinkOk) skipped.push({ path: "links/link.jpg", entryKind: "file", reason: "link" });

  // Folder the current user cannot list.
  let deniedAcl = false;
  const denied = path.join(root, "denied");
  await writeFileEnsured(path.join(denied, "hidden.jpg"), await labelledImage("hidden"));
  try {
    await icacls([denied, "/deny", `*${await currentUserSid()}:(OI)(CI)(RX)`]);
    deniedAcl = true;
    skipped.push({ path: "denied", entryKind: "folder", reason: "access_denied" });
  } catch (err) {
    console.warn(`Deny ACL not applied: ${(err as Error).message}`);
    media.push("denied/hidden.jpg");
  }

  const manifest: EdgeManifest = {
    root,
    outside,
    media: media.sort(),
    broken,
    skipped,
    ignored,
    emptyFolders,
    capabilities: { ...caps, symlink: symlinkOk, deniedAcl, longPath },
  };
  await writeFile(path.join(base, MANIFEST), JSON.stringify(manifest, null, 2));
  return manifest;
}

/** Removes the fixture. Clears the deny ACL and unlinks links first so nothing outside is touched. */
export async function removeEdgeFixture(base: string): Promise<void> {
  const root = path.join(base, "root");
  if (!existsSync(base)) return;
  const denied = path.join(root, "denied");
  if (existsSync(denied)) {
    try {
      await icacls([denied, "/remove:d", `*${await currentUserSid()}`]);
    } catch (err) {
      console.warn(`Could not clear the deny ACL: ${(err as Error).message}`);
    }
  }
  for (const link of [path.join(root, "junction-out"), path.join(root, "links", "link.jpg")]) {
    try {
      const st = await lstat(link);
      if (st.isSymbolicLink()) {
        if (link.endsWith("junction-out")) await rmdir(link).catch(() => unlink(link));
        else await unlink(link);
      }
    } catch {
      // not present
    }
  }
  await rm(base, { recursive: true, force: true });
}

export async function readEdgeManifest(base: string): Promise<EdgeManifest> {
  return JSON.parse(await readFile(path.join(base, MANIFEST), "utf8")) as EdgeManifest;
}

if (isMain("make-edge")) {
  const args = parseArgs(process.argv.slice(2));
  const base = path.resolve(
    typeof args.out === "string" ? args.out : path.join(DEFAULT_OUT, "edge"),
  );
  const run = args.remove
    ? removeEdgeFixture(base).then(() => console.log(`Removed ${base}`))
    : makeEdgeFixture(base).then((m) => {
        console.log(`Edge fixture written to ${m.root}`);
        console.log(
          `  media: ${m.media.length}, skipped: ${m.skipped.length}, ignored: ${m.ignored.length}`,
        );
        console.log(`  capabilities: ${JSON.stringify(m.capabilities)}`);
      });
  run.catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
