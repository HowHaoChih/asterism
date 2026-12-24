// @vitest-environment happy-dom
/**
 * Tag taxonomy studio: diagnose the tag system of a starred library and repair
 * it in one batch.
 *
 * Covers the health overview (score, clamping, NaN guard), the three tab panels
 * (click and keyboard navigation), the merge selection flow (tick, select all,
 * clear all, apply), the orphan and promotion callbacks, the escape route and
 * the accessibility contract (dialog, progressbar, label in name, five
 * locales).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TAG_TAXONOMY_STUDIO_LOCALES,
  TAG_TAXONOMY_STUDIO_STRINGS,
  TagTaxonomyStudioModal,
  clampTaxonomyHealthScore,
  resolveTagTaxonomyStudioLocale,
  type TagMergeSuggestionView,
  type TagTaxonomyReportView,
} from "../src/components/TagTaxonomyStudioModal";

type Props = ComponentProps<typeof TagTaxonomyStudioModal>;

const en = TAG_TAXONOMY_STUDIO_STRINGS.en;

const MERGES: TagMergeSuggestionView[] = [
  {
    id: "m1",
    canonicalTag: "react",
    aliasTags: ["reactjs", "react.js"],
    reason: "case_or_punctuation",
    affectedRepoCount: 4,
    reasonText: "Same tag, different casing and punctuation.",
  },
  {
    id: "m2",
    canonicalTag: "typescript",
    aliasTags: ["ts", "type-script"],
    reason: "likely_typo",
    affectedRepoCount: 2,
    reasonText: "Looks like a misspelled tag.",
  },
  {
    id: "m3",
    canonicalTag: "python",
    aliasTags: ["py", "python3"],
    reason: "known_synonym",
    affectedRepoCount: 3,
    reasonText: "A known synonym of the canonical tag.",
  },
  {
    id: "m4",
    canonicalTag: "rust",
    aliasTags: ["rusts"],
    reason: "plural_variant",
    affectedRepoCount: 1,
    reasonText: "Plural variant of the canonical tag.",
  },
];

function makeReport(overrides: Partial<TagTaxonomyReportView> = {}): TagTaxonomyReportView {
  return {
    totalRepos: 120,
    distinctTagCount: 42,
    projectedTagCountAfterMerges: 36,
    taxonomyHealthScore: 72,
    mergeSuggestions: MERGES,
    orphanTags: [{ tag: "solo-tag", repoFullName: "octocat/hello-world" }],
    topicPromotions: [
      {
        topic: "llm",
        repoCount: 9,
        sampleRepos: ["owner/one", "owner/two", "owner/three", "owner/four"],
      },
    ],
    summaryText: "Four tag groups can be merged.",
    ...overrides,
  };
}

function renderModal(props: Partial<Props> = {}) {
  const onApplyMerges = vi.fn<Props["onApplyMerges"]>(() => undefined);
  const onClose = vi.fn();
  const report = makeReport();
  const view = render(
    <TagTaxonomyStudioModal
      open
      locale="en"
      report={report}
      onApplyMerges={onApplyMerges}
      onClose={onClose}
      {...props}
    />,
  );
  return { ...view, onApplyMerges, onClose, report };
}

const dialog = () => screen.getByTestId("tag-taxonomy-studio-dialog");
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tab = (id: string) => screen.getByTestId(`tag-taxonomy-studio-tab-${id}`);
const mergeRow = (id: string) => screen.getByTestId(`tag-taxonomy-studio-merge-row-${id}`);
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */

describe("shell", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not call the callbacks while closed", () => {
    const { onApplyMerges, onClose } = renderModal({ open: false });
    expect(onApplyMerges).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("opens as a named modal dialog", () => {
    renderModal();
    const node = screen.getByRole("dialog", { name: en.title });
    expect(node.getAttribute("aria-modal")).toBe("true");
  });

  it("labels the dialog with its heading", () => {
    renderModal();
    const node = screen.getByRole("dialog");
    const labelledBy = node.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe(en.title);
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button", async () => {
    const { onClose } = renderModal();
    await click(button(en.close));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the backdrop", async () => {
    const { onClose } = renderModal();
    await click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the dialog", () => {
    renderModal();
    expect(dialog().contains(document.activeElement)).toBe(true);
  });

  it("marks the panel language with the active locale", () => {
    renderModal({ locale: "ja" });
    expect(dialog().getAttribute("lang")).toBe("ja");
  });
});

