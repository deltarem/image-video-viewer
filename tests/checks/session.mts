// Runs the app over a real archive like a person would, and checks afterwards (spec 15.4):
//   M2  nothing in the archive was changed
//   M3  neither the app nor its page tried to reach anything outside this PC
//   M4  with --without-ffmpeg: photos work, videos get a plain card and still play
// Build first, then: npm run check:session -- <archive folder> [--visits 60] [--without-ffmpeg]
// Uses its own data folder and port, so a running app is not disturbed.
import { chromium, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { keepAwake } from "../support/keepAwake";
import { archiveState, differences } from "./archiveState";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    visits: { type: "string", default: "60" },
    browser: { type: "string", default: "msedge" },
    "without-ffmpeg": { type: "boolean", default: false },
  },
});
const archive = path.resolve(positionals[0] ?? "");
if (!positionals[0] || !existsSync(archive)) {
  console.error(
    "usage: npm run check:session -- <archive folder> [--visits 60] [--without-ffmpeg]",
  );
  process.exit(1);
}
const PORT = 3297;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const problems: string[] = [];
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok     " : "FAILED "} ${text}`);
  if (!ok) problems.push(text);
};

keepAwake();
const dataDir = mkdtempSync(path.join(os.tmpdir(), "lmv-check-"));
const stubFile = path.join(dataDir, "picker-stub.json");
const netFile = path.join(dataDir, "network.txt");
writeFileSync(netFile, "");
writeFileSync(stubFile, JSON.stringify({ status: "selected", path: archive, driveType: "Fixed" }));

const env: NodeJS.ProcessEnv = {
  ...process.env,
  MEDIA_VIEWER_DATA_DIR: dataDir,
  MEDIA_VIEWER_PICKER: "stub",
  MEDIA_VIEWER_PICKER_STUB_FILE: stubFile,
  LMV_NETWATCH_FILE: netFile,
  NODE_OPTIONS: `--import=${pathToFileURL(path.resolve("tests/checks/netwatch.mjs")).href}`,
};
if (values["without-ffmpeg"]) {
  delete env.FFMPEG_PATH;
  delete env.FFPROBE_PATH;
  const key = Object.keys(env).find((k) => k.toLowerCase() === "path")!;
  env[key] = env[key]!.split(path.delimiter)
    .filter(
      (dir) => !dir || !["ffmpeg", "ffprobe"].some((e) => existsSync(path.join(dir, `${e}.exe`))),
    )
    .join(path.delimiter);
}

// The watch must see an attempt when there is one. 192.0.2.1 is reserved for examples: no computer
// has it.
execFileSync(
  process.execPath,
  ["-e", "require('net').connect(9, '192.0.2.1').on('error', () => {}).destroy()"],
  { env },
);
check(readFileSync(netFile, "utf8").includes("connect 192.0.2.1"), "the network watch works");
writeFileSync(netFile, "");

console.log("reading the archive before the session");
const before = await archiveState(archive);

const app = spawn(
  process.execPath,
  ["scripts/launcher.mjs", "--no-browser", "--port", String(PORT)],
  {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  },
);
const exited = new Promise<void>((resolve) => app.on("exit", () => resolve()));
await new Promise<void>((resolve, reject) => {
  app.stdout.on("data", (d: Buffer) => {
    if (d.toString().includes("ready at")) resolve();
  });
  void exited.then(() => reject(new Error("the app stopped before it was ready")));
});

// FFmpeg is no Node.js process, so Windows is asked as well: which connections and ports do the
// processes of the app have?
const watcher = spawn("powershell.exe", [
  "-NoProfile",
  "-Command",
  `$root = ${app.pid}; $seen = @{}
   while (Get-Process -Id $root -ErrorAction SilentlyContinue) {
     $ids = @($root); $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name
     do { $n = $ids.Count; $ids = @($ids) + @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId) } while ($ids.Count -gt $n)
     Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notmatch '^(127\\.|::1$|::$|0\\.0\\.0\\.0$)' } | ForEach-Object { "tcp to $($_.RemoteAddress):$($_.RemotePort)" } | Where-Object { !$seen[$_] } | ForEach-Object { $seen[$_] = 1; $_ }
     Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.LocalAddress -notmatch '^(127\\.|::1$)' } | ForEach-Object { "open to the network: $($_.LocalAddress):$($_.LocalPort)" } | Where-Object { !$seen[$_] } | ForEach-Object { $seen[$_] = 1; $_ }
     "look"; Start-Sleep -Milliseconds 300
   }`,
]);
let windowsSays = "";
watcher.stdout.on("data", (d: Buffer) => (windowsSays += d.toString()));
const watcherDone = new Promise((r) => watcher.on("exit", r));

const pageRequests = new Set<string>();
const seen = { photos: 0, videos: 0, played: 0, messages: [] as string[] };

