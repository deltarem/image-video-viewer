// The viewer (plan phase 3): E4 to E7, E10, E11, E13 to E15 and the viewer part of E17.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { rename } from "node:fs/promises";
import { cards, chooseRoot, fixtures, grid, selectFolder } from "./app";

const viewer = (page: Page) => page.getByRole("dialog");
const title = (page: Page) => viewer(page).getByRole("heading");
const button = (page: Page, name: string) =>
  viewer(page).getByRole("button", { name, exact: true });
const video = (page: Page) => viewer(page).locator("video");
const original = (page: Page, name: string) =>
  viewer(page).locator(`img[alt="${name}"][data-visible]`);
const scrollArea = (page: Page) => page.locator("[data-order]");
const focusedLabel = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
const count = (n: number) => new Intl.NumberFormat("en-US").format(n);

/** Scrolls the grid to an item, by its one-based position, and opens it. */
async function openItem(page: Page, position: number) {
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });
  const columns = Number(await grid(page).getAttribute("aria-colcount"));
  const rows = Number(await grid(page).getAttribute("aria-rowcount"));
  const row = Math.floor((position - 1) / columns);
  await scrollArea(page).evaluate(
    (el, share) => el.scrollTo(0, el.scrollHeight * share - 60),
    row / rows,
  );
  const cell = page.locator(`[data-index="${position - 1}"]`);
  await expect(cell).not.toHaveAttribute("aria-label", "Loading");
  await cell.click();
  await expect(viewer(page)).toBeVisible();
}

async function openFolder(page: Page, root: string, folder?: string) {
  await chooseRoot(page, root);
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });
  if (folder) await selectFolder(page, folder);
}

test("E4: across the page edge both ways, with a photo and a video on it", async ({
  page,
}, testInfo) => {
  await openFolder(page, fixtures().edgeRoot, "mixed");
  await openItem(page, 99);
  await expect(title(page)).toHaveText("item-099.jpg");
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("item-100.jpg");
  await expect(original(page, "item-100.jpg")).toBeVisible();
  await expect(viewer(page)).toContainText("100 of 205");

  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("item-101.mp4");
  await expect(viewer(page)).toContainText("101 of 205");
  await expect.poll(() => video(page).evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(320);
  await expect(viewer(page).getByRole("img", { name: "Loading" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("viewer-video.png") });
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("item-100.jpg");
  await expect(video(page)).toHaveCount(0);

  // The other way round: a video is item 200, a photo item 201.
  await button(page, "Close").click();
  await openItem(page, 201);
  await expect(title(page)).toHaveText("item-201.jpg");
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("item-200.mp4");
  await expect(video(page)).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("item-201.jpg");
  for (let i = 0; i < 4; i++) await button(page, "Next").click();
  await expect(viewer(page)).toContainText("205 of 205");
  await expect(button(page, "Next")).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("item-204.jpg");
});

test("E4: first, single and broken items", async ({ page }) => {
  await openFolder(page, fixtures().edgeRoot, "single");
  await openItem(page, 1);
  await expect(viewer(page)).toContainText("1 of 1");
  await expect(button(page, "Previous")).toBeDisabled();
  await expect(button(page, "Next")).toBeDisabled();
  await expect(original(page, "only.jpg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);

  await selectFolder(page, "broken");
  await openItem(page, 1);
  await expect(title(page)).toHaveText("not-video.mp4");
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This video can't be played. The file may be damaged.",
  );
  await page.keyboard.press("ArrowRight");
  // A PNG with the wrong extension is a perfectly good picture.
  await expect(original(page, "png-named.jpg")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  // Cut off after a third: the rest of the picture is still shown.
  await expect(original(page, "truncated.jpg")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("zero.jpg");
  await expect(viewer(page).getByRole("alert")).toHaveText("This image couldn't be displayed");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(original(page, "png-named.jpg")).toBeVisible();
});

test("E5: twenty quick presses settle on the right item", async ({ page }) => {
  await openFolder(page, fixtures().edgeRoot, "mixed");
  await openItem(page, 95);
  await expect(title(page)).toHaveText("item-095.jpg");
  // Every title and preview from here on, to catch an old one that comes back late.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const dialog = document.querySelector("dialog")!;
    new MutationObserver(() => {
      const name = dialog.querySelector("h2")!.textContent!;
      if (seen.at(-1) !== name) seen.push(name);
    }).observe(dialog, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  // Sent from inside the page: Playwright needs about 45 ms for each press.
  const timing = await page.evaluate(async () => {
    const started = performance.now();
    let slowest = 0;
    for (let i = 0; i < 20; i++) {
      const pressed = performance.now();
      const key = { key: "ArrowRight", bubbles: true, cancelable: true };
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", key));
      slowest = Math.max(slowest, performance.now() - pressed);
      await new Promise((r) => setTimeout(r, 10));
    }
    return { total: Math.round(performance.now() - started), slowest: Math.round(slowest) };
  });
  console.log(`20 presses in ${timing.total} ms, the slowest handled in ${timing.slowest} ms`);
  expect(timing.total).toBeLessThan(500);
  await expect(title(page)).toHaveText("item-115.jpg");
  await expect(viewer(page)).toContainText("115 of 205");
  await expect(original(page, "item-115.jpg")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(title(page)).toHaveText("item-115.jpg");
  await expect(video(page)).toHaveCount(0);
  const seen = (await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).filter(
    (name) => name !== "Loading",
  );
  expect(seen).toEqual([...seen].sort());
});

test("E6: a video stops when you move on, and closing returns to the last item", async ({
  page,
}) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 1);
  await expect(title(page)).toHaveText("a long.mp4");
  await expect.poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState)).not.toBe(0);
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.paused)).toBe(true); // no autoplay
  const old = await video(page).elementHandle();
  await video(page).evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    v.currentTime = 300;
    await v.play();
  });
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 })
    .toBeGreaterThan(300.2);

  await button(page, "Next").click();
  await expect(original(page, "b photo.jpg")).toBeVisible();
  await expect(video(page)).toHaveCount(0);
  const left = await old!.evaluate((v) => {
    const el = v as HTMLVideoElement;
    return { paused: el.paused, source: el.getAttribute("src"), network: el.networkState };
  });
  expect(left).toEqual({ paused: true, source: null, network: 0 });

  await button(page, "Close").click();
  await expect.poll(() => focusedLabel(page)).toBe("b photo.jpg");
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
});