/* -------------------------------------------------------------------------- */

describe("health overview", () => {
  it("shows the taxonomy health score", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-health-value").textContent).toBe("72 / 100");
  });

  it("exposes the score as a progressbar", () => {
    renderModal();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("72");
  });

  it("gives the progressbar a value text", () => {
    renderModal();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("72 / 100");
  });

  it("clamps a score above 100", () => {
    renderModal({ report: makeReport({ taxonomyHealthScore: 180 }) });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByTestId("tag-taxonomy-studio-health-value").textContent).toBe("100 / 100");
  });

  it("clamps a score below zero", () => {
    renderModal({ report: makeReport({ taxonomyHealthScore: -12 }) });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  });

  it("never renders NaN for a broken score", () => {
    renderModal({ report: makeReport({ taxonomyHealthScore: Number.NaN }) });
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByTestId("tag-taxonomy-studio-health-value").textContent).not.toMatch(/NaN/);
  });

  it("never renders NaN for a missing score", () => {
    renderModal({
      report: makeReport({ taxonomyHealthScore: undefined as unknown as number }),
    });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    expect(dialog().textContent).not.toMatch(/NaN/);
  });

  it("sizes the bar to the clamped score", () => {
    renderModal({ report: makeReport({ taxonomyHealthScore: 42 }) });
    const fill = screen.getByRole("progressbar").firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("42%");
  });

  it("shows the current tag count", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-current-tags").textContent).toBe("42");
  });

  it("shows the projected tag count after merges", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-projected-tags").textContent).toBe("36");
  });

  it("shows the starred repo count", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-total-repos").textContent).toBe("120");
  });

  it("shows the diagnosis summary", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-summary").textContent).toContain(
      "Four tag groups can be merged.",
    );
  });

  it("hides the summary when there is none", () => {
    renderModal({ report: makeReport({ summaryText: undefined }) });
    expect(screen.queryByTestId("tag-taxonomy-studio-summary")).toBeNull();
  });

  it("hides a blank summary", () => {
    renderModal({ report: makeReport({ summaryText: "   " }) });
    expect(screen.queryByTestId("tag-taxonomy-studio-summary")).toBeNull();
  });

  it("guards broken counts", () => {
    renderModal({
      report: makeReport({
        distinctTagCount: Number.NaN,
        projectedTagCountAfterMerges: Number.NaN,
        totalRepos: Number.NaN,
      }),
    });
    expect(dialog().textContent).not.toMatch(/NaN/);
  });
});

/* -------------------------------------------------------------------------- */

