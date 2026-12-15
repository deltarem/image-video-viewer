// Stub picker for browser tests (spec 5.2). Selected with MEDIA_VIEWER_PICKER=stub.
// Each pick reads its answer from a JSON file the test writes beforehand:
//   { "status": "selected", "path": "C:\\...", "driveType": "Fixed", "delayMs": 0 }
// and appends the startAt and purpose it received to <file>.calls so tests can check them.
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { appDataDir } from "../config";
import type { FolderPicker, PickPurpose, PickResult } from "./types";

export function stubFile(): string {
  return process.env.MEDIA_VIEWER_PICKER_STUB_FILE ?? path.join(appDataDir(), "picker-stub.json");
}

export class StubFolderPicker implements FolderPicker {
  constructor(private readonly file = stubFile()) {}

  async pick(
    startAt?: string,
    signal?: AbortSignal,
    purpose: PickPurpose = "root",
  ): Promise<PickResult> {
    await appendFile(
      `${this.file}.calls`,
      `${JSON.stringify(purpose === "root" ? { startAt: startAt ?? null } : { startAt: startAt ?? null, purpose })}\n`,
    );
    let answer: PickResult & { delayMs?: number };
    try {
      answer = JSON.parse(await readFile(this.file, "utf8")) as PickResult & { delayMs?: number };
    } catch {
      return { status: "cancelled" };
    }
    if (answer.delayMs) {
      try {
        await sleep(answer.delayMs, undefined, { signal });
      } catch {
        return { status: "cancelled" };
      }
    }
    return answer;
  }
}
