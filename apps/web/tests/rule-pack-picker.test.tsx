// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  RULE_PACK_PICKER_LOCALES,
  RulePackPickerPanel,
  collectRulePackCategories,
  rulePackPickerCopy,
  sortRuleLintIssues,
  type RuleLintIssueView,
  type RulePackPickerPanelProps,
  type RulePackSummaryView,
} from "../src/components/RulePackPickerPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const SOURCE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/components/RulePackPickerPanel.tsx",
);

function readSource(): string {
  return readFileSync(SOURCE_PATH, "utf8");
}

/** The twelve packs the product ships, in the order the catalogue lists them. */
const PACKS: readonly RulePackSummaryView[] = [
  {
    id: "ai-agents-llm",
    category: "AI Agents & LLM",
    name: "AI Agents & LLM",
    description: "Groups agent frameworks, LLM tooling and prompt infrastructure into one collection.",
    ruleCount: 12,
  },
  {
    id: "rust-systems",
    category: "Rust & Systems",
    name: "Rust & Systems",
    description: "Collects systems work written in Rust or Zig, from async runtimes to compilers.",
    ruleCount: 9,
  },
  {
    id: "frontend-ui",
    category: "Frontend & UI Craft",
    name: "Frontend & UI Craft",
    description: "Sorts design systems, component libraries and browser tooling by craft.",
    ruleCount: 11,
  },
  {
    id: "devops-infra",
    category: "DevOps & Infrastructure",
    name: "DevOps & Infrastructure",
    description: "Keeps pipelines, platforms and deployment tooling together.",
    ruleCount: 8,
  },
  {
    id: "local-first-databases",
    category: "Local-First & Databases",
    name: "Local-First & Databases",
    description: "Covers embedded engines, sync engines and local-first application stacks.",
    ruleCount: 10,
  },
  {
    id: "security-auditing",
    category: "Security & Auditing",
    name: "Security & Auditing",
    description: "Files scanners, fuzzers and audit tooling next to the code they look at.",
    ruleCount: 7,
  },
  {
    id: "python-data-ml",
    category: "Python Data & ML",
    name: "Python Data & ML",
    description: "Groups notebooks, data engines and model training repositories.",
    ruleCount: 14,
  },
  {
    id: "go-cloud-native",
    category: "Go Cloud Native",
    name: "Go Cloud Native",
    description: "Covers services, operators and service meshes written in Go.",
    ruleCount: 9,
  },
  {
    id: "cli-terminal",
    category: "CLI & Terminal Craft",
    name: "CLI & Terminal Craft",
    description: "Sorts command line tools, shells and terminal emulators.",
    ruleCount: 13,
  },
  {
    id: "mobile-cross-platform",
    category: "Mobile & Cross-Platform",
    name: "Mobile & Cross-Platform",
    description: "Covers iOS, Android and cross-platform application frameworks.",
    ruleCount: 10,
  },
  {
    id: "learning-awesome-lists",
    category: "Learning & Awesome Lists",
    name: "Learning & Awesome Lists",
    description: "Keeps roadmaps, curricula and curated reading lists together.",
    ruleCount: 6,
  },
  {
    id: "stale-archived-hygiene",
    category: "Stale & Archived Hygiene",
    name: "Stale & Archived Hygiene",
    description: "Finds the repositories that stopped moving and archived ones worth a second look.",
    ruleCount: 5,
  },
];

const ISSUES: readonly RuleLintIssueView[] = [
  {
    ruleId: "pack-rust-systems-languages",
    code: "broad_keyword",
    severity: "warning",
    message: "The keyword \"go\" is too broad and will match most repositories.",
  },
  {
    ruleId: "pack-ai-agents-llm-frameworks",
    code: "empty_conditions",
    severity: "error",
    message: "This rule has no condition, so it would match every repository.",
  },
  {
    ruleId: "pack-cli-terminal-shell",
    code: "duplicate_rule",
    severity: "warning",
    message: "Another rule has exactly the same conditions.",
  },
  {
    ruleId: "pack-devops-infra-pipelines",
    code: "disabled_rule",
    severity: "info",
    message: "This rule is switched off and will never run.",
  },
];