describe("tabs", () => {
  it("renders three tabs", () => {
    renderModal();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
  });

  it("opens on the merges tab", () => {
    renderModal();
    expect(tab("merges").getAttribute("aria-selected")).toBe("true");
  });

  it("gives each tab a controlled panel", () => {
    renderModal();
    const controlled = tab("merges").getAttribute("aria-controls");
    expect(controlled).toBeTruthy();
    expect(document.getElementById(controlled!)?.getAttribute("role")).toBe("tabpanel");
  });

  it("labels each panel with its tab", () => {
    renderModal();
    const panel = screen.getByTestId("tag-taxonomy-studio-panel-merges");
    const labelledBy = panel.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.getAttribute("role")).toBe("tab");
  });

  it("uses a roving tab index", () => {
    renderModal();
    expect(tab("merges").getAttribute("tabindex")).toBe("0");
    expect(tab("orphans").getAttribute("tabindex")).toBe("-1");
    expect(tab("promotions").getAttribute("tabindex")).toBe("-1");
  });

  it("switches to the orphans tab on click", async () => {
    renderModal();
    await click(tab("orphans"));
    expect(tab("orphans").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("tag-taxonomy-studio-panel-orphans")).not.toHaveProperty("hidden", true);
  });

  it("switches to the promotions tab on click", async () => {
    renderModal();
    await click(tab("promotions"));
    expect(tab("promotions").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps one panel exposed at a time", async () => {
    renderModal();
    await click(tab("promotions"));
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("moves to the next tab with ArrowRight", () => {
    renderModal();
    fireEvent.keyDown(tab("merges"), { key: "ArrowRight" });
    expect(tab("orphans").getAttribute("aria-selected")).toBe("true");
  });

  it("moves to the previous tab with ArrowLeft", () => {
    renderModal();
    fireEvent.keyDown(tab("merges"), { key: "ArrowLeft" });
    expect(tab("promotions").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around with ArrowRight on the last tab", () => {
    renderModal();
    fireEvent.keyDown(tab("promotions"), { key: "ArrowRight" });
    expect(tab("merges").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home", () => {
    renderModal();
    fireEvent.keyDown(tab("promotions"), { key: "Home" });
    expect(tab("merges").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last tab with End", () => {
    renderModal();
    fireEvent.keyDown(tab("merges"), { key: "End" });
    expect(tab("promotions").getAttribute("aria-selected")).toBe("true");
  });

  it("moves focus with the arrow keys", () => {
    renderModal();
    fireEvent.keyDown(tab("merges"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab("orphans"));
  });

  it("ignores modified arrow keys", () => {
    renderModal();
    fireEvent.keyDown(tab("merges"), { key: "ArrowRight", ctrlKey: true });
    expect(tab("merges").getAttribute("aria-selected")).toBe("true");
  });
});

/* -------------------------------------------------------------------------- */

describe("merge suggestions", () => {
  it("shows the aliases and the canonical tag", () => {
    renderModal();
    const row = mergeRow("m1");
    expect(row.textContent).toContain("reactjs, react.js");
    expect(row.textContent).toContain("react");
  });

  it("shows the reason of each suggestion", () => {
    renderModal();
    expect(mergeRow("m1").textContent).toContain(en.reasons.case_or_punctuation);
    expect(mergeRow("m2").textContent).toContain(en.reasons.likely_typo);
    expect(mergeRow("m3").textContent).toContain(en.reasons.known_synonym);
    expect(mergeRow("m4").textContent).toContain(en.reasons.plural_variant);
  });

  it("shows the affected repo count", () => {
    renderModal();
    expect(mergeRow("m1").textContent).toContain("Affects 4 repos");
  });

  it("shows the reason text of the engine", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-merge-reason-m1").textContent).toBe(
      "Same tag, different casing and punctuation.",
    );
  });

  it("renders one checkbox per suggestion", () => {
    renderModal();
    expect(screen.getAllByRole("checkbox")).toHaveLength(MERGES.length);
  });

  it("starts with nothing selected", () => {
    renderModal();
    for (const box of screen.getAllByRole("checkbox")) {
      expect((box as HTMLInputElement).checked).toBe(false);
    }
  });

  it("ticks a single suggestion", async () => {
    renderModal();
    const box = within(mergeRow("m2")).getByRole("checkbox");
    await click(box);
    expect((box as HTMLInputElement).checked).toBe(true);
  });

  it("unticks a suggestion again", async () => {
    renderModal();
    const box = within(mergeRow("m2")).getByRole("checkbox");
    await click(box);
    await click(box);
    expect((box as HTMLInputElement).checked).toBe(false);
  });

  it("selects every suggestion", async () => {
    renderModal();
    await click(screen.getByTestId("tag-taxonomy-studio-select-all"));
    for (const box of screen.getAllByRole("checkbox")) {
      expect((box as HTMLInputElement).checked).toBe(true);
    }
  });

  it("clears every selection", async () => {
    renderModal();
    await click(screen.getByTestId("tag-taxonomy-studio-select-all"));
    await click(screen.getByTestId("tag-taxonomy-studio-clear-all"));
    for (const box of screen.getAllByRole("checkbox")) {
      expect((box as HTMLInputElement).checked).toBe(false);
    }
  });

  it("disables the apply button while nothing is selected", () => {
    renderModal();
    expect((screen.getByTestId("tag-taxonomy-studio-apply-merges") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("enables the apply button once something is selected", async () => {
    renderModal();
    await click(within(mergeRow("m1")).getByRole("checkbox"));
    expect((screen.getByTestId("tag-taxonomy-studio-apply-merges") as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("counts the selected groups in the apply button", async () => {
    renderModal();
    await click(within(mergeRow("m1")).getByRole("checkbox"));
    await click(within(mergeRow("m3")).getByRole("checkbox"));
    expect(screen.getByTestId("tag-taxonomy-studio-apply-merges").textContent).toBe(
      "Apply selected merges (2)",
    );
  });

  it("applies the selected groups", async () => {
    const { onApplyMerges } = renderModal();
    await click(within(mergeRow("m2")).getByRole("checkbox"));
    await click(screen.getByTestId("tag-taxonomy-studio-apply-merges"));
    expect(onApplyMerges).toHaveBeenCalledTimes(1);
    const selected = onApplyMerges.mock.calls[0][0];
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe("m2");
  });

  it("applies every group after select all", async () => {
    const { onApplyMerges } = renderModal();
    await click(screen.getByTestId("tag-taxonomy-studio-select-all"));
    await click(screen.getByTestId("tag-taxonomy-studio-apply-merges"));
    expect(onApplyMerges.mock.calls[0][0]).toHaveLength(MERGES.length);
  });

  it("does not apply anything when nothing is selected", async () => {
    const { onApplyMerges } = renderModal();
    await click(screen.getByTestId("tag-taxonomy-studio-apply-merges"));
    expect(onApplyMerges).not.toHaveBeenCalled();
  });

  it("awaits an asynchronous apply", async () => {
    let done = false;
    const onApplyMerges = vi.fn<Props["onApplyMerges"]>(async () => {
      await Promise.resolve();
      done = true;
    });
    renderModal({ onApplyMerges });
    await click(within(mergeRow("m1")).getByRole("checkbox"));
    await click(screen.getByTestId("tag-taxonomy-studio-apply-merges"));
    expect(done).toBe(true);
  });

  it("survives a failing apply", async () => {
    const onApplyMerges = vi.fn<Props["onApplyMerges"]>(() => {
      throw new Error("boom");
    });
    renderModal({ onApplyMerges });
    await click(within(mergeRow("m1")).getByRole("checkbox"));
    await click(screen.getByTestId("tag-taxonomy-studio-apply-merges"));
    expect(screen.getByTestId("tag-taxonomy-studio-dialog")).toBeTruthy();
  });

  it("shows a tidy state when there is nothing to merge", () => {
    renderModal({ report: makeReport({ mergeSuggestions: [] }) });
    expect(screen.getByTestId("tag-taxonomy-studio-merges-empty")).toBeTruthy();
    expect(screen.getByTestId("tag-taxonomy-studio-merges-empty").textContent).toContain(
      en.mergesEmptyTitle,
    );
  });

  it("disables the apply button when there is nothing to merge", () => {
    renderModal({ report: makeReport({ mergeSuggestions: [] }) });
    expect(
      (screen.getByTestId("tag-taxonomy-studio-apply-merges") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("disables select all when there is nothing to merge", () => {
    renderModal({ report: makeReport({ mergeSuggestions: [] }) });
    expect(
      (screen.getByTestId("tag-taxonomy-studio-select-all") as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */

describe("orphan tags", () => {
  it("shows the orphan tag and its repo", async () => {
    renderModal();
    await click(tab("orphans"));
    expect(screen.getByTestId("tag-taxonomy-studio-orphan-tag-0").textContent).toBe("solo-tag");
    expect(screen.getByTestId("tag-taxonomy-studio-orphan-row-0").textContent).toContain(
      "octocat/hello-world",
    );
  });

  it("removes an orphan tag on request", async () => {
    const onRemoveOrphanTag = vi.fn();
    renderModal({ onRemoveOrphanTag });
    await click(tab("orphans"));
    await click(screen.getByTestId("tag-taxonomy-studio-remove-orphan-0"));
    expect(onRemoveOrphanTag).toHaveBeenCalledWith("solo-tag", "octocat/hello-world");
  });

  it("hides the remove button without a callback", async () => {
    renderModal();
    await click(tab("orphans"));
    expect(screen.queryByTestId("tag-taxonomy-studio-remove-orphan-0")).toBeNull();
  });

  it("shows an empty state without orphan tags", async () => {
    renderModal({ report: makeReport({ orphanTags: [] }) });
    await click(tab("orphans"));
    expect(screen.getByTestId("tag-taxonomy-studio-orphans-empty").textContent).toContain(
      en.orphansEmptyTitle,
    );
  });
});

/* -------------------------------------------------------------------------- */

describe("topic promotions", () => {
  it("shows the topic, its count and the sample repos", async () => {
    renderModal();
    await click(tab("promotions"));
    expect(screen.getByTestId("tag-taxonomy-studio-promotion-topic-0").textContent).toBe("llm");
    expect(screen.getByTestId("tag-taxonomy-studio-promotion-row-0").textContent).toContain(
      "Seen in 9 repos",
    );
    expect(screen.getByTestId("tag-taxonomy-studio-promotion-row-0").textContent).toContain(
      "owner/one",
    );
  });

  it("shows at most three sample repos", async () => {
    renderModal();
    await click(tab("promotions"));
    const row = screen.getByTestId("tag-taxonomy-studio-promotion-row-0");
    expect(row.textContent).toContain("owner/three");
    expect(row.textContent).not.toContain("owner/four");
  });

  it("promotes a topic on request", async () => {
    const onPromoteTopic = vi.fn();
    renderModal({ onPromoteTopic });
    await click(tab("promotions"));
    await click(screen.getByTestId("tag-taxonomy-studio-promote-0"));
    expect(onPromoteTopic).toHaveBeenCalledWith("llm");
  });

  it("hides the promote button without a callback", async () => {
    renderModal();
    await click(tab("promotions"));
    expect(screen.queryByTestId("tag-taxonomy-studio-promote-0")).toBeNull();
  });

  it("shows an empty state without promotions", async () => {
    renderModal({ report: makeReport({ topicPromotions: [] }) });
    await click(tab("promotions"));
    expect(screen.getByTestId("tag-taxonomy-studio-promotions-empty").textContent).toContain(
      en.promotionsEmptyTitle,
    );
  });
});

/* -------------------------------------------------------------------------- */

describe("locales", () => {
  it.each(TAG_TAXONOMY_STUDIO_LOCALES)("renders the studio in %s", (locale) => {
    const copy = TAG_TAXONOMY_STUDIO_STRINGS[locale];
    renderModal({ locale });
    expect(screen.getByRole("dialog", { name: copy.title })).toBeTruthy();
    expect(screen.getByRole("tab", { name: copy.mergesTab })).toBeTruthy();
    expect(screen.getByRole("tab", { name: copy.orphansTab })).toBeTruthy();
    expect(screen.getByRole("tab", { name: copy.promotionsTab })).toBeTruthy();
  });

  it.each(TAG_TAXONOMY_STUDIO_LOCALES)("renders the merge rows in %s", (locale) => {
    const copy = TAG_TAXONOMY_STUDIO_STRINGS[locale];
    renderModal({ locale });
    expect(mergeRow("m1").textContent).toContain(copy.reasons.case_or_punctuation);
  });

  it("falls back to English for an unknown locale", () => {
    renderModal({ locale: "fr-FR" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
  });

  it("falls back to English for a missing locale", () => {
    renderModal({ locale: undefined });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
  });

  it("resolves the supported locale tags", () => {
    expect(resolveTagTaxonomyStudioLocale("zh-TW")).toBe("zh-TW");
    expect(resolveTagTaxonomyStudioLocale("zh_TW")).toBe("zh-TW");
    expect(resolveTagTaxonomyStudioLocale("zh-Hant")).toBe("zh-TW");
    expect(resolveTagTaxonomyStudioLocale("zh-Hans")).toBe("zh-CN");
    expect(resolveTagTaxonomyStudioLocale("zh")).toBe("zh-CN");
    expect(resolveTagTaxonomyStudioLocale("ja")).toBe("ja");
    expect(resolveTagTaxonomyStudioLocale("ko")).toBe("ko");
    expect(resolveTagTaxonomyStudioLocale("en")).toBe("en");
  });

  it("resolves an unusable locale to English", () => {
    expect(resolveTagTaxonomyStudioLocale(undefined)).toBe("en");
    expect(resolveTagTaxonomyStudioLocale(42)).toBe("en");
    expect(resolveTagTaxonomyStudioLocale("")).toBe("en");
    expect(resolveTagTaxonomyStudioLocale("xx")).toBe("en");
  });

  it("keeps every locale complete", () => {
    for (const locale of TAG_TAXONOMY_STUDIO_LOCALES) {
      const copy = TAG_TAXONOMY_STUDIO_STRINGS[locale];
      for (const [key, value] of Object.entries(copy)) {
        if (typeof value === "string") {
          expect(value.length, `${locale}.${key}`).toBeGreaterThan(0);
        }
      }
      for (const reason of ["case_or_punctuation", "plural_variant", "known_synonym", "likely_typo"]) {
        expect(
          copy.reasons[reason as keyof typeof copy.reasons].length,
          `${locale}.${reason}`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("gives the locales different wording", () => {
    expect(TAG_TAXONOMY_STUDIO_STRINGS["zh-TW"].title).not.toBe(
      TAG_TAXONOMY_STUDIO_STRINGS["zh-CN"].title,
    );
    expect(TAG_TAXONOMY_STUDIO_STRINGS.en.title).not.toBe(TAG_TAXONOMY_STUDIO_STRINGS.ja.title);
  });
});

/* -------------------------------------------------------------------------- */

describe("helpers", () => {
  it("clamps a score into the 0..100 range", () => {
    expect(clampTaxonomyHealthScore(0)).toBe(0);
    expect(clampTaxonomyHealthScore(50)).toBe(50);
    expect(clampTaxonomyHealthScore(100)).toBe(100);
    expect(clampTaxonomyHealthScore(101)).toBe(100);
    expect(clampTaxonomyHealthScore(-1)).toBe(0);
  });

  it("turns a broken score into zero", () => {
    expect(clampTaxonomyHealthScore(Number.NaN)).toBe(0);
    expect(clampTaxonomyHealthScore(undefined)).toBe(0);
    expect(clampTaxonomyHealthScore(null)).toBe(0);
    expect(clampTaxonomyHealthScore("nope")).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */

describe("accessibility and safety", () => {
  it("keeps the visible text of every button inside its accessible name", async () => {
    renderModal();
    for (const tabId of ["merges", "orphans", "promotions"]) {
      await click(tab(tabId));
      for (const node of screen.getAllByRole("button")) {
        const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const ariaLabel = node.getAttribute("aria-label");
        if (ariaLabel) expect(ariaLabel).toContain(text);
        expect(
          screen.getAllByRole("button", { name: new RegExp(escapeRegExp(text)) }).length,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("names each merge checkbox after the visible row text", () => {
    renderModal();
    const box = within(mergeRow("m1")).getByRole("checkbox");
    const name = box.getAttribute("aria-labelledby");
    expect(name).toBeTruthy();
    const label = document.getElementById(name!);
    expect(label?.textContent).toContain("react");
    expect(label?.textContent).toContain("react.js");
  });

  it("marks the dialog modal for assistive technology", () => {
    renderModal();
    expect(screen.getByRole("dialog").getAttribute("aria-modal")).toBe("true");
  });

  it("keeps every panel focusable", () => {
    renderModal();
    expect(screen.getByTestId("tag-taxonomy-studio-panel-merges").getAttribute("tabindex")).toBe("0");
  });

  it("renders untrusted tag text as text, never as markup", () => {
    renderModal({
      report: makeReport({
        mergeSuggestions: [
          {
            id: "x1",
            canonicalTag: "<img src=x onerror=alert(1)>",
            aliasTags: ["<script>alert(1)</script>"],
            reason: "likely_typo",
            affectedRepoCount: 1,
            reasonText: "<b>bold</b>",
          },
        ],
      }),
    });
    expect(mergeRow("x1").querySelector("img")).toBeNull();
    expect(mergeRow("x1").querySelector("script")).toBeNull();
    expect(mergeRow("x1").textContent).toContain("<script>alert(1)</script>");
  });

  it("does not overflow horizontally on a narrow screen", () => {
    renderModal();
    const scroller = dialog().querySelector(".overflow-x-hidden");
    expect(scroller).not.toBeNull();
    const row = mergeRow("m1");
    expect(row.className).toContain("min-w-0");
    expect(row.querySelector(".break-all")).not.toBeNull();
  });

  it("uses no raw HTML injection", () => {
    const path = resolve(process.cwd(), "src/components/TagTaxonomyStudioModal.tsx");
    expect(existsSync(path)).toBe(true);
    const source = readFileSync(path, "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  });

  it("uses no hardcoded colour values", () => {
    const path = resolve(process.cwd(), "src/components/TagTaxonomyStudioModal.tsx");
    const source = readFileSync(path, "utf8");
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\b(rgba?|hsla?)\(/);
  });

  it("keeps the studio free of global style side effects", () => {
    const path = resolve(process.cwd(), "src/components/TagTaxonomyStudioModal.tsx");
    const source = readFileSync(path, "utf8");
    expect(source).not.toMatch(/document\.body\.style|document\.documentElement\.style/);
  });
});
