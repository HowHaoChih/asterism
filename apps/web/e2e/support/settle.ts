import type { Page } from "@playwright/test";

/**
 * Waits until everything that is moving has arrived. Overlays slide or scale in, so a measurement
 * taken right after opening one is off by a few pixels. Endless animations are left out.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter(({ playState, effect }) => playState === "running" && effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished),
    ),
  );
}
