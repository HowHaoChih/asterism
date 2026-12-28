// @vitest-environment happy-dom
/** Settings: search, section levels and the parts every row shares. */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { ensureLocaleLoaded, t } from "../src/i18n";
import { DEFAULT_APPEARANCE_PREFERENCES } from "../src/lib/appearancePreferences";
import { preloadLazyViews } from "../src/lib/lazyView";
import { searchSettings } from "../src/lib/settingsSearch";
import { resetDraftCache } from "../src/views/settings/drafts";
import { SETTINGS_FINDER_COPY } from "../src/views/settings/SettingsFinder";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
  await preloadLazyViews();
}, 60_000);
beforeEach(resetDraftCache);
afterEach(cleanup);

/** A connected account and AI, so both forms are folded. */
function show(props: Partial<SettingsViewProps> = {}) {
  const demo = createDemoState();
  return render(
    <SettingsView
      state={{ ...demo, config: { ...demo.config, mode: "live", me: "octocat" } }}
      locale="en"
      theme="light"
      appearance={DEFAULT_APPEARANCE_PREFERENCES}
      onAppearanceChange={() => {}}
      githubToken="github_pat_x"
      llmApiKey="sk-x"
      llmEnabled
      llmUsingLocalEnv={false}
      localBridge={{
        checked: true,
        available: false,
        detectedEnvVars: [],
        ollamaModels: [],
        hasGithubToken: false,
        followConfig: null,
      }}
      onSetUiLanguage={() => {}}
      onSetGithubToken={async () => {}}
      onSetLlmApiKey={async () => {}}
      onUpdateConfig={() => {}}
      onVerifyGitHub={async () => ({ login: "octocat", remaining: 1, limit: 1 })}
      onTestLlm={async () => ({ ok: true, message: "ok" })}
      onSync={() => {}}
      recoveryBackups={[]}
      onExportRecoveryBackup={() => {}}
      onDiscardRecoveryBackup={() => {}}
      onImportJson={() => {}}
      onApplyLocalFollowConfig={() => {}}
      onApplyLocalLlmProfile={() => {}}
      onRefreshLocalBridge={async () => {}}
      onResetDemo={() => {}}
      onNotify={() => {}}
      onPushGistSync={vi.fn()}
      onPullGistSync={vi.fn()}
      {...props}
    />,
  );
}

const finder = () => screen.getByTestId<HTMLInputElement>("settings-finder-input");
const options = () => screen.queryAllByTestId("settings-finder-option");
const type = (value: string) => {
  act(() => finder().focus());
  fireEvent.change(finder(), { target: { value } });
};
const press = (key: string) => fireEvent.keyDown(finder(), { key });
const frame = () => act(() => new Promise((done) => setTimeout(done, 40)));
const sections = () => document.querySelector<HTMLElement>(".settings-sections")!;

describe("the GitHub stars sync entry", () => {
  it.each([false, true])("sits outside the phone PAT fold and reflects busy=%s", (syncingGithubStars) => {
    const realMatchMedia = window.matchMedia.bind(window);
    const media = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
      const result = realMatchMedia(query);
      if (query === "(max-width: 767px)") Object.defineProperty(result, "matches", { value: true });
      return result;
    });
    try {
      const onSync = vi.fn();
      show({
        githubToken: "",
        githubDeviceLogin: {
          native: false,
          nativeFetch: vi.fn<typeof fetch>(),
          connect: vi.fn(async () => "octocat"),
          disconnect: vi.fn(async () => {}),
        },
        onSync,
        syncingGithubStars,
      });
      fireEvent.click(screen.getByTestId("settings-mobile-github"));
      const button = screen.getByTestId<HTMLButtonElement>("github-stars-sync-now");
      expect(button.closest("#settings-github-form")).toBeNull();
      expect(document.getElementById("settings-github-form")?.hasAttribute("hidden")).toBe(true);
      expect(button.disabled).toBe(syncingGithubStars);
      expect(button.getAttribute("aria-busy")).toBe(String(syncingGithubStars));
      fireEvent.click(button);
      expect(onSync).toHaveBeenCalledTimes(syncingGithubStars ? 0 : 1);
    } finally {
      media.mockRestore();
    }
  });
});

