// E24: edit a video (spec 18): remove two sections, the preview jumps over them, export into a folder
// of the root, the result plays and appears in the grid; cancel an export; axe and 200% zoom.
import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseRoot, stub } from "./app";
import { E2E_FIXTURES_DIR } from "./env";

const ROOT = path.join(E2E_FIXTURES_DIR, "editing");
const OUT = path.join(ROOT, "exports");
const LENGTH = 30;

const viewer = (page: Page) => page.getByRole("dialog").first();
const video = (page: Page) => viewer(page).locator("video");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  // prettier-ignore
  execFileSync("ffmpeg", ["-nostdin", "-v", "error",
    "-f", "lavfi", "-i", `testsrc2=s=1280x720:r=30:d=${LENGTH}`,
    "-f", "lavfi", "-i", `sine=f=440:d=${LENGTH}`,
    "-c:v", "libx264", "-preset", "veryfast", "-g", "30", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-movflags", "+faststart", "-y", path.join(ROOT, "clip.mp4")]);
});

/** Opens the clip in the viewer and waits until Edit can be used. */
async function openClip(page: Page) {
  // A video card's text starts with its length; its name starts with the file name.
  await page.getByRole("gridcell", { name: /^clip\.mp4,/ }).click();
  await expect(video(page)).toHaveAttribute("src", /\/content$/, { timeout: 20_000 });
  await expect(button(page, "Edit")).toBeEnabled({ timeout: 20_000 });
}

/** Moves the playhead, as the seek bar does. */
const seek = (page: Page, seconds: number) =>
  video(page).evaluate(
    (el, to) =>
      new Promise<void>((resolve) => {
        const v = el as HTMLVideoElement;
        v.addEventListener("seeked", () => resolve(), { once: true });
        v.currentTime = to;
      }),
    seconds,
  );

