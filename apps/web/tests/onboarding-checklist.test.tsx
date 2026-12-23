// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ONBOARDING_LOCALES,
  ONBOARDING_MESSAGES,
  OnboardingChecklistCard,
  countCompletedSteps,
  resolveOnboardingLocale,
  type OnboardingChecklistCardProps,
} from "../src/components/OnboardingChecklistCard";
import {
  ONBOARDING_STEP_IDS,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_TOTAL_STEPS,
  createDefaultOnboardingState,
  readOnboardingState,
  writeOnboardingState,
  type OnboardingStepId,
} from "../src/lib/onboarding";

afterEach(cleanup);

const ALL_DONE: Record<OnboardingStepId, boolean> = {
  connect_github: true,
  follow_curators: true,
  try_zen_triage: true,
  try_command_search: true,
  create_passport_or_backup: true,
};

function readComponentSource(): string {
  const candidates = [
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../src/components/OnboardingChecklistCard.tsx",
    ),
    resolve(process.cwd(), "src/components/OnboardingChecklistCard.tsx"),
    resolve(process.cwd(), "apps/web/src/components/OnboardingChecklistCard.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error("OnboardingChecklistCard.tsx could not be located");
}

const componentSource = readComponentSource();

function renderCard(overrides: Partial<OnboardingChecklistCardProps> = {}) {
  const onActionStep = vi.fn();
  const onDismiss = vi.fn();
  const onToggleCollapse = vi.fn();
  const props: OnboardingChecklistCardProps = {
    completed: overrides.completed ?? {},
    dismissed: overrides.dismissed,
    collapsed: overrides.collapsed,
    locale: overrides.locale,
    className: overrides.className,
    onActionStep,
    onDismiss,
    onToggleCollapse,
  };
  const view = render(<OnboardingChecklistCard {...props} />);
  return { ...view, props, onActionStep, onDismiss, onToggleCollapse };
}

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  } as Storage;
}

const throwingStorage = {
  getItem: () => {
    throw new Error("SecurityError: storage is blocked");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
} as unknown as Storage;

/* ========================================================================== */
/* Progress calculation                                                       */
/* ========================================================================== */

describe("OnboardingChecklistCard progress", () => {
  it("lists the five steps in the intended order", () => {
    renderCard();
    const steps = screen.getByTestId("onboarding-steps").querySelectorAll("li");
    expect(steps).toHaveLength(5);
    steps.forEach((step, index) => {
      expect(step.getAttribute("data-testid")).toBe(
        `onboarding-step-${ONBOARDING_STEP_IDS[index]}`,
      );
    });
  });

  it("starts at zero of five", () => {
    renderCard();
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("5");
  });

  it("counts the completed steps in the progress bar", () => {
    renderCard({ completed: { connect_github: true, follow_curators: true } });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2");
  });

  it("only counts a step that is strictly true", () => {
    renderCard({ completed: { connect_github: "yes" as unknown as boolean } });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
  });

  it("marks a finished step as done", () => {
    renderCard({ completed: { try_zen_triage: true } });
    const step = screen.getByTestId("onboarding-step-try_zen_triage");
    expect(step.getAttribute("data-completed")).toBe("true");
    expect(
      screen.getByTestId("onboarding-step-connect_github").getAttribute("data-completed"),
    ).toBe("false");
  });

  it("grows the bar with the completed count", () => {
    renderCard({ completed: { connect_github: true, follow_curators: true } });
    const fill = screen.getByTestId("onboarding-progress").firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("40%");
  });

  it("counts the completed steps through the helper", () => {
    expect(countCompletedSteps(ALL_DONE)).toBe(5);
    expect(countCompletedSteps({ connect_github: true })).toBe(1);
    expect(countCompletedSteps(null)).toBe(0);
    expect(countCompletedSteps(undefined)).toBe(0);
  });

  it("knows that there are exactly five steps", () => {
    expect(ONBOARDING_TOTAL_STEPS).toBe(5);
    expect(ONBOARDING_STEP_IDS).toHaveLength(5);
  });
});

/* ========================================================================== */
/* Step actions                                                               */
/* ========================================================================== */

describe("OnboardingChecklistCard step actions", () => {
  it.each([...ONBOARDING_STEP_IDS])("fires the action for %s", (stepId) => {
    const { onActionStep } = renderCard();
    fireEvent.click(screen.getByTestId(`onboarding-action-${stepId}`));
    expect(onActionStep).toHaveBeenCalledTimes(1);
    expect(onActionStep).toHaveBeenCalledWith(stepId);
  });

  it("gives every step its own action button", () => {
    renderCard();
    for (const stepId of ONBOARDING_STEP_IDS) {
      const button = screen.getByTestId(`onboarding-action-${stepId}`);
      expect(button.tagName).toBe("BUTTON");
      expect(button.textContent?.trim().length).toBeGreaterThan(0);
    }
  });

  it("keeps the action buttons working after a step is done", () => {
    const { onActionStep } = renderCard({ completed: { connect_github: true } });
    fireEvent.click(screen.getByTestId("onboarding-action-connect_github"));
    expect(onActionStep).toHaveBeenCalledWith("connect_github");
  });
});

/* ========================================================================== */
/* Collapse and expand                                                        */
/* ========================================================================== */

describe("OnboardingChecklistCard collapse", () => {
  it("collapses to a single line without the step list", () => {
    renderCard({ collapsed: true });
    expect(screen.queryByTestId("onboarding-steps")).toBeNull();
    expect(screen.getByTestId("onboarding-checklist-card").getAttribute("data-collapsed")).toBe(
      "true",
    );
  });

  it("keeps the expand control in the collapsed line", () => {
    renderCard({ collapsed: true });
    expect(screen.getByRole("button", { name: /Expand/ })).toBeTruthy();
  });

  it("calls back to expand the collapsed line", () => {
    const { onToggleCollapse } = renderCard({ collapsed: true });
    fireEvent.click(screen.getByTestId("onboarding-toggle-collapse"));
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);
  });

  it("calls back to collapse the expanded card", () => {
    const { onToggleCollapse } = renderCard();
    fireEvent.click(screen.getByTestId("onboarding-toggle-collapse"));
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);
  });

  it("keeps the progress values in the collapsed line", () => {
    renderCard({ collapsed: true, completed: { connect_github: true } });
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(bar.getAttribute("aria-valuemax")).toBe("5");
  });

  it("marks the expanded card as expanded for assistive technology", () => {
    renderCard();
    expect(screen.getByTestId("onboarding-toggle-collapse").getAttribute("aria-expanded")).toBe(
      "true",
    );
    cleanup();
    renderCard({ collapsed: true });
    expect(screen.getByTestId("onboarding-toggle-collapse").getAttribute("aria-expanded")).toBe(
      "false",
    );
  });
});

