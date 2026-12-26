// @vitest-environment happy-dom
/**
 * P30-06: weekly curation targets stay in step across tabs, stepper changes merge onto the
 * newest saved targets, a refused save is disclosed with a retry, and the Preferences Pack
 * refreshes its summary without dropping a pending import preview.
 */
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CURATION_HABIT_TARGETS,
  type CurationHabitGoalTargets,
} from "@asterism/core";
import {
  CURATION_HABIT_STUDIO_LOCALES,
  CurationHabitStudioModal,
} from "../components/CurationHabitStudioModal";
import { PreferencesPackHost } from "../views/settings/PreferencesPackHost";
import { DEFAULT_APPEARANCE_PREFERENCES } from "./appearancePreferences";
import {
  CURATION_HABIT_GOALS_STORAGE_KEY,
  readCurationHabitTargets,
  subscribeCurationHabitTargets,
  writeCurationHabitTargets,
} from "./curationHabitStorage";

const ID = "curation-habit-studio";
const REFERENCE = new Date("2026-12-16T12:00:00Z");
const TARGETS: CurationHabitGoalTargets = { newStars: 12, notesWritten: 8, queueReviews: 7 };

function renderModal(initialTargets?: Partial<CurationHabitGoalTargets> | null, locale = "en") {
  return render(
    createElement(CurationHabitStudioModal, {
      open: true,
      locale,
      activity: { stars: [], notes: [], queue: [] },
      referenceDate: REFERENCE,
      ...(initialTargets === undefined ? {} : { initialTargets }),
      onClose: vi.fn(),
    }),
  );
}

const targetOf = (metric: string) =>
  screen.getByTestId(`${ID}-metric-${metric}-target`).textContent;

function saveRaw(map: Record<string, unknown>): void {
  localStorage.setItem(CURATION_HABIT_GOALS_STORAGE_KEY, JSON.stringify(map));
}

function dispatchStorage(key: string | null): void {
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
}

