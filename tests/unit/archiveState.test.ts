// The archive check itself (plan T4.8): it must notice every kind of change, or M2 proves nothing.
import { execFileSync } from "node:child_process";
import { rename, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import { archiveState, differences } from "../checks/archiveState";
import { makeBasicFixture } from "../fixtures/make-basic";

it("notices changed content, times, names and attributes, and nothing else", async () => {
  const fixture = await makeBasicFixture();
  const cover = path.join(fixture.root, "cover.jpg");
  // Whole seconds, so that utimes can put the time back exactly.
  const modified = new Date("2024-05-01T10:00:00Z");
  await utimes(cover, modified, modified);
  try {
    const attrib = (change: string) =>
      execFileSync(path.join(process.env.SystemRoot!, "System32", "attrib.exe"), [change, cover]);
    const before = await archiveState(fixture.root);
    const changes = async () =>
      differences(before, await archiveState(fixture.root)).map((d) => d.split(" (")[0]);
    expect(Object.keys(before)).toHaveLength(7);
    expect(await changes()).toEqual([]);

    await utimes(cover, new Date(), modified);
    expect(await changes()).toEqual([]);
    await utimes(cover, modified, new Date(modified.getTime() + 1000));
    expect(await changes()).toEqual(["changed: cover.jpg"]);
    await utimes(cover, modified, modified);

    attrib("+H");
    expect(await changes()).toEqual(["changed: cover.jpg"]);
    // Listed, but never read.
    attrib("-H");
    attrib("+O");
    expect((await archiveState(fixture.root))["cover.jpg"]).toMatch(/ online-only$/);
    attrib("-O");

    await writeFile(path.join(fixture.root, "new.txt"), "");
    await rename(
      path.join(fixture.root, "Family", "001.jpg"),
      path.join(fixture.root, "Family", "002.jpg"),
    );
    expect((await changes()).sort()).toEqual([
      "added: Family/002.jpg",
      "added: new.txt",
      "removed: Family/001.jpg",
    ]);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});
