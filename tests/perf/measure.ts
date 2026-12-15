// Measures targets P1 and P2 (spec 14.1) in a real browser, with the real launcher and the stub
// picker. Build first, then: npm run perf -- <archive folder> [--runs 20] [--browser msedge]
//
// P1: every run starts the app with an empty data folder. The Windows file cache is not cleared,
//     so the originals may already be in memory.
// P2: visits month folders once to fill the thumbnail cache, reloads the page, then times each
//     folder once. Previews for the rest of the archive are still being made meanwhile.
//     --while-saving (plan T7.13) times three passes: as above; while the same session keeps the
//     viewer open and saves a video again and again; and with the viewer open but no save.
import { chromium, type Browser, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { keepAwake } from "../support/keepAwake";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: "string", default: "20" },
    samples: { type: "string", default: "100" },
    browser: { type: "string", default: "msedge" },
    "while-saving": { type: "boolean", default: false },
  },
});
const archive = path.resolve(positionals[0] ?? "");
if (!positionals[0] || !existsSync(archive)) {
  console.error("usage: npm run perf -- <archive folder> [--runs 20] [--samples 100]");
  process.exit(1);
}
const PORT = 3298;
const URL_ = `http://127.0.0.1:${PORT}/`;

/** The next answer of the stub folder picker. */
const answerPicker = (stubFile: string, folder: string) =>
  writeFileSync(stubFile, JSON.stringify({ status: "selected", path: folder, driveType: "Fixed" }));

