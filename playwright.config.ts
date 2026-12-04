import { defineConfig, devices } from "@playwright/test";

import { E2E_PORT, E2E_SANITY_PORT, e2eEnv } from "./e2e/env.mjs";

const CI = Boolean(process.env.CI);

/**
 * End-to-end tests against a production build. Content comes from the local mock Sanity
 * (`e2e/mock-sanity.mjs`); there are no model or YouTube keys, so search runs on its keyword pass and
 * nothing reaches a paid service. `E2E_SKIP_BUILD=1` reuses an existing `.next` build.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${E2E_PORT}`,
    trace: "retain-on-failure",
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/mock-sanity.mjs",
      url: `http://localhost:${E2E_SANITY_PORT}/health`,
      reuseExistingServer: !CI,
      env: { E2E_SANITY_PORT: String(E2E_SANITY_PORT) },
    },
    {
      command: process.env.E2E_SKIP_BUILD
        ? `npx next start -p ${E2E_PORT}`
        : `npx next build && npx next start -p ${E2E_PORT}`,
      url: `http://127.0.0.1:${E2E_PORT}`,
      reuseExistingServer: !CI,
      timeout: 600_000,
      env: e2eEnv,
    },
  ],
});
