// Starts Local Media Viewer (spec 3, plan T1.1).
//
//   node scripts/launcher.mjs [--no-browser] [--port 3210] [--dev]
//
// --dev (npm run dev) bundles the worker first and runs `next dev` instead of the built server.
//
// 1. Deletes the catalogue left by a previous session or crash (spec 4.1, 13).
// 2. Checks the build, Node and FFmpeg.
// 3. Starts the worker and the Next.js server, opens the browser.
// 4. Restarts a crashed worker up to 3 times. Everything the processes print also goes to the log
//    file of the day (spec 4.1).
// 5. On Ctrl+C, SIGTERM, or a "stop" line on stdin: stops both and deletes the catalogue.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { createLog } from "./app-log.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(repo);

const args = process.argv.slice(2);
const dev = args.includes("--dev");
const openBrowser = !dev && !args.includes("--no-browser");
const portArg = args.indexOf("--port");
const port = Number(portArg >= 0 ? args[portArg + 1] : (process.env.MEDIA_VIEWER_PORT ?? 3210));
const dataDir = path.resolve(
  process.env.MEDIA_VIEWER_DATA_DIR ??
    path.join(
      process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
      "LocalMediaViewer",
    ),
);
const url = `http://127.0.0.1:${port}/`;
const MAX_WORKER_RESTARTS = 3;

const print = createLog(path.join(dataDir, "logs"), { "<app>": repo, "<data>": dataDir });

function log(message) {
  print("launcher", message);
}

function fail(message) {
  log(message);
  process.exit(1);
}

async function deleteCatalogue() {
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = path.join(dataDir, `catalogue.db${suffix}`);
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await rm(file, { force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100)); // still locked by an exiting process
      }
    }
  }
}

function onPath(exe) {
  return (process.env.PATH ?? "")
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, exe)));
}

// Checks.
const major = Number(process.versions.node.split(".")[0]);
if (major < 26) fail(`Node.js 26 or newer is needed (found ${process.versions.node}).`);
if (dev) await import("./build-node.mjs");
if (
  (!dev && !existsSync(path.join(repo, ".next", "BUILD_ID"))) ||
  !existsSync(path.join(repo, "dist", "worker.js"))
) {
  fail("No build found. Run: npm run build");
}
const ffmpeg =
  (process.env.FFMPEG_PATH && existsSync(process.env.FFMPEG_PATH)) || onPath("ffmpeg.exe");
const ffprobe =
  (process.env.FFPROBE_PATH && existsSync(process.env.FFPROBE_PATH)) || onPath("ffprobe.exe");
if (!ffmpeg || !ffprobe) log("FFmpeg or FFprobe not found: video previews will be generic cards.");

await deleteCatalogue();

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  MEDIA_VIEWER_PORT: String(port),
  MEDIA_VIEWER_DATA_DIR: dataDir,
};

let stopping = false;
let worker = null;
let server = null;
let workerRestarts = 0;

function prefix(stream, tag) {
  readline.createInterface({ input: stream }).on("line", (line) => print(tag, line));
}

function startWorker() {
  worker = spawn(process.execPath, [path.join(repo, "dist", "worker.js")], {
    // Decoding thumbnails uses libuv threads too. With the default 4, two running decodes would
    // take half of the threads the scanner needs for its file system calls.
    env: { UV_THREADPOOL_SIZE: "8", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  prefix(worker.stdout, "worker");
  prefix(worker.stderr, "worker");
  worker.on("exit", (code) => {
    if (stopping) return;
    if (workerRestarts >= MAX_WORKER_RESTARTS) {
      log(
        `worker stopped (code ${code}) and was restarted ${MAX_WORKER_RESTARTS} times; giving up.`,
      );
      return;
    }
    workerRestarts++;
    log(`worker stopped (code ${code}); restarting (${workerRestarts}/${MAX_WORKER_RESTARTS}).`);
    startWorker();
  });
}

function startServer() {
  const nextBin = path.join(repo, "node_modules", "next", "dist", "bin", "next");
  const command = dev ? "dev" : "start";
  server = spawn(process.execPath, [nextBin, command, "-H", "127.0.0.1", "-p", String(port)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  prefix(server.stdout, "server");
  prefix(server.stderr, "server");
  server.on("exit", (code) => {
    if (stopping) return;
    log(`server stopped unexpectedly (code ${code}).`);
    void shutdown(1);
  });
}

function waitForExit(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", () => resolve());
  });
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  log("stopping");
  for (const child of [server, worker]) child?.kill();
  await Promise.all([waitForExit(server), waitForExit(worker)]);
  await deleteCatalogue();
  log("stopped");
  process.exit(code);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
process.on("SIGBREAK", () => void shutdown(0));
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim().toLowerCase() === "stop") void shutdown(0);
});

startWorker();
startServer();

// Wait until the server answers, then open the browser.
const started = Date.now();
for (;;) {
  if (stopping) break;
  try {
    const res = await fetch(url);
    if (res.ok) break;
  } catch {
    // not listening yet
  }
  if (Date.now() - started > 60_000) {
    log("server did not start within 60 s");
    await shutdown(1);
  }
  await new Promise((r) => setTimeout(r, 250));
}
if (!stopping) {
  log(`ready at ${url}`);
  if (openBrowser) spawn("explorer.exe", [url], { detached: true, stdio: "ignore" }).unref();
  log("press Ctrl+C to stop");
}
