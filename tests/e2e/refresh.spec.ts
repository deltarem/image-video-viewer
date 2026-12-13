// Refresh, missing files and drives, and the thumbnail cache (plan T4.1, T4.2, T4.6): E8 and E9.
import { expect, test, type Page } from "@playwright/test";
import { copyFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { makeBasicFixture, type BasicFixture } from "../fixtures/make-basic";
import {
  alert,
  cards,
  changeRoot,
  chooseRoot,
  currentCrumb,
  fixtures,
  selectFolder,
  treeItem,
} from "./app";

// These tests change files, so each has an archive of its own.
let own: BasicFixture;
test.beforeEach(async () => {
  own = await makeBasicFixture();
});
test.afterEach(async () => {
  // A preview of the last test may still be reading a file.
  await rm(own.root, { recursive: true, force: true, maxRetries: 10 });
});

/**
 * Moves the archive away, as if its drive had been pulled, or back. Windows refuses while a file
 * in it is open, for example for a preview, so this may take a moment.
 */
const move = (from: string, to: string) =>
  expect.poll(() => rename(from, to).then(() => "moved", String)).toBe("moved");

const banner = (page: Page) => page.getByRole("banner");
const refresh = (page: Page) => banner(page).getByRole("button", { name: "Refresh" });
const viewer = (page: Page) => page.getByRole("dialog");

async function openBeach(page: Page) {
  await chooseRoot(page, own.root);
  await expect(banner(page)).toContainText("4 items");
  await page.getByRole("button", { name: "Expand Trips" }).click();
  await selectFolder(page, "Beach");
  await expect(currentCrumb(page)).toHaveText("Beach");
  await expect(cards(page)).toHaveCount(1);
}

test("E8: Refresh finds new files and returns to the selected folder", async ({ page }) => {
  await openBeach(page);
  await copyFile(
    path.join(own.root, "cover.jpg"),
    path.join(own.root, "Trips", "Beach", "new.jpg"),
  );
  await refresh(page).click();
  await expect(cards(page)).toHaveCount(2);
  await expect(currentCrumb(page)).toHaveText("Beach");
  await expect(treeItem(page, "Beach")).toHaveAttribute("aria-selected", "true");
  await expect(banner(page)).toContainText("5 items");
  await expect(banner(page)).not.toContainText("Looking for");
  await expect(refresh(page)).toBeFocused();
  await expect(page.getByText("no longer exists")).toHaveCount(0);
  await expect(page.getByText("in another tab")).toHaveCount(0);
});

test("E8: Refresh falls back to the root when the folder is gone", async ({ page }, testInfo) => {
  await openBeach(page);
  await rm(path.join(own.root, "Trips", "Beach"), { recursive: true });
  await refresh(page).click();
  await expect(page.getByText("The folder Trips/Beach no longer exists.")).toBeVisible();
  await expect(currentCrumb(page)).toHaveText(path.basename(own.root));
  await expect(banner(page)).toContainText("3 items");
  await page.screenshot({ path: testInfo.outputPath("folder-gone.png") });
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("no longer exists")).toHaveCount(0);
});

test("E8: says what it is looking for, and stops when another folder is chosen", async ({
  page,
}, testInfo) => {
  await chooseRoot(page, fixtures().bigRoot);
  await expect(banner(page)).not.toContainText("Scanning", { timeout: 90_000 });
  await page.getByRole("button", { name: "Expand year 2009" }).click();
  await selectFolder(page, "event 117");
  // The worker goes breadth first through 12,000 files, which leaves time to look.
  await page.route("**/status", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), restoreFolderId: null } });
  });
  await refresh(page).click();
  await expect(banner(page)).toContainText("Looking for year 2009/event 117…");
  await expect(banner(page)).toContainText("Scanning");
  await page.screenshot({ path: testInfo.outputPath("looking-for.png") });
  await selectFolder(page, "year 2001");
  await expect(banner(page)).not.toContainText("Looking for");
  // Waits for an answer that is still on its way through the handler.
  await page.unrouteAll({ behavior: "wait" });
  await expect(banner(page)).not.toContainText("Scanning", { timeout: 90_000 });
  await expect(currentCrumb(page)).toHaveText("year 2001");
});

