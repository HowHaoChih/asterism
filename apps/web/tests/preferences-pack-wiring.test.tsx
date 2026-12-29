// @vitest-environment happy-dom
/**
 * Preferences Pack: the access to the places that keep each preference, the dialog, and the way from
 * the Settings page through both, against a real localStorage.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatPreferencesPack,
  buildPreferencesPack,
  MAX_PREFERENCES_PACK_BYTES,
  PREFERENCE_KEYS,
  PREFERENCE_SPECS,
  preferenceLabel,
  SUPPORTED_LOCALES,
  type PreferenceSnapshot,
  type PreferenceValues,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { LIST_DENSITY_ORDER, readListDensity, writeListDensity } from "../src/components/ListDensityToggle";
import {
  PREFERENCES_PACK_STRINGS,
  PreferencesPackModal,
  type PreferencesPackModalProps,
} from "../src/components/PreferencesPackModal";
import { ensureLocaleLoaded } from "../src/i18n";
import {
  ACCENT_PALETTE_ORDER,
  DEFAULT_APPEARANCE_PREFERENCES,
  FONT_SCALE_ORDER,
  MOTION_ORDER,
  readAppearancePreferences,
  writeAppearancePreferences,
  type AppearancePreferences,
} from "../src/lib/appearancePreferences";
import { readCurationHabitTargets, writeCurationHabitTargets } from "../src/lib/curationHabitStorage";
import { preloadLazyViews } from "../src/lib/lazyView";
import {
  completeOnboardingStep,
  getOnboardingSnapshot,
  ONBOARDING_STORAGE_KEY,
  readOnboardingState,
} from "../src/lib/onboarding";
import {
  readThemePreference,
  THEME_STORAGE_KEY,
  writeThemePreference,
} from "../src/lib/themePreference";
import { readStoredUiLanguage, writeStoredUiLanguage } from "../src/store/uiLanguageStorage";
import { applyPreferences, readPreferences } from "../src/views/settings/preferencesPackAccess";
import { PREFERENCES_PACK_SECTION_COPY } from "../src/views/settings/PreferencesPackSection";
import { SettingsView } from "../src/views/SettingsView";

const DAY = "2026-12-25";
const TOKEN = `ghp_${"z".repeat(36)}`;

const OTHER: PreferenceValues = {
  "general.language": "ja",
  "appearance.theme": "dark",
  "appearance.accent": "rose",
  "appearance.readingSize": "comfortable",
  "appearance.motion": "reduce",
  "lists.density": "compact",
  "goals.newStars": 9,
  "goals.notesWritten": 8,
  "goals.queueReviews": 7,
  "checklist.collapsed": false,
  "checklist.dismissed": true,
};
const packText = (preferences: PreferenceSnapshot) =>
  formatPreferencesPack(buildPreferencesPack(preferences, DAY));

beforeAll(async () => {
  await Promise.all(SUPPORTED_LOCALES.map(ensureLocaleLoaded));
  await preloadLazyViews();
}, 60_000);
beforeEach(() => {
  // The checklist remembers a change that a blocked storage refused; a new entry makes it forget.
  localStorage.setItem(ONBOARDING_STORAGE_KEY, "{}");
  getOnboardingSnapshot();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const entries = () =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  );

describe("the theme helper", () => {
  it("keeps the two themes, and the system as no choice", () => {
    expect(readThemePreference()).toBe("system");
    writeThemePreference("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(readThemePreference()).toBe("light");
    writeThemePreference("url(x)" as never);
    expect(readThemePreference()).toBe("light");
    writeThemePreference("system");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    localStorage.setItem(THEME_STORAGE_KEY, "sepia");
    expect(readThemePreference()).toBe("system");
  });

  it("uses the key that the app shell and the first paint read", () => {
    const source = (file: string) => readFileSync(resolve(import.meta.dirname, file), "utf8");
    expect(source("../index.html")).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")`);
    // The shell has no second reader of its own.
    expect(source("../src/App.tsx")).toContain("readThemePreference()");
    expect(source("../src/App.tsx")).not.toContain(THEME_STORAGE_KEY);
  });

  it("does not throw when the storage does", () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    const broken = { getItem: refuse, setItem: refuse, removeItem: refuse };
    expect(readThemePreference(broken)).toBe("system");
    expect(() => writeThemePreference("dark", broken)).not.toThrow();
    expect(() => writeThemePreference("system", broken)).not.toThrow();
  });
});

describe("access to the preferences", () => {
  it("offers exactly the choices the app has", () => {
    const options = (key: keyof PreferenceValues) => {
      const spec = PREFERENCE_SPECS[key];
      return spec.kind === "choice" ? [...spec.options].sort() : null;
    };
    expect(options("appearance.accent")).toEqual([...ACCENT_PALETTE_ORDER].sort());
    expect(options("appearance.readingSize")).toEqual([...FONT_SCALE_ORDER].sort());
    expect(options("appearance.motion")).toEqual([...MOTION_ORDER].sort());
    expect(options("lists.density")).toEqual([...LIST_DENSITY_ORDER].sort());
    expect(options("general.language")).toEqual([...SUPPORTED_LOCALES].sort());
  });

  const stored = () => ({ theme: readThemePreference(), density: readListDensity() });

  it("reads a fresh browser as its defaults, without the unused checklist", () => {
    expect(readPreferences("en", DEFAULT_APPEARANCE_PREFERENCES, stored())).toEqual({
      "general.language": "en",
      "appearance.theme": "system",
      "appearance.accent": "ink",
      "appearance.readingSize": "default",
      "appearance.motion": "system",
      "lists.density": "comfortable",
      "goals.newStars": 5,
      "goals.notesWritten": 3,
      "goals.queueReviews": 2,
    });
    expect(localStorage.length).toBe(0);
  });

  const handlers = {
    onSetUiLanguage: (lang: SupportedLocale) => writeStoredUiLanguage(lang),
    onAppearanceChange: (next: AppearancePreferences) => writeAppearancePreferences(next),
    display: {
      theme: "system" as const,
      onThemeChange: writeThemePreference,
      density: "comfortable" as const,
      onDensityChange: writeListDensity,
    },
  };

  it("writes every preference through its own helper and reads it back", () => {
    completeOnboardingStep("connect_github");
    const result = applyPreferences(OTHER, DEFAULT_APPEARANCE_PREFERENCES, handlers);
    expect(result).toEqual({ saved: PREFERENCE_KEYS, failed: [] });
    expect(readStoredUiLanguage()).toBe("ja");
    expect(readThemePreference()).toBe("dark");
    expect(readAppearancePreferences()).toEqual({ accent: "rose", fontScale: "comfortable", motion: "reduce" });
    expect(readListDensity()).toBe("compact");
    expect(readCurationHabitTargets()).toEqual({ newStars: 9, notesWritten: 8, queueReviews: 7 });
    // The finished steps are progress of this device and stay.
    expect(getOnboardingSnapshot()).toMatchObject({
      collapsed: false,
      dismissed: true,
      completedSteps: { connect_github: true },
    });
    expect(readPreferences("ja", readAppearancePreferences(), stored())).toEqual(OTHER);
  });

  it("leaves everything alone that is not in the plan", () => {
    writeCurationHabitTargets({ newStars: 11, notesWritten: 12, queueReviews: 13 });
    localStorage.setItem("asterism_secret_github_token", TOKEN);
    const before = entries();
    const onSetUiLanguage = vi.fn();
    const onAppearanceChange = vi.fn();
    const onThemeChange = vi.fn();
    const onDensityChange = vi.fn();
    const result = applyPreferences(
      { "goals.notesWritten": 1, "asterism_secret_github_token": "x", "appearance.accent": "#fff" } as never,
      DEFAULT_APPEARANCE_PREFERENCES,
      {
        onSetUiLanguage,
        onAppearanceChange,
        display: { theme: "system", onThemeChange, density: "comfortable", onDensityChange },
      },
    );
    expect(result).toEqual({ saved: ["goals.notesWritten"], failed: [] });
    expect(readCurationHabitTargets()).toEqual({ newStars: 11, notesWritten: 1, queueReviews: 13 });
    expect(onSetUiLanguage).not.toHaveBeenCalled();
    expect(onAppearanceChange).not.toHaveBeenCalled();
    expect(onThemeChange).not.toHaveBeenCalled();
    expect(onDensityChange).not.toHaveBeenCalled();
    const after = entries();
    delete before["asterism:curation-habit-goals"];
    delete after["asterism:curation-habit-goals"];
    const choicesKey = "asterism:preference-choices";
    const beforeChoices = JSON.parse(before[choicesKey] ?? "{}");
    const afterChoices = JSON.parse(after[choicesKey] ?? "{}");
    expect(afterChoices["goals.notesWritten"]).not.toBe(beforeChoices["goals.notesWritten"]);
    expect(afterChoices).toEqual({ ...beforeChoices, "goals.notesWritten": expect.stringMatching(/^[a-f0-9]{32}$/) });
    delete before[choicesKey];
    delete after[choicesKey];
    expect(after).toEqual(before);
  });

  it("names what the browser did not keep", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    const result = applyPreferences(OTHER, DEFAULT_APPEARANCE_PREFERENCES, handlers);
    // An unfolded checklist is also what an empty storage says.
    expect(result).toEqual({
      saved: ["checklist.collapsed"],
      failed: PREFERENCE_KEYS.filter((key) => key !== "checklist.collapsed"),
    });
  });
});

/** What axe checks without a layout: names, unique ids, references and heading order. */
function audit(root: HTMLElement): string[] {
  const problems: string[] = [];
  const all = [...root.querySelectorAll<HTMLElement>("*")];
  const ids = all.map((el) => el.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) problems.push("duplicate id");
  for (const el of all) {
    for (const name of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      for (const id of el.getAttribute(name)?.split(" ") ?? []) {
        // The tab that is not selected has no panel in the page.
        if (name === "aria-controls" && el.getAttribute("aria-selected") === "false") continue;
        if (!document.getElementById(id)) problems.push(`${name} points at nothing: ${id}`);
      }
    }
    if (el.tagName === "BUTTON" && !(el.getAttribute("aria-label") ?? el.textContent)?.trim()) {
      problems.push("button without a name");
    }
    if (el.tagName === "TEXTAREA" && !root.querySelector(`label[for="${el.id}"]`)) problems.push("field without a label");
  }
  const levels = [...root.querySelectorAll("h1,h2,h3,h4")].map((el) => Number(el.tagName[1]));
  levels.forEach((level, i) => {
    if (i > 0 && level > levels[i - 1] + 1) problems.push("heading level skipped");
  });
  return problems;
}