test("E7: the order stays while the viewer is open and changes when it closes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await chooseRoot(page, fixtures().bigRoot);
  await page.locator("[data-state=ready]").first().waitFor();
  const index = 7;
  const names = await cards(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute("aria-label")),
  );
  await page.locator(`[data-index="${index}"]`).click();
  await expect(viewer(page)).toContainText(/8 of [\d,]+ found so far/);

  // The scan ends and the final order is ready, but nothing here moves.
  await expect(viewer(page).locator("header")).toHaveText(new RegExp(`8 of ${count(12_000)}$`), {
    timeout: 60_000,
  });
  await page.waitForTimeout(1500);
  await expect(scrollArea(page)).toHaveAttribute("data-order", "discovery");
  expect(names[index]).toContain(await title(page).textContent());
  await page.keyboard.press("ArrowRight");
  const next = names[index + 1]!;
  await expect(title(page)).toHaveText(next.split(",")[0]!);

  await page.keyboard.press("Escape");
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural");
  await expect.poll(() => focusedLabel(page)).toBe(next);
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
});

test("E10: videos the browser cannot play are converted", async ({ page }) => {
  await openFolder(page, fixtures().edgeRoot, "unplayable");
  await openItem(page, 1);
  for (const name of ["mpeg4.mp4", "prores.mov"]) {
    await expect(title(page)).toHaveText(name);
    await expect.poll(() => video(page).getAttribute("src")).toContain("/stream/index.m3u8");
    await expect
      .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 })
      .toBeGreaterThan(0);
    if (name === "mpeg4.mp4") await button(page, "Next").click();
  }
  await expect(button(page, "Previous")).toBeEnabled();
});

