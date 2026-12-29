// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, LLM_PROTOCOL_META } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, describe, expect, it } from "vitest";
import { ONBOARDING_MESSAGES } from "../src/components/OnboardingChecklistCard";
import { GIST_SYNC_STRINGS } from "../src/components/gistSyncStrings";
import { createTranslator } from "../src/i18n";
import { searchSettings } from "../src/lib/settingsSearch";
import { DataSection } from "../src/views/settings/DataSection";
import { LlmAdvancedPanel } from "../src/views/settings/LlmAdvancedPanel";
import { SettingsRow } from "../src/views/settings/controls";

afterEach(cleanup);

const COPY_TERMS = {
  en: { local: /track/i, github: /follow/i, reset: "demo" },
  "zh-TW": { local: /追蹤/u, github: /GitHub 追蹤/u, reset: "範例" },
  "zh-CN": { local: /追踪/u, github: /关注/u, reset: "示例" },
  ja: { local: /追跡/u, github: /フォロー/u, reset: "デモ" },
  ko: { local: /추적/u, github: /팔로우/u, reset: "데모" },
};

/** Claims that a failed sync left everything as it was. */
const NOTHING_CHANGED = {
  en: /nothing was|only the upload/i,
  "zh-TW": /沒有(?:變更|同步|上傳|套用)|沒有任何資料|只差上傳/u,
  "zh-CN": /没有(?:更改|同步|上传|应用)|没有任何数据|只差上传/u,
  ja: /何も|データも変更されていません|だけが残って/u,
  ko: /아무것도|업로드만 남/u,
};

describe.each([...SUPPORTED_LOCALES])("microcopy in %s", (locale) => {
  const tr = createTranslator(locale);

  it("does not say that a failed sync changed nothing: a merge may be saved here, or an upload have arrived", () => {
    const keys = [
      "missingScope", "notFound", "rateLimit", "networkError", "unauthorized",
      "invalidPayload", "secretDetected", "publicGist", "unknown",
    ] as const;
    for (const key of keys) {
      expect(tr(`settings.gist.error.${key}`), key).not.toMatch(NOTHING_CHANGED[locale]);
    }
    const { local, compareAgain, uploadUnknownHint } = GIST_SYNC_STRINGS[locale];
    // Each says how to go on, and does so by the name of the button.
    for (const text of [...Object.values(local), uploadUnknownHint]) {
      expect(text).not.toMatch(NOTHING_CHANGED[locale]);
      expect(text.toLowerCase()).toContain(compareAgain.toLowerCase());
    }
    expect(new Set(Object.values(local)).size).toBe(4);
  });

  it("names no key or side of the screen where a phone shows the text", () => {
    const { subtitle, steps } = ONBOARDING_MESSAGES[locale];
    const shown = [
      subtitle,
      ...Object.values(steps).flatMap(({ title, description }) => [title, description]),
      tr("settings.github.starSyncDesc"),
      tr("people.discover.demoBanner"),
    ];
    for (const text of shown) {
      expect(text).not.toMatch(/Cmd|Ctrl|⌘|(?<![A-Za-z])[FZ](?![A-Za-z])|右側|右侧/u);
    }
  });

  it("keeps selected labels and hints concise", () => {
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

  it("uses the actual navigation, menu and action names in hints", () => {
    const references = [
      ["explore.triageDone.body", "nav.library"],
      ["library.saved.emptyBody", "explore.keep"],
      ["library.saved.emptyBody", "nav.explore"],
      ["people.discover.emptyBody", "people.tab.following"],
      ["people.taste.empty", "people.taste.refresh"],
      ["explore.empty.onlyNewBody", "explore.onlyNew"],
      ["library.list.emptyBody", "library.collection.menu"],
      ["people.discover.demoBanner", "people.discover.refresh"],
      ["toast.recoveryBackupsFound", "settings.nav.data"],
    ] as const;
    for (const [hint, label] of references) {
      expect(tr(hint), hint).toContain(tr(label));
    }
    expect(ONBOARDING_MESSAGES[locale].steps.follow_curators.description).toContain(tr("nav.explore"));
    if (locale === "zh-TW" || locale === "zh-CN") {
      expect(tr("library.skipped.emptyBody")).toContain(tr("drawer.skip"));
    }
  });

  it("distinguishes local tracking from the GitHub Following source", () => {
    const terms = COPY_TERMS[locale];
    const localKeys = [
      "explore.empty.noEventsBody",
      "people.emptyFollowing",
      "toast.tastemakerAdded",
      "toast.discoveryNeedSeed",
      "coldstart.followingDesc",
      "coldstart.importPreviewSummary",
      "coldstart.demoNotice",
      "settings.github.importFollowingDesc",
    ] as const;
    for (const key of localKeys) {
      expect(tr(key), key).toMatch(terms.local);
      expect(tr(key), key).not.toMatch(terms.github);
    }
    expect(tr("coldstart.subtitle")).toMatch(terms.github);
    expect(tr("coldstart.followingDesc")).toBe(tr("settings.github.importFollowingDesc"));
    const preview = tr("coldstart.importPreviewSummary", { added: 3, skipped: 7 });
    expect(preview).toContain("3");
    expect(preview).toContain("7");
  });

  it("finds the real demo reset action by the localized demo term", () => {
    const noop = () => {};
    const { container } = render(
      <section data-section="data">
        <DataSection
          tr={tr}
          state={createDemoState()}
          recoveryBackups={[]}
          onExportRecoveryBackup={noop}
          onDiscardRecoveryBackup={noop}
          onImportJson={noop}
          onResetDemo={noop}
          onNotify={noop}
        />
      </section>,
    );
    const reset = screen.getByRole("button", { name: tr("settings.data.resetBtn") });
    const matches = searchSettings(container, COPY_TERMS[locale].reset, () => "");
    expect(matches.map((match) => match.element)).toContain(reset.closest("[data-setting]"));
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
    const matches = searchSettings(container, meta.endpointHint, () => "");
    expect(matches.map((match) => match.element)).toContain(row);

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
