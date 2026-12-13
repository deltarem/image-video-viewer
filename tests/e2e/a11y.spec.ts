// Accessibility (plan T4.9, brand 11): an axe scan of every screen in both themes, the whole app
// with the keyboard only, 200% zoom and Windows high contrast.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { alert, cards, chooseRoot, currentCrumb, fixtures, grid, stub, treeItem } from "./app";

const viewer = (page: Page) => page.getByRole("dialog");
const toolbar = (page: Page) => page.getByRole("banner");

/**
 * Problems axe calls serious or critical, with the elements they are about.
 *
 * One rule is replaced for cards. It wants all text on a card, so also the folder and the length of
 * a video, word for word in the name that is read out. What matters is that the label of the card,
 * its file name, comes first in that name: "001.MOV, video, in Trips".
 */
async function scan(page: Page): Promise<string[]> {
  const names = await page
    .locator("[role=gridcell]:not([aria-label=Loading])")
    .evaluateAll((all) =>
      all.map((el) => [el.getAttribute("aria-label")!, el.querySelector("[title]")!.textContent!]),
    );
  for (const [spoken, shown] of names) expect(spoken!.startsWith(shown!), spoken).toBe(true);
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) =>
      v.nodes
        .filter(
          (n) => v.id !== "label-content-name-mismatch" || !/^<div role="gridcell"/.test(n.html),
        )
        .map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0, 120)}`),
    );
}

for (const colorScheme of ["light", "dark"] as const)
  test(`axe finds nothing serious on any screen, ${colorScheme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const screens: Record<string, string[]> = {};
    const check = async (name: string) => {
      screens[name] = await scan(page);
    };
    await stub({ status: "selected", path: fixtures().deniedFolder, driveType: "Fixed" });
    await page.goto("/");
    await page.getByRole("button", { name: "Choose root folder" }).click();
    await expect(alert(page)).toContainText("This folder can't be opened");
    await check("welcome with an error");

    await chooseRoot(page, fixtures().edgeRoot);
    await expect(toolbar(page)).toContainText("skipped");
    await expect(toolbar(page)).not.toContainText("Scanning");
    await expect(page.locator("[data-state=pending]")).toHaveCount(0, { timeout: 60_000 });
    await check("dashboard");
    await page.getByRole("button", { name: "Details" }).click();
    await check("skipped items");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await check("More menu");
    await page.keyboard.press("Escape");
    await treeItem(page, "denied").getByRole("button").click();
    await expect(page.getByText("This folder couldn't be opened").last()).toBeVisible();
    await check("skipped folder");

    await treeItem(page, "mixed").getByRole("button", { name: "mixed", exact: true }).click();
    await cards(page).first().click();
    await expect(viewer(page).locator("img[data-visible]")).toBeVisible();
    await check("photo");
    await page.keyboard.press("Escape");

    await stub({ status: "selected", path: fixtures().onlineOnlyRoot, driveType: "Fixed" });
    await page.getByRole("button", { name: "Change root" }).click();
    await expect(cards(page)).toHaveCount(2);
    await cards(page).first().click();
    await expect(viewer(page).getByRole("alert")).toBeVisible();
    await check("message in the viewer");
    await page.keyboard.press("Escape");

    const other = await page.context().newPage();
    await other.goto("/");
    await other.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByRole("button", { name: "Load it" })).toBeVisible();
    await check("another tab");
    await cards(page).first().click();
    await expect(viewer(page).getByRole("button", { name: "Load it" })).toBeVisible();
    await check("another tab, in the viewer");

    expect(Object.fromEntries(Object.entries(screens).filter(([, v]) => v.length))).toEqual({});
    expect(Object.keys(screens)).toHaveLength(9);
  });

