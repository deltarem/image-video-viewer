// The media grid (plan T2.12 to T2.17): E1, E2, E3 and the grid part of E17.
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import {
  cards,
  changeRoot,
  chooseRoot,
  currentCrumb,
  fixtures,
  grid,
  selectFolder,
  treeItem,
} from "./app";
import { BIG_FILE_COUNT } from "./env";

const banner = (page: Page) => page.getByRole("banner");
const toggle = (page: Page) => page.getByRole("switch", { name: "Include subfolders" });
const labels = (page: Page) =>
  cards(page).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
const scrollArea = (page: Page) => page.locator("[data-order]");

/** Name and height on screen of the first card that is fully visible. */
const firstVisible = (page: Page) =>
  scrollArea(page).evaluate((area) => {
    const top = area.getBoundingClientRect().top;
    for (const cell of area.querySelectorAll("[role=gridcell]")) {
      const y = cell.getBoundingClientRect().top - top;
      if (y >= 0) return { name: cell.getAttribute("aria-label"), y: Math.round(y) };
    }
    return null;
  });

test("E1: the four selections of spec 9.4", async ({ page }, testInfo) => {
  await chooseRoot(page, fixtures().basicRoot);
  await expect(banner(page)).toContainText("4 items");
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural");
  await expect
    .poll(() => labels(page))
    .toEqual([
      "cover.jpg",
      "001.jpg, in Family",
      "001.MOV, video, in Trips",
      "001.jpg, in Trips/Beach",
    ]);
  // Both 001.jpg files are told apart by their folder line, and every preview arrives.
  await expect(cards(page).nth(1)).toContainText("Family");
  await expect(cards(page).nth(3)).toContainText("Trips/Beach");
  await expect(page.locator("[data-state=ready] img")).toHaveCount(4, { timeout: 15_000 });
  await expect(cards(page).nth(2)).toContainText("0:02");
  await page.screenshot({ path: testInfo.outputPath("grid-basic.png") });

  await selectFolder(page, "Trips");
  await expect
    .poll(() => labels(page))
    .toEqual(["001.MOV, video, in Trips", "001.jpg, in Trips/Beach"]);
  await toggle(page).click();
  await expect.poll(() => labels(page)).toEqual(["001.MOV, video"]);
  await selectFolder(page, path.basename(fixtures().basicRoot));
  await expect.poll(() => labels(page)).toEqual(["cover.jpg"]);
});

test("empty folders say so, and offer subfolders when those hold media", async ({ page }) => {
  await chooseRoot(page, fixtures().edgeRoot);
  await expect(banner(page)).not.toContainText("Scanning", { timeout: 20_000 });
  const main = page.getByRole("main", { name: "Folder contents" });
  await selectFolder(page, "empty");
  await expect(main).toContainText("No media found");
  await toggle(page).click();
  await selectFolder(page, "dupes");
  await expect(main).toContainText("No media found in this folder");
  await main.getByRole("button", { name: "Include subfolders" }).click();
  await expect.poll(() => labels(page)).toEqual(["001.jpg, in dupes/a", "001.jpg, in dupes/b"]);
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
});

test("broken files end in a labelled placeholder", async ({ page }, testInfo) => {
  await chooseRoot(page, fixtures().edgeRoot);
  await selectFolder(page, "broken");
  await expect(page.getByText("Preview unavailable")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator("[data-state=ready] img")).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("grid-broken.png") });
});

test("E2: cards appear, scroll and folders work while scanning, then the grid reorders", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await chooseRoot(page, fixtures().bigRoot);
  // First previews are on screen while the count is still rising.
  await page.locator("[data-state=ready] img").first().waitFor();
  expect(await banner(page).textContent()).toContain("Scanning");
  await expect(scrollArea(page)).toHaveAttribute("data-order", "discovery");

  // Another folder, and back, mid-scan.
  await selectFolder(page, "year 2003");
  await expect.poll(async () => (await labels(page)).length).toBeGreaterThan(0);
  for (const label of await labels(page))
    if (label !== "Loading") expect(label).toContain("in year 2003/");
  await selectFolder(page, "big");
  await expect.poll(async () => (await labels(page)).length).toBeGreaterThan(0);

  // Scroll away from the top, then note what is on screen until the order changes.
  await scrollArea(page).evaluate((el) => el.scrollTo(0, 1234));
  expect(await banner(page).textContent()).toContain("Scanning");
  await expect.poll(async () => (await firstVisible(page))?.name).not.toBe("Loading");
  const before = await firstVisible(page);
  await page.screenshot({ path: testInfo.outputPath("grid-scanning.png") });

  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });
  await expect(banner(page)).toContainText(
    `${new Intl.NumberFormat("en-US").format(BIG_FILE_COUNT)} items`,
  );
  // The same card is still there, at the same height.
  const card = page.getByRole("gridcell", { name: before!.name!, exact: true });
  await expect(card).toBeInViewport({ ratio: 1 });
  const y = await card.evaluate(
    (el) =>
      el.getBoundingClientRect().top - el.closest("[data-order]")!.getBoundingClientRect().top,
  );
  expect(Math.abs(y - before!.y)).toBeLessThanOrEqual(1);

  // Natural order from the top: the first event of the first year, 1, 2, 3.
  await scrollArea(page).evaluate((el) => el.scrollTo(0, 0));
  await expect
    .poll(async () => (await labels(page)).slice(0, 3))
    .toEqual([1, 2, 3].map((n) => `big-0-${n}.jpg, in year 2000/event 0`));
});

