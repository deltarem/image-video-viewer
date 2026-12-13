import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { labelledImage } from "../fixtures/common";
import { keepAwake } from "../support/keepAwake";
import { makeBasicFixture } from "../fixtures/make-basic";
import { makeEdgeFixture, removeEdgeFixture } from "../fixtures/make-edge";
import {
  BIG_FILE_COUNT,
  E2E_DATA_DIR,
  E2E_FIXTURES_DIR,
  E2E_FIXTURES_JSON,
  WIDE_FOLDER_COUNT,
  type E2EFixtures,
} from "./env";

/**
 * Plan T4.7: after all tests, the app's log holds no absolute path. "<path>" marks one that the
 * launcher had to take out, so something tried to log it; that counts as well.
 */
async function checkLogs() {
  const dir = path.join(E2E_DATA_DIR, "logs");
  const names = await readdir(dir);
  if (!names.length) throw new Error("The app wrote no log.");
  const bad: string[] = [];
  for (const name of names)
    for (const line of (await readFile(path.join(dir, name), "utf8")).split("\n"))
      if (/(?<![a-z])[a-z]:[\\/]|\\\\\w|<path>|lmv-/i.test(line)) bad.push(line);
  if (bad.length) throw new Error(`Absolute paths in the log:\n${bad.slice(0, 20).join("\n")}`);
}

export default async function globalSetup() {
  keepAwake();
  await removeEdgeFixture(path.join(E2E_FIXTURES_DIR, "edge"));
  await rm(E2E_FIXTURES_DIR, { recursive: true, force: true });
  await mkdir(E2E_FIXTURES_DIR, { recursive: true });
  await mkdir(E2E_DATA_DIR, { recursive: true });
  const basic = await makeBasicFixture(path.join(E2E_FIXTURES_DIR, "basic"));
  const edge = await makeEdgeFixture(path.join(E2E_FIXTURES_DIR, "edge"));
  const wideRoot = path.join(E2E_FIXTURES_DIR, "wide");
  for (let i = 0; i < WIDE_FOLDER_COUNT; i += 250) {
    await Promise.all(
      Array.from({ length: 250 }, (_, k) =>
        mkdir(path.join(wideRoot, `folder ${i + k}`), { recursive: true }),
      ),
    );
  }
  const bigRoot = path.join(E2E_FIXTURES_DIR, "big");
  const small = await labelledImage("big", { width: 160, height: 120 });
  const perFolder = BIG_FILE_COUNT / 120;
  for (let d = 0; d < 120; d++) {
    const dir = path.join(bigRoot, `year ${2000 + (d % 12)}`, `event ${d}`);
    await mkdir(dir, { recursive: true });
    await Promise.all(
      Array.from({ length: perFolder }, (_, i) =>
        writeFile(path.join(dir, `big-${d}-${i + 1}.jpg`), small),
      ),
    );
  }
  const viewerRoot = path.join(E2E_FIXTURES_DIR, "viewer");
  await mkdir(viewerRoot, { recursive: true });
  await copyFile(
    path.join(edge.root, "video", "long-10min.mp4"),
    path.join(viewerRoot, "a long.mp4"),
  );
  const photo = await labelledImage("12 MP", { width: 4000, height: 3000, hue: 200 });
  await writeFile(path.join(viewerRoot, "b photo.jpg"), photo);
  await writeFile(
    path.join(viewerRoot, "c small.jpg"),
    await labelledImage("small", { width: 300, height: 200 }),
  );
  // Orientation 6: stored as landscape, shown as portrait.
  await writeFile(
    path.join(viewerRoot, "d sideways.jpg"),
    await sharp(photo).withMetadata({ orientation: 6 }).toBuffer(),
  );
  const onlineOnlyRoot = path.join(E2E_FIXTURES_DIR, "online-only");
  await mkdir(onlineOnlyRoot, { recursive: true });
  for (const name of ["cloud.jpg", "local.jpg"])
    await writeFile(path.join(onlineOnlyRoot, name), await labelledImage(name));
  execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "attrib.exe"), [
    "+O",
    path.join(onlineOnlyRoot, "cloud.jpg"),
  ]);
  const fixtures: E2EFixtures = {
    basicRoot: basic.root,
    edgeBase: path.join(E2E_FIXTURES_DIR, "edge"),
    edgeRoot: edge.root,
    deniedFolder: path.join(edge.root, "denied"),
    wideRoot,
    bigRoot,
    viewerRoot,
    onlineOnlyRoot,
  };
  await writeFile(E2E_FIXTURES_JSON, JSON.stringify(fixtures, null, 2));

  return async () => {
    await checkLogs();
    await removeEdgeFixture(fixtures.edgeBase);
    await rm(E2E_FIXTURES_DIR, { recursive: true, force: true });
  };
}
