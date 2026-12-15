// E24: edit a video (spec 18): remove two sections, the preview jumps over them, export into a folder
// of the root, the result plays and appears in the grid; cancel an export; axe and 200% zoom;
// keyboard only and high contrast (brand 11, plan T7.13).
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

  await button(page, "Save as…").click();
  const dialog = page.getByRole("dialog", { name: "Save as" });
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("clip (edited)");
  expect(await axe(page), "axe, export dialog").toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("edit-export.png") });
  await stub({ status: "selected", path: OUT, driveType: "Fixed" });
  await dialog.getByRole("button", { name: "Change folder" }).click();
  await expect(dialog.getByText("exports", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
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
  await button(page, "Save as…").click();
  const dialog = page.getByRole("dialog", { name: "Save as" });
  // VP9 is the slowest, so the export is still running when it is stopped.
  await dialog.getByRole("combobox", { name: "Format" }).selectOption("webm-vp9");
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("clip (edited)");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saving clip (edited).webm")).toBeVisible();
  await button(page, "Stop saving").click();
  await expect(page.getByText("The unfinished file is deleted.")).toBeVisible();
  await button(page, "Stop").click();
  await expect(page.getByRole("dialog", { name: /Save as|Saving|Stop/ })).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect(viewer(page).getByText("Editing")).toBeVisible();
  expect(readdirSync(ROOT).filter((n) => n.endsWith(".webm") || n.endsWith(".lmv-export"))).toEqual(
    [],
  );
  expect(existsSync(path.join(ROOT, "clip (edited).webm"))).toBe(false);
});

/**
 * Presses Tab until the element with this role and name has the focus. Every element on the way
 * must show a focus ring (brand 11); those that do not are added to `noRing`.
 */
async function tabTo(
  page: Page,
  role: Parameters<Page["getByRole"]>[0],
  name: string,
  noRing: string[],
) {
  const target = page.getByRole(role, { name, exact: true });
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const style = getComputedStyle(el);
      const ring = style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0;
      return ring ? null : el.outerHTML.slice(0, 100);
    });
    if (focused) noRing.push(focused);
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Tab never reached ${role} "${name}"`);
}

test("E24: a section can be removed and saved with the keyboard only", async ({ page }) => {
  test.setTimeout(180_000);
  const out = path.join(ROOT, "keyboard");
  mkdirSync(out, { recursive: true });
  await chooseRoot(page, ROOT);
  await expect(page.getByRole("gridcell", { name: /^clip\.mp4,/ })).toBeVisible();
  // From here on only keys: the card has the focus as after Tab into the grid.
  await page.getByRole("gridcell", { name: /^clip\.mp4,/ }).focus();
  await page.keyboard.press("Enter");
  await expect(video(page)).toHaveAttribute("src", /\/content$/, { timeout: 20_000 });
  await expect(button(page, "Edit")).toBeEnabled({ timeout: 20_000 });
  const noRing: string[] = [];
  await tabTo(page, "button", "Edit", noRing);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Cut" })).toBeFocused();

  await tabTo(page, "button", "Remove a section", noRing);
  await page.keyboard.press("Enter");
  await tabTo(page, "textbox", "End of section 1", noRing);
  await page.keyboard.press("Control+A");
  await page.keyboard.type("0:15");
  await page.keyboard.press("Enter");
  await tabTo(page, "textbox", "Start of section 1", noRing).catch(async () => {
    await page.getByRole("textbox", { name: "Start of section 1" }).focus();
    noRing.push("Tab order: Start comes before End, so Tab from End wrapped");
  });
  await page.keyboard.press("Control+A");
  await page.keyboard.type("0:10");
  await page.keyboard.press("Enter");
  await tabTo(page, "slider", "End of section 1", noRing);
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByRole("slider", { name: "End of section 1" })).toHaveAttribute(
    "aria-valuetext",
    "0:16.0",
  );
  await expect(viewer(page).getByText("Original 0:30 · Result 0:24")).toBeVisible();

  await tabTo(page, "tab", "Cut", noRing);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Compress" })).toBeFocused();
  await expect(page.getByRole("row", { name: /^File size/ })).toBeVisible();

  await tabTo(page, "button", "Save as…", noRing);
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Save as" });
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("clip (edited)");
  await stub({ status: "selected", path: out, driveType: "Fixed" });
  await tabTo(page, "button", "Change folder", noRing);
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("keyboard", { exact: true })).toBeVisible();
  await tabTo(page, "button", "Save", noRing);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Saved as clip (edited).mp4 in keyboard")).toBeVisible({
    timeout: 120_000,
  });
  await expect(button(page, "Done")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, "Edit")).toBeFocused();
  expect(readdirSync(out)).toEqual(["clip (edited).mp4"]);
  expect(noRing, "focused without a focus ring").toEqual([]);
});

test("E24: Edit mode in high contrast", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ forcedColors: "active" });
  await chooseRoot(page, ROOT);
  await openClip(page);
  await button(page, "Edit").click();
  await seek(page, 5);
  await button(page, "Remove a section").click();
  await seek(page, 20);
  await page.screenshot({ path: testInfo.outputPath("edit-high-contrast.png") });
  // Windows takes background colours away: what is drawn with them alone disappears.
  const seen = await viewer(page).evaluate((root) => {
    const shows = (el: Element | null, pseudo?: string) => {
      if (!el) return "missing";
      const s = getComputedStyle(el, pseudo);
      const fill = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.forcedColorAdjust === "none";
      const line = (side: string) =>
        s.getPropertyValue(`border-${side}-style`) !== "none" &&
        parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0;
      const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
      return fill || outline || ["top", "right", "bottom", "left"].every(line) ? "seen" : "lost";
    };
    return {
      handle: shows(root.querySelector("[role=slider]"), "::before"),
      removed: shows(root.querySelector("[class*=removed]:not([class*=Label])")),
      playhead: shows(root.querySelector("[class*=playhead]")),
      chosenTab: shows(root.querySelector("[role=tab][aria-selected=true]")),
      chosenRow: shows(root.querySelector("[aria-current=true][aria-label^='Section']")),
      saveAs: shows(
        [...root.querySelectorAll("button")].find((b) => b.textContent === "Save as…")!,
      ),
    };
  });
  expect(seen).toEqual({
    handle: "seen",
    removed: "seen",
    playhead: "seen",
    chosenTab: "seen",
    chosenRow: "seen",
    saveAs: "seen",
  });
  await seek(page, 7);
  await page.screenshot({ path: testInfo.outputPath("edit-high-contrast-section.png") });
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
  await expect(button(page, "Save as…")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("edit-200.png") });
  await page.getByRole("tab", { name: "Compress" }).click();
  expect(await outside()).toEqual([]);
  await button(page, "Save as…").click();
  await expect(page.getByRole("dialog", { name: "Save as" })).toBeVisible();
  expect(await outside()).toEqual([]);
  // The dialog is taller than the window: it scrolls to its buttons.
  const exportButton = page
    .getByRole("dialog", { name: "Save as" })
    .getByRole("button", { name: "Save", exact: true });
  await exportButton.scrollIntoViewIfNeeded();
  await expect(exportButton).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("edit-200-export.png") });
  await context.close();
});
