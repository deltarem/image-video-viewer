// U4 signatures, and the file checks of spec 12.1 (the read-time part of U3).
import { mkdtemp, mkdir, open, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openOriginal, type CatalogueFile } from "@/server/files/openOriginal";
import { isProtected } from "@/server/files/protection";
import { detectType } from "@/server/files/signature";
import { labelledImage } from "../fixtures/common";

const ftyp = (brand: string) => Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0`, "latin1");
const atom = (name: string) => Buffer.from(`\0\0\0\x08${name}\0\0\0\0\0\0\0\0`, "latin1");

/** Transport stream packets of the given size, the first one after `start` bytes. */
function packets(size: number, start: number): Buffer {
  const data = Buffer.alloc(size * 6, 0xff);
  for (let at = start; at < data.length; at += size) data[at] = 0x47;
  return data;
}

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
    ["WebM", Buffer.from("\x1a\x45\xdf\xa3\x9fB\x82\x84webm", "latin1"), "video/webm"],
    [
      "Matroska",
      Buffer.from("\x1a\x45\xdf\xa3\x9fB\x82\x88matroska", "latin1"),
      "video/x-matroska",
    ],
    ["3GP", ftyp("3gp6"), "video/mp4"],
    ["AVI", Buffer.from("RIFF\x10\0\0\0AVI LIST", "latin1"), "video/x-msvideo"],
    ["WMV", Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex"), "video/x-ms-asf"],
    ["MPEG program stream", Buffer.from("000001ba44000400", "hex"), "video/mpeg"],
    ["bare MPEG video", Buffer.from("000001b35002d033", "hex"), "video/mpeg"],
    ["FLV", Buffer.from("FLV\x01\x05\0\0\0\x09", "latin1"), "video/x-flv"],
    ["Ogg with Theora", Buffer.from("OggS\0\x02............\x80theora", "latin1"), "video/ogg"],
    [
      "MXF after a run-in",
      Buffer.concat([Buffer.alloc(300), Buffer.from("060e2b34020501010d0102010102", "hex")]),
      "application/mxf",
    ],
    ["transport stream", packets(188, 0), "video/mp2t"],
    ["camera transport stream", packets(192, 4), "video/mp2t"],
    ["transport stream cut in the middle of a packet", packets(188, 57), "video/mp2t"],
  ])("recognises %s", (_name, head, mime) => {
    expect(detectType(head)?.mime).toBe(mime);
  });

  it.each([
    ["text", Buffer.from("this is plain text")],
    ["an empty file", Buffer.alloc(0)],
    ["two bytes of a JPEG", Buffer.from([0xff, 0xd8])],
    ["TypeScript", Buffer.from("import { G } from 'GGG';\n".repeat(200))],
    ["four packets only", packets(188, 0).subarray(0, 4 * 188)],
    ["Ogg music", Buffer.from("OggS\0\x02............\x01vorbis", "latin1")],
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

describe("copy protection (spec 11.4), on files built from the documented structure", () => {
  const box = (type: string, ...content: Buffer[]) => {
    const body = Buffer.concat(content);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  /** A box whose size needs 64 bits, as for films above 4 GB. */
  const longBox = (type: string, body: Buffer) => {
    const head = Buffer.alloc(16);
    head.writeUInt32BE(1);
    head.write(type, 4, "latin1");
    head.writeBigUInt64BE(BigInt(body.length + 16), 8);
    return Buffer.concat([head, body]);
  };
  const track = (entry: string) =>
    box(
      "trak",
      box("tkhd", Buffer.alloc(84)),
      box(
        "mdia",
        box("minf", box("stbl", box("stsd", Buffer.alloc(8), box(entry, Buffer.alloc(70))))),
      ),
    );
  const film = (...entries: string[]) =>
    Buffer.concat([
      box("ftyp", Buffer.from("M4V ")),
      longBox("mdat", Buffer.from("drmi encv drms enca".repeat(20))),
      box("moov", box("mvhd", Buffer.alloc(100)), ...entries.map(track)),
    ]);
  const asf = (id: string) =>
    Buffer.concat([
      Buffer.from("3026b2758e66cf11a6d900aa0062ce6c", "hex"),
      Buffer.alloc(200),
      Buffer.from(id, "hex"),
      Buffer.alloc(50),
    ]);

  it.each([
    ["an ordinary film", "video/mp4", film("avc1", "mp4a"), false],
    ["an iTunes film", "video/mp4", film("drmi", "drms"), true],
    ["an iTunes film with free pictures", "video/mp4", film("avc1", "drms"), true],
    ["Common Encryption", "video/quicktime", film("encv", "enca"), true],
    ["an ordinary WMV", "video/x-ms-asf", asf("00"), false],
    ["a WMV with licence", "video/x-ms-asf", asf("fbb3112223bdd211b4b700a0c955fc6e"), true],
    [
      "a WMV with newer protection",
      "video/x-ms-asf",
      asf("14e68a292226174cb935dae07ee9289c"),
      true,
    ],
    ["boxes that make no sense", "video/mp4", Buffer.alloc(500), false],
    ["a box larger than the file", "video/mp4", film("avc1").subarray(0, 600), false],
  ])("%s", async (_name, mime, data, expected) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lmv-protect-"));
    const file = path.join(dir, "film");
    await writeFile(file, data);
    const handle = await open(file);
    try {
      expect(await isProtected(handle, mime, data.length)).toBe(expected);
    } finally {
      await handle.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
