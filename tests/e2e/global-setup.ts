import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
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
    onlineOnlyRoot,
  };
  await writeFile(E2E_FIXTURES_JSON, JSON.stringify(fixtures, null, 2));

  return async () => {
    await removeEdgeFixture(fixtures.edgeBase);
    await rm(E2E_FIXTURES_DIR, { recursive: true, force: true });
  };
}
