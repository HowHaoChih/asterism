// @vitest-environment happy-dom
/**
 * The saved-view kit picker: curated templates, one-tap install, five languages.
 *
 * The picker is a pure view over a report the engine produces, so the tests drive it the
 * way the host does: plain data in, plain callbacks out.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  SAVED_VIEW_KIT_FILTERS,
  SAVED_VIEW_KIT_PICKER_LOCALES,
  SavedViewKitPickerModal,
  kitMatchesQuery,
  resolveSavedViewKitPickerLocale,
  safeKitCount,
  safeKitRelevancePercent,
  type SavedViewKitDefinitionView,
  type SavedViewKitPickerModalProps,
  type SavedViewKitPreviewView,
  type SavedViewRecommendationsReportView,
} from "../src/components/SavedViewKitPickerModal";

afterEach(() => {
  cleanup();
});

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

const GEMS: SavedViewKitDefinitionView = {
  id: "hidden-gems",
  category: "workflow",
  query: "stars:<1500 topic:ai",
  recommendedTags: ["ai", "gem"],
  title: "隱藏寶石 <1.5k 星",
  description: "低調但仍活躍的人工智慧專案。",
};

const AUDIT: SavedViewKitDefinitionView = {
  id: "stale-audit",
  category: "maintenance",
  query: "archived:true pushed:<2024-01-01",
  recommendedTags: ["cleanup", "audit"],
  title: "停更與封存稽核",
  description: "找出很久沒動過或已經封存的收藏。",
};

const TOPIC: SavedViewKitDefinitionView = {
  id: "untagged",
  category: "domain",
  query: "topic:ai -tag:ai",
  recommendedTags: ["triage", "ai"],
  title: "尚未分類待整理",
  description: "還沒有被標籤過、等你整理的收藏。",
};

const previewOf = (
  kit: SavedViewKitDefinitionView,
  over: Partial<SavedViewKitPreviewView> = {},
): SavedViewKitPreviewView => ({
  kit,
  matchedCount: 12,
  sampleRepoFullNames: ["a/one", "b/two", "c/three", "d/four"],
  alreadyInstalled: false,
  relevanceScore: 0.72,
  ...over,
});

const reportOf = (
  over: Partial<SavedViewRecommendationsReportView> = {},
): SavedViewRecommendationsReportView => ({
  totalRepos: 480,
  previews: [previewOf(GEMS), previewOf(AUDIT), previewOf(TOPIC)],
  topRecommended: [previewOf(GEMS), previewOf(TOPIC)],
  ...over,
});

function renderPicker(over: Partial<SavedViewKitPickerModalProps> = {}) {
  const props: SavedViewKitPickerModalProps = {
    open: true,
    locale: "zh-TW",
    report: reportOf(),
    onInstallKit: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const utils = render(<SavedViewKitPickerModal {...props} />);
  return { ...utils, props };
}

const search = (value: string) => {
  const input = screen.getByTestId("saved-view-kit-picker-search") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
};

const cardIds = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-testid^='saved-view-kit-picker-card-']")).map(
    (element) => element.dataset.testid ?? "",
  );

const SOURCE = readFileSync(
  resolve(__dirname, "../src/components/SavedViewKitPickerModal.tsx"),
  "utf8",
);

/* -------------------------------------------------------------------------- */
/* Tests                                                                      */
/* -------------------------------------------------------------------------- */

