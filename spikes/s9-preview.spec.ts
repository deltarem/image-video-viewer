// Spike S9 (spec 18.4, 18.11): "Preview result" jumps over removed sections while a video plays.
// For a video the browser plays by itself and one converted while it plays (12.3), measures:
//   - how far playback gets into the removed section before the jump (frames shown from it),
//   - how long the picture stands still after the jump.
// Two ways to notice the section: `requestVideoFrameCallback` (every frame) and `timeupdate`
// (about 4 times a second).
//
// Run in the app copy, after `npm run build`:
//   npx playwright test --config spikes/s9-preview.config.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { cards, chooseRoot } from "../tests/e2e/app";

const FOLDER = path.join(os.tmpdir(), "lmv-s9");
const LENGTH = 90;

test.beforeAll(() => {
  rmSync(FOLDER, { recursive: true, force: true });
  mkdirSync(FOLDER, { recursive: true });
  const make = (file: string, codec: string[]) =>
    // prettier-ignore
    execFileSync("ffmpeg", ["-nostdin", "-v", "error",
      "-f", "lavfi", "-i", `testsrc2=s=1280x720:r=30:d=${LENGTH}`,
      "-f", "lavfi", "-i", `sine=f=440:d=${LENGTH}`, ...codec, "-y", path.join(FOLDER, file)]);
  // prettier-ignore
  make("a-original.mp4", ["-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
  make("b-converted.mpg", ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-c:a", "mp2"]);
});

test.afterAll(() => rmSync(FOLDER, { recursive: true, force: true }));

type Jump = { from: number; to: number; framesInside: number; stillMs: number; noticedAt: number };

/** Plays from `start` and jumps over `[from, to)` the way given. */
function playOver(page: Page, start: number, from: number, to: number, way: "frame" | "time") {
  return page
    .getByRole("dialog")
    .locator("video")
    .evaluate(
      (el, { start, from, to, way }) =>
        new Promise<Jump>((resolve, reject) => {
          const v = el as HTMLVideoElement;
          let framesInside = 0;
          let jumpedAt = 0;
          let noticedAt = 0;
          const timer = setTimeout(() => reject(new Error("no frame after the jump")), 30_000);
          const jump = (t: number) => {
            if (jumpedAt || t < from || t >= to) return;
            noticedAt = t;
            jumpedAt = performance.now();
            v.currentTime = to;
          };
          const onTime = () => jump(v.currentTime);
          const onFrame = (_: number, meta: VideoFrameCallbackMetadata) => {
            const t = meta.mediaTime;
            if (t >= from && t < to) framesInside++;
            if (way === "frame") jump(t);
            if (jumpedAt && t >= to - 0.05) {
              clearTimeout(timer);
              v.removeEventListener("timeupdate", onTime);
              v.pause();
              resolve({ from, to, framesInside, noticedAt, stillMs: performance.now() - jumpedAt });
              return;
            }
            v.requestVideoFrameCallback(onFrame);
          };
          if (way === "time") v.addEventListener("timeupdate", onTime);
          v.muted = true;
          v.currentTime = start;
          v.addEventListener(
            "seeked",
            () => {
              v.requestVideoFrameCallback(onFrame);
              void v.play();
            },
            { once: true },
          );
        }),
      { start, from, to, way },
    );
}

test("S9: preview jumps", async ({ page }) => {
  test.setTimeout(600_000);
  await chooseRoot(page, FOLDER);
  await expect(page.getByText("2 items").first()).toBeVisible({ timeout: 60_000 });
  // The original plays as it is (`/content`), the MPEG-2 file is converted (`/stream/`).
  for (const [i, [name, src]] of [
    ["a-original.mp4", /\/content$/],
    ["b-converted.mpg", /\/stream\//],
  ].entries()) {
    await cards(page).nth(i).click();
    await expect(page.getByRole("dialog").getByRole("heading")).toHaveText(name as string);
    await expect(page.getByRole("dialog").locator("video")).toHaveAttribute("src", src!, {
      timeout: 20_000,
    });
    // A short section soon after (the next segments are often made already), then a long one.
    for (const [from, to] of [
      [12, 14],
      [30, 70],
    ] as const)
      for (const way of ["frame", "time"] as const) {
        const jump = await playOver(page, from - 3, from, to, way);
        console.log(JSON.stringify({ name, way, ...jump, stillMs: Math.round(jump.stillMs) }));
      }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
