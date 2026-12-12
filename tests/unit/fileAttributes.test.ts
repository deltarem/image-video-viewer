import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FILE_ATTRIBUTE_DIRECTORY,
  FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
  getFileAttributes,
  getFileAttributesAsync,
  isOnlineOnly,
  isOnlineOnlyAttributes,
} from "@/shared/fileAttributes";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-attrs-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("fileAttributes (spec 6.7)", () => {
  it("reads attributes of a local file and folder", async () => {
    const file = path.join(dir, "local.jpg");
    await writeFile(file, "x");
    const attrs = getFileAttributes(file);
    expect(attrs).not.toBeNull();
    expect(attrs! & FILE_ATTRIBUTE_DIRECTORY).toBe(0);
    expect(isOnlineOnly(file)).toBe(false);
    expect(getFileAttributes(dir)! & FILE_ATTRIBUTE_DIRECTORY).toBe(FILE_ATTRIBUTE_DIRECTORY);
  });

  it("returns null for a missing path", () => {
    expect(getFileAttributes(path.join(dir, "missing.jpg"))).toBeNull();
    expect(isOnlineOnly(path.join(dir, "missing.jpg"))).toBe(false);
  });

  it("works for paths longer than 260 characters", async () => {
    const deep = path.join(
      dir,
      ...Array.from({ length: 8 }, (_, i) => `long-folder-name-segment-number-${i}`),
    );
    await mkdir(deep, { recursive: true });
    const file = path.join(deep, "deep.jpg");
    await writeFile(file, "x");
    expect(file.length).toBeGreaterThan(260);
    expect(getFileAttributes(file)).not.toBeNull();
  });

  it("async variant matches the sync result", async () => {
    const file = path.join(dir, "async.jpg");
    await writeFile(file, "x");
    expect(await getFileAttributesAsync(file)).toBe(getFileAttributes(file));
    expect(await getFileAttributesAsync(path.join(dir, "nope"))).toBeNull();
  });

  it("classifies placeholder attribute bits as online-only", () => {
    expect(isOnlineOnlyAttributes(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | 0x20)).toBe(true);
    expect(isOnlineOnlyAttributes(0x1000)).toBe(true);
    expect(isOnlineOnlyAttributes(0x20)).toBe(false);
  });
});
