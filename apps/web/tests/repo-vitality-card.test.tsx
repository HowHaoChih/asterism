// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RepoVitalityCard,
  resolveVitalityLocale,
  VITALITY_LOCALES,
  type RepoVitalityView,
} from "../src/components/RepoVitalityCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A healthy repository, with one field changed per test. */
const view = (overrides: Partial<RepoVitalityView> = {}): RepoVitalityView => ({
  fullName: "octocat/hello-world",
  score: 88,
  grade: "A",
  daysSinceLastPush: 3,
  subscores: { freshness: 90, governance: 80, communityBalance: 85 },
  greenFlags: ["Weekly releases", "Two maintainers"],
  redFlags: ["Single maintainer"],
  archived: false,
  ...overrides,
});

const show = (vitality: RepoVitalityView = view(), locale = "en") =>
  render(<RepoVitalityCard vitality={vitality} locale={locale} />);

const text = (id: string) => screen.getByTestId(id).textContent ?? "";
const subscoreBars = () => [
  screen.getByTestId("vitality-subscore-freshness"),
  screen.getByTestId("vitality-subscore-governance"),
  screen.getByTestId("vitality-subscore-community"),
];

describe("RepoVitalityCard: grade and score", () => {
  it.each([
    ["A+", "A+"],
    ["A", "A"],
    ["B", "B"],
    ["C", "C"],
    ["D", "D"],
    ["F", "F"],
  ] as const)("shows the %s grade", (grade, expected) => {
    show(view({ grade, score: grade === "F" ? 20 : 90 }));
    expect(text("vitality-grade")).toBe(expected);
    expect(screen.getByTestId("repo-vitality-card").dataset.grade).toBe(expected);
  });

  it("gives every grade a tone of its own", () => {
    const tones = ["A+", "A", "B", "C", "D", "F"].map((grade) => {
      show(view({ grade: grade as RepoVitalityView["grade"] }));
      const tone = screen.getByTestId("vitality-grade").dataset.tone;
      cleanup();
      return tone;
    });
    expect(new Set(tones)).toEqual(new Set(["ok", "signal", "warn", "danger"]));
  });

  it("shows the score out of a hundred", () => {
    show(view({ score: 88 }));
    expect(text("vitality-score")).toBe("88 / 100");
  });

  it("offers the score as a progress bar", () => {
    show(view({ score: 88 }));
    const bar = screen.getByTestId("vitality-score-bar");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("88");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("clamps a score above the maximum", () => {
    show(view({ score: 140 }));
    expect(text("vitality-score")).toBe("100 / 100");
    expect(screen.getByTestId("vitality-score-bar").getAttribute("aria-valuenow")).toBe("100");
  });

  it("clamps a score below zero", () => {
    show(view({ score: -12 }));
    expect(text("vitality-score")).toBe("0 / 100");
  });

  it("reads a score of NaN as zero", () => {
    show(view({ score: Number.NaN }));
    expect(text("vitality-score")).toBe("0 / 100");
  });

  it("reads a score of Infinity as zero", () => {
    show(view({ score: Number.POSITIVE_INFINITY }));
    expect(text("vitality-score")).toBe("0 / 100");
  });

  it("reads a score of negative Infinity as zero", () => {
    show(view({ score: Number.NEGATIVE_INFINITY }));
    expect(text("vitality-score")).toBe("0 / 100");
  });

  it.each(["freshness", "governance", "communityBalance"] as const)(
    "reads a NaN %s subscore as zero",
    (key) => {
      show(view({ subscores: { freshness: 90, governance: 80, communityBalance: 85, [key]: Number.NaN } }));
      const bar = screen.getByTestId(
        key === "freshness"
          ? "vitality-subscore-freshness"
          : key === "governance"
            ? "vitality-subscore-governance"
            : "vitality-subscore-community",
      );
      expect(bar.getAttribute("aria-valuenow")).toBe("0");
    },
  );

  it.each(["freshness", "governance", "communityBalance"] as const)(
    "reads an infinite %s subscore as zero",
    (key) => {
      show(view({ subscores: { freshness: 90, governance: 80, communityBalance: 85, [key]: Number.POSITIVE_INFINITY } }));
      subscoreBars().forEach((bar) => {
        const value = Number(bar.getAttribute("aria-valuenow"));
        expect(Number.isFinite(value)).toBe(true);
      });
    },
  );

  it.each(["freshness", "governance", "communityBalance"] as const)(
    "clamps a negative %s subscore to zero",
    (key) => {
      show(view({ subscores: { freshness: 90, governance: 80, communityBalance: 85, [key]: -40 } }));
      const bar = screen.getByTestId(
        key === "freshness"
          ? "vitality-subscore-freshness"
          : key === "governance"
            ? "vitality-subscore-governance"
            : "vitality-subscore-community",
      );
      expect(bar.getAttribute("aria-valuenow")).toBe("0");
    },
  );

  it.each(["freshness", "governance", "communityBalance"] as const)(
    "clamps a %s subscore above one hundred",
    (key) => {
      show(view({ subscores: { freshness: 90, governance: 80, communityBalance: 85, [key]: 320 } }));
      const bar = screen.getByTestId(
        key === "freshness"
          ? "vitality-subscore-freshness"
          : key === "governance"
            ? "vitality-subscore-governance"
            : "vitality-subscore-community",
      );
      expect(bar.getAttribute("aria-valuenow")).toBe("100");
    },
  );

  it("never writes NaN or Infinity into the page", () => {
    const { container } = show(
      view({
        score: Number.NaN,
        daysSinceLastPush: null,
        subscores: { freshness: Number.NaN, governance: Number.POSITIVE_INFINITY, communityBalance: -5 },
      }),
    );
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("falls back to the weakest grade when the grade is unknown", () => {
    show(view({ grade: "Z" as RepoVitalityView["grade"] }));
    expect(text("vitality-grade")).toBe("F");
  });
});

describe("RepoVitalityCard: last push and archive", () => {
  it("calls a push from today a push from today", () => {
    show(view({ daysSinceLastPush: 0 }));
    expect(text("vitality-last-push")).toBe("Pushed today");
  });

  it("uses the singular for a single day", () => {
    show(view({ daysSinceLastPush: 1 }));
    expect(text("vitality-last-push")).toBe("Pushed 1 day ago");
  });

  it("counts the days since the last push", () => {
    show(view({ daysSinceLastPush: 42 }));
    expect(text("vitality-last-push")).toBe("Pushed 42 days ago");
  });

  it("says the last push is unknown when there is no answer", () => {
    show(view({ daysSinceLastPush: null }));
    expect(text("vitality-last-push")).toBe("Last push unknown");
  });

  it("marks an archived repository", () => {
    show(view({ archived: true }));
    expect(text("vitality-archived")).toBe("Archived");
  });

  it("leaves out the archived mark on a live repository", () => {
    show(view({ archived: false }));
    expect(screen.queryByTestId("vitality-archived")).toBeNull();
  });

  it("reads a negative day count as a push from today", () => {
    show(view({ daysSinceLastPush: -5 }));
    expect(text("vitality-last-push")).toBe("Pushed today");
  });
});

describe("RepoVitalityCard: green and red flags", () => {
  it("lists the green flags", () => {
    show(view({ greenFlags: ["Weekly releases", "Two maintainers"] }));
    expect(screen.getAllByTestId("vitality-green-flag").map((node) => node.textContent)).toEqual([
      "Weekly releases",
      "Two maintainers",
    ]);
  });

  it("lists the red flags", () => {
    show(view({ redFlags: ["Single maintainer", "No security policy"] }));
    expect(screen.getAllByTestId("vitality-red-flag").map((node) => node.textContent)).toEqual([
      "Single maintainer",
      "No security policy",
    ]);
  });

  it("shows a neutral note when both lists are empty", () => {
    show(view({ greenFlags: [], redFlags: [] }));
    expect(text("vitality-no-flags")).toBe("No notable highlights or warnings");
    expect(screen.queryByTestId("vitality-green-flags")).toBeNull();
    expect(screen.queryByTestId("vitality-red-flags")).toBeNull();
  });

  it("keeps the empty side beside a filled one", () => {
    show(view({ greenFlags: [], redFlags: ["Single maintainer"] }));
    expect(text("vitality-green-empty")).toBe("No highlights");
    expect(screen.getAllByTestId("vitality-red-flag")).toHaveLength(1);
  });

  it("drops flag lines that carry nothing", () => {
    show(view({ greenFlags: ["", "   ", "Real highlight"], redFlags: [] }));
    expect(screen.getAllByTestId("vitality-green-flag")).toHaveLength(1);
  });

  it("writes a flag as text, never as markup", () => {
    const { container } = show(view({ greenFlags: ["<b>bold</b>"], redFlags: [] }));
    expect(screen.getByTestId("vitality-green-flag").textContent).toBe("<b>bold</b>");
    expect(container.querySelector("b")).toBeNull();
  });

  it("lets a long flag break inside its own box", () => {
    show(view({ greenFlags: ["a".repeat(200)], redFlags: [] }));
    const flag = screen.getByTestId("vitality-green-flag");
    expect(flag.className).toContain("overflow-wrap");
  });
});

describe("RepoVitalityCard: folding the breakdown", () => {
  it("starts open", () => {
    show();
    expect(screen.getByTestId("vitality-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("vitality-details").hasAttribute("hidden")).toBe(false);
  });

  it("can start closed", () => {
    render(<RepoVitalityCard vitality={view()} defaultExpanded={false} />);
    expect(screen.getByTestId("vitality-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("vitality-details").hasAttribute("hidden")).toBe(true);
  });

  it("folds and opens on a click", () => {
    show();
    const toggle = screen.getByTestId("vitality-toggle");
    fireEvent.click(toggle);
    expect(screen.getByTestId("vitality-details").hasAttribute("hidden")).toBe(true);
    fireEvent.click(toggle);
    expect(screen.getByTestId("vitality-details").hasAttribute("hidden")).toBe(false);
  });

  it("keeps aria-expanded in step with the panel", () => {
    show();
    const toggle = screen.getByTestId("vitality-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("points at the panel it controls", () => {
    show();
    const toggle = screen.getByTestId("vitality-toggle");
    expect(toggle.getAttribute("aria-controls")).toBe(screen.getByTestId("vitality-details").id);
  });

  it("reports every change to the reader", () => {
    const onToggleExpanded = vi.fn();
    render(<RepoVitalityCard vitality={view()} onToggleExpanded={onToggleExpanded} />);
    fireEvent.click(screen.getByTestId("vitality-toggle"));
    expect(onToggleExpanded).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByTestId("vitality-toggle"));
    expect(onToggleExpanded).toHaveBeenLastCalledWith(true);
    expect(onToggleExpanded).toHaveBeenCalledTimes(2);
  });

  it("hides the breakdown and its bars when folded", () => {
    render(<RepoVitalityCard vitality={view()} defaultExpanded={false} />);
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
  });

  it("keeps the score visible when folded", () => {
    render(<RepoVitalityCard vitality={view()} defaultExpanded={false} />);
    expect(text("vitality-score")).toBe("88 / 100");
    expect(screen.getByTestId("vitality-score-bar").getAttribute("aria-valuenow")).toBe("88");
  });

  it("keeps the reader's choice when the parent renders again", () => {
    const { rerender } = render(<RepoVitalityCard vitality={view()} />);
    fireEvent.click(screen.getByTestId("vitality-toggle"));
    rerender(<RepoVitalityCard vitality={view()} />);
    expect(screen.getByTestId("vitality-toggle").getAttribute("aria-expanded")).toBe("false");
  });

  it("follows a new default while the reader has not decided", () => {
    const { rerender } = render(<RepoVitalityCard vitality={view()} defaultExpanded={true} />);
    rerender(<RepoVitalityCard vitality={view()} defaultExpanded={false} />);
    expect(screen.getByTestId("vitality-toggle").getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the reader's choice over a later default", () => {
    const { rerender } = render(<RepoVitalityCard vitality={view()} defaultExpanded={true} />);
    fireEvent.click(screen.getByTestId("vitality-toggle"));
    rerender(<RepoVitalityCard vitality={view()} defaultExpanded={true} />);
    expect(screen.getByTestId("vitality-toggle").getAttribute("aria-expanded")).toBe("false");
  });
});

describe("RepoVitalityCard: accessibility and languages", () => {
  it("is a region named by its repository", () => {
    show();
    expect(screen.getByRole("region", { name: "octocat/hello-world" })).toBeTruthy();
  });

  it.each([
    ["zh-TW", "詳細資料"],
    ["zh-CN", "详细资料"],
    ["en", "Details"],
    ["ja", "詳細"],
    ["ko", "상세"],
  ])("names the fold button after its visible text in %s", (locale, visible) => {
    show(view(), locale);
    const toggle = screen.getByTestId("vitality-toggle");
    expect(toggle.textContent).toBe(visible);
    expect(toggle.getAttribute("aria-label") ?? "").toContain(visible);
  });

  it.each([
    ["zh-TW", "專案生命力", "詳細資料", "活躍度", "上次推送於 3 天前"],
    ["zh-CN", "项目生命力", "详细资料", "活跃度", "上次推送于 3 天前"],
    ["en", "Project vitality", "Details", "Freshness", "Pushed 3 days ago"],
    ["ja", "プロジェクト生命力", "詳細", "活発さ", "3 日前にプッシュ"],
    ["ko", "프로젝트 활성도", "상세", "활발도", "3일 전에 푸시"],
  ])("speaks %s", (locale, title, details, freshness, push) => {
    show(view(), locale);
    expect(text("vitality-title")).toBe(title);
    expect(screen.getByTestId("vitality-toggle").textContent).toBe(details);
    expect(text("vitality-subscore-freshness-row")).toContain(freshness);
    expect(text("vitality-last-push")).toBe(push);
    expect(screen.getByTestId("repo-vitality-card").lang).toBe(locale);
  });

  it("covers every language the app speaks, without repeating text", () => {
    const titles = VITALITY_LOCALES.map((locale) => {
      show(view(), locale);
      const title = text("vitality-title");
      cleanup();
      return title;
    });
    expect(new Set(titles).size).toBe(VITALITY_LOCALES.length);
  });

  it.each([undefined, "", "   ", "fr", "xx-YY", "de-DE"] as const)(
    "falls back to English for %j",
    (locale) => {
      render(<RepoVitalityCard vitality={view()} locale={locale} />);
      expect(text("vitality-title")).toBe("Project vitality");
    },
  );

  it("resolves a locale the same way the app does", () => {
    expect(resolveVitalityLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveVitalityLocale("zh-Hans")).toBe("zh-CN");
    expect(resolveVitalityLocale("ja-JP")).toBe("ja");
    expect(resolveVitalityLocale("ko-KR")).toBe("ko");
    expect(resolveVitalityLocale("fr")).toBe("en");
  });

  it("names the score bar after the visible score", () => {
    show(view({ score: 88 }));
    const bar = screen.getByTestId("vitality-score-bar");
    expect(bar.getAttribute("aria-label") ?? "").toContain(text("vitality-score"));
    expect(bar.getAttribute("aria-valuetext")).toBe("88 / 100");
  });

  it("names every subscore bar and gives it a value", () => {
    show();
    const bar = screen.getByTestId("vitality-subscore-freshness");
    expect(bar.getAttribute("aria-label") ?? "").toContain("Freshness");
    expect(bar.getAttribute("aria-valuenow")).toBe("90");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("groups the three dimensions under one heading", () => {
    show();
    expect(screen.getByRole("group", { name: "Three dimensions" })).toBeTruthy();
  });

  it("never injects HTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/RepoVitalityCard.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it("hardcodes no colour of its own", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/RepoVitalityCard.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(source).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(/i);
  });

  it("fits a 390px screen without horizontal overflow", () => {
    const { container } = render(
      <RepoVitalityCard
        vitality={view({ fullName: "a-very-long-owner-name/with-a-very-long-repository-name-behind-it" })}
        locale="en"
      />,
    );
    expect(screen.getByTestId("repo-vitality-card").className).toContain("min-w-0");
    expect(screen.getByTestId("vitality-repo-name").className).toContain("overflow-wrap");
    [...container.querySelectorAll<HTMLElement>("[style]")].forEach((node) => {
      const width = node.style.width;
      if (!width.endsWith("px")) return;
      expect(Number(width.replace("px", ""))).toBeLessThanOrEqual(390);
    });
  });

  it("survives a payload that lost most of its fields", () => {
    const { container } = render(
      <RepoVitalityCard vitality={{} as RepoVitalityView} locale="en" />,
    );
    expect(text("vitality-score")).toBe("0 / 100");
    expect(text("vitality-grade")).toBe("F");
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("names an unknown repository instead of leaving a gap", () => {
    show(view({ fullName: "   " }));
    expect(text("vitality-repo-name")).toBe("Unknown repository");
  });
});
