// Playwright config for spike S9: the browser test setup, with the spike as its only test.
import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import base from "../playwright.config";

type Server = Exclude<PlaywrightTestConfig["webServer"], unknown[] | undefined>;

export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "s9-*.spec.ts",
  globalSetup: "../tests/e2e/global-setup.ts",
  // The launcher's path is relative to the repository.
  webServer: { ...(base.webServer as Server), cwd: ".." },
});
