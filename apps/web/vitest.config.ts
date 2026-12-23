import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

/**
 * Unit test configuration for apps/web.
 *
 * The Playwright end-to-end suite lives in `e2e/` and must NOT be picked up by
 * Vitest (it needs a real browser and a running dev server). It is executed
 * separately through `pnpm e2e`.
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Large integration tests take over 4s on a loaded 4-CPU runner, close to the 5s default.
      testTimeout: 20_000,
      hookTimeout: 20_000,
      setupFiles: ["./src/i18n/testSetup.ts"],
      exclude: [...configDefaults.exclude, "e2e/**", "playwright.config.ts"],
    },
  }),
);
