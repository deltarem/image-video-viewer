// Shared settings for browser tests: the launcher runs worker and server with the stub picker.
import os from "node:os";
import path from "node:path";

export const E2E_PORT = Number(process.env.MEDIA_VIEWER_E2E_PORT ?? 3299);
export const E2E_DATA_DIR = path.join(os.tmpdir(), "lmv-e2e-data");
export const E2E_STUB_FILE = path.join(E2E_DATA_DIR, "picker-stub.json");
export const E2E_FIXTURES_DIR = path.join(os.tmpdir(), "lmv-e2e-fixtures");
export const E2E_FIXTURES_JSON = path.join(E2E_FIXTURES_DIR, "fixtures.json");

export type E2EFixtures = {
  basicRoot: string;
  edgeBase: string;
  edgeRoot: string;
  deniedFolder: string;
  /** A root with 5,000 empty subfolders, for tree virtualisation (plan T1.17). */
  wideRoot: string;
  /** 12,000 small photos in 120 folders: long enough to scan that tests can act meanwhile. */
  bigRoot: string;
  /** A 10-minute video, a 12-megapixel photo, a small one and one stored sideways. */
  viewerRoot: string;
  formatsRoot: string;
  /** Two photos, one of them marked offline like a cloud placeholder (spec 6.7). */
  onlineOnlyRoot: string;
  /** 12 photos in December and 12 in June of each of DATED_YEARS, in "even" and "odd" folders. */
  datedRoot: string;
};

export const BIG_FILE_COUNT = 12_000;

export const DATED_YEARS = Array.from({ length: 20 }, (_, i) => 2002 + i);

export const WIDE_FOLDER_COUNT = 5000;
