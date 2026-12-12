// Choosing a root, scan status and the folder tree (plan T1.15 to T1.18), with the stub picker.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { E2E_FIXTURES_JSON, E2E_STUB_FILE, WIDE_FOLDER_COUNT, type E2EFixtures } from "./env";

const fixtures = () => JSON.parse(readFileSync(E2E_FIXTURES_JSON, "utf8")) as E2EFixtures;

async function stub(answer: object) {
  await writeFile(E2E_STUB_FILE, JSON.stringify(answer));
  await rm(`${E2E_STUB_FILE}.calls`, { force: true });
}

async function pickerCalls(): Promise<{ startAt: string | null }[]> {
  const text = await readFile(`${E2E_STUB_FILE}.calls`, "utf8").catch(() => "");
  return text.trim()
    ? text
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
}

async function chooseRoot(page: Page, folder: string) {
  await stub({ status: "selected", path: folder, driveType: "Fixed" });
  await page.goto("/");
  await page.getByRole("button", { name: "Choose root folder" }).click();
  await expect(page.getByRole("tree", { name: "Folders" })).toBeVisible();
}

const treeItem = (page: Page, name: string) =>
  page
    .getByRole("treeitem")
    .filter({ hasText: new RegExp(`^${name}( \\(couldn.t be opened\\))?$`) });
// Scoped: Next.js adds its own role="alert" route announcer to every page.
const alert = (page: Page) => page.getByRole("main").getByRole("alert");
const currentCrumb = (page: Page) =>
  page.getByRole("navigation", { name: "Folder path" }).locator("[aria-current=page]");

test.describe("welcome and picker", () => {
  test("cancel leaves the welcome screen as it was", async ({ page }) => {
    await stub({ status: "cancelled" });
    await page.goto("/");
    await expect(page.getByText("Your files are never changed.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Choose root folder" }).click();
    await expect(page.getByRole("button", { name: "Choose root folder" })).toBeEnabled();
    await expect(alert(page)).toHaveCount(0);
    expect(await pickerCalls()).toHaveLength(1);
  });

  test("shows the waiting state while the picker is open", async ({ page }) => {
    await stub({ status: "cancelled", delayMs: 1500 });
    await page.goto("/");
    await page.getByRole("button", { name: "Choose root folder" }).click();
    await expect(
      page.getByRole("button", { name: "Waiting for folder selection…" }),
    ).toBeDisabled();
    await expect(page.getByRole("button", { name: "Choose root folder" })).toBeEnabled();
  });

  test("an unreadable folder offers Retry, which reopens the picker there", async ({ page }) => {
    const { deniedFolder } = fixtures();
    await stub({ status: "selected", path: deniedFolder, driveType: "Fixed" });
    await page.goto("/");
    await page.getByRole("button", { name: "Choose root folder" }).click();
    await expect(alert(page)).toContainText("This folder can't be opened");
    await expect(page.getByRole("button", { name: "Choose another folder" })).toBeVisible();

    await stub({ status: "cancelled" });
    await page.getByRole("button", { name: "Retry" }).click();
    await expect.poll(pickerCalls).toEqual([{ startAt: deniedFolder }]);
  });

  test("a network folder is refused without Retry", async ({ page }) => {
    await stub({ status: "selected", path: fixtures().basicRoot, driveType: "Network" });
    await page.goto("/");
    await page.getByRole("button", { name: "Choose root folder" }).click();
    await expect(alert(page)).toContainText("Network folders aren't supported yet");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  });
});