/** Problems axe calls serious or critical. */
async function axe(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0, 120)}`));
}

test("E24: cut two sections, preview, export into a folder of the root, and play the result", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  await chooseRoot(page, ROOT);
  await openClip(page);
  await button(page, "Edit").click();
  await expect(viewer(page).getByText("Editing")).toBeVisible();

  await seek(page, 5);
  await button(page, "Remove a section").click();
  await seek(page, 15);
  await button(page, "Remove a section").click();
  await expect(page.getByRole("slider", { name: "End of section 2" })).toHaveAttribute(
    "aria-valuetext",
    "0:20.0",
  );
  await expect(viewer(page).getByText("Original 0:30 · Result 0:20")).toBeVisible();
  expect(await axe(page), "axe, Cut").toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("edit-cut.png") });

  // The preview: frames shown while playing from 3 s to 22 s (spikes.md S9 allows one or two of
  // each removed section).
  const shown = await video(page).evaluate(
    (el) =>
      new Promise<number[]>((resolve) => {
        const v = el as HTMLVideoElement;
        const times: number[] = [];
        const onFrame = (_: number, frame: VideoFrameCallbackMetadata) => {
          times.push(frame.mediaTime);
          if (v.currentTime >= 22) {
            v.pause();
            resolve(times);
          } else v.requestVideoFrameCallback(onFrame);
        };
        v.muted = true;
        v.addEventListener(
          "seeked",
          () => {
            v.requestVideoFrameCallback(onFrame);
            void v.play();
          },
          { once: true },
        );
        v.currentTime = 3;
      }),
  );
  const inside = (from: number, to: number) => shown.filter((t) => t > from && t < to).length;
  expect(inside(5.05, 9.95), "frames of the first section").toBeLessThanOrEqual(2);
  expect(inside(15.05, 19.95), "frames of the second section").toBeLessThanOrEqual(2);
  expect(inside(10, 15), "frames between them").toBeGreaterThan(100);

  await page.getByRole("tab", { name: "Compress" }).click();
  await expect(page.getByRole("row", { name: /^File size/ })).toBeVisible();
  expect(await axe(page), "axe, Compress").toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("edit-compress.png") });

  await button(page, "Export…").click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("clip (edited)");
  expect(await axe(page), "axe, export dialog").toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("edit-export.png") });
  await stub({ status: "selected", path: OUT, driveType: "Fixed" });
  await dialog.getByRole("button", { name: "Change folder" }).click();
  await expect(dialog.getByText("exports", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText("Saved as clip (edited).mp4 in exports")).toBeVisible({
    timeout: 120_000,
  });
  await button(page, "Done").click();
  await expect(viewer(page).getByText("Editing")).toHaveCount(0);
  expect(readdirSync(OUT)).toEqual(["clip (edited).mp4"]);

  // The grid finds it once the viewer has closed, and it plays: 20 seconds.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("gridcell", { name: /^clip \(edited\)\.mp4,/ })).toHaveCount(1, {
    timeout: 30_000,
  });
  await page.getByRole("gridcell", { name: /^clip \(edited\)\.mp4,/ }).click();
  await expect(video(page)).toHaveAttribute("src", /\/content$/, { timeout: 20_000 });
  await expect
    .poll(() => video(page).evaluate((el) => (el as HTMLVideoElement).duration))
    .toBeGreaterThan(19.8);
  expect(await video(page).evaluate((el) => (el as HTMLVideoElement).duration)).toBeLessThan(20.3);
  await video(page).evaluate((el) => {
    const v = el as HTMLVideoElement;
    v.muted = true;
    return v.play();
  });
  await expect
    .poll(() => video(page).evaluate((el) => (el as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0.5);
});

test("E24: an export can be stopped, and leaves nothing behind", async ({ page }) => {
  test.setTimeout(120_000);
  await chooseRoot(page, ROOT);
  await openClip(page);
  await button(page, "Edit").click();
  await button(page, "Export…").click();
  const dialog = page.getByRole("dialog", { name: "Export video" });
  // VP9 is the slowest, so the export is still running when it is stopped.
  await dialog.getByRole("combobox", { name: "Format" }).selectOption("webm-vp9");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("clip (edited)");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText("Exporting clip (edited).webm")).toBeVisible();
  await button(page, "Cancel export").click();
  await expect(page.getByText("The unfinished file is deleted.")).toBeVisible();
  await button(page, "Stop export").click();
  await expect(page.getByRole("dialog", { name: /Export|Stop/ })).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect(viewer(page).getByText("Editing")).toBeVisible();
  expect(readdirSync(ROOT).filter((n) => n.endsWith(".webm") || n.endsWith(".lmv-export"))).toEqual(
    [],
  );
  expect(existsSync(path.join(ROOT, "clip (edited).webm"))).toBe(false);
});

test("E24: Edit mode fits at 200% zoom", async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  // A 1280 x 720 window at 200% has room for 640 x 360 of the page.
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 640, height: 360 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await chooseRoot(page, ROOT);
  await openClip(page);
  await button(page, "Edit").click();
  await seek(page, 5);
  await button(page, "Remove a section").click();
  const outside = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("button, input, [role=slider], [role=switch], h2")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.left < 0 || r.right > innerWidth + 1);
        })
        .map((el) => el.textContent || el.getAttribute("aria-label")),
    );
  expect(await outside()).toEqual([]);
  await expect(button(page, "Export…")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("edit-200.png") });
  await page.getByRole("tab", { name: "Compress" }).click();
  expect(await outside()).toEqual([]);
  await button(page, "Export…").click();
  await expect(page.getByRole("dialog", { name: "Export video" })).toBeVisible();
  expect(await outside()).toEqual([]);
  // The dialog is taller than the window: it scrolls to its buttons.
  const exportButton = page
    .getByRole("dialog", { name: "Export video" })
    .getByRole("button", { name: "Export", exact: true });
  await exportButton.scrollIntoViewIfNeeded();
  await expect(exportButton).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("edit-200-export.png") });
  await context.close();
});