test("E3: nothing of the old root appears after switching mid-scan", async ({ page }) => {
  await chooseRoot(page, fixtures().bigRoot);
  await cards(page).first().waitFor();
  expect(await banner(page).textContent()).toContain("Scanning");
  await changeRoot(page, fixtures().basicRoot);
  await expect(currentCrumb(page)).toHaveText(path.basename(fixtures().basicRoot));

  // From here on, record any trace of the old root that reaches the page.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const check = () => {
      const text = document.body.innerText;
      const hit = /big-\d+|year 20\d\d|event \d+/.exec(text);
      if (hit) seen.push(hit[0]);
      for (const m of text.matchAll(/([\d,]+) items?/g))
        if (Number(m[1]!.replace(/,/g, "")) > 4) seen.push(m[0]);
    };
    check();
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await expect(banner(page)).toContainText("4 items");
  await expect(page.locator("[data-state=ready] img")).toHaveCount(4, { timeout: 15_000 });
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
  await expect(cards(page)).toHaveCount(4);
});

test("a large grid stays small in the DOM and works from the keyboard", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await chooseRoot(page, fixtures().bigRoot);
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });

  let most = 0;
  for (let i = 1; i <= 20; i++) {
    await scrollArea(page).evaluate((el, f) => el.scrollTo(0, el.scrollHeight * f), i / 20);
    await page.waitForTimeout(50);
    most = Math.max(most, await cards(page).count());
  }
  test.info().annotations.push({ type: "cards", description: `at most ${most} in the DOM` });
  console.log(`cards in the DOM at 1920 x 1080: at most ${most}`);
  expect(most).toBeLessThanOrEqual(100);

  await scrollArea(page).evaluate((el) => el.scrollTo(0, 0));
  // One tab stop: the first card.
  await expect(page.locator("[role=gridcell][tabindex='0']")).toHaveCount(1);
  await cards(page).first().focus();
  const focused = () =>
    page.evaluate(() => Number((document.activeElement as HTMLElement)?.dataset.index ?? -1));
  const columns = Number(await grid(page).getAttribute("aria-colcount"));
  await page.keyboard.press("ArrowRight");
  expect(await focused()).toBe(1);
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe(1 + columns);
  await page.keyboard.press("End");
  await expect.poll(focused).toBe(BIG_FILE_COUNT - 1);
  await expect(page.locator(":focus")).toBeInViewport();
  await page.keyboard.press("PageUp");
  await expect.poll(focused).toBeLessThan(BIG_FILE_COUNT - columns);
  await expect(page.locator(":focus")).toBeInViewport();
  await page.keyboard.press("Home");
  await expect.poll(focused).toBe(0);
  await expect(page.locator(":focus")).toHaveAttribute("aria-label", /^big-0-1\.jpg/);
  // Focus survives scrolling far away with the mouse.
  await scrollArea(page).evaluate((el) => el.scrollTo(0, 100_000));
  await page.waitForTimeout(200);
  expect(await focused()).toBe(0);
});

test("resizing keeps the first visible card in view", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await chooseRoot(page, fixtures().bigRoot);
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });
  await scrollArea(page).evaluate((el) => el.scrollTo(0, 50_000));
  await expect.poll(async () => (await firstVisible(page))?.name).not.toBe("Loading");
  const before = await firstVisible(page);
  await page.setViewportSize({ width: 1000, height: 900 });
  const card = page.getByRole("gridcell", { name: before!.name!, exact: true });
  await expect(card).toBeInViewport();
});

test("E17: an online-only file is listed but its preview is never requested", async ({
  page,
}, testInfo) => {
  const requested: string[] = [];
  page.on("request", (r) => {
    const id = /\/api\/media\/([^/]+)\/thumbnail/.exec(r.url())?.[1];
    if (id) requested.push(id);
  });
  await chooseRoot(page, fixtures().onlineOnlyRoot);
  await expect(banner(page)).toContainText("2 items · 1 online only");
  const cloud = page.getByRole("gridcell", { name: "cloud.jpg, online only" });
  await expect(cloud).toContainText("Online only");
  await expect(page.getByRole("gridcell", { name: "local.jpg" }).locator("img")).toBeVisible({
    timeout: 15_000,
  });
  const id = await cloud.locator("[data-media-id]").getAttribute("data-media-id");
  expect(requested.length).toBeGreaterThan(0);
  expect(requested).not.toContain(id);
  await page.screenshot({ path: testInfo.outputPath("grid-online-only.png") });
});

test("the tree and the grid follow the same selection", async ({ page }) => {
  await chooseRoot(page, fixtures().basicRoot);
  await expect(treeItem(page, "Trips")).toBeVisible();
  await page.getByRole("button", { name: "Expand Trips" }).click();
  await expect(cards(page)).toHaveCount(4); // expanding changes nothing
  await selectFolder(page, "Beach");
  await expect.poll(() => labels(page)).toEqual(["001.jpg, in Trips/Beach"]);
});
