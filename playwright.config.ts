import { defineConfig } from "@playwright/test";

const port = Number(process.env.MEDIA_VIEWER_PORT ?? 3210);
const baseURL = `http://127.0.0.1:${port}`;

// Target browsers are Edge and Chrome stable (spec 1.3). Playwright's bundled Chromium lacks
// proprietary codecs such as H.264, so the installed browsers are used through channels.
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "edge", use: { channel: "msedge" } },
    { name: "chrome", use: { channel: "chrome" } },
  ],
  webServer: {
    command: process.env.CI ? "npm run start" : "npm run dev",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { NEXT_TELEMETRY_DISABLED: "1" },
  },
});
