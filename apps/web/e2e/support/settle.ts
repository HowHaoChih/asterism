import type { Page } from "@playwright/test";

/**
 * Waits until everything that is moving has arrived. Overlays slide or scale in, so a measurement
 * taken right after opening one is off by a few pixels. Animations that have no end of their own
 * are left out: endless ones, and those that follow the scroll position instead of the time. So are
 * those inside a folded section (`hidden="until-found"`): the browser skips its content, and their
 * `finished` promise may never settle.
 */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter(
          ({ playState, timeline, effect }) =>
            playState === "running" &&
            timeline instanceof DocumentTimeline &&
            effect?.getComputedTiming().endTime !== Infinity &&
            (effect as KeyframeEffect | null)?.target?.checkVisibility() !== false,
        )
        .map((animation) => animation.finished),
    ),
  );
}
