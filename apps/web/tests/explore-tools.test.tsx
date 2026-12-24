// @vitest-environment happy-dom
/** The row of tools above the Explore list: order, names in five languages and design tokens. */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAILY_BRIEF_STRINGS } from "../src/components/DailyBriefCard";
import { ContributionRadarTrigger } from "../src/views/explore/ContributionRadarTrigger";
import { CrossCommunityGemsStrip } from "../src/views/explore/CrossCommunityGemsStrip";
import { DailyBriefStrip } from "../src/views/explore/DailyBriefStrip";
import { ExploreTool } from "../src/views/explore/ExploreTool";

const NAMES: Record<SupportedLocale, string[]> = {
  "zh-TW": ["今日簡報", "跨社群共振黑馬", "貢獻雷達"],
  "zh-CN": ["今日简报", "跨社群共振黑马", "贡献雷达"],
  en: ["Daily brief", "Cross-community gems", "Contribution Radar"],
  ja: ["今日のブリーフ", "コミュニティ横断のスター候補", "貢献レーダー"],
  ko: ["오늘의 브리핑", "커뮤니티를 넘나드는 스타 후보", "기여 레이더"],
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("the row of tools", () => {
  it.each(SUPPORTED_LOCALES)("keeps the whole names in the document in %s", (locale) => {
    render(
      <>
        <DailyBriefStrip locale={locale} scope="demo" onOpenRepo={() => {}} />
        <CrossCommunityGemsStrip
          locale={locale}
          state={createDemoState()}
          onInspectRepo={() => {}}
          onSelectCurator={() => {}}
        />
        <ContributionRadarTrigger locale={locale} demo />
      </>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(NAMES[locale]);
    for (const button of buttons) expect(button.className).toContain("explore-tool");
  });

  it("asks its owner to open and close, and points at the panel only while it is there", () => {
    const onOpenChange = vi.fn();
    const tool = (open: boolean) => (
      <ExploreTool
        locale="en"
        testId="sample"
        title={{ lead: "Long ", name: "name" }}
        open={open}
        onOpenChange={onOpenChange}
        placeholderClass="min-h-8"
      >
        <p>Panel</p>
      </ExploreTool>
    );
    const { rerender } = render(tool(false));
    const button = screen.getByTestId("sample-toggle");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.hasAttribute("aria-controls")).toBe(false);
    expect(screen.queryByText("Panel")).toBeNull();
    fireEvent.click(button);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    rerender(tool(true));
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.textContent).toBe("Panel");
    fireEvent.click(button);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});

describe("polish that a refactoring could lose", () => {
  it("says in every language that the summary has no names", () => {
    const hints = SUPPORTED_LOCALES.map((locale) => DAILY_BRIEF_STRINGS[locale].summaryHint);
    expect(new Set(hints).size).toBe(SUPPORTED_LOCALES.length);
    for (const hint of hints) expect(hint.trim()).not.toBe("");
  });

  it("takes every colour of the Explore styles from the design tokens", () => {
    const css = readFileSync("src/views/explore/explore.css", "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      // In a mask, black only means "opaque".
      .replace(/(?:-webkit-)?mask:[^;]+;/g, "");
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/gi)).toBeNull();
  });
});