async function startApp() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "lmv-perf-"));
  const stubFile = path.join(dataDir, "picker-stub.json");
  answerPicker(stubFile, archive);
  const app = spawn(
    process.execPath,
    ["scripts/launcher.mjs", "--no-browser", "--port", String(PORT)],
    {
      env: {
        ...process.env,
        MEDIA_VIEWER_DATA_DIR: dataDir,
        MEDIA_VIEWER_PICKER: "stub",
        MEDIA_VIEWER_PICKER_STUB_FILE: stubFile,
      },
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
  const stop = async () => {
    app.stdin.write("stop\n");
    await exited;
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return Object.assign(stop, { stubFile });
}

async function openPage(browser: Browser): Promise<Page> {
  // A context of its own, so that its request API shares the page's session.
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  await page.goto(URL_);
  return page;
}

const measures = (page: Page, name: string) =>
  page.evaluate((n) => performance.getEntriesByName(n, "measure").map((e) => e.duration), name);

async function waitForMeasures(page: Page, name: string, count: number): Promise<number[]> {
  await page.waitForFunction(
    ([n, c]) => performance.getEntriesByName(n as string, "measure").length >= (c as number),
    [name, count] as const,
    { timeout: 60_000 },
  );
  return measures(page, name);
}

/** Nearest-rank percentile. */
function percentile(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

function report(name: string, target: number, samples: number[]) {
  const s = [...samples].sort((a, b) => a - b).map(Math.round);
  const p95 = percentile(s, 95);
  console.log(
    `${name}: n=${s.length} p50=${percentile(s, 50)} p95=${p95} min=${s[0]} max=${s.at(-1)} ms` +
      ` (target p95 ${target} ms: ${p95 < target ? "met" : "MISSED"})`,
  );
  console.log(`  ${s.join(" ")}`);
}

async function measureP1(browser: Browser, runs: number) {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const stop = await startApp();
    const page = await openPage(browser);
    await page.getByRole("button", { name: "Choose root folder" }).click();
    samples.push((await waitForMeasures(page, "lmv:first-thumbnail", 1))[0]!);
    await page.context().close();
    await stop();
  }
  report("P1 picker answer to first thumbnail", 2000, samples);
}

const treeRow = (page: Page, level: number) =>
  page.locator(`[role=treeitem][aria-level="${level}"]`);

/** Opens each year in turn and selects its months, until `limit` folders were visited. */
async function visitMonths(page: Page, limit: number, visit: () => Promise<void>) {
  let visited = 0;
  const years = await treeRow(page, 2).allInnerTexts();
  for (const year of years.map((y) => y.trim())) {
    await page.getByRole("button", { name: `Expand ${year}`, exact: true }).click();
    await treeRow(page, 3).first().waitFor();
    const months = await treeRow(page, 3).count();
    for (let m = 0; m < months && visited < limit; m++, visited++) {
      await treeRow(page, 3).nth(m).getByRole("button").last().click();
      await visit();
    }
    await page.getByRole("button", { name: `Collapse ${year}`, exact: true }).click();
    if (visited >= limit) break;
  }
  return visited;
}

/**
 * What a second tab of the same session does while a person saves a video there: it holds the
 * viewer open and, with `save`, saves a video as WebM again and again, the slowest format
 * (spec 18.6). Sent from here and not from a second tab: headless Edge draws a tab that is not
 * the newest about once a second, which made every folder take 990 ms even next to a blank tab.
 * Returns a function that stops it, with the number of saves finished and any problems.
 */
function sameSession(page: Page, mediaId: string, destinationId: string, save: boolean) {
  const request = page.context().request;
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  let token: string | null = null;
  const send = async (method: "PUT" | "POST", url: string, data: unknown) => {
    token ??= ((await (await request.get(URL_ + "api/session")).json()) as { csrfToken: string })
      .csrfToken;
    return request.fetch(URL_ + url, {
      method,
      data,
      headers: { "X-CSRF-Token": token, Origin: URL_.slice(0, -1) },
    });
  };
  let stop = false;
  let saves = 0;
  const problems: string[] = [];
  let lastLease = 0;
  const lease = async () => {
    if (Date.now() - lastLease < 10_000) return;
    lastLease = Date.now();
    const res = await send("PUT", "api/session/viewer", { open: true });
    if (!res.ok()) problems.push(`lease ${res.status()}`);
  };
  const saveOnce = async () => {
    const body = { mediaId, format: "webm-vp9", destinationId };
    const free = (await (await send("POST", "api/exports/check", body)).json()) as {
      fileName: string;
    };
    const res = await send("POST", "api/exports", {
      project: { version: 1, mediaId, operations: [] },
      format: "webm-vp9",
      cutMode: "exact",
      destinationId,
      name: free.fileName.replace(/\.webm$/, ""),
    });
    if (!res.ok()) {
      problems.push(`start ${res.status()}`);
      return pause(1000);
    }
    const { exportId } = (await res.json()) as { exportId: string };
    for (;;) {
      await pause(500);
      await lease();
      const state = (await (await request.get(URL_ + `api/exports/${exportId}`)).json()) as {
        state: string;
        errorCode: string | null;
      };
      if (state.state === "done") saves++;
      else if (state.state === "failed" || state.state === "cancelled")
        problems.push(`${state.state} ${state.errorCode}`);
      else continue;
      return;
    }
  };
  const done = (async () => {
    while (!stop) {
      await lease();
      await (save ? saveOnce() : pause(500));
    }
    await send("PUT", "api/session/viewer", { open: false });
  })();
  return async () => {
    stop = true;
    await done;
    return { saves, problems };
  };
}

async function measureP2(browser: Browser, samples: number) {
  const stop = await startApp();
  const page = await openPage(browser);
  await page.getByRole("button", { name: "Choose root folder" }).click();
  await page.locator('[data-order="natural"]').waitFor({ timeout: 120_000 });
  let videoId: string | null = null;
  await visitMonths(page, samples, async () => {
    await page.locator("[data-media-id]").first().waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-state="pending"]'), undefined, {
      timeout: 120_000,
    });
    videoId ??= await page
      .locator('[role=gridcell][aria-label*=", video"] [data-media-id]')
      .first()
      .getAttribute("data-media-id", { timeout: 1000 })
      .catch(() => null);
  });
  /** Times one click per folder, after a reload. */
  const pass = async () => {
    await page.reload();
    await page.locator('[data-state="ready"]').first().waitFor();
    let seen = 0;
    await visitMonths(page, samples, async () => {
      await waitForMeasures(page, "lmv:folder-row", ++seen);
      // Let the rest of the screen finish, as a person would before choosing the next folder.
      await page.waitForFunction(() => !document.querySelector('[data-state="pending"]'));
    });
    return measures(page, "lmv:folder-row");
  };
  report("P2 folder click to first row painted", 200, await pass());
  if (values["while-saving"]) {
    if (!videoId) throw new Error("no video in the folders visited");
    const out = mkdtempSync(path.join(os.tmpdir(), "lmv-perf-saved-"));
    answerPicker(stop.stubFile, out);
    const destinationId = await page.evaluate(async (mediaId) => {
      const { csrfToken } = (await (await fetch("/api/session")).json()) as { csrfToken: string };
      const res = await fetch("/api/exports/destination", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ mediaId }),
      });
      return ((await res.json()) as { destinationId: string }).destinationId;
    }, videoId);
    for (const save of [true, false]) {
      const done = sameSession(page, videoId, destinationId, save);
      const samplesTaken = await pass();
      const { saves, problems } = await done();
      report(
        save
          ? `P2 while the session saves (${saves} saves finished${problems.length ? `, problems: ${problems.join(", ")}` : ""})`
          : "P2 while the session only holds the viewer open",
        200,
        samplesTaken,
      );
    }
    await rm(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  await page.context().close();
  await stop();
}

async function main() {
  keepAwake();
  const browser = await chromium.launch({ channel: values.browser });
  console.log(
    `${os.cpus()[0]!.model.trim()}, ${os.cpus().length} threads, ` +
      `${Math.round(os.totalmem() / 2 ** 30)} GB, Windows ${os.release()}, ` +
      `${values.browser} ${browser.version()}, 1600 x 900, ${path.basename(archive)}`,
  );
  if (Number(values.runs)) await measureP1(browser, Number(values.runs));
  if (Number(values.samples)) await measureP2(browser, Number(values.samples));
  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
