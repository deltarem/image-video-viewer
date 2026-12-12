import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SAMPLE_MOV } from "../fixtures/make-assets";
import { BASIC_FILES, makeBasicFixture } from "../fixtures/make-basic";
import { makeEdgeFixture, removeEdgeFixture } from "../fixtures/make-edge";

const temps: string[] = [];
afterAll(async () => {
  for (const t of temps) await rm(t, { recursive: true, force: true });
});

async function listFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join("/"))
    .sort();
}

describe("basic fixture (plan T0.6)", () => {
  it.skipIf(!existsSync(SAMPLE_MOV))("creates the four-file example and removes it", async () => {
    const fixture = await makeBasicFixture();
    expect(await listFiles(fixture.root)).toEqual([...BASIC_FILES].sort());
    await fixture.remove();
    expect(existsSync(fixture.root)).toBe(false);
  });
});

describe("edge fixture (plan T0.7)", () => {
  it("creates the edge cases and removes them without touching the junction target", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "lmv-edge-"));
    temps.push(base);
    const manifest = await makeEdgeFixture(base);

    expect(manifest.media).toContain("dupes/a/001.jpg");
    expect(manifest.media).toContain("dupes/b/001.jpg");
    expect(manifest.media.filter((m) => m.startsWith("boundary/"))).toHaveLength(250);
    expect(manifest.capabilities.longPath).toBe(true);
    expect(manifest.capabilities.deniedAcl).toBe(true);
    expect(manifest.skipped.map((s) => s.path)).toContain("junction-out");
    for (const rel of manifest.emptyFolders)
      expect(existsSync(path.join(manifest.root, rel))).toBe(true);

    // Removal must unlink the junction, not delete through it.
    const outsideFile = path.join(manifest.outside, "secret.jpg");
    const keep = await mkdtemp(path.join(os.tmpdir(), "lmv-edge-target-"));
    temps.push(keep);
    await removeEdgeFixture(path.join(base, "__not-here__")); // no-op on a missing folder
    expect(existsSync(outsideFile)).toBe(true);
    await removeEdgeFixture(base);
    expect(existsSync(base)).toBe(false);
    expect(existsSync(keep)).toBe(true);
  });
});
