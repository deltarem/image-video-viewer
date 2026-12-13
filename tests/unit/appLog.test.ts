// The app's log (T4.7, spec 4.1 and 13): one file per day, 7 days kept, no absolute paths.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createLog, withoutPaths } from "../../scripts/app-log.mjs";

describe("withoutPaths", () => {
  const known = { "<app>": "C:\\Apps\\Viewer", "<data>": "C:\\Users\\me\\Local Media" };
  it.each([
    ["ENOENT, open 'D:\\My Photos (old)\\it's me.jpg' now", "ENOENT, open '<path>"],
    ["at f (C:\\Apps\\Viewer\\dist\\worker.js:10:2)", "at f (<app>\\dist\\worker.js:10:2)"],
    ["at file:///C:/Apps/Viewer/x.mjs:1", "at file:///<app>/x.mjs:1"],
    ['{"dir":"c:\\\\apps\\\\viewer"}', '{"dir":"<app>"}'],
    ["C:\\Apps\\Viewer2\\a", "<path>"],
    ["lost \\\\server\\share\\a.jpg", "lost <path>"],
    ["read C:/Users/me/Local Media/logs, then E:\\x", "read <data>/logs, then <path>"],
    ["ready at http://127.0.0.1:3210/", "ready at http://127.0.0.1:3210/"],
    ["scan r_x1 gen 2: walked in 120 ms", "scan r_x1 gen 2: walked in 120 ms"],
    ["error on /api/folders/f_1/media: Error", "error on /api/folders/f_1/media: Error"],
  ])("%s", (line, expected) => {
    expect(withoutPaths(line, known)).toBe(expected);
  });
});

describe("createLog", () => {
  let dir: string;
  let terminal: MockInstance<typeof console.log>;
  beforeEach(async () => {
    dir = path.join(await mkdtemp(path.join(os.tmpdir(), "lmv-log-")), "logs");
    terminal = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(path.dirname(dir), { recursive: true, force: true });
  });

  it("starts a file per day and keeps seven", async () => {
    let now = new Date(2026, 1, 25, 23, 59);
    const print = createLog(dir, {}, () => now);
    print("worker", "ready");
    await writeFile(path.join(dir, "notes.txt"), "not ours");
    for (let i = 0; i < 9; i++) {
      now = new Date(2026, 1, 26 + i, 8);
      print("worker", `day ${i}`);
    }
    expect((await readdir(dir)).sort()).toEqual([
      "app-20260228.log",
      "app-20260301.log",
      "app-20260302.log",
      "app-20260303.log",
      "app-20260304.log",
      "app-20260305.log",
      "app-20260306.log",
      "notes.txt",
    ]);
    expect(await readFile(path.join(dir, "app-20260306.log"), "utf8")).toMatch(
      /^\S+Z \[worker\] day 8\n$/,
    );
  });

  it("writes to the terminal and the file, and goes on when the file cannot be written", async () => {
    createLog(dir)("server", "cannot open F:\\Photos\\a.jpg");
    const [name] = await readdir(dir);
    const line = "[server] cannot open <path>";
    expect(await readFile(path.join(dir, name!), "utf8")).toContain(`${line}\n`);
    expect(terminal).toHaveBeenLastCalledWith(line);

    const blocked = path.join(dir, "file");
    await writeFile(blocked, "");
    createLog(blocked)("server", "still fine");
    expect(terminal).toHaveBeenLastCalledWith("[server] still fine");
  });
});
