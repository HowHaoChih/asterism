// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeReleaseImpact,
  type ReleaseImpactLevel,
  type ReleaseImpactReport,
} from "../../../packages/core/src/releaseImpact.ts";
import {
  RELEASE_IMPACT_CATEGORIES,
  RELEASE_IMPACT_LOCALES,
  RELEASE_IMPACT_STRINGS,
  ReleaseImpactModal,
  advisoryUrl,
  buildReleaseImpactMarkdown,
  releaseUrl,
  resolveReleaseImpactLocale,
} from "../src/components/ReleaseImpactModal";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const REPORT = analyzeReleaseImpact({
  repoFullName: "acme/tool",
  tagName: "v2.0.0",
  previousTagName: "v1.9.0",
  body: [
    "## Security",
    "- Fix XSS in the preview (CVE-2025-12345, GHSA-abcd-1234-efgh)",
    "## Breaking Changes",
    "- Config file moved",
    "- `parse()` was removed",
    "## Features",
    "- Saved filters",
    "## Migration",
    "- Rename the config file",
  ].join("\n"),
});
const en = RELEASE_IMPACT_STRINGS.en;

function show(props: Partial<ComponentProps<typeof ReleaseImpactModal>> = {}) {
  const onClose = vi.fn();
  const all = { open: true, report: REPORT, previousTagName: "v1.9.0", locale: "en", onClose, ...props };
  return { ...render(<ReleaseImpactModal {...all} />), onClose, props: all };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
}

const filterButton = (value: string) =>
  document.querySelector<HTMLButtonElement>(`[data-filter="${value}"]`)!;
const listed = () =>
  within(screen.getByTestId("release-impact-list")).getAllByRole("listitem").map((li) => li.dataset.category);