function renderPanel(props: Partial<RulePackPickerPanelProps> = {}) {
  const onInstallPack = vi.fn();
  return render(
    <RulePackPickerPanel
      packs={PACKS}
      locale="en"
      onInstallPack={onInstallPack}
      {...props}
    />,
  );
}

const panel = () => screen.getByTestId("rule-pack-picker-panel");
const cards = () => screen.getAllByTestId("rule-pack-card");
const capsules = () => screen.getAllByTestId("rule-pack-category");
const issues = () => screen.getAllByTestId("rule-pack-lint-issue");

/** The name a screen reader would read out for a button. */
function accessibleName(button: Element): string {
  return (button.getAttribute("aria-label") ?? button.textContent ?? "").trim();
}

describe("rule pack copy", () => {
  it("falls back to English for an unknown locale", () => {
    expect(rulePackPickerCopy("xx-XX").title).toBe(rulePackPickerCopy("en").title);
  });

  it("uses English when no locale is given", () => {
    expect(rulePackPickerCopy(undefined).title).toBe(rulePackPickerCopy("en").title);
  });

  it("speaks the same language in the title and in the install button", () => {
    const zh = rulePackPickerCopy("zh-TW");
    expect(zh.install).toBe("安裝規則包");
    expect(zh.installLabel("AI Agents")).toContain(zh.install);
  });

  it("keeps the mainland Chinese catalogue simplified", () => {
    const cn = rulePackPickerCopy("zh-CN");
    expect(cn.title).toContain("规则包");
    expect(cn.title).not.toContain("規則包");
  });

  it("keeps Hangul out of Japanese and Han out of Korean", () => {
    expect(rulePackPickerCopy("ja").title).not.toMatch(/\p{Script=Hangul}/u);
    expect(rulePackPickerCopy("ko").title).not.toMatch(/\p{Script=Han}/u);
  });

  it("ships exactly the five locales of the product", () => {
    expect([...RULE_PACK_PICKER_LOCALES]).toEqual([...LOCALES]);
    for (const locale of RULE_PACK_PICKER_LOCALES) {
      expect(rulePackPickerCopy(locale).title.length).toBeGreaterThan(0);
    }
  });

  it("counts a single rule in the singular", () => {
    expect(rulePackPickerCopy("en").ruleCount(1)).toBe("1 rule");
    expect(rulePackPickerCopy("en").ruleCount(2)).toBe("2 rules");
  });
});

describe("rule pack helpers", () => {
  it("collects every category once, in order of appearance", () => {
    const categories = collectRulePackCategories([
      ...PACKS,
      { ...PACKS[0], id: "ai-agents-extra" },
    ]);
    expect(categories).toHaveLength(12);
    expect(categories[0]).toBe("AI Agents & LLM");
    expect(categories).not.toContain("ai-agents-extra");
  });

  it("ignores a pack without a category", () => {
    expect(
      collectRulePackCategories([
        { ...PACKS[0], id: "blank", category: "   " },
        PACKS[1],
      ]),
    ).toEqual(["Rust & Systems"]);
  });

  it("sorts the findings by severity", () => {
    const sorted = sortRuleLintIssues(ISSUES);
    expect(sorted.map((issue) => issue.severity)).toEqual([
      "error",
      "warning",
      "warning",
      "info",
    ]);
  });

  it("keeps the order of two findings of the same severity", () => {
    const sorted = sortRuleLintIssues([
      { ...ISSUES[1], ruleId: "first" },
      { ...ISSUES[1], ruleId: "second" },
    ]);
    expect(sorted.map((issue) => issue.ruleId)).toEqual(["first", "second"]);
  });
});

