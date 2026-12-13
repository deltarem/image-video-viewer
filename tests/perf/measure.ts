// Measures targets P1 and P2 (spec 14.1) in a real browser, with the real launcher and the stub
// picker. Build first, then: npm run perf -- <archive folder> [--runs 20] [--browser msedge]
//
// P1: every run starts the app with an empty data folder. The Windows file cache is not cleared,
//     so the originals may already be in memory.
// P2: visits month folders once to fill the thumbnail cache, reloads the page, then times each
//     folder once. Previews for the rest of the archive are still being made meanwhile.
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
  },
});
const archive = path.resolve(positionals[0] ?? "");
if (!positionals[0] || !existsSync(archive)) {
  console.error("usage: npm run perf -- <archive folder> [--runs 20] [--samples 100]");
  process.exit(1);
}
const PORT = 3298;
const URL_ = `http://127.0.0.1:${PORT}/`;

async function startApp() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "lmv-perf-"));
  const stubFile = path.join(dataDir, "picker-stub.json");
  writeFileSync(
    stubFile,
    JSON.stringify({ status: "selected", path: archive, driveType: "Fixed" }),
  );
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
  return async () => {
    app.stdin.write("stop\n");
    await exited;
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}

async function openPage(browser: Browser): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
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
    await page.close();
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

async function measureP2(browser: Browser, samples: number) {
  const stop = await startApp();
  const page = await openPage(browser);
  await page.getByRole("button", { name: "Choose root folder" }).click();
  await page.locator('[data-order="natural"]').waitFor({ timeout: 120_000 });
  await visitMonths(page, samples, async () => {
    await page.locator("[data-media-id]").first().waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-state="pending"]'), undefined, {
      timeout: 120_000,
    });
  });
  await page.reload();
  await page.locator('[data-state="ready"]').first().waitFor();
  let seen = 0;
  await visitMonths(page, samples, async () => {
    await waitForMeasures(page, "lmv:folder-row", ++seen);
    // Let the rest of the screen finish, as a person would before choosing the next folder.
    await page.waitForFunction(() => !document.querySelector('[data-state="pending"]'));
  });
  report("P2 folder click to first row painted", 200, await measures(page, "lmv:folder-row"));
  await page.close();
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
