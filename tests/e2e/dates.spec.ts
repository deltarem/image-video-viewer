// E22: sorting by date, the month headings and the date rail (spec 9.5, 9.9).
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { cards, chooseRoot, fixtures, grid, selectFolder } from "./app";
import { DATED_YEARS } from "./env";

// Dates wait while a viewer is open, and behind the 10,001 files of an earlier test.
test.describe.configure({ timeout: 240_000 });

const scrollArea = (page: Page) => page.locator("[data-order]");
const rail = (page: Page) => page.getByRole("slider", { name: "Go to date" });
const sortByDate = (page: Page) => page.getByRole("switch", { name: "Sort by date" });
const viewer = (page: Page) => page.getByRole("dialog");
const [FIRST, LAST] = [DATED_YEARS[0]!, DATED_YEARS.at(-1)!];
const heading = (page: Page, month: string) =>
  grid(page).getByRole("gridcell", { name: month, exact: true });
/** Distance of a month heading from the top of the scroll area. */
const fromTop = async (page: Page, month: string) =>
  (await heading(page, month).boundingBox())!.y - (await scrollArea(page).boundingBox())!.y;

/** Name of the first card that is completely on screen. */
const topCard = (page: Page) =>
  scrollArea(page).evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const cells = [...el.querySelectorAll("[data-index]")]
      .filter((c) => c.getBoundingClientRect().top >= top)
      .sort((a, b) => Number(a.getAttribute("data-index")) - Number(b.getAttribute("data-index")));
    return cells[0]?.getAttribute("aria-label")?.split(",")[0];
  });

async function openByDate(page: Page) {
  await chooseRoot(page, fixtures().datedRoot);
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural", { timeout: 60_000 });
  await expect(rail(page)).toHaveCount(0);
  await sortByDate(page).click();
  await expect(scrollArea(page)).toHaveAttribute("data-order", "date", { timeout: 180_000 });
  await expect(rail(page)).toBeVisible();
}

test("E22: newest first, and the rail goes to any year", async ({ page }, testInfo) => {
  await openByDate(page);
  // The file names run the other way: "photo 1" is the oldest.
  await expect(cards(page).first()).toHaveAttribute("aria-label", new RegExp(`^${LAST}-12 `));
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `December ${LAST}`);
  // Each month begins on a row of its own, under its heading.
  expect(await fromTop(page, `December ${LAST}`)).toBeLessThan(
    (await cards(page).first().boundingBox())!.y - (await scrollArea(page).boundingBox())!.y,
  );
  const june = (await heading(page, `June ${LAST}`).boundingBox())!;
  const lastOfDecember = (await page
    .getByRole("gridcell", { name: new RegExp(`^${LAST}-12 photo 1\\.jpg,`) })
    .boundingBox())!;
  expect(june.y).toBeGreaterThan(lastOfDecember.y + lastOfDecember.height);
  await page.screenshot({ path: testInfo.outputPath("rail-top.png") });

  // Click a year.
  const middle = FIRST + 10;
  await rail(page).getByText(String(middle), { exact: true }).click();
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `December ${middle}`);
  const row = page.getByRole("gridcell", { name: new RegExp(`^${middle}-12 `) });
  await expect(row.first()).toBeInViewport();
  // The heading of the month is at the top.
  expect(await fromTop(page, `December ${middle}`)).toBeGreaterThanOrEqual(0);
  expect(await fromTop(page, `December ${middle}`)).toBeLessThan(40);
  await page.screenshot({ path: testInfo.outputPath("rail-year.png") });

  // Drag to the end, and to the top again.
  const box = (await rail(page).boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.8, { steps: 10 });
  await page.mouse.move(x, box.y + box.height + 50, { steps: 10 });
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `June ${FIRST}`);
  await page.mouse.move(x, box.y, { steps: 5 });
  await page.mouse.up();
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `December ${LAST}`);

  // The wheel moves the marker as well.
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, 3000);
  await expect(rail(page)).not.toHaveAttribute("aria-valuetext", `December ${LAST}`);
  await expect(grid(page)).toBeVisible();
});

test("E22: by keyboard, and the viewer follows the dates", async ({ page }) => {
  await openByDate(page);
  await rail(page).focus();
  await page.keyboard.press("PageDown");
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `December ${LAST - 1}`);
  await page.keyboard.press("ArrowDown");
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `June ${LAST - 1}`);
  await page.keyboard.press("PageUp");
  await expect(rail(page)).toHaveAttribute("aria-valuetext", `December ${LAST - 1}`);

  // Back to the grid: the focus is on the item the rail went to.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  const title = viewer(page).getByRole("heading");
  await expect(title).toHaveText(new RegExp(`^${LAST - 1}-12 `));
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await expect(title).toHaveText(new RegExp(`^${LAST - 1}-06 `));
  const seen = await title.textContent();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator(":focus")).toHaveAttribute("aria-label", new RegExp(`^${seen}`));
});

test("E22: stays on for other folders and after Refresh, and goes off again", async ({ page }) => {
  await openByDate(page);
  await selectFolder(page, "even");
  await expect(scrollArea(page)).toHaveAttribute("data-order", "date");
  const newestEven = DATED_YEARS.filter((y) => y % 2 === 0).at(-1)!;
  await expect.poll(() => topCard(page)).toContain(`${newestEven}-12`);

  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(scrollArea(page)).not.toHaveAttribute("data-order", "date");
  await expect(scrollArea(page)).toHaveAttribute("data-order", "date", { timeout: 180_000 });
  await expect.poll(() => topCard(page)).toContain(`${newestEven}-12`);

  await sortByDate(page).click();
  await expect(scrollArea(page)).toHaveAttribute("data-order", "natural");
  await expect(rail(page)).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`E22: axe finds nothing, ${colorScheme}`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await openByDate(page);
    await rail(page)
      .getByText(String(FIRST + 5), { exact: true })
      .hover();
    await page.screenshot({ path: testInfo.outputPath("rail.png") });
    const { violations } = await new AxeBuilder({ page }).include("main").analyze();
    expect(
      violations.map((v) => v.id).filter((id) => id !== "label-content-name-mismatch"),
    ).toEqual([]);
  });
