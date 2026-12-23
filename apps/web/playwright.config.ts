import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.ASTERISM_E2E_PORT ?? 5199);
const BASE_URL = `http://127.0.0.1:${PORT}`;

/**
 * Playwright end-to-end smoke configuration.
 *
 * - Starts the Vite dev server for apps/web on a dedicated port.
 * - Chromium only; browsers are installed per-user via
 *   `pnpm exec playwright install chromium` (never a global install).
 * - Not part of the default `pnpm test` script. CI runs it in a separate
 *   Ubuntu job that installs Chromium and its system fonts.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "zh-TW",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Vite allows one dev server per project; this one has its own port, so it may run beside `pnpm dev`.
    command: `pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
