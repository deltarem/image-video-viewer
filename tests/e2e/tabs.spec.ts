// Several tabs (plan T4.3): E16.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import path from "node:path";
import { cards, changeRoot, chooseRoot, currentCrumb, fixtures, treeItem } from "./app";

const CHANGED = "The folder was changed in another tab.";
const REFRESHED = "The folder was refreshed in another tab.";

const refreshButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: "Refresh" });
const loadIt = (page: Page) => page.getByRole("button", { name: "Load it" });
const errors = (page: Page) => page.locator("[role=alert]:not(#__next-route-announcer__)");

/** Tab A with the basic archive, and tab B, which joins the same session. */
async function twoTabs(context: BrowserContext, options: { silent?: boolean } = {}) {
  const a = await context.newPage();
  await chooseRoot(a, fixtures().basicRoot);
  await expect(a.getByRole("banner")).toContainText("4 items");
  const b = await context.newPage();
  // Without messages between tabs, only the polls are left.
  if (options.silent)
    await b.addInitScript(() => {
      window.BroadcastChannel = class {
        postMessage() {}
        close() {}
      } as unknown as typeof BroadcastChannel;
    });
  await b.goto("/");
  await expect(cards(b)).toHaveCount(4);
  await expect(b.getByRole("banner")).toContainText("4 items");
  return { a, b };
}

test("E16: a root changed in another tab is announced within a second", async ({
  context,
}, testInfo) => {
  const { a, b } = await twoTabs(context);
  await changeRoot(a, fixtures().edgeRoot);
  await expect(currentCrumb(a)).toHaveText(path.basename(fixtures().edgeRoot));
  await expect(b.getByText(CHANGED)).toBeVisible({ timeout: 1000 });
  await b.screenshot({ path: testInfo.outputPath("other-tab.png") });
  // Nothing moves by itself.
  await expect(currentCrumb(b)).toHaveText(path.basename(fixtures().basicRoot));
  await expect(cards(b)).toHaveCount(4);

  // Using the old list finds nothing on the server any more. That is no error.
  await treeItem(b, "Trips").getByRole("button", { name: "Trips", exact: true }).click();
  await b.getByRole("switch", { name: "Include subfolders" }).click();
  await b.waitForTimeout(500);
  await expect(errors(b)).toHaveCount(0);

  await loadIt(b).click();
  await expect(currentCrumb(b)).toHaveText(path.basename(fixtures().edgeRoot));
  await expect(treeItem(b, "boundary")).toBeVisible();
  await expect(b.getByText(CHANGED)).toHaveCount(0);
  await expect(b.getByRole("tree")).toBeFocused();
  await expect(a.getByText("in another tab")).toHaveCount(0);
});

test("E16: without messages between tabs, the poll finds out within 6 seconds", async ({
  context,
}) => {
  const { a, b } = await twoTabs(context, { silent: true });
  const requests: string[] = [];
  b.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await refreshButton(a).click();
  await expect(b.getByText(REFRESHED)).toBeVisible({ timeout: 6000 });
  // From here on the old root is left alone.
  await b.waitForTimeout(500);
  requests.length = 0;
  await b.waitForTimeout(6000);
  expect(requests.filter((r) => r.endsWith("/status"))).toEqual([]);
  await expect(errors(b)).toHaveCount(0);
  await loadIt(b).click();
  await expect(b.getByText(REFRESHED)).toHaveCount(0);
  await expect(b.getByRole("banner")).toContainText("4 items");
  await expect(cards(b)).toHaveCount(4);
});

for (const how of ["changed", "refreshed"] as const)
  test(`E16: the viewer shows the banner when the root is ${how}`, async ({
    context,
  }, testInfo) => {
    const { a, b } = await twoTabs(context);
    await cards(b).first().click();
    const viewer = b.getByRole("dialog");
    await expect(viewer.locator("img[data-visible]")).toBeVisible();
    if (how === "changed") await changeRoot(a, fixtures().edgeRoot);
    else await refreshButton(a).click();
    const text = how === "changed" ? CHANGED : REFRESHED;
    await expect(viewer.getByText(text)).toBeVisible({ timeout: 1000 });

    // The next photo is gone from the catalogue. The banner explains that; there is no error.
    await b.keyboard.press("ArrowRight");
    await expect(viewer.getByRole("heading")).toHaveText("001.jpg");
    await b.waitForTimeout(800);
    await expect(errors(b)).toHaveCount(0);
    await expect(viewer.getByRole("img", { name: "Loading" })).toHaveCount(0);
    await b.screenshot({ path: testInfo.outputPath(`viewer-${how}.png`) });

    await viewer.getByRole("button", { name: "Load it" }).click();
    await expect(viewer).toHaveCount(0);
    await expect(currentCrumb(b)).toHaveText(
      path.basename(how === "changed" ? fixtures().edgeRoot : fixtures().basicRoot),
    );
    await expect(b.getByText(text)).toHaveCount(0);
  });

test("a tab's own refresh and pick never show the banner", async ({ page }) => {
  await chooseRoot(page, fixtures().basicRoot);
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = []) as string[];
    new MutationObserver(() => {
      if (document.body.textContent?.includes("in another tab")) seen.push("banner");
    }).observe(document.body, { subtree: true, childList: true });
  });
  for (let i = 0; i < 10; i++) await refreshButton(page).click();
  await changeRoot(page, fixtures().edgeRoot);
  await expect(treeItem(page, "boundary")).toBeVisible();
  for (let i = 0; i < 10; i++) {
    await refreshButton(page).click();
    await page.waitForTimeout(100);
  }
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
});
