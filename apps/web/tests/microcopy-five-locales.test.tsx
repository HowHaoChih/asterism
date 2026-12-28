// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, LLM_PROTOCOL_META } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTranslator, ensureLocaleLoaded } from "../src/i18n";
import { searchSettings } from "../src/lib/settingsSearch";
import { LlmAdvancedPanel } from "../src/views/settings/LlmAdvancedPanel";
import { SettingsRow } from "../src/views/settings/controls";

beforeAll(async () => {
  await Promise.all(SUPPORTED_LOCALES.map(ensureLocaleLoaded));
});
afterEach(cleanup);

describe.each([...SUPPORTED_LOCALES])("microcopy in %s", (locale) => {
  const tr = createTranslator(locale);

  it("keeps selected short labels and hints to one line of copy", () => {
    const keys = [
      "explore.demoNotice",
      "library.notePlaceholder",
      "settings.ai.advancedSummary",
      "settings.data.resetPrompt",
      "settings.gems.desc",
    ] as const;
    for (const key of keys) {
      const value = tr(key);
      expect(value, key).not.toMatch(/[.!?。！？]/u);
      if (locale === "en") expect(value.split(/\s+/u).length, key).toBeLessThanOrEqual(8);
      if (locale === "zh-TW" || locale === "zh-CN") {
        expect(value.match(/\p{Script=Han}/gu)?.length ?? 0, key).toBeLessThanOrEqual(14);
      }
    }
    expect(tr("library.saved.emptyBody")).not.toMatch(/\b(?:keyboard|press)\b|[（(]S[)）]|鍵盤|键盘|キーボード|키보드/iu);
    expect(tr("toast.summaryLangSwitchingAi", { language: "English", count: 1 })).toContain("1");
    const refreshing = tr("toast.summaryLangSwitchingAi", { language: "English", count: 12 });
    expect(refreshing).toContain("12");
    expect(refreshing).toContain("English");
    expect(refreshing).not.toMatch(/\{\w+\}/u);
  });

  it("finds the hidden protocol endpoint and exposes it through the named disclosure", () => {
    const protocol = "openai-responses";
    const meta = LLM_PROTOCOL_META[protocol];
    const { container } = render(
      <section data-section="ai">
        <LlmAdvancedPanel
          tr={tr}
          config={createDemoState().config}
          activeProtocol={protocol}
          protocolMeta={meta}
          open
          customModelInputRef={{ current: null }}
          keySource={null}
          onOpenChange={() => {}}
          onProtocolChange={() => {}}
          onUpdateConfig={() => {}}
        />
      </section>,
    );
    const label = tr("settings.ai.protocol");
    const select = screen.getByRole("combobox", { name: label });
    const row = select.closest<HTMLElement>("[data-setting]")!;
    const detailLabel = tr("settings.detailLabel", { label });
    expect(detailLabel).toContain(label);
    expect(detailLabel).not.toContain("{label}");
    const toggle = within(row).getByRole("button", { name: detailLabel });
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;

    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(searchSettings(container, meta.endpointHint, () => "")[0]?.element).toBe(row);

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toBe(meta.endpointHint);

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
  });
});

it("keeps visible warnings associated with the field when technical details are collapsed", () => {
  const warning = "This change replaces local data.";
  const { container } = render(
    <section data-section="data">
      <SettingsRow
        label="Import"
        htmlFor="import"
        desc={warning}
        descId="import-warning"
        detail={{ label: "Technical details for Import", text: "JSON schema" }}
      >
        <input id="import" aria-describedby="import-warning" />
      </SettingsRow>
    </section>,
  );
  const input = screen.getByRole("textbox", { name: "Import" });
  const description = document.getElementById(input.getAttribute("aria-describedby")!)!;
  expect(description.closest("[hidden]")).toBeNull();
  expect(description.textContent).toBe(warning);
  expect(searchSettings(container, "replaces JSON schema", () => "")[0]?.label).toBe("Import");
});