describe("RulePackPickerPanel", () => {
  it("renders one card per pack", () => {
    renderPanel();
    expect(cards()).toHaveLength(12);
  });

  it("names every pack", () => {
    renderPanel();
    const names = cards().map((card) =>
      within(card).getByTestId("rule-pack-name").textContent,
    );
    expect(names).toContain("Rust & Systems");
    expect(names).toHaveLength(12);
  });

  it("shows the description of a pack", () => {
    renderPanel();
    const card = cards().find(
      (node) => node.getAttribute("data-pack-id") === "rust-systems",
    )!;
    expect(within(card).getByTestId("rule-pack-description").textContent).toContain(
      "async runtimes",
    );
  });

  it("shows how many rules a pack carries", () => {
    renderPanel();
    const card = cards().find(
      (node) => node.getAttribute("data-pack-id") === "rust-systems",
    )!;
    expect(within(card).getByTestId("rule-pack-rule-count").textContent).toBe("9 rules");
  });

  it("shows a caption for the panel region", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("keeps the class name of the host", () => {
    renderPanel({ className: "custom-host" });
    expect(panel().className).toContain("custom-host");
  });

  it("counts the packs on screen", () => {
    renderPanel();
    expect(screen.getByTestId("rule-pack-result-count").textContent).toBe("12 packs");
  });
});

describe("category filter", () => {
  it("offers every category plus the all capsule", () => {
    renderPanel();
    expect(capsules()).toHaveLength(13);
  });

  it("starts with the all capsule pressed", () => {
    renderPanel();
    expect(capsules()[0].getAttribute("aria-pressed")).toBe("true");
  });

  it("marks the selected category as pressed", () => {
    renderPanel();
    const rust = capsules().find(
      (node) => node.getAttribute("data-category") === "Rust & Systems",
    )!;
    fireEvent.click(rust);
    expect(rust.getAttribute("aria-pressed")).toBe("true");
    expect(capsules()[0].getAttribute("aria-pressed")).toBe("false");
  });

  it("shows only the packs of the selected category", () => {
    renderPanel();
    const rust = capsules().find(
      (node) => node.getAttribute("data-category") === "Rust & Systems",
    )!;
    fireEvent.click(rust);
    expect(cards()).toHaveLength(1);
    expect(cards()[0].getAttribute("data-pack-id")).toBe("rust-systems");
  });

  it("brings every pack back when the all capsule is pressed", () => {
    renderPanel();
    const rust = capsules().find(
      (node) => node.getAttribute("data-category") === "Rust & Systems",
    )!;
    fireEvent.click(rust);
    fireEvent.click(capsules()[0]);
    expect(cards()).toHaveLength(12);
  });

  it("names the category row for a screen reader", () => {
    renderPanel();
    expect(
      screen.getByRole("group", { name: rulePackPickerCopy("en").filters }),
    ).toBeTruthy();
  });
});

describe("search", () => {
  it("filters by name", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "rust" },
    });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].getAttribute("data-pack-id")).toBe("rust-systems");
  });

  it("filters by description", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "compilers" },
    });
    expect(cards()).toHaveLength(1);
  });

  it("ignores the case of the search", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "RUST" },
    });
    expect(cards()).toHaveLength(1);
  });

  it("says so when nothing matches", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "zzzz-no-such-pack" },
    });
    expect(screen.queryAllByTestId("rule-pack-card")).toHaveLength(0);
    expect(screen.getByTestId("rule-pack-empty").textContent).toContain(
      "No rule pack matches",
    );
  });

  it("brings the packs back when the search is cleared", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "zzzz-no-such-pack" },
    });
    fireEvent.click(screen.getByTestId("rule-pack-clear-search"));
    expect(cards()).toHaveLength(12);
  });

  it("counts the packs that survive the search", () => {
    renderPanel();
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "rust" },
    });
    expect(screen.getByTestId("rule-pack-result-count").textContent).toBe("1 pack");
  });

  it("combines the category filter with the search", () => {
    renderPanel();
    const rust = capsules().find(
      (node) => node.getAttribute("data-category") === "Rust & Systems",
    )!;
    fireEvent.click(rust);
    fireEvent.change(screen.getByTestId("rule-pack-search"), {
      target: { value: "python" },
    });
    expect(screen.queryAllByTestId("rule-pack-card")).toHaveLength(0);
  });

  it("labels the search field for a screen reader", () => {
    renderPanel();
    const input = screen.getByTestId("rule-pack-search");
    expect(input.getAttribute("type")).toBe("search");
    expect(input.getAttribute("placeholder")).toBe("Search by name or description");
    const label = document.querySelector(`label[for="${input.id}"]`);
    expect(label?.textContent).toBe("Search rule packs");
  });

  it("says so when there is no pack at all", () => {
    renderPanel({ packs: [] });
    expect(screen.getByTestId("rule-pack-empty").textContent).toContain(
      "No rule packs are available",
    );
    expect(screen.queryAllByTestId("rule-pack-card")).toHaveLength(0);
  });
});