test("E11: seeking uses ranges, and closing the browser leaves no file open", async ({
  browser,
}, testInfo) => {
  // LMV_SEEKS=1000 is the full check of plan T3.2.
  const seeks = Number(process.env.LMV_SEEKS ?? 60);
  test.setTimeout(60_000 + seeks * 1000);
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const page = await context.newPage();
  const statuses: Record<number, number> = {};
  page.on("response", (r) => {
    if (r.url().endsWith("/content")) statuses[r.status()] = (statuses[r.status()] ?? 0) + 1;
  });
  const folder = fixtures().viewerRoot;
  /** Windows refuses to rename a folder while a file in it is open. */
  const nothingOpen = async () => {
    try {
      await rename(folder, `${folder}-moved`);
    } catch {
      return false;
    }
    await rename(`${folder}-moved`, folder);
    return true;
  };
  await openFolder(page, folder);
  await expect(page.locator("[data-state=ready]")).toHaveCount(4, { timeout: 20_000 });
  await openItem(page, 1);
  await expect.poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState)).not.toBe(0);
  const completed = await video(page).evaluate(async (v: HTMLVideoElement, n: number) => {
    let done = 0;
    v.addEventListener("seeked", () => done++);
    for (let i = 0; i < n; i++) {
      v.currentTime = Math.random() * 590;
      // Every third seek replaces one that is still running.
      if (i % 3) await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
    }
    return done;
  }, seeks);
  expect(completed).toBeGreaterThanOrEqual(Math.floor((seeks * 2) / 3) - 1);
  expect(Object.keys(statuses)).toEqual(["206"]);
  await context.close();
  await expect.poll(nothingOpen, { timeout: 10_000 }).toBe(true);
  console.log(`${seeks} seeks: ${statuses[206]} range answers, no file left open`);
});

test("E13: Escape leaves fullscreen first, then the viewer", async ({ page }) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 1);
  await expect.poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState)).not.toBe(0);
  await button(page, "Full screen").click();
  const fullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
  await expect.poll(fullscreen).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(fullscreen).toBe(false);
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
});

const seekBar = (page: Page) => viewer(page).getByRole("slider", { name: "Seek" });
const preview = (page: Page) => viewer(page).locator("[data-picture]");
const currentTime = (page: Page) =>
  video(page).evaluate((v: HTMLVideoElement) => Math.round(v.currentTime));

test("E23: the seek bar shows the picture at the pointer", async ({ page }, testInfo) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 1);
  await expect(button(page, "Play")).toBeEnabled();
  const duration = await video(page).evaluate((v: HTMLVideoElement) => v.duration);
  const box = (await seekBar(page).boundingBox())!;
  const pointTo = (part: number) =>
    page.mouse.move(box.x + box.width * part, box.y + box.height / 2);
  /** Average colour of the picture that is shown. */
  const colour = () =>
    preview(page)
      .locator("img")
      .evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        const canvas = new OffscreenCanvas(8, 8);
        const draw = canvas.getContext("2d")!;
        draw.drawImage(img, 0, 0, 8, 8);
        return [...draw.getImageData(0, 0, 8, 8).data].join();
      });

  await expect(preview(page)).toHaveCount(0);
  await pointTo(0.5);
  await expect(preview(page)).toHaveAttribute("data-picture", "ready", { timeout: 15_000 });
  const minutes = Math.floor(duration / 2 / 60);
  await expect(preview(page)).toContainText(new RegExp(`^(${minutes}|${minutes - 1}):\\d\\d$`));
  const first = await colour();
  await page.screenshot({ path: testInfo.outputPath("seek-preview.png") });
  expect(await currentTime(page)).toBe(0);
  await pointTo(0.9);
  await expect.poll(colour).not.toBe(first);

  // At both ends the picture stays on the screen.
  for (const part of [0.001, 0.999]) {
    await pointTo(part);
    const shown = (await preview(page).boundingBox())!;
    expect(shown.x).toBeGreaterThanOrEqual(0);
    expect(shown.x + shown.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }

  // A click goes there. A drag goes where it ends, and not before.
  await pointTo(0.5);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => currentTime(page)).toBeGreaterThan(duration * 0.49);
  expect(await currentTime(page)).toBeLessThan(duration * 0.51);
  await page.mouse.down();
  for (const part of [0.45, 0.35, 0.25]) await pointTo(part);
  await expect(preview(page)).toBeVisible();
  expect(await currentTime(page)).toBeGreaterThan(duration * 0.49);
  await page.mouse.up();
  await expect.poll(() => currentTime(page)).toBeLessThan(duration * 0.26);
  expect(await currentTime(page)).toBeGreaterThan(duration * 0.24);
  await page.mouse.move(10, 200);
  await expect(preview(page)).toHaveCount(0);
});