describe("opening and closing", () => {
  it("renders nothing while closed or without a report", () => {
    show({ open: false });
    show({ report: null });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a modal dialog named after its title and repository", () => {
    show();
    const dialog = screen.getByRole("dialog", { name: "Upgrade impact acme/tool" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);
  });

  it("closes on Escape", () => {
    const { onClose } = show();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the button and the backdrop", () => {
    const { onClose } = show();
    fireEvent.click(screen.getByRole("button", { name: en.close }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("returns focus to the control that opened it", () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const { rerender, props } = show();
    rerender(<ReleaseImpactModal {...props} open={false} />);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("summary", () => {
  it("shows the version step and the kind of jump", () => {
    show();
    expect(screen.getByTestId("release-impact-version").textContent).toBe("v1.9.0 → v2.0.0");
    expect(screen.getByTestId("release-impact-jump").textContent).toBe("Major");
  });

  it("shows only the new tag when the previous one is unknown", () => {
    show({ previousTagName: null });
    expect(screen.getByTestId("release-impact-version").textContent).toBe("v2.0.0");
  });

  it.each<ReleaseImpactLevel>(["critical_security", "breaking", "notable_feature", "maintenance"])(
    "spells out the level %s with a symbol",
    (impactLevel) => {
      show({ report: { ...REPORT, impactLevel } });
      const badge = screen.getByTestId("release-impact-level");
      expect(badge.textContent).toBe(en.level[impactLevel]);
      expect(badge.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      expect(screen.getByText(en.advice[impactLevel])).toBeTruthy();
    },
  );

  it("links a GHSA id to GitHub and keeps a CVE id as text", () => {
    show();
    const list = screen.getByRole("list", { name: en.advisories });
    const links = within(list).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://github.com/advisories/GHSA-abcd-1234-efgh"]);
    expect(within(list).getByText("CVE-2025-12345").closest("a")).toBeNull();
  });

  it("folds a long list of advisories", () => {
    show({ report: { ...REPORT, advisories: Array.from({ length: 11 }, (_, i) => `CVE-2025-${1000 + i}`) } });
    expect(within(screen.getByRole("list", { name: en.advisories })).getAllByRole("listitem")).toHaveLength(9);
    expect(screen.getByText("3 more")).toBeTruthy();
  });

  it("warns about a major version whose notes list no breaking change", () => {
    show({ report: analyzeReleaseImpact({ repoFullName: "a/b", tagName: "2.0.0", previousTagName: "1.0.0" }) });
    expect(screen.getByTestId("release-impact-silent-major").textContent).toBe(en.silentMajor);
    expect(screen.getByTestId("release-impact-empty").textContent).toBe(en.empty);
  });
});

describe("highlights", () => {
  it("lists everything first, most severe on top", () => {
    show();
    expect(listed()).toEqual(["security", "breaking", "breaking", "feature"]);
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("true");
  });

  it("filters by category and back", () => {
    show();
    fireEvent.click(filterButton("breaking"));
    expect(listed()).toEqual(["breaking", "breaking"]);
    expect(filterButton("breaking").getAttribute("aria-pressed")).toBe("true");
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(filterButton("all"));
    expect(listed()).toHaveLength(4);
  });

  it("offers every category with its count and disables empty ones", () => {
    show();
    expect(filterButton("breaking").textContent).toBe("Breaking 2");
    for (const category of RELEASE_IMPACT_CATEGORIES) {
      const empty = !REPORT.highlights.some((item) => item.category === category);
      expect(filterButton(category).disabled).toBe(empty);
    }
  });

  it("resets the filter for another release", () => {
    const { rerender, props } = show();
    fireEvent.click(filterButton("security"));
    rerender(<ReleaseImpactModal {...props} report={{ ...REPORT, tagName: "v2.0.1" }} />);
    expect(listed()).toHaveLength(4);
  });

  it("says when important changes did not fit", () => {
    show({ report: { ...REPORT, breakingCount: 7 } });
    expect(screen.getByTestId("release-impact-hidden").textContent).toBe(en.hidden(5));
  });

  it("shows migration hints in a region of their own, only when there are any", () => {
    show();
    expect(within(screen.getByRole("region", { name: en.migration })).getByText("Rename the config file")).toBeTruthy();
    cleanup();
    show({ report: { ...REPORT, migrationHints: [] } });
    expect(screen.queryByRole("region", { name: en.migration })).toBeNull();
  });
});

describe("copy", () => {
  it("copies the Markdown summary and confirms it for a moment", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    show();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: en.copy }));
    });
    expect(writeText).toHaveBeenCalledWith(buildReleaseImpactMarkdown(REPORT, "v1.9.0", "en"));
    expect(screen.getByRole("status").textContent).toBe(en.copied);
    act(() => void vi.advanceTimersByTime(2600));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("reports a refused clipboard", async () => {
    stubClipboard(() => Promise.reject(new Error("denied")));
    show();
    fireEvent.click(screen.getByRole("button", { name: en.copy }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(en.copyFailed));
  });

  it("writes level, advisories, changes, hints and link", () => {
    const markdown = buildReleaseImpactMarkdown(REPORT, "v1.9.0", "en");
    expect(markdown).toContain("## acme/tool v1.9.0 → v2.0.0");
    expect(markdown).toContain("**Critical security** · Major");
    expect(markdown).toContain("[GHSA-abcd-1234-efgh](https://github.com/advisories/GHSA-abcd-1234-efgh)");
    expect(markdown).toContain("- **Breaking**: Config file moved");
    expect(markdown).toContain("### Migration hints\n\n- Rename the config file");
    expect(markdown).toContain("(https://github.com/acme/tool/releases/tag/v2.0.0)");
  });

  it("escapes markup in the summary", () => {
    const text = "<img src=x> [a](javascript:alert(1)) **b**";
    const markdown = buildReleaseImpactMarkdown({ ...REPORT, highlights: [{ category: "fix", text }] });
    expect(markdown).toContain("&lt;img src=x&gt; \\[a\\](javascript:alert(1)) \\*\\*b\\*\\*");
  });
});

describe("safety", () => {
  it("opens the release on GitHub without leaking the opener", () => {
    show();
    const link = screen.getByRole("link", { name: /View GitHub release/ });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/tool/releases/tag/v2.0.0");
    for (const a of screen.getAllByRole("link")) {
      expect(a.getAttribute("href")).toMatch(/^https:\/\/github\.com\//);
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });

  it("builds links from valid names only", () => {
    expect(releaseUrl("a/b", "@s/pkg@1.0.0")).toBe("https://github.com/a/b/releases/tag/%40s%2Fpkg%401.0.0");
    for (const name of ["javascript:alert(1)", "a/b/c", "a/..", "../x", "a", ""]) {
      expect(releaseUrl(name, "v1")).toBeNull();
    }
    for (const tag of ["", "..", "\ud800"]) expect(releaseUrl("a/b", tag)).toBeNull();
    for (const id of ["javascript:alert(1)", "GHSA-abcd-1234-efgh/../x", "CVE-2025-1"]) {
      expect(advisoryUrl(id)).toBeNull();
    }
  });

  it("renders hostile text as text", () => {
    const evil = "<img src=x onerror=alert(1)>";
    const report: ReleaseImpactReport = {
      ...REPORT,
      repoFullName: evil,
      tagName: evil,
      advisories: ["javascript:alert(1)"],
      highlights: [{ category: "fix", text: evil }],
      migrationHints: [evil],
    };
    show({ report });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("img, script")).toBeNull();
    expect(within(dialog).queryByRole("link")).toBeNull();
    expect(within(dialog).getAllByText(evil).length).toBeGreaterThanOrEqual(3);
  });

  it("never injects HTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/ReleaseImpactModal.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
});

describe("locales and accessibility", () => {
  it.each(RELEASE_IMPACT_LOCALES)("is complete in %s", (locale) => {
    show({ locale });
    const t = RELEASE_IMPACT_STRINGS[locale];
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t.title);
    expect(screen.getByTestId("release-impact-level").textContent).toBe(t.level.critical_security);
    expect(screen.getByRole("button", { name: t.copy })).toBeTruthy();
    expect(Object.keys(t).sort()).toEqual(Object.keys(en).sort());
    expect(buildReleaseImpactMarkdown(REPORT, null, locale)).toContain(t.migration);
  });

  it.each(["fr", "", undefined, "toString"])("falls back to English for %j", (locale) => {
    expect(resolveReleaseImpactLocale(locale)).toBe("en");
  });

  it.each(RELEASE_IMPACT_LOCALES)("keeps visible labels inside accessible names in %s", (locale) => {
    show({ locale });
    for (const control of [...screen.getAllByRole("button"), ...screen.getAllByRole("link")]) {
      const label = control.getAttribute("aria-label");
      const visible = control.textContent?.trim() ?? "";
      expect(label ?? visible).not.toBe("");
      if (label) expect(label).toContain(visible);
    }
  });

  it("uses plain buttons and keeps the focus ring", () => {
    show();
    for (const button of screen.getAllByRole("button")) {
      expect(button.getAttribute("type")).toBe("button");
      expect(button.className).toMatch(/\bbtn-(?:primary|ghost)\b/);
      expect(button.style.outline).toBe("");
    }
  });
});