describe("the dialog", () => {
  const CURRENT: PreferenceSnapshot = { ...OTHER, "general.language": "en", "appearance.accent": "ink" };

  function open(props: Partial<PreferencesPackModalProps> = {}) {
    const onApply = vi.fn(() => ({ saved: PREFERENCE_KEYS.slice(0, 2), failed: [] }));
    const onClose = vi.fn();
    render(
      <PreferencesPackModal
        open
        locale="en"
        current={CURRENT}
        day={DAY}
        onApply={onApply}
        onClose={onClose}
        {...props}
      />,
    );
    return { onApply, onClose };
  }
  const toImport = () => fireEvent.click(screen.getAllByRole("tab")[1]);
  const field = () => screen.getByTestId<HTMLTextAreaElement>("preferences-pack-text");
  const typeAndRead = (text: string) => {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.click(screen.getByTestId("preferences-pack-read"));
  };
  const problem = () => screen.getByTestId("preferences-pack-problem").textContent;
  const keysIn = (testId: string) =>
    [...screen.getByTestId(testId).querySelectorAll<HTMLElement>("[data-preference]")].map(
      (el) => el.dataset.preference,
    );

  it("renders nothing while it is closed", () => {
    open({ open: false });
    expect(screen.queryByTestId("preferences-pack-modal")).toBeNull();
  });

  it("shows, copies and downloads the same file", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    let blob: Blob | undefined;
    vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
      blob = value as Blob;
      return "blob:pack";
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    open();
    const shown = screen.getByTestId("preferences-pack-json").textContent;
    expect(shown).toBe(packText(CURRENT));
    expect(keysIn("preferences-pack-included")).toEqual(PREFERENCE_KEYS);

    fireEvent.click(screen.getByTestId("preferences-pack-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("preferences-pack-status").textContent).toBe(PREFERENCES_PACK_STRINGS.en.copied),
    );
    expect(writeText).toHaveBeenCalledWith(shown);

    fireEvent.click(screen.getByTestId("preferences-pack-download"));
    expect(await blob!.text()).toBe(shown);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(`asterism-preferences-${DAY}.json`);
    expect(screen.getByTestId("preferences-pack-status").textContent).toContain(`asterism-preferences-${DAY}.json`);
  });

  it("says so when the clipboard refuses", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async () => Promise.reject(new Error("no")) } });
    open();
    fireEvent.click(screen.getByTestId("preferences-pack-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("preferences-pack-status").textContent).toBe(
        PREFERENCES_PACK_STRINGS.en.copyFailed,
      ),
    );
  });

  it("compares before anything is applied, and applies the changes only", () => {
    const { onApply, onClose } = open();
    toImport();
    typeAndRead(packText(OTHER));
    expect(onApply).not.toHaveBeenCalled();
    expect(keysIn("preferences-pack-changed")).toEqual(["general.language", "appearance.accent"]);
    expect(screen.getByTestId("preferences-pack-changed").textContent).toContain("from Quiet ink to Editorial rose");
    expect(keysIn("preferences-pack-unchanged")).toHaveLength(PREFERENCE_KEYS.length - 2);
    expect(screen.queryByTestId("preferences-pack-invalid")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Preview");

    const apply = screen.getByTestId("preferences-pack-apply");
    expect(apply.textContent).toBe("Apply 2 changes");
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledExactlyOnceWith({ "general.language": "ja", "appearance.accent": "rose" });
    expect(document.activeElement?.textContent).toBe("2 preferences applied");
    fireEvent.click(screen.getByTestId("preferences-pack-finish"));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("cancels without writing, with the button and with Escape", () => {
    const { onApply, onClose } = open();
    toImport();
    typeAndRead(packText(OTHER));
    fireEvent.click(screen.getByTestId("preferences-pack-cancel"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("has nothing to apply for the pack of this device", () => {
    open();
    toImport();
    typeAndRead(packText(CURRENT));
    const apply = screen.getByTestId<HTMLButtonElement>("preferences-pack-apply");
    expect(apply.disabled).toBe(true);
    expect(apply.textContent).toBe(PREFERENCES_PACK_STRINGS.en.nothing);
  });

  it("lists a value it cannot use without repeating it", () => {
    open();
    toImport();
    typeAndRead(
      packText(OTHER).replace('"rose"', '"<img src=x>"').replace('"appearance.motion"', '"evil.motion"'),
    );
    expect(keysIn("preferences-pack-invalid")).toEqual(["appearance.accent"]);
    expect(screen.getByTestId("preferences-pack-summary").textContent).toContain("1 unknown entry skipped");
    expect(screen.getByTestId("preferences-pack-modal").innerHTML).not.toMatch(/img src|evil/);
    // Back to the field, which is empty again and has the focus.
    fireEvent.click(screen.getByTestId("preferences-pack-another"));
    expect(field().value).toBe("");
    expect(document.activeElement).toBe(field());
  });

  it("explains what is wrong with a text and clears that while typing", () => {
    open();
    toImport();
    for (const [text, part] of [
      ["", "nothing to read"],
      ["{", "not complete JSON"],
      ['{"config":{},"repos":{}}', "not a Preferences Pack"],
      ['{"schema":"asterism.preferences.v2"}', "newer version"],
      ['{"schema":"asterism.preferences.v1","preferences":{"x":1}}', "holds no preferences"],
      ["x".repeat(MAX_PREFERENCES_PACK_BYTES + 1), "over 32 KB"],
    ]) {
      typeAndRead(text);
      expect(problem()).toContain(part);
      expect(field().getAttribute("aria-invalid")).toBe("true");
      expect(document.getElementById(field().getAttribute("aria-describedby")!)?.textContent).toBe(problem());
    }
    fireEvent.change(field(), { target: { value: "{" } });
    expect(screen.queryByTestId("preferences-pack-problem")).toBeNull();
    expect(field().hasAttribute("aria-invalid")).toBe(false);
  });

  it("reads a pasted pack at once and keeps a huge paste out of the field", () => {
    open();
    toImport();
    const paste = (text: string) => fireEvent.paste(field(), { clipboardData: { getData: () => text } });
    paste("x".repeat(5_000_000));
    expect(field().value).toBe("");
    expect(problem()).toContain("over 32 KB");
    paste(packText(OTHER));
    expect(keysIn("preferences-pack-changed")).toHaveLength(2);
  });

  it("reads a file, and refuses a large one without reading it", async () => {
    open();
    toImport();
    const choose = (file: File) =>
      act(async () => {
        fireEvent.change(screen.getByTestId("preferences-pack-file"), { target: { files: [file] } });
      });
    const large = new File(["x".repeat(MAX_PREFERENCES_PACK_BYTES + 1)], "backup.json");
    const read = vi.spyOn(large, "text");
    await choose(large);
    expect(problem()).toContain("over 32 KB");
    expect(read).not.toHaveBeenCalled();

    const broken = new File(["{}"], "pack.json");
    vi.spyOn(broken, "text").mockRejectedValue(new Error("gone"));
    await choose(broken);
    expect(problem()).toBe(PREFERENCES_PACK_STRINGS.en.unreadable);

    await choose(new File([packText(OTHER)], "pack.json"));
    await waitFor(() => expect(keysIn("preferences-pack-changed")).toHaveLength(2));
  });

  it("does not let a slow file replace a later input", async () => {
    open();
    toImport();
    let finish!: (text: string) => void;
    const slow = new File(["{}"], "slow.json");
    vi.spyOn(slow, "text").mockReturnValue(new Promise((done) => (finish = done)));
    fireEvent.change(screen.getByTestId("preferences-pack-file"), { target: { files: [slow] } });
    typeAndRead(packText(OTHER));
    await act(async () => finish("{"));
    expect(keysIn("preferences-pack-changed")).toHaveLength(2);
  });

  it("names what was not kept", () => {
    open({ onApply: () => ({ saved: ["appearance.theme"], failed: ["goals.newStars"] }) });
    toImport();
    typeAndRead(packText(OTHER));
    fireEvent.click(screen.getByTestId("preferences-pack-apply"));
    expect(screen.getByTestId("preferences-pack-failed").textContent).toContain("Weekly goal: new stars");
  });

  it("does not claim success when nothing was kept", () => {
    open({ onApply: () => ({ saved: [], failed: ["appearance.accent"] }) });
    toImport();
    typeAndRead(packText(OTHER));
    fireEvent.click(screen.getByTestId("preferences-pack-apply"));
    expect(document.activeElement?.textContent).toBe(PREFERENCES_PACK_STRINGS.en.failedTitle);
  });

  it.each(SUPPORTED_LOCALES)("is complete and accessible at every step in %s", (locale) => {
    open({ locale, onApply: () => ({ saved: PREFERENCE_KEYS, failed: PREFERENCE_KEYS }) });
    const strings = PREFERENCES_PACK_STRINGS[locale];
    const dialog = screen.getByRole("dialog", { name: strings.title });
    const steps = [
      () => {},
      toImport,
      () => typeAndRead("{"),
      () => typeAndRead(packText({ ...OTHER, "goals.newStars": 100 }).replace('"dark"', '"sepia"')),
      () => fireEvent.click(screen.getByTestId("preferences-pack-apply")),
    ];
    for (const step of steps) {
      step();
      expect(audit(dialog)).toEqual([]);
      expect(dialog.textContent).not.toMatch(/undefined|\[object|\{\w+\}/);
    }
    expect(dialog.textContent).toContain(preferenceLabel("lists.density", locale));
  });

  it("speaks English for an unknown language", () => {
    open({ locale: "fr" });
    expect(screen.getByRole("dialog", { name: PREFERENCES_PACK_STRINGS.en.title })).toBeTruthy();
  });
});

describe("in Settings", () => {
  /** The handlers of the app, on their real storage. */
  function Page({ first }: { first: SupportedLocale }) {
    const [locale, setLocale] = useState(first);
    const [appearance, setAppearance] = useState(readAppearancePreferences);
    const [theme, setTheme] = useState(readThemePreference);
    const [density, setDensity] = useState(readListDensity);
    const [state] = useState(createDemoState);
    return (
      <SettingsView
        state={state}
        locale={locale}
        theme="light"
        appearance={appearance}
        onAppearanceChange={(next) => {
          setAppearance(next);
          writeAppearancePreferences(next);
        }}
        display={{
          theme,
          onThemeChange: (next) => {
            setTheme(next);
            writeThemePreference(next);
          },
          density,
          onDensityChange: (next) => {
            setDensity(next);
            writeListDensity(next);
          },
        }}
        githubToken={TOKEN}
        llmApiKey="sk-secret-key"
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
        onSetUiLanguage={(next) => {
          setLocale(next);
          writeStoredUiLanguage(next);
        }}
        onSetGithubToken={async () => {}}
        onSetLlmApiKey={async () => {}}
        onUpdateConfig={() => {}}
        onVerifyGitHub={async () => ({ login: null, remaining: null, limit: null })}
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
      />
    );
  }

  it("exports this device without any key, and nothing is written", () => {
    localStorage.setItem("asterism_secret_github_token", TOKEN);
    localStorage.setItem("asterism:reading-queue", JSON.stringify([{ fullName: "acme/private-plan" }]));
    const before = entries();
    render(<Page first="en" />);
    const button = screen.getByTestId("preferences-pack-open");
    act(() => button.focus());
    fireEvent.click(button);
    const pack = screen.getByTestId("preferences-pack-json").textContent!;
    expect(Object.keys(JSON.parse(pack))).toEqual(["schema", "exportedOn", "preferences"]);
    expect(screen.getByTestId("preferences-pack-modal").textContent).not.toMatch(/ghp_|sk-secret|acme/);
    fireEvent.click(screen.getByTestId("preferences-pack-close"));
    expect(screen.queryByTestId("preferences-pack-modal")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(entries()).toEqual(before);
  });

  it("applies a pack of another device and goes on in its language", () => {
    render(<Page first="en" />);
    fireEvent.click(screen.getByTestId("preferences-pack-open"));
    fireEvent.click(screen.getByRole("tab", { name: "Import" }));
    fireEvent.change(screen.getByTestId("preferences-pack-text"), { target: { value: packText(OTHER) } });
    fireEvent.click(screen.getByTestId("preferences-pack-read"));
    expect(localStorage.length).toBe(0);
    fireEvent.click(screen.getByTestId("preferences-pack-apply"));

    expect(readStoredUiLanguage()).toBe("ja");
    expect(readAppearancePreferences().accent).toBe("rose");
    expect(readOnboardingState().dismissed).toBe(true);
    const strings = PREFERENCES_PACK_STRINGS.ja;
    const dialog = screen.getByRole("dialog", { name: strings.title });
    expect(within(dialog).getByText(strings.doneTitle(PREFERENCE_KEYS.length))).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/再読み込み/);
    fireEvent.click(screen.getByTestId("preferences-pack-finish"));
    const copy = PREFERENCES_PACK_SECTION_COPY.ja;
    expect(screen.getByTestId("preferences-pack-applied").textContent).toBe(
      copy.applied(PREFERENCE_KEYS.length),
    );
  });

  it("is one more group of the data section", () => {
    render(<Page first="en" />);
    const row = screen.getByTestId("preferences-pack");
    expect(row.closest("[data-section]")?.getAttribute("data-section")).toBe("data");
    expect(row.closest(".settings-group")?.querySelector("h3")?.textContent).toBe("Preferences Pack");
  });
});

describe("the sources", () => {
  const read = (file: string) => readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
  const MODAL = "components/PreferencesPackModal.tsx";
  const FILES = [
    MODAL,
    "views/settings/PreferencesPackHost.tsx",
    "views/settings/PreferencesPackSection.tsx",
    "views/settings/preferencesPackAccess.ts",
  ];

  it("have no raw HTML, no fixed colour and no storage access of their own", () => {
    for (const file of FILES) {
      expect(read(file), file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|localStorage|asterism[:_]/);
      expect(read(file), file).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
    }
  });

  it("load the dialog on demand", () => {
    expect(read("views/SettingsView.tsx")).not.toMatch(/PreferencesPack(Modal|Host)/);
    expect(read("views/settings/PreferencesPackSection.tsx")).toContain('import("./PreferencesPackHost")');
    expect(read("views/settings/PreferencesPackSection.tsx")).not.toMatch(/from .*PreferencesPack(Modal|Host)"/);
  });
});