test.describe("dashboard", () => {
  test("scans the root and shows the tree and status", async ({ page }, testInfo) => {
    const { basicRoot } = fixtures();
    await chooseRoot(page, basicRoot);
    await expect(currentCrumb(page)).toHaveText(path.basename(basicRoot));
    await expect(page.getByRole("banner")).toContainText("4 items");
    await expect(treeItem(page, "Family")).toBeVisible();
    await expect(treeItem(page, "Trips")).toBeVisible();
    await expect(page.getByRole("switch", { name: "Include subfolders" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.screenshot({ path: testInfo.outputPath("dashboard.png") });
  });

  test("expanding does not change the selection; selecting does", async ({ page }) => {
    const { basicRoot } = fixtures();
    await chooseRoot(page, basicRoot);
    const rootName = path.basename(basicRoot);
    await page.getByRole("button", { name: "Expand Trips" }).click();
    await expect(treeItem(page, "Beach")).toBeVisible();
    await expect(currentCrumb(page)).toHaveText(rootName);
    await expect(treeItem(page, "Trips")).toHaveAttribute("aria-selected", "false");

    await treeItem(page, "Beach").getByRole("button", { name: "Beach" }).click();
    await expect(treeItem(page, "Beach")).toHaveAttribute("aria-selected", "true");
    await expect(currentCrumb(page)).toHaveText("Beach");
    const crumbs = page.getByRole("navigation", { name: "Folder path" });
    await expect(crumbs).toContainText(`${rootName}/Trips/Beach`);

    await crumbs.getByRole("button", { name: "Trips" }).click();
    await expect(currentCrumb(page)).toHaveText("Trips");
    await expect(treeItem(page, "Trips")).toHaveAttribute("aria-selected", "true");
  });

  test("the tree works from the keyboard", async ({ page }) => {
    await chooseRoot(page, fixtures().basicRoot);
    await expect(treeItem(page, "Trips")).toBeVisible();
    const tree = page.getByRole("tree", { name: "Folders" });
    await tree.focus();
    await page.keyboard.press("ArrowDown"); // Family
    await page.keyboard.press("ArrowDown"); // Trips
    await page.keyboard.press("ArrowRight"); // expand
    await expect(treeItem(page, "Beach")).toBeVisible();
    await page.keyboard.press("ArrowRight"); // to Beach
    await page.keyboard.press("Enter");
    await expect(currentCrumb(page)).toHaveText("Beach");
    await page.keyboard.press("ArrowLeft"); // to Trips
    await page.keyboard.press("ArrowLeft"); // collapse Trips
    await expect(treeItem(page, "Beach")).toHaveCount(0);
    await expect(tree).toHaveAttribute("aria-activedescendant", /tree-f_/);
  });

  test("skipped folders are marked and listed in Details", async ({ page }) => {
    await chooseRoot(page, fixtures().edgeRoot);
    const banner = page.getByRole("banner");
    await expect(banner).toContainText("skipped", { timeout: 15_000 });
    await expect(banner).not.toContainText("Scanning");
    await banner.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("dialog", { name: "Skipped items" });
    await expect(details).toContainText("denied");
    await expect(details).toContainText("No permission to open it");
    await expect(details).toContainText("junction-out");
    await page.screenshot({ path: test.info().outputPath("skipped-details.png") });
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);

    const denied = treeItem(page, "denied");
    await expect(denied).toHaveAttribute("data-skipped", "true");
    await denied.getByRole("button", { name: /^denied/ }).click();
    await expect(page.getByRole("main", { name: "Folder contents" })).toContainText(
      "This folder couldn't be opened",
    );
  });

  test("a root with 5,000 folders keeps the tree small in the DOM (T1.17)", async ({ page }) => {
    await chooseRoot(page, fixtures().wideRoot);
    await expect(page.getByRole("banner")).toContainText("0 items", { timeout: 20_000 });
    await expect(page.getByRole("banner")).not.toContainText("Scanning");
    await expect(treeItem(page, "folder 0")).toBeVisible();
    const rendered = await page.getByRole("treeitem").count();
    expect(rendered).toBeLessThan(80);

    const tree = page.getByRole("tree", { name: "Folders" });
    await tree.focus();
    const started = Date.now();
    await page.keyboard.press("End");
    await expect(treeItem(page, `folder ${WIDE_FOLDER_COUNT - 1}`)).toBeVisible();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await page.getByRole("treeitem").count()).toBeLessThan(80);
    await page.keyboard.press("Enter");
    await expect(currentCrumb(page)).toHaveText(`folder ${WIDE_FOLDER_COUNT - 1}`);
  });

  test("Change root switches to the new folder", async ({ page }) => {
    const { basicRoot, edgeRoot } = fixtures();
    await chooseRoot(page, basicRoot);
    await expect(treeItem(page, "Trips")).toBeVisible();
    await stub({ status: "selected", path: edgeRoot, driveType: "Fixed" });
    await page.getByRole("button", { name: "Change root" }).click();
    await expect(currentCrumb(page)).toHaveText(path.basename(edgeRoot));
    await expect(treeItem(page, "boundary")).toBeVisible();
    await expect(treeItem(page, "Trips")).toHaveCount(0);
  });
});
