import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const all = "tests/unit/**/*.test.{ts,tsx}";
const timing = "tests/unit/**/*.timing.test.ts";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 120_000,
    projects: [
      {
        extends: true,
        test: { name: "unit", include: [all], exclude: [timing], sequence: { groupOrder: 0 } },
      },
      {
        // Tests with a time limit have the CPU to themselves, after everything else.
        extends: true,
        test: {
          name: "timing",
          include: [timing],
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