describe("installing a pack", () => {
  it("hands the pack id to the host", () => {
    const onInstallPack = vi.fn();
    renderPanel({ onInstallPack });
    const card = cards().find(
      (node) => node.getAttribute("data-pack-id") === "ai-agents-llm",
    )!;
    fireEvent.click(within(card).getByTestId("rule-pack-install"));
    expect(onInstallPack).toHaveBeenCalledTimes(1);
    expect(onInstallPack).toHaveBeenCalledWith("ai-agents-llm");
  });

  it("hands the id of the pack the user picked", () => {
    const onInstallPack = vi.fn();
    renderPanel({ onInstallPack });
    const card = cards().find(
      (node) => node.getAttribute("data-pack-id") === "cli-terminal",
    )!;
    fireEvent.click(within(card).getByTestId("rule-pack-install"));
    expect(onInstallPack).toHaveBeenCalledWith("cli-terminal");
  });

  it("shows an installed pack as disabled", () => {
    renderPanel({
      packs: [{ ...PACKS[0], installed: true }, PACKS[1]],
    });
    const card = cards().find(
      (node) => node.getAttribute("data-pack-id") === "ai-agents-llm",
    )!;
    const button = within(card).getByTestId("rule-pack-installed");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.textContent).toContain("Installed");
    expect(within(card).queryByTestId("rule-pack-install")).toBeNull();
  });

  it("never installs a pack twice", () => {
    const onInstallPack = vi.fn();
    renderPanel({
      packs: [{ ...PACKS[0], installed: true }],
      onInstallPack,
    });
    const card = cards()[0];
    fireEvent.click(within(card).getByTestId("rule-pack-installed"));
    expect(onInstallPack).not.toHaveBeenCalled();
  });

  it("marks an installed card", () => {
    renderPanel({ packs: [{ ...PACKS[0], installed: true }] });
    expect(cards()[0].getAttribute("data-installed")).toBe("true");
  });

  it("keeps a pack that is not installed installable", () => {
    renderPanel({ packs: [{ ...PACKS[0], installed: false }] });
    expect(within(cards()[0]).getByTestId("rule-pack-install")).toBeTruthy();
  });
});

describe("rule health check", () => {
  it("shows a calm badge when nothing is wrong", () => {
    renderPanel({ lintIssues: [] });
    expect(screen.getByTestId("rule-pack-lint-ok").textContent).toContain(
      "All rules pass the check",
    );
    expect(screen.queryAllByTestId("rule-pack-lint-issue")).toHaveLength(0);
  });

  it("shows a calm badge when the host sends no findings at all", () => {
    renderPanel();
    expect(screen.getByTestId("rule-pack-lint-ok")).toBeTruthy();
  });

  it("lists every finding", () => {
    renderPanel({ lintIssues: ISSUES });
    expect(issues()).toHaveLength(4);
  });

  it("puts the errors first", () => {
    renderPanel({ lintIssues: ISSUES });
    expect(issues().map((node) => node.getAttribute("data-severity"))).toEqual([
      "error",
      "warning",
      "warning",
      "info",
    ]);
  });

  it("names the severity in words, not only in colour", () => {
    renderPanel({ lintIssues: ISSUES });
    const labels = screen
      .getAllByTestId("rule-pack-lint-severity")
      .map((node) => node.textContent);
    expect(labels).toEqual(["Error", "Warning", "Warning", "Note"]);
  });

  it("shows the rule and the message of a finding", () => {
    renderPanel({ lintIssues: ISSUES });
    const first = issues()[0];
    expect(first.getAttribute("data-rule-id")).toBe("pack-ai-agents-llm-frameworks");
    expect(within(first).getByTestId("rule-pack-lint-message").textContent).toContain(
      "no condition",
    );
    expect(within(first).getByTestId("rule-pack-lint-code").textContent).toBe(
      "empty_conditions",
    );
  });

  it("counts the findings", () => {
    renderPanel({ lintIssues: ISSUES });
    expect(screen.getByTestId("rule-pack-lint-count").textContent).toBe("4 findings");
  });

  it("jumps to the rule when the user asks for it", () => {
    const onFocusRule = vi.fn();
    renderPanel({ lintIssues: ISSUES, onFocusRule });
    fireEvent.click(within(issues()[0]).getByTestId("rule-pack-lint-focus"));
    expect(onFocusRule).toHaveBeenCalledTimes(1);
    expect(onFocusRule).toHaveBeenCalledWith("pack-ai-agents-llm-frameworks");
  });

  it("offers no jump when the host has nowhere to go", () => {
    renderPanel({ lintIssues: ISSUES });
    expect(screen.queryAllByTestId("rule-pack-lint-focus")).toHaveLength(0);
    expect(screen.getAllByTestId("rule-pack-lint-rule")).toHaveLength(4);
  });

  it("gives the health check its own region", () => {
    renderPanel({ lintIssues: ISSUES });
    const heading = screen.getByTestId("rule-pack-lint-title").textContent!;
    expect(screen.getByRole("region", { name: heading })).toBeTruthy();
  });
});