test("E9: a deleted file is reported, and Refresh from the viewer takes it away", async ({
  page,
}, testInfo) => {
  await openBeach(page);
  await selectFolder(page, "Family");
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator("[data-state=ready]")).toHaveCount(1);
  await rm(path.join(own.root, "Family", "001.jpg"));
  await cards(page).first().click();
  await expect(viewer(page).getByRole("alert")).toContainText("This file is unavailable.");
  await expect(viewer(page).getByRole("button", { name: "Change root" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("file-unavailable.png") });
  await viewer(page).getByRole("button", { name: "Refresh" }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.getByText("No media found")).toBeVisible();
  await expect(currentCrumb(page)).toHaveText("Family");
  await expect(banner(page)).toContainText("3 items");
  await expect(page.getByRole("tree")).toBeFocused();
});

test("E9: a root that disappears shows a banner, and works again when it is back", async ({
  page,
}, testInfo) => {
  const lost = page.getByText("The folder is no longer available.", { exact: false });
  const away = `${own.root}-away`;
  await openBeach(page);
  await move(own.root, away);
  try {
    await cards(page).first().click();
    await expect(viewer(page).getByRole("alert")).toContainText("This file is unavailable.");
    await viewer(page).getByRole("button", { name: "Close" }).click();
    await expect(lost).toBeVisible();
    const actions = page.getByRole("alert").filter({ has: lost });
    await expect(actions.getByRole("button", { name: "Change root" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("root-lost.png") });

    // Refreshing without the drive keeps the place for the next try.
    await actions.getByRole("button", { name: "Refresh" }).click();
    await expect(banner(page)).toContainText("Scan stopped");
    await expect(lost).toBeVisible();
    await move(away, own.root);
    await actions.getByRole("button", { name: "Refresh" }).click();
    await expect(lost).toHaveCount(0);
    await expect(currentCrumb(page)).toHaveText("Beach");
    await expect(banner(page)).toContainText("4 items");

    // Without a Refresh: the banner goes by itself.
    await move(own.root, away);
    await cards(page).first().click();
    await expect(viewer(page).getByRole("alert")).toBeVisible();
    await viewer(page).getByRole("button", { name: "Close" }).click();
    await expect(lost).toBeVisible();
    await move(away, own.root);
    await expect(lost).toHaveCount(0, { timeout: 8000 });
  } finally {
    await rename(away, own.root).catch(() => {});
  }
});

test("clearing the thumbnail cache during a scan makes the cards load again", async ({
  page,
}, testInfo) => {
  await chooseRoot(page, fixtures().basicRoot);
  await changeRoot(page, fixtures().bigRoot);
  // From here on: a status question about the first root may still get its 409.
  const failed: string[] = [];
  page.on("response", (res) => {
    if (res.status() >= 400) failed.push(`${res.status()} ${new URL(res.url()).pathname}`);
  });
  await expect(page.locator("[data-state=ready]").nth(5)).toBeVisible();
  await expect(banner(page)).toContainText("Scanning");

  const more = page.getByRole("button", { name: "More", exact: true });
  for (let i = 0; i < 3; i++) {
    await more.click();
    const item = page.getByRole("menuitem", { name: /^Clear thumbnail cache \(\d+ [KMG]B\)$/ });
    await expect(item).toBeFocused();
    if (i === 0) await page.screenshot({ path: testInfo.outputPath("more-menu.png") });
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/cache/clear") && r.status() === 204),
      page.keyboard.press("Enter"),
    ]);
    await expect(item).toHaveCount(0);
    await expect(more).toBeFocused();
  }
  await expect(page.locator("[data-state=pending]")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator("[data-state=failed]")).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
  expect(failed).toEqual([]);
  // What is on screen now was made after the last clearing, and is really there.
  const narrowest = () =>
    page
      .locator("[data-state=ready] img")
      .evaluateAll((all) =>
        Math.min(...(all as HTMLImageElement[]).map((image) => image.naturalWidth)),
      );
  await expect.poll(narrowest).toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(more).toBeFocused();
});
