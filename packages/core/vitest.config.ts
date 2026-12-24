import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Exhaustive and 5,000-repository tests take about 3 s here, too close to the 5 s default
    // when the machine is busy. Same limit as apps/web.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
