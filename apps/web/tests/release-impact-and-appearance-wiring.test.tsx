// @vitest-environment happy-dom
/** The release impact dialog on the Release Radar, and the appearance preferences at the root. */
import type { ReleaseRadarItem, SupportedLocale } from "@asterism/core";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RELEASE_IMPACT_STRINGS } from "../src/components/ReleaseImpactModal";
import { useAppearance } from "../src/hooks/useAppearance";
import { createTranslator } from "../src/i18n";
import {
  ACCENT_PALETTES,
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearanceTheme,
} from "../src/lib/appearancePreferences";
import { prefersReducedMotion } from "../src/lib/motion";
import { ReleaseRadarPanel } from "../src/views/library/ReleaseRadarPanel";
import { releaseReport } from "../src/views/library/releaseReport";

const html = document.documentElement;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const name of ["data-accent", "data-font-scale", "data-motion", "style"]) html.removeAttribute(name);
});

function item(patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem {
  return {
    fullName: "acme/one",
    tagName: "v2.1.0",
    name: "v2.1.0",
    publishedAt: "2026-12-20T00:00:00Z",
    url: "https://github.com/acme/one/releases/tag/v2.1.0",
    isPrerelease: false,
    previousTag: "v2.0.0",
    impact: "minor",
    isMajorVersion: false,
    hasBreakingChanges: false,
    excerpt: "feat: add dark mode",
    isNewSinceLastCheck: false,
    ...patch,
  };
}

function renderRadar(items: ReleaseRadarItem[], locale: SupportedLocale = "en") {
  return render(
    <ReleaseRadarPanel
      tr={createTranslator(locale)}
      locale={locale}
      radar={{ items, seen: {}, lastCheckedAt: "2026-12-20T00:00:00Z" }}
      items={items}
      scanning={false}
      report={null}
      onOpen={vi.fn()}
    />,
  );
}

describe("releaseReport", () => {
  it("reads the excerpt and the version step", () => {
    expect(releaseReport(item())).toMatchObject({ semverJump: "minor", impactLevel: "notable_feature", breakingCount: 0 });
  });

  it("keeps a breaking change that the excerpt lost", () => {
    const report = releaseReport(item({ hasBreakingChanges: true }));
    expect(report).toMatchObject({ impactLevel: "breaking", breakingCount: 1 });
    expect(report.highlights.some((entry) => entry.category === "breaking")).toBe(false);
  });

  it("does not lower a security release to breaking", () => {
    const report = releaseReport(item({ hasBreakingChanges: true, excerpt: "Fixes CVE-2026-12345" }));
    expect(report.impactLevel).toBe("critical_security");
  });

  it("copes with a release without notes", () => {
    expect(releaseReport(item({ excerpt: "", name: "", previousTag: null, impact: "initial" })).highlights).toEqual([]);
  });
});

describe("Release Radar: impact dialog", () => {
  it("opens the report of the clicked release and gives the focus back", async () => {
    renderRadar([item(), item({ fullName: "acme/two", tagName: "v3.0.0", previousTag: "v2.9.0", hasBreakingChanges: true })]);
    const trigger = screen.getByRole("button", { name: "Impact: acme/two v3.0.0" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByTestId("release-impact-modal");
    expect(dialog.textContent).toContain("acme/two");
    expect(within(dialog).getByTestId("release-impact-version").textContent).toBe("v2.9.0 → v3.0.0");
    expect(within(dialog).getByTestId("release-impact-level").getAttribute("data-level")).toBe("breaking");
    expect(within(dialog).getByTestId("release-impact-hidden")).toBeTruthy();
    expect(within(dialog).getByTestId("release-impact-excerpt").textContent).toBe(RELEASE_IMPACT_STRINGS.en.excerptOnly);

    fireEvent.click(within(dialog).getByRole("button", { name: RELEASE_IMPACT_STRINGS.en.close }));
    await waitFor(() => expect(screen.queryByTestId("release-impact-modal")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it.each(["zh-TW", "zh-CN", "en", "ja", "ko"] as const)("%s: the button name starts with its visible text", (locale) => {
    renderRadar([item()], locale);
    const button = document.querySelector<HTMLButtonElement>('li button[aria-haspopup="dialog"]')!;
    const visible = button.textContent!.trim();
    expect(visible).not.toBe("");
    expect(button.getAttribute("aria-label")).toBe(`${visible}: acme/one v2.1.0`);
  });
});

describe("useAppearance", () => {
  const start = (theme: AppearanceTheme = "dark") =>
    renderHook(({ theme }: { theme: AppearanceTheme }) => useAppearance(theme), { initialProps: { theme } });

  it("leaves the design system alone until something is chosen", () => {
    start();
    expect(html.dataset).toMatchObject({ accent: "ink", fontScale: "default", motion: "system" });
    expect(html.style).toHaveLength(0);
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
  });

  it("applies and stores a choice, and restores it on the next start", () => {
    const first = start();
    const choice = { accent: "cobalt", fontScale: "comfortable", motion: "reduce" } as const;
    act(() => first.result.current[1](choice));
    expect(html.style.getPropertyValue("--accent")).toBe(ACCENT_PALETTES.cobalt.dark.accent);
    expect(html.style.getPropertyValue("--font-scale")).toBe("1.125");
    first.unmount();
    html.removeAttribute("style");
    expect(start().result.current[0]).toEqual(choice);
    expect(html.style.getPropertyValue("--accent")).toBe(ACCENT_PALETTES.cobalt.dark.accent);
  });

  it("follows the theme", () => {
    const hook = start();
    act(() => hook.result.current[1]({ ...DEFAULT_APPEARANCE_PREFERENCES, accent: "rose" }));
    hook.rerender({ theme: "light" });
    expect(html.style.getPropertyValue("--accent")).toBe(ACCENT_PALETTES.rose.light.accent);
  });
});

describe("prefersReducedMotion", () => {
  it("is true when either the system or Settings asks for it", () => {
    const system = (matches: boolean) => vi.stubGlobal("matchMedia", () => ({ matches }));
    system(false);
    expect(prefersReducedMotion()).toBe(false);
    html.setAttribute("data-motion", "reduce");
    expect(prefersReducedMotion()).toBe(true);
    system(true);
    html.setAttribute("data-motion", "system");
    expect(prefersReducedMotion()).toBe(true);
  });
});
