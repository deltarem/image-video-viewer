// T1.6: the stub and the real Windows picker satisfy the same contract (spec 5.2).
// The real picker opens dialogs on screen, so it only runs with LMV_REAL_PICKER=1 (manual check M1).
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StubFolderPicker } from "@/server/picker/stubPicker";
import { parsePickerOutput, type PickResult } from "@/server/picker/types";
import { WindowsFolderPicker } from "@/server/picker/windowsPicker";
import {
  isOpen,
  isTopMost,
  pressCancel,
  pressOk,
  waitForPickerDialog,
} from "../support/dialogDriver";

let dir: string;
let unicodeFolder: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "lmv-picker-"));
  unicodeFolder = path.join(dir, "Ünïcödé фото 写真");
  await mkdir(unicodeFolder);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The contract: cancel gives "cancelled"; OK at a start folder gives that folder and a drive type. */
type Driver = {
  pickAndCancel: (startAt: string) => Promise<PickResult>;
  pickAndOk: (startAt: string) => Promise<PickResult>;
};

function contract(name: string, driver: Driver, enabled = true) {
  describe.skipIf(!enabled)(`${name} picker contract`, () => {
    it("returns cancelled when the user cancels", async () => {
      expect(await driver.pickAndCancel(unicodeFolder)).toEqual({ status: "cancelled" });
    });

    it("returns the chosen folder intact, including non-ASCII names", async () => {
      expect(await driver.pickAndOk(unicodeFolder)).toEqual({
        status: "selected",
        path: unicodeFolder,
        driveType: "Fixed",
      });
    });
  });
}

// The stub's answer is a file it reads when pick() runs, so it is written first.
const stubFilePath = () => path.join(dir, "stub.json");
contract("stub", {
  pickAndCancel: async (startAt) => {
    await writeFile(stubFilePath(), JSON.stringify({ status: "cancelled" }));
    return new StubFolderPicker(stubFilePath()).pick(startAt);
  },
  pickAndOk: async (startAt) => {
    await writeFile(
      stubFilePath(),
      JSON.stringify({ status: "selected", path: startAt, driveType: "Fixed" }),
    );
    return new StubFolderPicker(stubFilePath()).pick(startAt);
  },
});

// The real dialog opens at startAt; pressing OK with nothing else chosen returns that folder.
async function withDialog(startAt: string, press: (dialog: unknown) => void): Promise<PickResult> {
  const result = new WindowsFolderPicker().pick(startAt);
  const dialog = await waitForPickerDialog();
  await new Promise((r) => setTimeout(r, 500));
  press(dialog);
  return result;
}
contract(
  "Windows",
  {
    pickAndCancel: (startAt) => withDialog(startAt, pressCancel),
    pickAndOk: (startAt) => withDialog(startAt, pressOk),
  },
  process.env.LMV_REAL_PICKER === "1",
);

describe.skipIf(process.env.LMV_REAL_PICKER !== "1")("Windows picker extras", () => {
  it("opens on top of other windows, and closes when the request is aborted", async () => {
    const page = new AbortController();
    const result = new WindowsFolderPicker().pick(unicodeFolder, page.signal);
    const dialog = await waitForPickerDialog();
    const topMost = isTopMost(dialog);
    page.abort();
    expect(await result).toEqual({ status: "cancelled" });
    await expect.poll(() => isOpen(dialog)).toBe(false);
    expect(topMost).toBe(true);
  });

  it("asks where to save a video, with its own title", async () => {
    const result = new WindowsFolderPicker().pick(unicodeFolder, undefined, "export");
    const dialog = await waitForPickerDialog(20_000, ["Choose where to save the video"]);
    await new Promise((r) => setTimeout(r, 500));
    pressOk(dialog);
    expect(await result).toEqual({ status: "selected", path: unicodeFolder, driveType: "Fixed" });
  });
});

describe("stub picker extras", () => {
  it("records the start folder it was given (for Retry)", async () => {
    const file = path.join(dir, "calls.json");
    await writeFile(file, JSON.stringify({ status: "cancelled" }));
    const picker = new StubFolderPicker(file);
    await picker.pick();
    await picker.pick("C:\\Photos");
    const calls = (await readFile(`${file}.calls`, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(calls).toEqual([{ startAt: null }, { startAt: "C:\\Photos" }]);
  });

  it("records the purpose when it is not the root picker", async () => {
    const file = path.join(dir, "purpose.json");
    await writeFile(file, JSON.stringify({ status: "cancelled" }));
    const picker = new StubFolderPicker(file);
    await picker.pick("C:\\Videos", undefined, "export");
    await picker.pick(undefined, undefined, "root");
    const calls = (await readFile(`${file}.calls`, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(calls).toEqual([{ startAt: "C:\\Videos", purpose: "export" }, { startAt: null }]);
  });
});

describe("parsePickerOutput", () => {
  it.each([
    ['{"status":"cancelled"}', { status: "cancelled" }],
    [
      'noise\r\n{"status":"selected","path":"D:\\\\P","driveType":"Removable"}\r\n',
      { status: "selected", path: "D:\\P", driveType: "Removable" },
    ],
    ['{"status":"error","message":"x"}', { status: "error", message: "x" }],
    ["", { status: "error", message: "unreadable picker output" }],
    ['{"status":"selected"}', { status: "error", message: "unreadable picker output" }],
  ])("%j", (out, expected) => {
    expect(parsePickerOutput(out)).toEqual(expected);
  });
});
