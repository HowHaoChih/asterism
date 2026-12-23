// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  OverlapClustersPanel,
  formatKeepScore,
  formatSimilarity,
  panelCopy,
  type OverlapClusterView,
  type OverlapClustersPanelProps,
} from "../src/components/OverlapClustersPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const member = (
  fullName: string,
  keepScore: number,
  isRecommendedPrimary = false,
  reasons: OverlapClusterView["members"][number]["reasons"] = [],
) => ({ fullName, keepScore, isRecommendedPrimary, reasons });

const CLUSTER: OverlapClusterView = {
  id: "rag-frameworks",
  sharedConcepts: ["rag", "vector-search", "llm", "pipelines"],
  averageSimilarity: 0.72,
  members: [
    member("acme/primary-rag", 88, true, ["active", "most_starred"]),
    member("acme/other-rag", 41, false, ["annotated"]),
    member("acme/third-rag", 12, false, ["archived_penalty", "stale_penalty"]),
  ],
  recommendedPrimary: "acme/primary-rag",
};

const SECOND: OverlapClusterView = {
  id: "cli-tools",
  sharedConcepts: ["cli"],
  averageSimilarity: 0.55,
  members: [member("acme/cli-a", 70, true, ["active"]), member("acme/cli-b", 30, false)],
  recommendedPrimary: "acme/cli-a",
};

function renderPanel(props: Partial<OverlapClustersPanelProps> = {}) {
  return render(
    <OverlapClustersPanel clusters={[CLUSTER]} locale="en" {...props} />,
  );
}

const panel = () => screen.getByTestId("overlap-clusters-panel");
const cards = () => screen.getAllByTestId("overlap-cluster");

