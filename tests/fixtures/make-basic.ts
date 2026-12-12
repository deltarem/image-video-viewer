// The four-file example from spec 9.4, used as an integration fixture.
// Usage: npx tsx tests/fixtures/make-basic.ts [--out <dir>]
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_OUT, isMain, labelledImage, parseArgs, writeFileEnsured } from "./common";
import { SAMPLE_MOV } from "./make-assets";

export type BasicFixture = {
  root: string;
  /** Relative paths of every media file, in natural order (spec 9.4). */
  files: string[];
  remove: () => Promise<void>;
};

export const BASIC_FILES = ["cover.jpg", "Family/001.jpg", "Trips/001.MOV", "Trips/Beach/001.jpg"];

export async function makeBasicFixture(root?: string): Promise<BasicFixture> {
  const dir = root ?? (await mkdtemp(path.join(os.tmpdir(), "lmv-basic-")));
  await mkdir(dir, { recursive: true });
  await writeFileEnsured(path.join(dir, "cover.jpg"), await labelledImage("cover", { hue: 210 }));
  await writeFileEnsured(
    path.join(dir, "Family", "001.jpg"),
    await labelledImage("Family 001", { hue: 20 }),
  );
  await writeFileEnsured(
    path.join(dir, "Trips", "Beach", "001.jpg"),
    await labelledImage("Beach 001", { hue: 190 }),
  );
  await copyFile(SAMPLE_MOV, path.join(dir, "Trips", "001.MOV"));
  return {
    root: dir,
    files: [...BASIC_FILES],
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const out = typeof args.out === "string" ? args.out : path.join(DEFAULT_OUT, "basic");
  makeBasicFixture(path.resolve(out))
    .then((f) => console.log(`Basic fixture written to ${f.root}`))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
