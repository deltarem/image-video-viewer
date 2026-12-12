import { expect, test } from "@playwright/test";

test.describe("app shell", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`renders with brand tokens in ${scheme} theme`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(page).toHaveTitle("Local Media Viewer");
      await expect(page.getByRole("heading", { name: "Local Media Viewer" })).toBeVisible();

      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bg).toBe(scheme === "dark" ? "rgb(20, 20, 20)" : "rgb(244, 244, 244)");

      await page.screenshot({ path: testInfo.outputPath(`welcome-${scheme}.png`) });
    });
  }

  test("serves the app icon", async ({ request }) => {
    const res = await request.get("/icon.svg");
    expect(res.ok()).toBe(true);
    expect(res.headers()["content-type"]).toContain("image/svg+xml");
  });

  test("pages forbid framing", async ({ request }) => {
    const res = await request.get("/");
    expect(res.headers()["x-frame-options"]).toBe("DENY");
    expect(res.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  });
});
