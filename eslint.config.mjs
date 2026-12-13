import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "dist/**",
      ".fixtures/**",
      ".spike-data/**",
      "test-results/**",
      "playwright-report/**",
      "next-env.d.ts",
    ],
  },
  {
    rules: {
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    // CLI tools, spikes and fixture generators print progress on purpose.
    files: [
      "scripts/**",
      "spikes/**",
      "tests/fixtures/**",
      "tests/e2e/**",
      "tests/perf/**",
      "tests/checks/**",
      "src/worker/**",
    ],
    rules: { "no-console": "off" },
  },
];

export default config;
