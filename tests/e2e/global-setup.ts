import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeBasicFixture } from "../fixtures/make-basic";
import { makeEdgeFixture, removeEdgeFixture } from "../fixtures/make-edge";
import {
  E2E_DATA_DIR,
  E2E_FIXTURES_DIR,
  E2E_FIXTURES_JSON,
  WIDE_FOLDER_COUNT,
  type E2EFixtures,
} from "./env";

export default async function globalSetup() {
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
  const fixtures: E2EFixtures = {
    basicRoot: basic.root,
    edgeBase: path.join(E2E_FIXTURES_DIR, "edge"),
    edgeRoot: edge.root,
    deniedFolder: path.join(edge.root, "denied"),
    wideRoot,
  };
  await writeFile(E2E_FIXTURES_JSON, JSON.stringify(fixtures, null, 2));

  return async () => {
    await removeEdgeFixture(fixtures.edgeBase);
    await rm(E2E_FIXTURES_DIR, { recursive: true, force: true });
  };
}
