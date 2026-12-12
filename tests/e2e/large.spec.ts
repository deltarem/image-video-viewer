// Phase 1 exit check: pick a large archive and watch the tree and count fill in while scanning.
// Opt-in: LMV_LARGE_ARCHIVE=<folder> (for example the 30,000-file fixture from make-large).
import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { E2E_STUB_FILE } from "./env";

const archive = process.env.LMV_LARGE_ARCHIVE;

test.skip(!archive, "set LMV_LARGE_ARCHIVE to run");

test("scanning a large archive updates the tree and count live", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await writeFile(
    E2E_STUB_FILE,
    JSON.stringify({ status: "selected", path: archive, driveType: "Fixed" }),
  );
  await page.goto("/");
  const started = Date.now();
  await page.getByRole("button", { name: "Choose root folder" }).click();
  const banner = page.getByRole("banner");

  // While scanning: a partial count and some folders already in the tree.
  await expect(banner).toContainText(/Scanning · [\d,]+ items? found/);
  const firstCountAt = Date.now() - started;
  await expect(page.getByRole("treeitem").nth(1)).toBeVisible();
  const midText = await banner.textContent();
  await page.screenshot({ path: testInfo.outputPath("large-scanning.png") });

  await expect(banner).not.toContainText("Scanning", { timeout: 60_000 });
  const doneAt = Date.now() - started;
  const finalText = await banner.textContent();
  await page.screenshot({ path: testInfo.outputPath("large-complete.png") });

  testInfo.annotations.push({
    type: "timing",
    description: `first count visible ${firstCountAt} ms; mid-scan "${midText}"; complete after ${doneAt} ms: "${finalText}"`,
  });
  console.log(
    `first count ${firstCountAt} ms | mid: ${midText} | complete ${doneAt} ms | ${finalText}`,
  );
});
