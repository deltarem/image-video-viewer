import { defineConfig } from "@playwright/test";
import { E2E_DATA_DIR, E2E_PORT, E2E_STUB_FILE } from "./tests/e2e/env";

const baseURL = `http://127.0.0.1:${E2E_PORT}`;

// Target browsers are Edge and Chrome stable (spec 1.3). Playwright's bundled Chromium lacks
// proprietary codecs such as H.264, so the installed browsers are used through channels.
//
// The web server is the real launcher (worker + Next.js) on its own port and data folder, with
// the stub folder picker (spec 5.2). It needs a build: run `npm run build` first.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "edge", use: { channel: "msedge" } },
    { name: "chrome", use: { channel: "chrome" } },
  ],
  webServer: {
    command: "node scripts/launcher.mjs --no-browser",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      MEDIA_VIEWER_PORT: String(E2E_PORT),
      MEDIA_VIEWER_DATA_DIR: E2E_DATA_DIR,
      MEDIA_VIEWER_PICKER: "stub",
      MEDIA_VIEWER_PICKER_STUB_FILE: E2E_STUB_FILE,
    },
  },
});
