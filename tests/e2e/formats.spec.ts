// E21: every supported video format in the viewer, one after the other (spec 10.4, 12.3).
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { DAMAGED, PROTECTED, SAMPLES, SOUND_ONLY } from "../fixtures/make-formats";
import { cards, chooseRoot, fixtures } from "./app";

const viewer = (page: Page) => page.getByRole("dialog");
const title = (page: Page) => viewer(page).getByRole("heading");
const video = (page: Page) => viewer(page).locator("video");
const next = (page: Page) => viewer(page).getByRole("button", { name: "Next" });

/** FFmpeg processes reading from the formats folder. */
function conversions(): number {
  const script =
    "@(Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\" | " +
    "Where-Object { $_.CommandLine -match 'mpegts' -and $_.CommandLine -match 'formats' }).Count";
  return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script]).toString());
}

type Played = { width: number; height: number; time: number; frames: number; sound: number };
const state = (page: Page): Promise<Played> =>
  video(page).evaluate((el) => {
    const v = el as HTMLVideoElement & { webkitAudioDecodedByteCount: number };
    return {
      width: v.videoWidth,
      height: v.videoHeight,
      time: v.currentTime,
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      sound: v.webkitAudioDecodedByteCount,
    };
  });

/** Plays from a position, and waits until the picture has moved on. */
async function playFrom(page: Page, seconds: number): Promise<Played> {
  const { frames } = await state(page);
  await video(page).evaluate((el, to) => {
    const v = el as HTMLVideoElement;
    v.muted = true;
    v.currentTime = to;
    return v.play();
  }, seconds);
  await expect
    .poll(async () => (await state(page)).time, { timeout: 20_000 })
    .toBeGreaterThan(seconds + 0.3);
  const now = await state(page);
  expect(now.time).toBeLessThan(seconds + 5);
  expect(now.frames).toBeGreaterThan(frames);
  await video(page).evaluate((el) => (el as HTMLVideoElement).pause());
  return now;
}

async function goTo(page: Page, name: string) {
  while ((await title(page).textContent()) !== name) await next(page).click();
  await expect(video(page)).toHaveAttribute("src", /\/stream\//, { timeout: 20_000 });
}

test("E21: plays, seeks and leaves every format", async ({ page }, testInfo) => {
  test.setTimeout(600_000);
  await chooseRoot(page, fixtures().formatsRoot);
  await expect(page.locator("[data-order]")).toHaveAttribute("data-order", "natural", {
    timeout: 60_000,
  });
  await expect(page.getByText(`${SAMPLES.length + 4} items`).first()).toBeVisible();
  await cards(page).first().click();

  const messages = new Map([
    [PROTECTED, "This video is copy-protected and can't be played here."],
    [SOUND_ONLY, "This file has sound but no picture."],
    [DAMAGED, "This video can't be played. The file may be damaged."],
  ]);
  const seen = new Set<string>();
  for (let i = 0; i < SAMPLES.length + 4; i++) {
    const name = (await title(page).textContent())!;
    seen.add(name);
    const sample = SAMPLES.find((s) => s.file === name);
    await test.step(name, async () => {
      const message = messages.get(name);
      if (message) {
        await expect(viewer(page).getByRole("alert")).toHaveText(message);
        await expect(page.locator("video, audio")).toHaveCount(0);
        return;
      }
      await expect
        .poll(async () => (await state(page)).width, { timeout: 30_000 })
        .toBeGreaterThan(0);
      const converts =
        !sample ||
        sample.expected === "converted" ||
        (sample.expected === "ac3" && testInfo.project.name === "chrome");
      const src = await video(page).getAttribute("src");
      expect(src).toMatch(converts ? /\/stream\/index\.m3u8$/ : /\/content$/);
      const started = await playFrom(page, 0);
      expect(started.width / started.height).toBeCloseTo(16 / 9, 1);
      if (sample?.audio !== null) expect(started.sound).toBeGreaterThan(0);
      await playFrom(page, 8); // forwards,
      await playFrom(page, 3); // and back again
    });
    // The picture above the seek bar comes from the original, also for a converted video.
    if (name === "dv.avi" || name === "avchd.mts") {
      const box = (await viewer(page).getByRole("slider", { name: "Seek" }).boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.95, box.y + box.height / 2);
      await expect(viewer(page).locator("[data-picture=ready] img")).toBeVisible();
      await page.mouse.move(10, 200);
    }
    if (name === "dv.avi") await page.screenshot({ path: testInfo.outputPath("converted.png") });
    if (i < SAMPLES.length + 3) {
      await next(page).click();
      await expect(title(page)).not.toHaveText(name);
    }
  }
  expect(seen.size).toBe(SAMPLES.length + 4);
  await page.keyboard.press("Escape");
  await expect.poll(conversions).toBe(0);
});

test("E21: skipping through converted videos, closing and losing the page stop FFmpeg", async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const page = await context.newPage();
  await chooseRoot(page, fixtures().formatsRoot);
  await expect(page.locator("[data-order]")).toHaveAttribute("data-order", "natural", {
    timeout: 60_000,
  });
  await cards(page).first().click();
  // Past a dozen videos without waiting for any of them.
  await goTo(page, "dv.mov");
  await expect.poll(async () => (await state(page)).width, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect.poll(conversions).toBe(0);

  // Without a goodbye: the server notices by itself, after 30 seconds without a request.
  await cards(page).first().click();
  await goTo(page, "dv.mov");
  await expect.poll(async () => (await state(page)).width, { timeout: 30_000 }).toBeGreaterThan(0);
  await context.setOffline(true);
  await context.close();
  await expect.poll(conversions, { timeout: 60_000 }).toBe(0);
});