describe("SavedViewKitPickerModal", () => {
  describe("shell", () => {
    it("renders nothing while it is closed", () => {
      const { container } = renderPicker({ open: false });
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("renders a modal dialog", () => {
      renderPicker();
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.getAttribute("tabindex")).toBe("-1");
    });

    it("names the dialog with its own heading", () => {
      renderPicker();
      const dialog = screen.getByRole("dialog");
      const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
      expect(labelledBy.length).toBeGreaterThan(0);
      const heading = document.getElementById(labelledBy);
      expect(heading?.textContent).toBe("智慧檢視範本市集");
    });

    it("shows the localized title", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe("智慧檢視範本市集");
    });

    it("tells how many starred repositories were analysed", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-collection").textContent).toContain("480");
    });

    it("tells how many kits are on screen", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-result-count").textContent).toBe("3 個範本");
    });

    it("shows the engine summary when there is one", () => {
      renderPicker({ report: reportOf({ summaryText: "你的館藏偏 AI 與工具鏈。" }) });
      expect(screen.getByTestId("saved-view-kit-picker-summary").textContent).toBe(
        "你的館藏偏 AI 與工具鏈。",
      );
    });

    it("hides the engine summary when there is none", () => {
      renderPicker();
      expect(screen.queryByTestId("saved-view-kit-picker-summary")).toBeNull();
    });

    it("warns when the library is still empty", () => {
      renderPicker({ report: reportOf({ totalRepos: 0 }) });
      expect(screen.getByTestId("saved-view-kit-picker-empty-collection").textContent).toContain(
        "館藏還是空的",
      );
    });

    it("gives the close button an accessible name", () => {
      renderPicker();
      const close = screen.getByTestId("saved-view-kit-picker-close");
      expect(close.getAttribute("aria-label")).toBe("關閉智慧檢視範本市集");
    });

    it("renders the dialog into the document body", () => {
      renderPicker();
      expect(document.body.contains(screen.getByRole("dialog"))).toBe(true);
    });

    it("exposes a search field with an accessible name", () => {
      renderPicker();
      const input = screen.getByTestId("saved-view-kit-picker-search");
      expect(input.getAttribute("aria-label")).toBe("搜尋範本");
    });
  });

  describe("recommended kits", () => {
    it("hides the recommended section when nothing is recommended", () => {
      renderPicker({ report: reportOf({ topRecommended: [] }) });
      expect(screen.queryByTestId("saved-view-kit-picker-recommended")).toBeNull();
    });

    it("shows the recommended section when there are picks", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-recommended")).toBeTruthy();
    });

    it("lists every recommended kit", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-recommended-hidden-gems")).toBeTruthy();
      expect(screen.getByTestId("saved-view-kit-picker-recommended-untagged")).toBeTruthy();
    });

    it("installs the recommended kits in one batch", () => {
      const onInstallBatch = vi.fn();
      renderPicker({ onInstallBatch });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-install-recommended"));
      expect(onInstallBatch).toHaveBeenCalledTimes(1);
      const kits = onInstallBatch.mock.calls[0][0] as readonly SavedViewKitDefinitionView[];
      expect(kits.map((kit) => kit.id)).toEqual(["hidden-gems", "untagged"]);
    });

    it("never batch-installs a kit that is already installed", () => {
      const onInstallBatch = vi.fn();
      renderPicker({
        onInstallBatch,
        report: reportOf({
          topRecommended: [previewOf(GEMS, { alreadyInstalled: true }), previewOf(TOPIC)],
        }),
      });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-install-recommended"));
      const kits = onInstallBatch.mock.calls[0][0] as readonly SavedViewKitDefinitionView[];
      expect(kits.map((kit) => kit.id)).toEqual(["untagged"]);
    });

    it("disables the batch button when every recommendation is installed", () => {
      renderPicker({
        report: reportOf({ topRecommended: [previewOf(GEMS, { alreadyInstalled: true })] }),
      });
      const button = screen.getByTestId("saved-view-kit-picker-install-recommended") as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("falls back to one install call per kit when no batch handler is given", () => {
      const onInstallKit = vi.fn();
      renderPicker({ onInstallKit });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-install-recommended"));
      expect(onInstallKit).toHaveBeenCalledTimes(2);
      expect(onInstallKit.mock.calls[0][0].id).toBe("hidden-gems");
      expect(onInstallKit.mock.calls[1][0].id).toBe("untagged");
    });

    it("marks a recommended kit that is already installed", () => {
      renderPicker({
        report: reportOf({ topRecommended: [previewOf(GEMS, { alreadyInstalled: true })] }),
      });
      expect(screen.getByTestId("saved-view-kit-picker-recommended-hidden-gems").textContent).toContain(
        "已加入",
      );
    });

    it("keeps the visible label inside the batch button's accessible name", () => {
      renderPicker();
      const button = screen.getByTestId("saved-view-kit-picker-install-recommended");
      expect(button.getAttribute("aria-label")).toContain("一鍵安裝推薦檢視");
    });

    it("does not install anything twice after a batch install", () => {
      const onInstallBatch = vi.fn();
      renderPicker({ onInstallBatch });
      const button = screen.getByTestId("saved-view-kit-picker-install-recommended") as HTMLButtonElement;
      fireEvent.click(button);
      expect(button.disabled).toBe(true);
    });
  });

  describe("category filters", () => {
    it("shows the four category capsules", () => {
      renderPicker();
      for (const filter of SAVED_VIEW_KIT_FILTERS) {
        expect(screen.getByTestId(`saved-view-kit-picker-filter-${filter}`)).toBeTruthy();
      }
    });

    it("marks the all capsule as pressed by default", () => {
      renderPicker();
      expect(
        screen.getByTestId("saved-view-kit-picker-filter-all").getAttribute("aria-pressed"),
      ).toBe("true");
    });

    it("filters the kits by workflow", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-workflow"));
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-hidden-gems"]);
    });

    it("filters the kits by domain", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-domain"));
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-untagged"]);
    });

    it("filters the kits by maintenance", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-maintenance"));
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-stale-audit"]);
    });

    it("shows every kit again when all is selected", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-workflow"));
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-all"));
      expect(cardIds()).toHaveLength(3);
    });

    it("keeps the pressed state on the active capsule only", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-domain"));
      expect(
        screen.getByTestId("saved-view-kit-picker-filter-domain").getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        screen.getByTestId("saved-view-kit-picker-filter-all").getAttribute("aria-pressed"),
      ).toBe("false");
    });

    it("counts the kits per category", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-filter-all").textContent).toContain("3");
      expect(screen.getByTestId("saved-view-kit-picker-filter-workflow").textContent).toContain("1");
    });

    it("combines a category filter with the keyword", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-maintenance"));
      search("寶石");
      expect(cardIds()).toHaveLength(0);
      expect(screen.getByTestId("saved-view-kit-picker-no-match")).toBeTruthy();
    });
  });

  describe("live search", () => {
    it("finds a kit by its title", () => {
      renderPicker();
      search("寶石");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-hidden-gems"]);
    });

    it("finds a kit by its description", () => {
      renderPicker();
      search("封存");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-stale-audit"]);
    });

    it("finds a kit by its query syntax", () => {
      renderPicker();
      search("archived:true");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-stale-audit"]);
    });

    it("finds a kit by a recommended tag", () => {
      renderPicker();
      search("cleanup");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-stale-audit"]);
    });

    it("ignores the case of the keyword", () => {
      renderPicker();
      search("STARS:<1500");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-hidden-gems"]);
    });

    it("trims the keyword", () => {
      renderPicker();
      search("   寶石   ");
      expect(cardIds()).toEqual(["saved-view-kit-picker-card-hidden-gems"]);
    });

    it("updates the result count while typing", () => {
      renderPicker();
      search("寶石");
      expect(screen.getByTestId("saved-view-kit-picker-result-count").textContent).toBe("1 個範本");
    });

    it("shows the empty search state when nothing matches", () => {
      renderPicker();
      search("zzzz-nothing");
      expect(screen.getByTestId("saved-view-kit-picker-no-match")).toBeTruthy();
      expect(screen.getByTestId("saved-view-kit-picker-no-match").textContent).toContain("尚無符合範本");
    });

    it("clears the filters from the empty state", () => {
      renderPicker();
      search("zzzz-nothing");
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-clear-filters"));
      expect(cardIds()).toHaveLength(3);
      expect(
        (screen.getByTestId("saved-view-kit-picker-search") as HTMLInputElement).value,
      ).toBe("");
    });

    it("keeps the clear action available while a filter is active", () => {
      renderPicker();
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-filter-workflow"));
      expect(screen.getByTestId("saved-view-kit-picker-clear-filters-inline")).toBeTruthy();
    });
  });

  describe("kit cards", () => {
    it("shows the title, the category, the description and the query of a kit", () => {
      renderPicker();
      const card = screen.getByTestId("saved-view-kit-picker-card-hidden-gems");
      expect(card.textContent).toContain("隱藏寶石 <1.5k 星");
      expect(card.textContent).toContain("工作流程");
      expect(card.textContent).toContain("低調但仍活躍的人工智慧專案。");
      expect(screen.getByTestId("saved-view-kit-picker-query-hidden-gems").textContent).toBe(
        "stars:<1500 topic:ai",
      );
    });

    it("renders the query inside a code element", () => {
      renderPicker();
      const code = screen.getByTestId("saved-view-kit-picker-query-hidden-gems");
      expect(code.tagName).toBe("CODE");
      expect(code.className).toContain("font-mono-code");
    });

    it("shows how many repositories a kit matches", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-matched-hidden-gems").textContent).toContain(
        "12",
      );
    });

    it("never prints NaN for a broken match count", () => {
      renderPicker({
        report: reportOf({ previews: [previewOf(GEMS, { matchedCount: Number.NaN })] }),
      });
      const badge = screen.getByTestId("saved-view-kit-picker-matched-hidden-gems");
      expect(badge.textContent).toContain("0");
      expect(badge.textContent).not.toContain("NaN");
      expect(screen.getByRole("dialog").textContent ?? "").not.toContain("NaN");
    });

    it("never prints a negative match count", () => {
      renderPicker({
        report: reportOf({ previews: [previewOf(GEMS, { matchedCount: -5 })] }),
      });
      const badge = screen.getByTestId("saved-view-kit-picker-matched-hidden-gems");
      expect(badge.textContent).toContain("0");
      expect(badge.textContent).not.toContain("-5");
    });

    it("never prints NaN for a broken relevance score", () => {
      renderPicker({
        report: reportOf({ previews: [previewOf(GEMS, { relevanceScore: Number.NaN })] }),
      });
      const badge = screen.getByTestId("saved-view-kit-picker-relevance-hidden-gems");
      expect(badge.textContent).not.toContain("NaN");
    });

    it("shows the relevance of a kit as a percentage", () => {
      renderPicker();
      expect(screen.getByTestId("saved-view-kit-picker-relevance-hidden-gems").textContent).toContain(
        "72%",
      );
    });

    it("shows at most three sample repositories", () => {
      renderPicker();
      const card = screen.getByTestId("saved-view-kit-picker-card-hidden-gems");
      expect(card.textContent).toContain("a/one");
      expect(card.textContent).toContain("c/three");
      expect(card.textContent).not.toContain("d/four");
    });

    it("installs one kit when the add button is pressed", () => {
      const onInstallKit = vi.fn();
      renderPicker({ onInstallKit });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-install-hidden-gems"));
      expect(onInstallKit).toHaveBeenCalledTimes(1);
      expect(onInstallKit).toHaveBeenCalledWith(GEMS);
    });

    it("marks the kit as added right after installing it", () => {
      const onInstallKit = vi.fn();
      renderPicker({ onInstallKit });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-install-hidden-gems"));
      const added = screen.getByTestId("saved-view-kit-picker-installed-hidden-gems") as HTMLButtonElement;
      expect(added.disabled).toBe(true);
      expect(added.textContent).toContain("已加入");
    });

    it("keeps an already installed kit disabled", () => {
      const onInstallKit = vi.fn();
      renderPicker({
        onInstallKit,
        report: reportOf({ previews: [previewOf(GEMS, { alreadyInstalled: true })] }),
      });
      const added = screen.getByTestId("saved-view-kit-picker-installed-hidden-gems") as HTMLButtonElement;
      expect(added.disabled).toBe(true);
      fireEvent.click(added);
      expect(onInstallKit).not.toHaveBeenCalled();
    });

    it("does not offer an install button for an installed kit", () => {
      renderPicker({
        report: reportOf({ previews: [previewOf(GEMS, { alreadyInstalled: true })] }),
      });
      expect(screen.queryByTestId("saved-view-kit-picker-install-hidden-gems")).toBeNull();
    });
  });

  describe("empty states", () => {
    it("explains that no kit is available at all", () => {
      renderPicker({ report: reportOf({ previews: [], topRecommended: [] }) });
      expect(screen.getByTestId("saved-view-kit-picker-empty").textContent).toContain(
        "目前沒有可用的檢視範本",
      );
      expect(screen.queryByTestId("saved-view-kit-picker-list")).toBeNull();
    });

    it("offers a clear action when the filters hide every kit", () => {
      renderPicker();
      search("zzzz-nothing");
      expect(screen.getByTestId("saved-view-kit-picker-clear-filters")).toBeTruthy();
    });
  });

  describe("closing", () => {
    it("closes on Escape", () => {
      const onClose = vi.fn();
      renderPicker({ onClose });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the close button is pressed", () => {
      const onClose = vi.fn();
      renderPicker({ onClose });
      fireEvent.click(screen.getByTestId("saved-view-kit-picker-close"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the backdrop is clicked", () => {
      const onClose = vi.fn();
      renderPicker({ onClose });
      const backdrop = document.querySelector<HTMLElement>(".drawer-backdrop");
      expect(backdrop).toBeTruthy();
      fireEvent.click(backdrop as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("five languages", () => {
    it("renders the Traditional Chinese copy", () => {
      renderPicker({ locale: "zh-TW" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe("智慧檢視範本市集");
      expect(screen.getByTestId("saved-view-kit-picker-filter-workflow").textContent).toContain(
        "工作流程",
      );
    });

    it("renders the Simplified Chinese copy", () => {
      renderPicker({ locale: "zh-CN" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe("智慧检视范本市集");
      expect(screen.getByTestId("saved-view-kit-picker-filter-domain").textContent).toContain(
        "领域主题",
      );
    });

    it("renders the English copy", () => {
      renderPicker({ locale: "en" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe(
        "Smart saved-view kits",
      );
      expect(screen.getByTestId("saved-view-kit-picker-filter-maintenance").textContent).toContain(
        "Maintenance",
      );
    });

    it("renders the Japanese copy", () => {
      renderPicker({ locale: "ja" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe(
        "スマート保存ビューのキット",
      );
      expect(screen.getByTestId("saved-view-kit-picker-filter-domain").textContent).toContain(
        "テーマ",
      );
      expect(screen.getByTestId("saved-view-kit-picker-filter-workflow").textContent).toContain(
        "ワークフロー",
      );
    });

    it("renders the Korean copy", () => {
      renderPicker({ locale: "ko" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe(
        "스마트 저장 뷰 키트",
      );
    });

    it("falls back to English for an unknown locale", () => {
      renderPicker({ locale: "fr-FR" });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe(
        "Smart saved-view kits",
      );
    });

    it("falls back to English when no locale is given", () => {
      renderPicker({ locale: undefined });
      expect(screen.getByTestId("saved-view-kit-picker-title").textContent).toBe(
        "Smart saved-view kits",
      );
    });

    it("keeps every locale complete", () => {
      for (const locale of SAVED_VIEW_KIT_PICKER_LOCALES) {
        cleanup();
        renderPicker({ locale });
        expect(screen.getByTestId("saved-view-kit-picker-title").textContent?.length).toBeGreaterThan(
          0,
        );
        for (const filter of SAVED_VIEW_KIT_FILTERS) {
          const capsule = screen.getByTestId(`saved-view-kit-picker-filter-${filter}`);
          expect(capsule.textContent?.trim().length ?? 0).toBeGreaterThan(0);
        }
        expect(screen.getByTestId("saved-view-kit-picker-search").getAttribute("aria-label")).toBeTruthy();
        expect(screen.getByTestId("saved-view-kit-picker-install-hidden-gems").textContent).toBeTruthy();
      }
    });

    it("resolves locales to the five shipped catalogues", () => {
      expect(resolveSavedViewKitPickerLocale("zh-TW")).toBe("zh-TW");
      expect(resolveSavedViewKitPickerLocale("zh-CN")).toBe("zh-CN");
      expect(resolveSavedViewKitPickerLocale("en")).toBe("en");
      expect(resolveSavedViewKitPickerLocale("ja")).toBe("ja");
      expect(resolveSavedViewKitPickerLocale("ko")).toBe("ko");
      expect(resolveSavedViewKitPickerLocale("en-US")).toBe("en");
      expect(resolveSavedViewKitPickerLocale("de")).toBe("en");
      expect(resolveSavedViewKitPickerLocale(undefined)).toBe("en");
    });
  });

  describe("accessibility and safety", () => {
    it("keeps every accessible name inside its visible text", () => {
      renderPicker();
      const dialog = screen.getByRole("dialog");
      const labelled = Array.from(
        dialog.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label], input[aria-label]"),
      );
      expect(labelled.length).toBeGreaterThan(0);
      for (const element of labelled) {
        const visible = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!visible) continue;
        expect(element.getAttribute("aria-label") ?? "").toContain(visible);
      }
    });

    it("exposes the pressed state of every capsule", () => {
      renderPicker();
      for (const filter of SAVED_VIEW_KIT_FILTERS) {
        const capsule = screen.getByTestId(`saved-view-kit-picker-filter-${filter}`);
        expect(capsule.getAttribute("aria-pressed")).toMatch(/true|false/);
      }
    });

    it("never uses an HTML escape hatch", () => {
      expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
    });

    it("never hardcodes a colour", () => {
      expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(SOURCE).not.toMatch(/\brgba?\(/);
      expect(SOURCE).not.toMatch(/\bhsla?\(/);
    });

    it("stays independent from the core engine", () => {
      expect(SOURCE).not.toMatch(/import[^;]*@asterism\/core/);
      expect(SOURCE).not.toMatch(/import[^;]*savedViewTemplates/);
    });

    it("keeps the dialog inside a 390px viewport", () => {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
      renderPicker();
      const dialog = screen.getByRole("dialog");
      // Full width up to 620px; a second max-w class would lift that limit on wide screens.
      expect(dialog.className.match(/\b(max-)?w-\S+/g)).toEqual(["w-full", "max-w-[620px]"]);
      expect(dialog.className).toContain("overflow-hidden");
      const wide = Array.from(dialog.querySelectorAll<HTMLElement>("[style]")).filter((element) =>
        /width:\s*\d+px/.test(element.getAttribute("style") ?? ""),
      );
      expect(wide).toHaveLength(0);
    });

    it("lets long text wrap instead of overflowing", () => {
      renderPicker();
      expect(SOURCE).toContain("overflow-x-hidden");
      expect(SOURCE).toContain("[overflow-wrap:anywhere]");
      expect(SOURCE).toContain("max-w-full");
    });
  });

  describe("helpers", () => {
    it("turns any number into a printable count", () => {
      expect(safeKitCount(12)).toBe(12);
      expect(safeKitCount(0)).toBe(0);
      expect(safeKitCount(-4)).toBe(0);
      expect(safeKitCount(Number.NaN)).toBe(0);
      expect(safeKitCount(Number.POSITIVE_INFINITY)).toBe(0);
      expect(safeKitCount(4.7)).toBe(4);
      expect(safeKitCount(undefined)).toBe(0);
    });

    it("turns any relevance score into a percentage", () => {
      expect(safeKitRelevancePercent(0.72)).toBe(72);
      expect(safeKitRelevancePercent(0)).toBe(0);
      expect(safeKitRelevancePercent(-1)).toBe(0);
      expect(safeKitRelevancePercent(Number.NaN)).toBe(0);
      expect(safeKitRelevancePercent(4)).toBe(100);
    });

    it("matches a kit by title, description, query and tags", () => {
      const preview = previewOf(GEMS);
      expect(kitMatchesQuery(preview, "")).toBe(true);
      expect(kitMatchesQuery(preview, "寶石")).toBe(true);
      expect(kitMatchesQuery(preview, "低調")).toBe(true);
      expect(kitMatchesQuery(preview, "stars:")).toBe(true);
      expect(kitMatchesQuery(preview, "gem")).toBe(true);
      expect(kitMatchesQuery(preview, "nothing")).toBe(false);
    });
  });
});