describe("languages", () => {
  it.each(LOCALES)("speaks %s without leaking a placeholder", (locale) => {
    renderPanel({ locale, lintIssues: ISSUES });
    expect(panel().textContent).not.toMatch(/NaN|undefined|null/);
  });

  it("words the title differently in each language", () => {
    const titles = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const title = screen.getByRole("heading", { level: 2 }).textContent;
      unmount();
      return title;
    });
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("words the install button differently in each language", () => {
    const labels = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const label = screen.getAllByTestId("rule-pack-install")[0].textContent;
      unmount();
      return label;
    });
    expect(new Set(labels).size).toBe(LOCALES.length);
  });

  it("writes the calm badge in the given language", () => {
    const texts = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const text = screen.getByTestId("rule-pack-lint-ok").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("falls back to English for an unknown locale", () => {
    const { unmount } = renderPanel({ locale: "en" });
    const english = panel().textContent;
    unmount();
    renderPanel({ locale: "xx-XX" });
    expect(panel().textContent).toBe(english);
  });

  it("names the severity in the given language", () => {
    renderPanel({ locale: "zh-TW", lintIssues: ISSUES });
    const labels = screen
      .getAllByTestId("rule-pack-lint-severity")
      .map((node) => node.textContent);
    expect(labels).toEqual(["錯誤", "警告", "警告", "提示"]);
  });
});

describe("accessibility and safety", () => {
  it("gives every button a type", () => {
    renderPanel({ lintIssues: ISSUES, onFocusRule: vi.fn() });
    const buttons = [...panel().querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(12);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({ lintIssues: ISSUES, onFocusRule: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      const visible = (button.textContent ?? "").trim();
      const name = accessibleName(button);
      expect(name.length, "a button needs an accessible name").toBeGreaterThan(0);
      expect(name, `"${name}" must contain "${visible}"`).toContain(visible);
    }
  });

  it("gives the install button an accessible name that repeats its label", () => {
    renderPanel();
    const button = screen.getAllByTestId("rule-pack-install")[0];
    expect(button.getAttribute("aria-label")).toBe(
      "Install pack: AI Agents & LLM",
    );
  });

  it("never writes markup into the page by hand", () => {
    expect(readSource()).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("escapes a hostile pack name instead of rendering it", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({ packs: [{ ...PACKS[0], name: hostile, description: hostile }] });
    expect(panel().querySelector("img")).toBeNull();
    expect(screen.getByTestId("rule-pack-name").textContent).toBe(hostile);
  });

  it("escapes a hostile lint message instead of rendering it", () => {
    const hostile = '<script>alert("x")</script>';
    renderPanel({
      lintIssues: [{ ...ISSUES[0], message: hostile }],
    });
    expect(panel().querySelector("script")).toBeNull();
    expect(screen.getByTestId("rule-pack-lint-message").textContent).toBe(hostile);
  });

  it("carries no hard-coded colour", () => {
    expect(readSource()).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("keeps a visible focus ring on every control", () => {
    const source = readSource();
    expect(source).toMatch(/focus-visible:outline/);
  });

  it("never pins a width that would break a 390px screen", () => {
    const source = readSource();
    expect(source).not.toMatch(/w-\[\d+px\]/);
    expect(source).toMatch(/min-w-0/);
    expect(source).toMatch(/flex-wrap/);
  });

  it("gives the panel the full width of its host", () => {
    renderPanel();
    expect(panel().className).toContain("w-full");
  });
});