test("E23: controls by keyboard and in full screen", async ({ page }, testInfo) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 1);
  await expect(button(page, "Play")).toBeEnabled();
  await button(page, "Mute").click();
  await expect(button(page, "Unmute")).toBeVisible();
  await button(page, "Play").focus();
  await page.keyboard.press("Space");
  await expect(button(page, "Pause")).toBeFocused();
  await expect.poll(() => currentTime(page)).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await expect(seekBar(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(20);
  expect(await currentTime(page)).toBeLessThan(30);

  await button(page, "Full screen").click();
  await expect(button(page, "Exit full screen")).toBeVisible();
  const bar = viewer(page).getByRole("group", { name: "Video controls" });
  const opacity = () => bar.evaluate((el) => getComputedStyle(el).opacity);
  expect(await opacity()).toBe("1");
  await expect.poll(opacity, { timeout: 6000 }).toBe("0");
  const box = (await seekBar(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(opacity).toBe("1");
  await expect(preview(page)).toHaveAttribute("data-picture", "ready", { timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath("seek-fullscreen.png") });
  // Space belongs to the video, not to the button that was pressed.
  await page.keyboard.press("Space");
  await expect(button(page, "Play")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("a long.mp4");
  await button(page, "Exit full screen").click();
  await expect(button(page, "Exit full screen")).toHaveCount(0);
});

test("E23: playback speed", async ({ page }, testInfo) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 1);
  await expect(button(page, "Play")).toBeEnabled();
  const speed = viewer(page).getByRole("button", { name: /^Playback speed/ });
  await expect(speed).toHaveText("1×");
  await speed.click();
  const menu = viewer(page).getByRole("menu", { name: "Playback speed" });
  await expect(menu.getByRole("menuitemradio", { name: "Normal" })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("speed-menu.png") });
  const axe = await new AxeBuilder({ page }).include("dialog").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  // Escape closes the menu, and only the menu.
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(viewer(page)).toBeVisible();
  await expect(speed).toBeFocused();

  await speed.click();
  await menu.getByRole("menuitemradio", { name: "2×" }).click();
  await expect(speed).toHaveText("2×");
  await button(page, "Mute").click();
  await button(page, "Play").click();
  // Two seconds of video in about one.
  const at = () => video(page).evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(at).toBeGreaterThan(0.5);
  const [start, t0] = [await at(), Date.now()];
  await page.waitForTimeout(2000);
  const rate = ((await at()) - start) / ((Date.now() - t0) / 1000);
  expect(rate).toBeGreaterThan(1.6);
  await page.keyboard.press("Shift+Comma");
  await expect(speed).toHaveText("1.75×");
});

test("E14: each slide is announced", async ({ page }) => {
  await openFolder(page, fixtures().viewerRoot);
  await openItem(page, 2);
  const live = viewer(page).locator("[aria-live=polite]");
  await expect(live).toHaveText("b photo.jpg, 2 of 4");
  expect(await focusedLabel(page)).toBe("Close");
  await expect(viewer(page)).toHaveAccessibleName("b photo.jpg");
  await page.keyboard.press("ArrowRight");
  await expect(live).toHaveText("c small.jpg, 3 of 4");
});