async function visit(page: Page) {
  const banner = page.getByRole("banner");
  const viewer = page.getByRole("dialog");
  const scanned = async () => {
    while (/Scanning/.test((await banner.textContent()) ?? "Scanning")) await wait(500);
  };
  await page.goto(ORIGIN);
  await page.getByRole("button", { name: "Choose root folder" }).click();
  await page.getByRole("gridcell").first().waitFor({ timeout: 120_000 });
  await scanned();
  console.log(`status: ${await banner.textContent()}`);

  const area = page.locator("[data-order]");
  for (let i = 0; i < 15; i++) {
    await area.evaluate((el) => el.scrollBy(0, el.clientHeight));
    await wait(200);
  }

  const look = async () => {
    const video = viewer.locator("video");
    const shown = viewer.locator("img[data-visible], [role=alert]").or(video).first();
    await shown.waitFor({ timeout: 30_000 });
    if (await video.count()) {
      seen.videos++;
      const played = await video
        .evaluate(async (v: HTMLVideoElement) => {
          v.muted = true;
          await v.play().catch(() => {});
          await new Promise((r) => setTimeout(r, 700));
          if (v.duration > 2) v.currentTime = v.duration / 2;
          await new Promise((r) => setTimeout(r, 300));
          return v.videoWidth > 0 && v.currentTime > 0;
        })
        .catch(() => false);
      if (played) seen.played++;
    } else if (await viewer.getByRole("alert").count())
      seen.messages.push((await viewer.getByRole("alert").textContent()) ?? "");
    else {
      seen.photos++;
      await page.keyboard.press("+");
      await page.keyboard.press("0");
    }
  };

  // Items from all over the archive. From each, two steps further.
  const grid = page.getByRole("grid");
  const columns = Number(await grid.getAttribute("aria-colcount"));
  const rows = Number(await grid.getAttribute("aria-rowcount"));
  const visits = Math.min(Number(values.visits), rows);
  for (let i = 0; i < visits; i++) {
    const row = visits > 1 ? Math.round((i * (rows - 1)) / (visits - 1)) : 0;
    await area.evaluate((el, share) => el.scrollTo(0, el.scrollHeight * share - 60), row / rows);
    const cell = page.locator(`[data-index="${row * columns}"]:not([aria-label=Loading])`);
    await cell.click({ timeout: 30_000 });
    for (let step = 0; step < Math.min(3, columns); step++) {
      await look();
      const next = viewer.getByRole("button", { name: "Next" });
      if (await next.isDisabled()) break;
      await next.click();
    }
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
  }
  await banner.getByRole("button", { name: "Refresh" }).click();
  await wait(1000);
  await scanned();
}

let cards: { kind: string; thumbnailState: string; n: number }[] = [];
const browser = await chromium.launch({ channel: values.browser });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on("request", (r) => {
    if (!r.url().startsWith(`${ORIGIN}/`) && !r.url().startsWith("blob:"))
      pageRequests.add(r.url());
  });
  await visit(page);
  // Previews read every file once, so wait for them too, up to ten minutes.
  const db = new Database(path.join(dataDir, "catalogue.db"), { readonly: true });
  const left = db.prepare("SELECT count(*) AS n FROM jobs WHERE state IN ('queued', 'running')");
  for (let i = 0; i < 1200 && (left.get() as { n: number }).n > 0; i++) await wait(500);
  console.log(`previews still waiting: ${(left.get() as { n: number }).n}`);
  cards = db
    .prepare(
      `SELECT kind, thumbnailState, count(*) AS n FROM media
       WHERE generation = (SELECT max(activeGeneration) FROM roots) GROUP BY 1, 2`,
    )
    .all() as typeof cards;
  db.close();
} catch (err) {
  check(false, `the session ran to its end: ${(err as Error).message.split("\n")[0]}`);
} finally {
  await browser.close();
  app.stdin.write("stop\n");
  await exited;
  await watcherDone;
}

console.log(`viewed: ${seen.photos} photos, ${seen.videos} videos (${seen.played} played)`);
for (const message of new Set(seen.messages)) console.log(`  message: ${message}`);
for (const c of cards) console.log(`previews: ${c.n} ${c.kind} ${c.thumbnailState}`);

console.log("reading the archive after the session");
const found = differences(before, await archiveState(archive));
for (const line of found.slice(0, 20)) console.log(`  ${line}`);
check(found.length === 0, `M2: ${Object.keys(before).length} files and folders are unchanged`);

const attempts = [...new Set(readFileSync(netFile, "utf8").split("\n").filter(Boolean))];
const connections = windowsSays.split(/\r?\n/).filter((l) => l && l !== "look");
for (const line of [...attempts, ...connections, ...pageRequests].slice(0, 20))
  console.log(`  ${line}`);
check(windowsSays.includes("look"), "Windows was asked for the connections");
check(attempts.length === 0, "M3: no process of the app tried to connect anywhere else");
check(connections.length === 0, "M3: Windows saw no connection or port to the network");
check(pageRequests.size === 0, "M3: the page only asked the app itself");

if (values["without-ffmpeg"]) {
  const videos = cards.filter((c) => c.kind === "video");
  check(videos.length > 0, "M4: the archive has videos");
  check(
    videos.every((c) => c.thumbnailState === "unavailable"),
    "M4: every video has a plain card",
  );
  check(
    cards.some((c) => c.kind === "image" && c.thumbnailState === "ready"),
    "M4: photos have previews",
  );
  check(seen.played > 0, "M4: videos play without FFmpeg");
}
await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(problems.length ? 1 : 0);
