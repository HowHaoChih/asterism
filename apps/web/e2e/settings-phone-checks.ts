import { expect, type Locator, type Page } from "@playwright/test";

export const PHONE_SETTINGS_SECTIONS = ["github", "gist", "general", "ai", "rules", "backup", "data"] as const;

const CONTROL = "button, input, select, a, summary, textarea";

async function tapTarget(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { x, y, misses } = await control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const misses = [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]].filter(([dx, dy]) => {
      const hit = document.elementFromPoint(x + dx, y + dy);
      return !hit || (hit !== el && !el.contains(hit));
    });
    return { x, y, misses };
  });
  expect(misses, `44px target for ${await control.getAttribute("data-testid")}`).toEqual([]);
  await page.touchscreen.tap(x, y);
}

export async function checkPhoneSettingsTargets(page: Page) {
  const root = page.getByTestId("settings-mobile-root");
  const main = page.locator("main");
  const back = page.getByTestId("settings-mobile-back");
  const allChecked = new Set<string>();
  await expect(root.getByRole("button")).toHaveCount(7);

  for (const id of PHONE_SETTINGS_SECTIONS) {
    const row = root.getByTestId(`settings-mobile-${id}`);
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(52);
    await tapTarget(page, row);
    const section = page.locator(`.settings-anchor[data-section="${id}"]`);
    await expect(section).toBeVisible();
    await expect(page.locator(".settings-anchor:visible")).toHaveCount(1);
    if (id === "general") await expect(section.getByTestId("appearance-studio")).toBeVisible();

    const { limit, step } = await main.evaluate((el) => {
      const header = el.querySelector(".settings-chrome")!.getBoundingClientRect();
      return {
        limit: Math.max(0, el.scrollHeight - el.clientHeight),
        step: Math.max(44, Math.floor((el.clientHeight - header.height - 44) / 2)),
      };
    });
    const inspected = new Set<string>();
    const small = new Set<string>();
    for (let top = 0; ; top = Math.min(top + step, limit)) {
      await main.evaluate((el, y) => { el.scrollTop = y; }, top);
      const sample = await section.evaluate(async (pane, selector) => {
        const painted = () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        await painted();
        const scroller = pane.closest("main")!;
        const start = scroller.scrollTop;
        const main = scroller.getBoundingClientRect();
        const header = document.querySelector(".settings-chrome")!.getBoundingClientRect();
        const top = Math.max(main.top, header.bottom, 0);
        const bottom = Math.min(main.bottom, innerHeight);
        const controls: string[] = [];
        const misses: string[] = [];
        for (const el of pane.querySelectorAll<HTMLElement>(selector)) {
          if (el.closest("[hidden]")) continue;
          // Native closed details still give their descendants layout boxes in Chromium.
          const closedDetails = el.closest("details:not([open])");
          if (closedDetails && el.closest("summary")?.parentElement !== closedDetails) continue;
          // A visually hidden checkbox is activated by its rendered label.
          const target = el.matches(".sr-only") && el instanceof HTMLInputElement ? el.labels?.[0] : el;
          if (!target || target.closest(".sr-only")) continue;
          let box = target.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          if (box.bottom <= top || box.top >= bottom) continue;
          // Partly under the sticky header or the lower edge: bring it to the middle of what can be
          // seen, as a reader would, and measure it there.
          let y = box.top + box.height / 2;
          const covered = Math.min(box.top, y - 21) < top || Math.max(box.bottom, y + 21) > bottom;
          if (covered) {
            scroller.scrollTop += y - (top + bottom) / 2;
            await painted();
            box = target.getBoundingClientRect();
            y = box.top + box.height / 2;
          }
          const x = box.left + box.width / 2;
          if (x - 21 < 0 || x + 21 > document.documentElement.clientWidth) {
            scroller.scrollTop = start;
            continue;
          }
          const name = el.dataset.testid || el.id || el.getAttribute("aria-label")
            || target.textContent?.trim().slice(0, 32) || el.getAttribute("autocomplete") || el.tagName;
          controls.push(name);
          const directions = [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]].filter(([dx, dy]) => {
            const hit = document.elementFromPoint(x + dx, y + dy);
            return !hit || (hit !== target && !target.contains(hit));
          });
          if (directions.length) misses.push(`${name} at ${Math.round(x)},${Math.round(y)}: ${directions.join(" / ")}`);
          if (covered) {
            scroller.scrollTop = start;
            await painted();
          }
        }
        return { controls, misses };
      }, CONTROL);
      for (const name of sample.controls) inspected.add(name);
      for (const miss of sample.misses) small.add(miss);
      if (top === limit) break;
    }
    expect(inspected.size, `${id} has controls measured below the header`).toBeGreaterThan(0);
    expect([...small], `${id} has unobstructed 44px targets`).toEqual([]);
    for (const name of inspected) allChecked.add(`${id}:${name}`);
    await tapTarget(page, back);
    await expect(row).toBeFocused();
  }
  expect(allChecked.size).toBeGreaterThan(12);
}

export async function checkPhoneSettingsCopy(page: Page) {
  const root = page.getByTestId("settings-mobile-root");
  await expect(root.getByRole("button")).toHaveCount(7);
  const back = page.getByTestId("settings-mobile-back");
  const compare = async (scope: Locator, selector: string) => {
    const samples = await scope.locator(selector).evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const el = node as HTMLElement;
        const box = el.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0 || getComputedStyle(el).visibility !== "visible") return [];
        return [{
          text: el.textContent?.trim(),
          clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        }];
      }),
    );
    expect(samples.length, `visible samples for ${selector}`).toBeGreaterThan(0);
    expect(samples.filter((sample) => !sample.text || sample.clipped), selector).toEqual([]);
  };
  await compare(root, "button > span");
  for (const id of PHONE_SETTINGS_SECTIONS) {
    const row = root.getByTestId(`settings-mobile-${id}`);
    await row.click();
    const section = page.locator(`.settings-anchor[data-section="${id}"]`);
    await expect(section).toBeVisible();
    if (id === "general") await expect(section.getByTestId("appearance-studio")).toBeVisible();
    await compare(section, ":is(h2, h3, h4), [data-setting-label]");
    if (id === "github") {
      const sync = section.getByTestId("github-stars-sync-now");
      await expect(sync).toHaveAccessibleName(/GitHub/);
      const form = section.locator("#settings-github-form");
      await expect(form).toBeHidden();
      await expect(sync).toBeVisible();
      const toggle = section.getByTestId("settings-github-form-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toHaveAttribute("aria-controls", "settings-github-form");
      await expect(toggle.locator(".settings-caret")).toHaveCSS("transition-duration", "0s");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      const following = form.getByTestId("github-follow-sync-switch");
      await expect(following).toBeVisible();
      await expect(following).toHaveAccessibleName(/GitHub Following/);
      await expect(following).toHaveAccessibleDescription(/\S/);
      await expect(form.getByTestId("github-following-import")).toContainText(/GitHub Following/);
      await toggle.click();
      await expect(form).toBeHidden();
    }
    await page.keyboard.press("Tab");
    await back.focus();
    await expect(back).toBeFocused();
    await expect(back).toHaveCSS("outline-style", "solid");
    await expect(back).toHaveCSS("outline-width", "2px");
    await back.click();
    await expect(row).toBeFocused();
  }
}
