// U4 signatures, and the file checks of spec 12.1 (the read-time part of U3).
import { mkdtemp, mkdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openOriginal, type CatalogueFile } from "@/server/files/openOriginal";
import { detectType } from "@/server/files/signature";
import { labelledImage } from "../fixtures/common";

const ftyp = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0`, "latin1");
const atom = (name: string) => Buffer.from(`\0\0\0\x08${name}\0\0\0\0\0\0\0\0`, "latin1");

describe("file signatures (U4)", () => {
  it.each([
    ["JPEG", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
    ["PNG", Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\r", "latin1"), "image/png"],
    ["WebP", Buffer.from("RIFF\x10\0\0\0WEBPVP8 ", "latin1"), "image/webp"],
    ["GIF87a", Buffer.from("GIF87a....", "latin1"), "image/gif"],
    ["GIF89a", Buffer.from("GIF89a....", "latin1"), "image/gif"],
    ["MP4", ftyp("isom"), "video/mp4"],
    ["M4V", ftyp("M4V "), "video/mp4"],
    ["MOV", ftyp("qt  "), "video/quicktime"],
    ["old MOV (moov)", atom("moov"), "video/quicktime"],
    ["old MOV (mdat)", atom("mdat"), "video/quicktime"],
    ["old MOV (wide)", atom("wide"), "video/quicktime"],
    ["old MOV (free)", atom("free"), "video/quicktime"],
    ["old MOV (skip)", atom("skip"), "video/quicktime"],
    ["WebM", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]), "video/webm"],
  ])("recognises %s", (_name, head, mime) => {
    expect(detectType(head)?.mime).toBe(mime);
  });

  it.each([
    ["text", Buffer.from("this is plain text")],
    ["an empty file", Buffer.alloc(0)],
    ["two bytes of a JPEG", Buffer.from([0xff, 0xd8])],
    ["a RIFF that is not WebP", Buffer.from("RIFF\x10\0\0\0WAVEfmt ", "latin1")],
    ["a Windows program", Buffer.from("MZ\x90\0\x03\0\0\0", "latin1")],
    ["HTML", Buffer.from("<!DOCTYPE html>")],
  ])("rejects %s", (_name, head) => {
    expect(detectType(head)).toBeNull();
  });
});

describe("opening originals (spec 12.1)", () => {
  let base: string;
  let root: string;
  const local = async () => false;

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "lmv-open-"));
    root = path.join(base, "Photos");
    await mkdir(path.join(root, "Trips"), { recursive: true });
    await writeFile(path.join(root, "Trips", "a.jpg"), await labelledImage("a"));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  async function entry(relativeFolder = "Trips", name = "a.jpg"): Promise<CatalogueFile> {
    const st = await stat(path.join(root, relativeFolder, name), { bigint: true });
    return {
      canonicalPath: root,
      relativeFolder,
      name,
      sizeBytes: Number(st.size),
      mtimeMs: Number(st.mtimeMs),
      fileDev: String(st.dev),
      fileIno: String(st.ino),
    };
  }

  it("opens an unchanged file and reports its real type", async () => {
    const opened = await openOriginal(await entry(), local);
    expect(opened.type).toEqual({ mime: "image/jpeg", kind: "image" });
    await opened.handle.close();
  });

  it("trusts the content over the extension", async () => {
    await writeFile(
      path.join(root, "Trips", "png.jpg"),
      await labelledImage("p", { format: "png" }),
    );
    const opened = await openOriginal(await entry("Trips", "png.jpg"), local);
    expect(opened.type.mime).toBe("image/png");
    await opened.handle.close();
  });

  it("never opens an online-only file", async () => {
    // A path that does not exist: reaching the file system would give file_unavailable.
    const file = { ...(await entry()), name: "missing.jpg" };
    await expect(openOriginal(file, async () => true)).rejects.toMatchObject({
      code: "online_only",
    });
  });

  it("refuses a deleted, edited or replaced file", async () => {
    const file = await entry();
    const full = path.join(root, "Trips", "a.jpg");
    await writeFile(full, await labelledImage("changed"));
    await expect(openOriginal(file, local)).rejects.toMatchObject({ code: "file_unavailable" });

    const now = await entry();
    await rename(full, `${full}.old`);
    await writeFile(full, await labelledImage("changed"));
    // Same name, size and place, but another file.
    await expect(
      openOriginal({ ...(await entry()), fileIno: now.fileIno }, local),
    ).rejects.toMatchObject({ code: "file_unavailable" });
    await rm(full);
    await expect(openOriginal(now, local)).rejects.toMatchObject({ code: "file_unavailable" });
  });

  it("refuses a folder that was swapped for a junction, even to identical content", async () => {
    const file = await entry();
    const outside = path.join(base, "Outside");
    await rename(path.join(root, "Trips"), outside);
    await symlink(outside, path.join(root, "Trips"), "junction");
    // Same file identity as scanned: only the path check can catch this.
    expect(String((await stat(path.join(root, "Trips", "a.jpg"), { bigint: true })).ino)).toBe(
      file.fileIno,
    );
    await expect(openOriginal(file, local)).rejects.toMatchObject({ code: "file_unavailable" });
  });

  it("refuses a path that climbs out of the root", async () => {
    await writeFile(path.join(base, "secret.jpg"), await labelledImage("s"));
    const file = await entry("..", "secret.jpg");
    await expect(openOriginal(file, local)).rejects.toMatchObject({ code: "file_unavailable" });
  });

  it("refuses unknown content", async () => {
    await writeFile(path.join(root, "Trips", "x.jpg"), "plain text");
    await expect(openOriginal(await entry("Trips", "x.jpg"), local)).rejects.toMatchObject({
      code: "unsupported_media",
    });
  });
});