describe("overlap figures", () => {
  it("clamps a similarity into 0..100%", () => {
    expect(formatSimilarity(0.72)).toBe("72%");
    expect(formatSimilarity(1.5)).toBe("100%");
    expect(formatSimilarity(-0.4)).toBe("0%");
    expect(formatSimilarity(0)).toBe("0%");
    expect(formatSimilarity(1)).toBe("100%");
  });

  it("never writes NaN or Infinity into a similarity", () => {
    expect(formatSimilarity(Number.NaN)).toBe("—");
    expect(formatSimilarity(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatSimilarity(Number.NEGATIVE_INFINITY)).toBe("—");
  });

  it("clamps a keep score into 0..100", () => {
    expect(formatKeepScore(88)).toBe("88");
    expect(formatKeepScore(140)).toBe("100");
    expect(formatKeepScore(-5)).toBe("0");
    expect(formatKeepScore(Number.NaN)).toBe("—");
  });

  it("falls back to English for an unknown locale", () => {
    expect(panelCopy("xx-XX").title).toBe(panelCopy("en").title);
    expect(panelCopy(undefined).title).toBe(panelCopy("en").title);
  });
});

describe("OverlapClustersPanel", () => {
  it("shows a quiet empty state without clusters", () => {
    renderPanel({ clusters: [] });
    expect(screen.getByTestId("overlap-clusters-empty")).toBeTruthy();
    expect(screen.queryAllByTestId("overlap-cluster")).toHaveLength(0);
    expect(screen.queryByTestId("overlap-compare")).toBeNull();
  });

  it("says the library has no significant overlap", () => {
    renderPanel({ clusters: [] });
    expect(screen.getByTestId("overlap-clusters-empty").textContent).toMatch(
      /no significant overlap/i,
    );
  });

  it("renders one card per cluster", () => {
    renderPanel({ clusters: [CLUSTER, SECOND] });
    expect(cards()).toHaveLength(2);
    expect(cards()[0].getAttribute("data-cluster-id")).toBe("rag-frameworks");
    expect(cards()[1].getAttribute("data-cluster-id")).toBe("cli-tools");
  });

  it("names the shared themes", () => {
    renderPanel();
    const concepts = within(cards()[0]).getAllByTestId("overlap-concept");
    expect(concepts.map((node) => node.textContent)).toEqual([
      "rag",
      "vector-search",
      "llm",
      "pipelines",
    ]);
  });

  it("shows at most four shared themes", () => {
    renderPanel({
      clusters: [
        {
          ...CLUSTER,
          sharedConcepts: ["a", "b", "c", "d", "e", "f"],
        },
      ],
    });
    expect(within(cards()[0]).getAllByTestId("overlap-concept")).toHaveLength(4);
  });

  it("shows the average similarity as a percentage", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("overlap-similarity").textContent).toContain("72%");
  });

  it("clamps an out-of-range similarity in the card", () => {
    renderPanel({
      clusters: [{ ...CLUSTER, averageSimilarity: 1.9 }],
    });
    const text = within(cards()[0]).getByTestId("overlap-similarity").textContent!;
    expect(text).toContain("100%");
    expect(text).not.toContain("190%");
  });

  it("never lets a broken similarity reach the screen", () => {
    renderPanel({
      clusters: [{ ...CLUSTER, averageSimilarity: Number.NaN }],
    });
    expect(panel().textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("counts the members of a cluster", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("overlap-member-count").textContent).toBe(
      "3 projects",
    );
  });

  it("marks the recommended primary", () => {
    renderPanel();
    const badges = within(cards()[0]).getAllByTestId("overlap-recommended");
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("Recommended");
  });

  it("keeps the recommended badge away from the other members", () => {
    renderPanel();
    const rows = within(cards()[0]).getAllByTestId("overlap-member");
    expect(rows[0].textContent).toContain("Recommended");
    expect(rows[1].textContent).not.toContain("Recommended");
    expect(rows[2].textContent).not.toContain("Recommended");
  });

  it("shows the keep score of every member", () => {
    renderPanel();
    const scores = within(cards()[0])
      .getAllByTestId("overlap-keep-score")
      .map((node) => node.textContent);
    expect(scores).toEqual(["Keep score 88", "Keep score 41", "Keep score 12"]);
  });

  it("clamps a broken keep score in the card", () => {
    renderPanel({
      clusters: [
        {
          ...CLUSTER,
          members: [member("acme/primary-rag", Number.NaN, true)],
        },
      ],
    });
    expect(panel().textContent).not.toMatch(/NaN/);
  });

  it("names the five health reasons", () => {
    renderPanel();
    const reasons = within(cards()[0])
      .getAllByTestId("overlap-reason")
      .map((node) => node.getAttribute("data-reason"));
    expect(reasons).toEqual([
      "active",
      "most_starred",
      "annotated",
      "archived_penalty",
      "stale_penalty",
    ]);
  });

  it("writes the reason of a member in words", () => {
    renderPanel();
    const rows = within(cards()[0]).getAllByTestId("overlap-member");
    expect(rows[0].textContent).toContain("Active");
    expect(rows[0].textContent).toContain("Most starred");
    expect(rows[1].textContent).toContain("Has a note");
    expect(rows[2].textContent).toContain("Archived");
    expect(rows[2].textContent).toContain("Stale");
  });

  it("lists the members in the given order", () => {
    renderPanel();
    const names = within(cards()[0])
      .getAllByTestId("overlap-member")
      .map((node) => node.getAttribute("data-repo"));
    expect(names).toEqual(["acme/primary-rag", "acme/other-rag", "acme/third-rag"]);
  });

  it("hands the member names over for a side-by-side comparison", () => {
    const onCompareCluster = vi.fn();
    renderPanel({ onCompareCluster });
    fireEvent.click(within(cards()[0]).getByTestId("overlap-compare"));
    expect(onCompareCluster).toHaveBeenCalledTimes(1);
    expect(onCompareCluster.mock.calls[0][0]).toEqual([
      "acme/primary-rag",
      "acme/other-rag",
      "acme/third-rag",
    ]);
  });

  it("opens a project when its name is clicked", () => {
    const onSelectRepo = vi.fn();
    renderPanel({ onSelectRepo });
    const row = within(cards()[0]).getAllByTestId("overlap-member")[1];
    fireEvent.click(within(row).getByTestId("overlap-repo"));
    expect(onSelectRepo).toHaveBeenCalledWith("acme/other-rag");
  });

  it("dismisses a group by its id", () => {
    const onDismissCluster = vi.fn();
    renderPanel({ onDismissCluster });
    fireEvent.click(within(cards()[0]).getByTestId("overlap-dismiss"));
    expect(onDismissCluster).toHaveBeenCalledWith("rag-frameworks");
  });

  it("hides the dismiss button when the host does not want it", () => {
    renderPanel();
    expect(screen.queryByTestId("overlap-dismiss")).toBeNull();
  });

  it("offers a slim-down button for the members but the primary", () => {
    const onRemoveRepo = vi.fn();
    renderPanel({ onRemoveRepo });
    const rows = within(cards()[0]).getAllByTestId("overlap-member");
    expect(within(rows[0]).queryByTestId("overlap-remove")).toBeNull();
    expect(within(rows[1]).getByTestId("overlap-remove")).toBeTruthy();
    expect(within(rows[2]).getByTestId("overlap-remove")).toBeTruthy();
  });

  it("removes the project the user picked", () => {
    const onRemoveRepo = vi.fn();
    renderPanel({ onRemoveRepo });
    const rows = within(cards()[0]).getAllByTestId("overlap-member");
    fireEvent.click(within(rows[1]).getByTestId("overlap-remove"));
    expect(onRemoveRepo).toHaveBeenCalledWith("acme/other-rag");
  });

  it("hides every slim-down button without a handler", () => {
    renderPanel();
    expect(screen.queryAllByTestId("overlap-remove")).toHaveLength(0);
  });

  it("folds the panel after the visible clusters", () => {
    renderPanel({
      clusters: [CLUSTER, SECOND],
      maxVisibleClusters: 1,
    });
    expect(cards()).toHaveLength(1);
    expect(screen.getByTestId("overlap-expand")).toBeTruthy();
  });

  it("shows the remaining count on the expand button", () => {
    renderPanel({ clusters: [CLUSTER, SECOND], maxVisibleClusters: 1 });
    expect(screen.getByTestId("overlap-expand").textContent).toBe("Show all (1 more)");
  });

  it("opens and closes the full list again", () => {
    renderPanel({ clusters: [CLUSTER, SECOND], maxVisibleClusters: 1 });
    fireEvent.click(screen.getByTestId("overlap-expand"));
    expect(cards()).toHaveLength(2);
    expect(screen.queryByTestId("overlap-expand")).toBeNull();
    fireEvent.click(screen.getByTestId("overlap-collapse"));
    expect(cards()).toHaveLength(1);
  });

  it("keeps every cluster visible when there are few", () => {
    renderPanel({ clusters: [CLUSTER], maxVisibleClusters: 5 });
    expect(screen.queryByTestId("overlap-expand")).toBeNull();
    expect(screen.queryByTestId("overlap-collapse")).toBeNull();
  });

  it.each(LOCALES)("speaks %s", (locale) => {
    renderPanel({ locale });
    expect(panel().textContent).not.toMatch(/NaN|undefined|null/);
    expect(screen.getByTestId("overlap-compare").textContent!.length).toBeGreaterThan(0);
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

  it("writes the empty state in the given language", () => {
    const texts = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ clusters: [], locale });
      const text = screen.getByTestId("overlap-clusters-empty").textContent;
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

  it("uses English when no locale is given", () => {
    render(<OverlapClustersPanel clusters={[CLUSTER]} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      panelCopy("en").title,
    );
  });

  it("names every reason in the given language", () => {
    const zh = panelCopy("zh-TW");
    expect(zh.reason.active).toBe("活躍");
    expect(zh.reason.most_starred).toBe("最多星標");
    expect(zh.reason.annotated).toBe("有筆記");
    expect(zh.reason.archived_penalty).toBe("已封存");
    expect(zh.reason.stale_penalty).toBe("停更");
  });

  it("gives every button a type", () => {
    renderPanel({
      onCompareCluster: vi.fn(),
      onDismissCluster: vi.fn(),
      onSelectRepo: vi.fn(),
      onRemoveRepo: vi.fn(),
    });
    const buttons = [...panel().querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(4);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({
      onCompareCluster: vi.fn(),
      onDismissCluster: vi.fn(),
      onSelectRepo: vi.fn(),
      onRemoveRepo: vi.fn(),
    });
    for (const button of [...panel().querySelectorAll("button")]) {
      const label = button.getAttribute("aria-label") ?? "";
      const visible = (button.textContent ?? "").trim();
      expect(label.length).toBeGreaterThan(0);
      expect(label).toContain(visible);
    }
  });

  it("keeps the full name of a long project in the title", () => {
    const long = "a-very-long-owner/a-very-long-repository-name-for-chrome";
    renderPanel({
      clusters: [
        {
          ...CLUSTER,
          members: [member(long, 50, true, ["active"])],
          recommendedPrimary: long,
        },
      ],
    });
    const repo = within(cards()[0]).getByTestId("overlap-repo");
    expect(repo.getAttribute("title")).toBe(long);
    expect(repo.textContent).toContain(long);
  });

  it("escapes a hostile concept instead of rendering it", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({
      clusters: [{ ...CLUSTER, sharedConcepts: [hostile] }],
    });
    const concept = within(cards()[0]).getByTestId("overlap-concept");
    expect(concept.textContent).toBe(hostile);
    expect(concept.querySelector("img")).toBeNull();
    expect(panel().querySelector("img")).toBeNull();
  });

  it("escapes a hostile project name instead of rendering it", () => {
    const hostile = '<script>alert("x")</script>';
    renderPanel({
      clusters: [
        {
          ...CLUSTER,
          members: [member(hostile, 50, true, ["active"])],
          recommendedPrimary: hostile,
        },
      ],
    });
    expect(panel().querySelector("script")).toBeNull();
    expect(panel().textContent).toContain(hostile);
  });

  it("never writes markup into the page by hand", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/OverlapClustersPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/OverlapClustersPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("has a title for the panel region", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("keeps the class name of the host", () => {
    renderPanel({ className: "custom-host" });
    expect(panel().className).toContain("custom-host");
  });
});