test("E15: back to the exact place, or to the last item seen", async ({ page }) => {
  await openFolder(page, fixtures().edgeRoot, "boundary");
  await cards(page).first().waitFor();
  // Not on a row boundary, so a rounded position would show.
  await scrollArea(page).evaluate((el) => el.scrollTo(0, 333));
  const at = () => scrollArea(page).evaluate((el) => el.scrollTop);
  const inView = await cards(page).evaluateAll((els) =>
    els
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.top > 200 && r.bottom < innerHeight;
      })
      .map((e) => e.getAttribute("data-index")),
  );
  await page.locator(`[data-index="${inView[0]}"]`).click();
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await button(page, "Close").click();
  await expect(viewer(page)).toHaveCount(0);
  expect(await at()).toBe(333);
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).dataset.index))
    .toBe(inView[0]);

  await scrollArea(page).evaluate((el) => el.scrollTo(0, 0));
  await cards(page).first().focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("img-001.jpg");
  for (let i = 1; i < 40; i++) await page.keyboard.press("ArrowRight");
  await expect(title(page)).toHaveText("img-040.jpg");
  // Targets P3a and P3b (spec 14.1) are measured properly in phase 5; this is a first look.
  const times = await page.evaluate(() =>
    ["open", "slide"].map((what) =>
      performance
        .getEntriesByName(`lmv:viewer-${what}`)
        .map((e) => Math.round(e.duration))
        .sort((a, b) => a - b),
    ),
  );
  console.log(
    `preview on screen, ms: opening ${times[0]!.join(" ")}; slides ${times[1]!.join(" ")}`,
  );
  await page.keyboard.press("Escape");
  await expect.poll(() => focusedLabel(page)).toBe("img-040.jpg, in boundary");
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
});

test("photos fit, keep their orientation, and zoom around the pointer", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openFolder(page, fixtures().viewerRoot);
  await expect(page.locator("[data-state=ready]")).toHaveCount(4, { timeout: 20_000 });
  await openItem(page, 2);
  const box = async (name: string) => (await original(page, name).boundingBox())!;
  await expect(original(page, "b photo.jpg")).toBeVisible();
  const big = await box("b photo.jpg");
  expect(big.width / big.height).toBeCloseTo(4 / 3, 2);
  expect(big.width).toBeGreaterThan(900); // enlarged thumbnails stop at 360
  await page.screenshot({ path: testInfo.outputPath("viewer-photo.png") });

  const point = { x: big.x + big.width * 0.25, y: big.y + big.height * 0.25 };
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -500);
  await expect.poll(async () => (await box("b photo.jpg")).width).toBeGreaterThan(big.width * 2);
  const zoomed = await box("b photo.jpg");
  expect((point.x - zoomed.x) / zoomed.width).toBeCloseTo(0.25, 2);
  expect((point.y - zoomed.y) / zoomed.height).toBeCloseTo(0.25, 2);
  await page.mouse.down();
  await page.mouse.move(point.x - 100, point.y - 50, { steps: 5 });
  await page.mouse.up();
  const dragged = await box("b photo.jpg");
  expect(dragged.x).toBeCloseTo(zoomed.x - 100, 0);
  expect(dragged.y).toBeCloseTo(zoomed.y - 50, 0);
  await page.screenshot({ path: testInfo.outputPath("viewer-zoomed.png") });
  await page.keyboard.press("ArrowRight"); // pans
  await expect(title(page)).toHaveText("b photo.jpg");
  expect((await box("b photo.jpg")).x).toBeCloseTo(dragged.x - 80, 0);
  await button(page, "Reset").click();
  expect((await box("b photo.jpg")).width).toBeCloseTo(big.width, 0);

  await page.keyboard.press("ArrowRight");
  await expect(original(page, "c small.jpg")).toBeVisible();
  expect(await box("c small.jpg")).toMatchObject({ width: 300, height: 200 });
  await page.keyboard.press("ArrowRight");
  await expect(original(page, "d sideways.jpg")).toBeVisible();
  const sideways = await box("d sideways.jpg");
  expect(sideways.width / sideways.height).toBeCloseTo(3 / 4, 2);
});

test("E17: an online-only file is explained and its original never requested", async ({
  page,
}, testInfo) => {
  const requested: string[] = [];
  page.on("request", (r) => requested.push(r.url()));
  await openFolder(page, fixtures().onlineOnlyRoot);
  const cloud = page.getByRole("gridcell", { name: "cloud.jpg, online only" });
  const id = await cloud.locator("[data-media-id]").getAttribute("data-media-id");
  await cloud.click();
  await expect(viewer(page).getByRole("alert")).toHaveText(
    "This file is stored online only. Make it available offline in OneDrive to view it.",
  );
  await page.screenshot({ path: testInfo.outputPath("viewer-online-only.png") });
  await page.keyboard.press("ArrowRight");
  await expect(original(page, "local.jpg")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(500);
  expect(requested.some((url) => url.endsWith("/content"))).toBe(true);
  expect(requested.filter((url) => url.includes(`/api/media/${id}/`))).toEqual([]);
});