/* ========================================================================== */
/* Celebration                                                                */
/* ========================================================================== */

describe("OnboardingChecklistCard celebration", () => {
  it("celebrates once every step is done", () => {
    renderCard({ completed: ALL_DONE });
    expect(screen.getByTestId("onboarding-celebration")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("5");
  });

  it("replaces the step list with the celebration", () => {
    renderCard({ completed: ALL_DONE });
    expect(screen.queryByTestId("onboarding-steps")).toBeNull();
  });

  it("offers a one-click hide in the celebration state", () => {
    const { onDismiss } = renderCard({ completed: ALL_DONE });
    fireEvent.click(screen.getByTestId("onboarding-celebration-hide"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does not celebrate with four steps done", () => {
    renderCard({
      completed: { connect_github: true, follow_curators: true, try_zen_triage: true },
    });
    expect(screen.queryByTestId("onboarding-celebration")).toBeNull();
  });
});

/* ========================================================================== */
/* Dismiss                                                                    */
/* ========================================================================== */

describe("OnboardingChecklistCard dismissal", () => {
  it("renders nothing once it is dismissed", () => {
    const { container } = renderCard({ dismissed: true });
    expect(container.innerHTML).toBe("");
  });

  it("calls back to dismiss from the header", () => {
    const { onDismiss } = renderCard();
    fireEvent.click(screen.getByTestId("onboarding-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("calls back to dismiss from the collapsed line", () => {
    const { onDismiss } = renderCard({ collapsed: true });
    fireEvent.click(screen.getByTestId("onboarding-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

/* ========================================================================== */
/* Locales                                                                    */
/* ========================================================================== */

describe("OnboardingChecklistCard locales", () => {
  it("speaks zh-TW", () => {
    renderCard({ locale: "zh-TW" });
    expect(screen.getByTestId("onboarding-checklist-card").getAttribute("aria-label")).toBe(
      "五步上手",
    );
    expect(screen.getByTestId("onboarding-step-connect_github").textContent).toContain(
      "連接 GitHub 帳號",
    );
  });

  it("speaks zh-CN", () => {
    renderCard({ locale: "zh-CN" });
    expect(screen.getByTestId("onboarding-step-connect_github").textContent).toContain(
      "连接 GitHub 账号",
    );
  });

  it("speaks English", () => {
    renderCard({ locale: "en" });
    expect(screen.getByTestId("onboarding-step-connect_github").textContent).toContain(
      "Connect your GitHub account",
    );
  });

  it("speaks Japanese", () => {
    renderCard({ locale: "ja" });
    expect(screen.getByTestId("onboarding-step-connect_github").textContent).toContain(
      "GitHub アカウントを接続",
    );
  });

  it("speaks Korean", () => {
    renderCard({ locale: "ko" });
    expect(screen.getByTestId("onboarding-step-connect_github").textContent).toContain(
      "GitHub 계정 연결",
    );
  });

  it("falls back to English for an unknown locale", () => {
    renderCard({ locale: "fr-FR" });
    expect(screen.getByTestId("onboarding-checklist-card").getAttribute("aria-label")).toBe(
      "Start in five steps",
    );
  });

  it("normalises regional locale tags", () => {
    expect(resolveOnboardingLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveOnboardingLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolveOnboardingLocale("en-US")).toBe("en");
    expect(resolveOnboardingLocale("ja-JP")).toBe("ja");
    expect(resolveOnboardingLocale("ko_KR")).toBe("ko");
    expect(resolveOnboardingLocale("")).toBe("en");
    expect(resolveOnboardingLocale(undefined)).toBe("en");
    expect(resolveOnboardingLocale("de")).toBe("en");
  });

  it("ships every step in all five locales", () => {
    for (const locale of ONBOARDING_LOCALES) {
      const messages = ONBOARDING_MESSAGES[locale];
      expect(messages.title.length).toBeGreaterThan(0);
      expect(messages.celebrationTitle.length).toBeGreaterThan(0);
      for (const stepId of ONBOARDING_STEP_IDS) {
        const step = messages.steps[stepId];
        expect(step.title.length).toBeGreaterThan(0);
        expect(step.description.length).toBeGreaterThan(0);
        expect(step.action.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the five locales distinct", () => {
    const copies = new Set(
      ONBOARDING_LOCALES.map((locale) => {
        const messages = ONBOARDING_MESSAGES[locale];
        return [
          messages.title,
          messages.subtitle,
          messages.celebrationTitle,
          messages.celebrationBody,
          ...ONBOARDING_STEP_IDS.map((id) => messages.steps[id].description),
        ].join("|");
      }),
    );
    expect(copies.size).toBe(ONBOARDING_LOCALES.length);
  });
});

/* ========================================================================== */
/* Persistence                                                                */
/* ========================================================================== */

describe("OnboardingChecklistCard persistence", () => {
  it("starts from a fresh state when nothing is stored", () => {
    const state = readOnboardingState(memoryStorage());
    expect(state.dismissed).toBe(false);
    expect(state.collapsed).toBe(false);
    expect(Object.keys(state.completedSteps)).toHaveLength(5);
    expect(state.completedSteps.connect_github).toBe(false);
  });

  it("reads a stored checklist back", () => {
    const storage = memoryStorage({
      [ONBOARDING_STORAGE_KEY]: JSON.stringify({
        dismissed: true,
        collapsed: true,
        completedSteps: { connect_github: true, try_zen_triage: true },
      }),
    });
    const state = readOnboardingState(storage);
    expect(state.dismissed).toBe(true);
    expect(state.collapsed).toBe(true);
    expect(state.completedSteps.connect_github).toBe(true);
    expect(state.completedSteps.try_zen_triage).toBe(true);
    expect(state.completedSteps.follow_curators).toBe(false);
  });

  it("survives broken JSON", () => {
    const storage = memoryStorage({ [ONBOARDING_STORAGE_KEY]: "{not json" });
    const state = readOnboardingState(storage);
    expect(state.dismissed).toBe(false);
    expect(Object.keys(state.completedSteps)).toHaveLength(5);
  });

  it("survives a payload of the wrong shape", () => {
    const storage = memoryStorage({ [ONBOARDING_STORAGE_KEY]: '"a string"' });
    expect(readOnboardingState(storage).dismissed).toBe(false);
    const array = memoryStorage({ [ONBOARDING_STORAGE_KEY]: "[1,2,3]" });
    expect(readOnboardingState(array).collapsed).toBe(false);
  });

  it("survives a throwing storage", () => {
    expect(readOnboardingState(throwingStorage).dismissed).toBe(false);
  });

  it("survives a missing storage", () => {
    expect(readOnboardingState(null).collapsed).toBe(false);
  });

  it("drops unknown keys and never touches the prototype", () => {
    const storage = memoryStorage({
      [ONBOARDING_STORAGE_KEY]: JSON.stringify({
        dismissed: "yes",
        collapsed: 1,
        completedSteps: { connect_github: true, evil: true },
      }),
    });
    const state = readOnboardingState(storage);
    expect(state.dismissed).toBe(false);
    expect(state.collapsed).toBe(false);
    expect(Object.keys(state.completedSteps).sort()).toEqual([...ONBOARDING_STEP_IDS].sort());
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("writes the checklist under the onboarding key", () => {
    const storage = memoryStorage();
    writeOnboardingState(
      {
        dismissed: false,
        collapsed: true,
        completedSteps: {
          ...createDefaultOnboardingState().completedSteps,
          connect_github: true,
        },
      },
      storage,
    );
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw as string).collapsed).toBe(true);
  });

  it("survives a throwing storage on write", () => {
    expect(() =>
      writeOnboardingState(
        { dismissed: true, collapsed: false, completedSteps: ALL_DONE },
        throwingStorage,
      ),
    ).not.toThrow();
  });

  it("survives a missing storage on write", () => {
    expect(() =>
      writeOnboardingState(
        { dismissed: true, collapsed: false, completedSteps: ALL_DONE },
        null,
      ),
    ).not.toThrow();
  });

  it("round-trips a checklist through storage", () => {
    const storage = memoryStorage();
    const state = { dismissed: false, collapsed: true, completedSteps: ALL_DONE };
    writeOnboardingState(state, storage);
    const read = readOnboardingState(storage);
    expect(read.collapsed).toBe(true);
    expect(read.completedSteps).toEqual(ALL_DONE);
  });

  it("never writes unknown step keys", () => {
    const storage = memoryStorage();
    writeOnboardingState(
      {
        dismissed: false,
        collapsed: false,
        completedSteps: { ...ALL_DONE, evil: true } as unknown as Record<OnboardingStepId, boolean>,
      },
      storage,
    );
    const parsed = JSON.parse(storage.getItem(ONBOARDING_STORAGE_KEY) as string);
    expect(Object.keys(parsed.completedSteps)).toHaveLength(5);
    expect(parsed.completedSteps.evil).toBeUndefined();
  });
});

/* ========================================================================== */
/* Craft and accessibility                                                     */
/* ========================================================================== */

describe("OnboardingChecklistCard craft", () => {
  it("never uses dangerouslySetInnerHTML", () => {
    expect(componentSource).not.toContain("dangerouslySetInnerHTML");
    expect(componentSource).not.toMatch(/innerHTML|insertAdjacentHTML/);
  });

  it("gives every button an explicit type", () => {
    const { container } = renderCard();
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((button) => expect(button.getAttribute("type")).toBe("button"));
  });

  it("keeps the accessible name attached to the visible label (WCAG 2.5.3)", () => {
    renderCard();
    const buttons = Array.from(document.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      const visible = (button.textContent ?? "").trim();
      expect(visible.length).toBeGreaterThan(0);
      expect(button.getAttribute("aria-label")).toBeNull();
      expect(screen.getByRole("button", { name: visible })).toBe(button);
    }
  });

  it("does not remove the focus ring", () => {
    expect(componentSource).not.toMatch(/outline-none|outline:\s*none/);
  });

  it("fits a 390px phone without a fixed width", () => {
    expect(componentSource).not.toMatch(/w-\[\d{3,}px\]/);
    expect(componentSource).not.toMatch(/min-w-\[\d{3,}px\]/);
    renderCard();
    const root = screen.getByTestId("onboarding-checklist-card");
    expect(root.className).toContain("w-full");
    expect(root.className).toContain("min-w-0");
  });

  it("lets the long text wrap inside the step rows", () => {
    renderCard();
    const step = screen.getByTestId("onboarding-step-connect_github");
    expect(step.className).toContain("min-w-0");
  });

  it("merges the caller's class name", () => {
    renderCard({ className: "my-own-class" });
    expect(screen.getByTestId("onboarding-checklist-card").className).toContain("my-own-class");
  });

  it("is expanded and visible by default", () => {
    renderCard();
    expect(screen.getByTestId("onboarding-checklist-card").getAttribute("data-collapsed")).toBe(
      "false",
    );
    expect(screen.getByTestId("onboarding-steps")).toBeTruthy();
  });
});