function renderPackHost() {
  render(
    createElement(PreferencesPackHost, {
      locale: "en",
      appearance: DEFAULT_APPEARANCE_PREFERENCES,
      onApplied: vi.fn(),
      onClose: vi.fn(),
      onSetUiLanguage: vi.fn(),
      onAppearanceChange: vi.fn(),
      display: {
        theme: "system",
        density: "comfortable",
        onThemeChange: vi.fn(),
        onDensityChange: vi.fn(),
      },
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("curation habit storage subscription", () => {
  it("notifies same-page subscribers only after a successful save, with normalized targets", () => {
    const seen: CurationHabitGoalTargets[] = [];
    const unsubscribe = subscribeCurationHabitTargets((next) => seen.push(next));
    try {
      expect(
        writeCurationHabitTargets({
          ...TARGETS,
          token: "ghp_secret",
          note: "private",
        } as unknown as Partial<CurationHabitGoalTargets>),
      ).toBe(true);
      expect(seen).toEqual([TARGETS]);
      expect(readCurationHabitTargets()).toEqual(TARGETS);
      const stored = JSON.parse(
        localStorage.getItem(CURATION_HABIT_GOALS_STORAGE_KEY) as string,
      );
      expect(stored).toEqual({ version: 1, ...TARGETS });
      expect(Object.keys(stored).sort()).toEqual([
        "newStars",
        "notesWritten",
        "queueReviews",
        "version",
      ]);

      const before = seen.length;
      expect(
        writeCurationHabitTargets(
          { newStars: 4 },
          {
            setItem: () => {
              throw new DOMException("full", "QuotaExceededError");
            },
          },
        ),
      ).toBe(false);
      expect(seen.length).toBe(before);
    } finally {
      unsubscribe();
    }
  });

  it("re-reads normalized targets for matching storage events, ignores other keys and never writes back", () => {
    // Write raw payloads through the prototype so the setItem spy only sees writes from the app.
    const rawSet = (value: string) =>
      Object.getPrototypeOf(localStorage).setItem.call(
        localStorage,
        CURATION_HABIT_GOALS_STORAGE_KEY,
        value,
      );
    rawSet(JSON.stringify({ version: 1, ...TARGETS }));
    const seen: CurationHabitGoalTargets[] = [];
    const unsubscribe = subscribeCurationHabitTargets((next) => seen.push(next));
    try {
      const setItem = vi.spyOn(localStorage, "setItem");

      // Another key never touches the weekly targets.
      dispatchStorage("asterism:reading-queue");
      expect(seen).toEqual([]);

      // The event's newValue is ignored; the stored payload is re-read and normalized.
      act(() => {
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: CURATION_HABIT_GOALS_STORAGE_KEY,
            newValue: "not json",
          }),
        );
      });
      expect(seen).toEqual([TARGETS]);

      // Hostile payloads fall back to the defaults; out-of-range values are clamped.
      rawSet('{"__proto__":{"newStars":99},"newStars":4,"notesWritten":4,"queueReviews":4}');
      dispatchStorage(CURATION_HABIT_GOALS_STORAGE_KEY);
      expect(seen.at(-1)).toEqual(DEFAULT_CURATION_HABIT_TARGETS);
      rawSet('{"version":1,"newStars":0,"notesWritten":999,"queueReviews":-4}');
      dispatchStorage(CURATION_HABIT_GOALS_STORAGE_KEY);
      expect(seen.at(-1)).toEqual({ newStars: 1, notesWritten: 100, queueReviews: 1 });

      // A null key means the whole storage was cleared.
      localStorage.clear();
      dispatchStorage(null);
      expect(seen.at(-1)).toEqual(DEFAULT_CURATION_HABIT_TARGETS);

      expect(setItem).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("stops notifying after unsubscribe and keeps multiple subscribers independent", () => {
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = subscribeCurationHabitTargets(first);
    const stopSecond = subscribeCurationHabitTargets(second);
    try {
      stopFirst();
      stopFirst();
      writeCurationHabitTargets(TARGETS);
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledOnce();
      expect(second).toHaveBeenCalledWith(TARGETS);
    } finally {
      stopSecond();
    }
    writeCurationHabitTargets({ newStars: 3, notesWritten: 2, queueReviews: 1 });
    expect(second).toHaveBeenCalledOnce();
  });
});

describe("curation habit studio cross-tab and save feedback", () => {
  it("updates an open studio from another tab's storage event without writing back", () => {
    renderModal();
    expect(targetOf("newStars")).toBe("5");
    saveRaw({ version: 1, ...TARGETS });
    const setItem = vi.spyOn(localStorage, "setItem");
    dispatchStorage(CURATION_HABIT_GOALS_STORAGE_KEY);
    expect(targetOf("newStars")).toBe("12");
    expect(targetOf("notesWritten")).toBe("8");
    expect(targetOf("queueReviews")).toBe("7");

    localStorage.clear();
    dispatchStorage(null);
    expect(targetOf("newStars")).toBe("5");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("refreshes an open studio on same-page writes too", () => {
    renderModal();
    act(() => {
      writeCurationHabitTargets({ newStars: 9, notesWritten: 8, queueReviews: 7 });
    });
    expect(targetOf("newStars")).toBe("9");
    expect(targetOf("notesWritten")).toBe("8");
    expect(targetOf("queueReviews")).toBe("7");
  });

  it("bases a stepper change on the latest saved targets so another tab's import is not overwritten", () => {
    const onTargetsChange = vi.fn();
    render(
      createElement(CurationHabitStudioModal, {
        open: true,
        locale: "en",
        activity: { stars: [], notes: [], queue: [] },
        referenceDate: REFERENCE,
        onTargetsChange,
        onClose: vi.fn(),
      }),
    );
    // Another tab saved targets; the event has not reached this tab yet.
    saveRaw({ version: 1, ...TARGETS });
    fireEvent.click(screen.getByTestId(`${ID}-metric-newStars-increase`));
    const expected = { newStars: 13, notesWritten: 8, queueReviews: 7 };
    expect(targetOf("newStars")).toBe("13");
    expect(targetOf("notesWritten")).toBe("8");
    expect(targetOf("queueReviews")).toBe("7");
    expect(onTargetsChange).toHaveBeenLastCalledWith(expected);
    expect(readCurationHabitTargets()).toEqual(expected);
  });

  it("keeps initialTargets as the injected starting baseline instead of the saved value", () => {
    saveRaw({ version: 1, ...TARGETS });
    renderModal({ newStars: 2, notesWritten: 2, queueReviews: 2 });
    expect(targetOf("newStars")).toBe("2");
    expect(targetOf("notesWritten")).toBe("2");
    expect(targetOf("queueReviews")).toBe("2");
    fireEvent.click(screen.getByTestId(`${ID}-metric-newStars-increase`));
    expect(targetOf("newStars")).toBe("3");
    expect(readCurationHabitTargets()).toEqual({ newStars: 3, notesWritten: 2, queueReviews: 2 });
  });

  it("shows the unsaved notice on a refused write, keeps the effective value, and retries", () => {
    renderModal();
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    fireEvent.click(screen.getByTestId(`${ID}-metric-newStars-increase`));
    expect(targetOf("newStars")).toBe("6");
    expect(screen.getByTestId(`${ID}-save-warning`).textContent).toContain(
      "Active for now, not saved yet",
    );
    expect(screen.getByTestId(`${ID}-save-retry`).textContent).toBe("Retry saving");
    expect(localStorage.getItem(CURATION_HABIT_GOALS_STORAGE_KEY)).toBeNull();

    // A second change while still unsaved stays based on the effective targets.
    fireEvent.click(screen.getByTestId(`${ID}-metric-newStars-increase`));
    expect(targetOf("newStars")).toBe("7");
    expect(screen.getByTestId(`${ID}-save-warning`)).toBeTruthy();

    setItem.mockRestore();
    fireEvent.click(screen.getByTestId(`${ID}-save-retry`));
    expect(screen.queryByTestId(`${ID}-save-warning`)).toBeNull();
    expect(screen.getByTestId(`${ID}-metric-newStars-target`).textContent).toBe("7");
    expect(readCurationHabitTargets()).toEqual({
      newStars: 7,
      notesWritten: 3,
      queueReviews: 2,
    });
  });

  it("keeps the unsaved notice when the retry is also refused", () => {
    renderModal();
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    fireEvent.click(screen.getByTestId(`${ID}-metric-notesWritten-increase`));
    fireEvent.click(screen.getByTestId(`${ID}-save-retry`));
    expect(screen.getByTestId(`${ID}-save-warning`)).toBeTruthy();
    expect(targetOf("notesWritten")).toBe("4");
    setItem.mockRestore();
  });

  it("speaks the unsaved notice and retry in all five locales", () => {
    const expected: Record<(typeof CURATION_HABIT_STUDIO_LOCALES)[number], [string, string]> = {
      "zh-TW": ["本次有效，尚未儲存", "重試儲存"],
      "zh-CN": ["本次有效，尚未保存", "重试保存"],
      en: ["Active for now, not saved yet", "Retry saving"],
      ja: ["今回は有効ですが、まだ保存されていません", "保存を再試行"],
      ko: ["이번에는 적용되지만 아직 저장되지 않았습니다", "저장 다시 시도"],
    };
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    for (const locale of CURATION_HABIT_STUDIO_LOCALES) {
      cleanup();
      renderModal(undefined, locale);
      fireEvent.click(screen.getByTestId(`${ID}-metric-queueReviews-increase`));
      const warning = screen.getByTestId(`${ID}-save-warning`);
      const retry = screen.getByTestId(`${ID}-save-retry`);
      expect(warning.textContent).toContain(expected[locale][0]);
      expect(retry.textContent).toBe(expected[locale][1]);
      expect(retry.getAttribute("aria-label") ?? retry.textContent).toBeTruthy();
    }
    setItem.mockRestore();
  });
});

describe("Preferences Pack host refresh", () => {
  it("updates the export summary when weekly goals change in this tab or another tab", () => {
    renderPackHost();
    expect(screen.getByTestId("preferences-pack-json").textContent).toContain(
      '"goals.newStars": 5',
    );
    act(() => {
      writeCurationHabitTargets(TARGETS);
    });
    expect(screen.getByTestId("preferences-pack-json").textContent).toContain(
      '"goals.newStars": 12',
    );
    saveRaw({ version: 1, newStars: 15, notesWritten: 8, queueReviews: 7 });
    dispatchStorage(CURATION_HABIT_GOALS_STORAGE_KEY);
    expect(screen.getByTestId("preferences-pack-json").textContent).toContain(
      '"goals.newStars": 15',
    );
  });

  it("keeps a pending import preview and its text when weekly goals change elsewhere", () => {
    renderPackHost();
    fireEvent.click(screen.getAllByRole("tab")[1]);
    const pack = JSON.stringify({
      schema: "asterism.preferences.v1",
      preferences: { "goals.newStars": 12 },
    });
    const text = screen.getByTestId<HTMLTextAreaElement>("preferences-pack-text");
    fireEvent.change(text, { target: { value: pack } });
    fireEvent.click(screen.getByTestId("preferences-pack-read"));
    expect(screen.getByTestId("preferences-pack-preview")).toBeTruthy();
    expect(screen.getByTestId("preferences-pack-changed").textContent).toContain("5");

    act(() => {
      writeCurationHabitTargets({ newStars: 9, notesWritten: 3, queueReviews: 2 });
    });
    expect(screen.getByTestId("preferences-pack-preview")).toBeTruthy();
    expect(screen.queryByTestId("preferences-pack-text")).toBeNull();
    const changed = screen.getByTestId("preferences-pack-changed").textContent ?? "";
    expect(changed).toContain("12");
    expect(changed).toContain("9");
  });
});