describe("finding a setting", () => {
  it("offers nothing before there is a word, and says so when nothing matches", () => {
    show();
    act(() => finder().focus());
    expect(options()).toHaveLength(0);
    expect(finder().getAttribute("aria-expanded")).toBe("false");
    type("   ");
    expect(screen.queryByTestId("settings-finder-none")).toBeNull();
    type("no such setting");
    expect(screen.getByTestId("settings-finder-none").textContent).toBe(SETTINGS_FINDER_COPY.en.none);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(finder().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the fold over a field, marks its row and lets go of it again", async () => {
    show();
    const form = document.getElementById("settings-github-form")!;
    expect(form.hasAttribute("hidden")).toBe(true);
    type("personal access");
    expect(options()[0].textContent).toContain(t("en", "settings.github.patLabel"));
    expect(options()[0].textContent).toContain(t("en", "settings.nav.github"));
    press("Enter");
    await frame();
    expect(form.hasAttribute("hidden")).toBe(false);
    const row = document.activeElement as HTMLElement;
    expect(row.querySelector("#settings-github-pat")).toBeTruthy();
    expect(options()).toHaveLength(0);
    act(() => document.getElementById("settings-github-pat")!.focus());
    // Otherwise a click on the text of the row would mark it from now on.
    expect(row.hasAttribute("tabindex")).toBe(false);
  });

  it("opens the advanced panel inside a folded section", async () => {
    show();
    type("max tokens");
    fireEvent.click(options()[0]);
    await frame();
    expect(screen.getByTestId<HTMLDetailsElement>("llm-advanced").open).toBe(true);
    expect(document.getElementById("settings-llm-form")!.hasAttribute("hidden")).toBe(false);
    expect(document.activeElement?.querySelector("#settings-llm-max-tokens")).toBeTruthy();
  });

  it("does nothing for a result that left the page in the meantime", async () => {
    const view = show({ canRestorePreImport: true, onRestorePreImport: () => {} });
    type(t("en", "settings.data.restorePreImport"));
    const [option] = options();
    view.getByTestId("restore-pre-import").remove();
    fireEvent.click(option);
    await frame();
    expect(document.activeElement).toBe(finder());
  });

  it("moves through the results with the arrow keys and names the current one", () => {
    show();
    type("sync");
    const count = options().length;
    expect(count).toBeGreaterThan(2);
    const current = () => options().findIndex((el) => el.getAttribute("aria-selected") === "true");
    expect(current()).toBe(0);
    press("ArrowDown");
    expect(current()).toBe(1);
    expect(finder().getAttribute("aria-activedescendant")).toBe(options()[1].id);
    press("ArrowUp");
    press("ArrowUp");
    expect(current()).toBe(count - 1);
    expect(within(screen.getByTestId("settings-finder")).getByRole("status").textContent).toBe(
      SETTINGS_FINDER_COPY.en.count(count),
    );
  });

  it("clears with Escape first and leaves with the second one", () => {
    show();
    type("token");
    press("Escape");
    expect(finder().value).toBe("");
    expect(document.activeElement).toBe(finder());
    press("Escape");
    expect(document.activeElement).not.toBe(finder());
    type("token");
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_FINDER_COPY.en.clear }));
    expect(finder().value).toBe("");
    expect(document.activeElement).toBe(finder());
  });

  it("leaves the keys of an input method alone", () => {
    show();
    type("token");
    fireEvent.keyDown(finder(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(finder(), { key: "Escape", isComposing: true });
    expect(finder().value).toBe("token");
    expect(options().length).toBeGreaterThan(0);
  });

  it("answers to / except while typing, in a dialog or with a modifier", () => {
    show();
    const login = document.getElementById("settings-gems-min-stars")!;
    fireEvent.keyDown(login, { key: "/" });
    fireEvent.keyDown(document.body, { key: "/", ctrlKey: true });
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("aria-modal", "true");
    fireEvent.keyDown(document.body, { key: "/" });
    dialog.remove();
    expect(document.activeElement).not.toBe(finder());
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(finder());
  });

  it.each(LOCALES)("finds a setting by its name, its hint and its section (%s)", (locale) => {
    show({ locale });
    const found = (query: string) =>
      searchSettings(sections(), query, (id) => (id === "ai" ? t(locale, "settings.nav.ai") : ""));
    const name = t(locale, "settings.gems.minStarsLabel");
    expect(found(name)[0]).toMatchObject({ label: name, section: "rules" });
    expect(found(t(locale, "settings.github.starSyncDesc"))[0].label).toBe(
      t(locale, "settings.github.starSyncLabel"),
    );
    expect(found(t(locale, "settings.nav.ai")).some(({ section }) => section === "ai")).toBe(true);
    expect(finder().getAttribute("aria-label")).toBe(SETTINGS_FINDER_COPY[locale].label);
  });

  it("puts names before hints, ignores width and case, and lists nothing twice", () => {
    show();
    const labels = searchSettings(sections(), "ＡＰＩ", () => "").map(({ label }) => label);
    expect(labels[0].toLowerCase()).toContain("api");
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.length).toBeLessThanOrEqual(8);
  });

  it("reaches every control of the page", () => {
    show();
    const lost = [...sections().querySelectorAll<HTMLElement>("button, input, select, textarea")]
      .filter((el) => !el.closest("[data-setting]") && !el.hidden && el.className !== "hidden")
      .map((el) => el.dataset.testid ?? el.id ?? el.textContent);
    expect(lost).toEqual([]);
    const unnamed = [...sections().querySelectorAll("[data-setting]")].filter(
      (el) => !el.querySelector("[data-setting-label]")?.textContent?.trim(),
    );
    expect(unnamed).toHaveLength(0);
  });
});

describe("section levels", () => {
  it.each(LOCALES)("opens each section of the index with one title (%s)", (locale) => {
    show({ locale });
    const anchors = [...sections().children];
    expect(anchors).toHaveLength(7);
    for (const anchor of anchors) {
      const [first, ...rest] = [...anchor.querySelectorAll("h1, h2, h3, h4")];
      expect(first.tagName, anchor.id).toBe("H2");
      expect(rest.filter((el) => el.tagName === "H2"), anchor.id).toHaveLength(0);
    }
  });
});

describe("sources", () => {
  const dir = resolve(__dirname, "../src/views/settings");
  const read = (name: string) => readFileSync(resolve(dir, name), "utf8");
  const files = readdirSync(dir).filter((name) => /\.(tsx|css)$/.test(name) && !name.includes(".test."));

  it("takes every colour from the design tokens and never injects HTML", () => {
    for (const name of files) {
      const source = read(name);
      expect(source, name).not.toMatch(/#[0-9a-f]{3,8}\b(?=[;"'\s,)])|rgba?\(|hsla?\(|oklch\(/i);
      expect(source, name).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
    }
  });

  it("has complete copy for the search in every locale", () => {
    const keys = Object.keys(SETTINGS_FINDER_COPY.en).sort();
    for (const locale of LOCALES) {
      const copy = SETTINGS_FINDER_COPY[locale];
      expect(Object.keys(copy).sort()).toEqual(keys);
      for (const text of [copy.label, copy.results, copy.clear, copy.none, copy.count(3)]) {
        expect(text.trim()).not.toBe("");
      }
      expect(copy.count(3)).toContain("3");
    }
  });
});
