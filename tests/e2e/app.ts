// Steps shared by the browser tests.
import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { E2E_FIXTURES_JSON, E2E_STUB_FILE, type E2EFixtures } from "./env";

export const fixtures = () => JSON.parse(readFileSync(E2E_FIXTURES_JSON, "utf8")) as E2EFixtures;

/** The next answer of the stub folder picker. */
export async function stub(answer: object) {
  await writeFile(E2E_STUB_FILE, JSON.stringify(answer));
  await rm(`${E2E_STUB_FILE}.calls`, { force: true });
}

export async function chooseRoot(page: Page, folder: string) {
  await stub({ status: "selected", path: folder, driveType: "Fixed" });
  await page.goto("/");
  await page.getByRole("button", { name: "Choose root folder" }).click();
  await expect(page.getByRole("tree", { name: "Folders" })).toBeVisible();
}

export async function changeRoot(page: Page, folder: string) {
  await stub({ status: "selected", path: folder, driveType: "Fixed" });
  await page.getByRole("button", { name: "Change root" }).click();
}

export const treeItem = (page: Page, name: string) =>
  page
    .getByRole("treeitem")
    .filter({ hasText: new RegExp(`^${name}( \\(couldn.t be opened\\))?$`) });
// Scoped: Next.js adds its own role="alert" route announcer to every page.
export const alert = (page: Page) => page.getByRole("main").getByRole("alert");
export const currentCrumb = (page: Page) =>
  page.getByRole("navigation", { name: "Folder path" }).locator("[aria-current=page]");
export const selectFolder = (page: Page, name: string) =>
  treeItem(page, name)
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
export const grid = (page: Page) => page.getByRole("grid", { name: "Photos and videos" });
/** The cards of the grid, without the month headings of date order. */
export const cards = (page: Page) => page.locator("[role=gridcell][data-index]");