test("every task can be done with the keyboard alone", async ({ page }) => {
  const focusedName = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.getAttribute("aria-label") ?? el?.textContent ?? "";
    });
  /** Tab until something has the focus, so nothing may trap it on the way. */
  const tabTo = async (name: string | RegExp, key = "Tab") => {
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press(key);
      const now = await focusedName();
      if (typeof name === "string" ? now === name : name.test(now)) {
        // The place must be visible to someone who sees the screen.
        const ring = await page.evaluate(() => {
          const el = document.activeElement!;
          // The tree marks its active row, a card its picture.
          const row = document.getElementById(el.getAttribute("aria-activedescendant") ?? "");
          const box = el.matches("[role=gridcell]")
            ? el.querySelector("[data-media-id] > *")
            : null;
          const s = getComputedStyle(row ?? box ?? el);
          return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
        });
        expect(ring, `focus ring on ${String(name)}`).toBe(true);
        return;
      }
    }
    throw new Error(`${String(name)} cannot be reached; the focus is on "${await focusedName()}"`);
  };

  // Choose a root.
  await stub({ status: "selected", path: fixtures().basicRoot, driveType: "Fixed" });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Choose root folder" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toolbar(page)).toContainText("4 items");

  // Pick a folder in the tree.
  await expect(treeItem(page, "Trips")).toBeVisible();
  await tabTo("Folders");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(currentCrumb(page)).toHaveText("Trips");
  await expect(cards(page)).toHaveCount(2);

  // Resize the panels, then open a video and a photo, zoom, and go back.
  await tabTo("Resize folder panel");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("separator")).toHaveAttribute("aria-valuenow", "296");
  await tabTo(/^001\.MOV/);
  await page.keyboard.press("Enter");
  await expect(viewer(page).getByRole("heading")).toHaveText("001.MOV");
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page).getByRole("heading")).toHaveText("001.jpg");
  // The zoom buttons wait for the photo.
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  await tabTo("Zoom in");
  await page.keyboard.press("Enter");
  await expect(viewer(page)).toContainText("150%");
  await page.keyboard.press("0");
  await expect(viewer(page)).toContainText("100%");
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  // The browser first returns to the card it came from; the app then moves on to this one.
  await expect.poll(focusedName).toMatch(/^001\.jpg/);

  // Back through the toolbar.
  await tabTo("More", "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toBeFocused();
  await page.keyboard.press("Escape");
  await tabTo("Include subfolders", "Shift+Tab");
  await page.keyboard.press("Space");
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(cards(page)).toHaveCount(2);
  await tabTo("Refresh", "Shift+Tab");
  const refreshed = page.waitForResponse((r) => r.url().endsWith("/refresh"));
  await page.keyboard.press("Enter");
  await refreshed;
  // It starts at the root again, and goes back to the folder when the scan has found it.
  await expect(toolbar(page)).toContainText("4 items");
  await expect(treeItem(page, "Trips")).toHaveAttribute("aria-selected", "true");
  await expect(currentCrumb(page)).toHaveText("Trips");
  await tabTo(path.basename(fixtures().basicRoot), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(cards(page)).toHaveCount(4);
  await stub({ status: "selected", path: fixtures().edgeRoot, driveType: "Fixed" });
  await tabTo("Change root");
  await page.keyboard.press("Enter");
  await expect(treeItem(page, "boundary")).toBeVisible();

  // Skipped items.
  await expect(toolbar(page)).not.toContainText("Scanning");
  await tabTo("Details");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Skipped items" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Skipped items" })).toHaveCount(0);
});

test("nothing is cut off at 200% zoom", async ({ browser }, testInfo) => {
  // A 1280 x 720 window at 200% has room for 640 x 360 of the page.
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 640, height: 360 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const outside = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("button, [role=switch], [role=status], h1, h2")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          // Rows that scroll with their panel may be out of view; controls may not.
          if (!r.width || el.closest("[role=tree], [role=grid]")) return false;
          return r.left < 0 || r.right > innerWidth + 1;
        })
        .map((el) => el.textContent || el.getAttribute("aria-label")),
    );
  await page.goto("/");
  expect(await outside()).toEqual([]);
  await chooseRoot(page, fixtures().edgeRoot);
  await expect(toolbar(page)).not.toContainText("Scanning");
  await treeItem(page, "mixed").getByRole("button", { name: "mixed", exact: true }).click();
  await expect(cards(page).first()).toBeVisible();
  expect(await outside()).toEqual([]);
  expect(Number(await grid(page).getAttribute("aria-colcount"))).toBeGreaterThanOrEqual(1);
  expect((await page.locator("[data-order]").boundingBox())!.height).toBeGreaterThan(150);
  await page.screenshot({ path: testInfo.outputPath("zoom-200.png") });
  await page.getByRole("button", { name: "Details" }).click();
  const details = (await page.getByRole("dialog", { name: "Skipped items" }).boundingBox())!;
  expect(details.x).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("Escape");

  await cards(page).first().click();
  await expect(viewer(page).locator("img[data-visible]")).toBeVisible();
  expect(await outside()).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("zoom-200-viewer.png") });
  await context.close();
});

test("high contrast keeps the selection, the switch and the focus visible", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: "active" });
  await chooseRoot(page, fixtures().basicRoot);
  await expect(cards(page)).toHaveCount(4);
  const selected = treeItem(page, path.basename(fixtures().basicRoot));
  const outline = (locator: ReturnType<typeof treeItem>) =>
    locator.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(await outline(selected)).not.toBe("none");
  expect(await outline(treeItem(page, "Trips"))).toBe("none");

  // Windows takes backgrounds away, so check that the knob can be told from its track.
  const colors = () =>
    page.getByRole("switch", { name: "Include subfolders" }).evaluate((el) => {
      const [track, knob] = [el.firstElementChild!, el.firstElementChild!.firstElementChild!];
      const behind = getComputedStyle(track).backgroundColor;
      return {
        knob: getComputedStyle(knob).backgroundColor,
        track:
          behind === "rgba(0, 0, 0, 0)" ? getComputedStyle(document.body).backgroundColor : behind,
      };
    });
  const visible = async () => {
    const { knob, track } = await colors();
    return knob !== track && knob !== "rgba(0, 0, 0, 0)";
  };
  await expect.poll(visible).toBe(true);
  await expect(cards(page).nth(3)).toBeVisible();
  await expect(page.locator("[data-state=ready]")).toHaveCount(4, { timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath("high-contrast.png") });
  await page.getByRole("switch", { name: "Include subfolders" }).click();
  await expect(page.getByRole("switch", { name: "Include subfolders" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await page.waitForTimeout(300); // the colours fade
  expect(await visible()).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("high-contrast-off.png") });
  await page.getByRole("switch", { name: "Include subfolders" }).click();
  await expect(cards(page)).toHaveCount(4);

  await cards(page).nth(1).click();
  await expect(viewer(page).locator("img[data-visible]")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("high-contrast-viewer.png") });
});
