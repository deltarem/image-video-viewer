// Real processes (need `npm run build`):
//  T1.1  the launcher starts worker and server, and "stop" leaves no processes and no catalogue.
//  T1.11 killing the worker mid-scan and starting it again produces a complete new generation.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openCatalogue, type Db } from "@/server/db/open";
import { sessionWithRoot } from "../support/catalogue";

const execFileAsync = promisify(execFile);
const built = existsSync(".next/BUILD_ID") && existsSync("dist/worker.js");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function childPids(parent: number): Promise<number[]> {
  const ps = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await execFileAsync(ps, [
    "-NoProfile",
    "-Command",
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${parent}' | ForEach-Object { $_.ProcessId }`,
  ]);
  return stdout.split(/\s+/).filter(Boolean).map(Number);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function waitForLine(child: ChildProcess, pattern: RegExp, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for ${pattern}\n${buffer}`)),
      timeoutMs,
    );
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      buffer += d;
      const m = pattern.exec(buffer);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
  });
}

describe.skipIf(!built)("launcher (T1.1)", () => {
  it("starts both processes, then stops them and deletes the catalogue", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "lmv-launch-"));
    let stop = async () => {};
    try {
      // A catalogue left behind by a crash must be gone after start.
      const stale = openCatalogue(path.join(dataDir, "catalogue.db"));
      stale.exec("CREATE TABLE leftover (x)");
      stale.close();

      const port = 3298;
      const launcher = spawn(
        process.execPath,
        ["scripts/launcher.mjs", "--no-browser", "--port", String(port)],
        {
          env: { ...process.env, MEDIA_VIEWER_DATA_DIR: dataDir, MEDIA_VIEWER_PICKER: "stub" },
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      const exited = new Promise<number | null>((r) => launcher.on("exit", r));
      stop = async () => {
        launcher.stdin!.write("stop\n");
        await exited;
      };
      await waitForLine(launcher, /ready at/, 90_000);

      const res = await fetch(`http://127.0.0.1:${port}/api/session`);
      expect(res.status).toBe(200);
      const db = openCatalogue(path.join(dataDir, "catalogue.db"), { readonly: true });
      expect(
        db.prepare("SELECT name FROM sqlite_master WHERE name = 'leftover'").get(),
      ).toBeUndefined();
      // "ready" is about the server. On a busy PC the worker can need a moment longer.
      const sinceBeat = () => {
        const beat = db
          .prepare("SELECT value FROM service_state WHERE key = 'workerHeartbeatMs'")
          .get() as { value: string } | undefined;
        return Date.now() - Number(beat?.value ?? 0);
      };
      try {
        await expect.poll(sinceBeat, { timeout: 20_000 }).toBeLessThan(10_000);
      } finally {
        db.close();
      }

      const children = await childPids(launcher.pid!);
      expect(children.length).toBeGreaterThanOrEqual(2);

      await stop();
      stop = async () => {};
      expect(await exited).toBe(0);
      await sleep(500);
      for (const pid of children) expect(alive(pid)).toBe(false);
      for (const suffix of ["", "-wal", "-shm"])
        expect(existsSync(path.join(dataDir, `catalogue.db${suffix}`))).toBe(false);
      await expect(fetch(`http://127.0.0.1:${port}/api/session`)).rejects.toThrow();
    } finally {
      await stop(); // after a failed check, so that the files can be deleted and the error is shown
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe.skipIf(!built)("worker restart mid-scan (T1.11)", () => {
  let tree: string;
  const FILES = 10_000;

  beforeAll(async () => {
    tree = await mkdtemp(path.join(os.tmpdir(), "lmv-restart-"));
    for (let d = 0; d < 100; d++) {
      const dir = path.join(tree, `folder ${d}`);
      await mkdir(dir);
      await Promise.all(
        Array.from({ length: FILES / 100 }, (_, i) =>
          writeFile(path.join(dir, `IMG_${i}.jpg`), "x"),
        ),
      );
    }
  }, 120_000);

  afterAll(async () => {
    await rm(tree, { recursive: true, force: true });
  });

  it("restarts an interrupted scan as generation 2 and completes it", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "lmv-restart-data-"));
    const file = path.join(dataDir, "catalogue.db");
    const db: Db = openCatalogue(file);
    const { rootId } = sessionWithRoot(db, tree);
    const env = { ...process.env, MEDIA_VIEWER_DATA_DIR: dataDir };
    const root = () =>
      db
        .prepare("SELECT activeGeneration, status, discoveredCount FROM roots WHERE id = ?")
        .get(rootId) as {
        activeGeneration: number;
        status: string;
        discoveredCount: number;
      };
    try {
      const first = spawn(process.execPath, ["dist/worker.js"], { env, stdio: "ignore" });
      const start = Date.now();
      while (root().discoveredCount === 0 && Date.now() - start < 30_000) await sleep(10);
      first.kill(); // TerminateProcess: no clean-up runs, like a crash
      await new Promise((r) => first.once("exit", r));
      const interrupted = root();
      expect(interrupted.status).toBe("scanning");
      expect(interrupted.discoveredCount).toBeGreaterThan(0);
      expect(interrupted.discoveredCount).toBeLessThan(FILES);

      const second = spawn(process.execPath, ["dist/worker.js"], { env, stdio: "ignore" });
      try {
        const t = Date.now();
        while (root().status !== "complete" && Date.now() - t < 60_000) await sleep(100);
        expect(root()).toEqual({ activeGeneration: 2, status: "complete", discoveredCount: FILES });
        const gen2 = db
          .prepare("SELECT count(*) AS n FROM media WHERE rootId = ? AND generation = 2")
          .get(rootId);
        expect(gen2).toEqual({ n: FILES });
        // The purge job removes generation 1.
        const t2 = Date.now();
        let gen1 = 1;
        while (gen1 > 0 && Date.now() - t2 < 10_000) {
          gen1 = (
            db
              .prepare("SELECT count(*) AS n FROM media WHERE rootId = ? AND generation = 1")
              .get(rootId) as { n: number }
          ).n;
          await sleep(100);
        }
        expect(gen1).toBe(0);
      } finally {
        second.kill();
        await new Promise((r) => second.once("exit", r));
      }
    } finally {
      db.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 120_000);
});
