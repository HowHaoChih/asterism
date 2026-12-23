// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeCurationRetrospective,
  formatRetrospectiveMarkdown,
  type RetrospectiveEventInput,
} from "../../../packages/core/src/curationRetrospective.ts";
import { RETROSPECTIVE_STRINGS, RetrospectiveModal } from "../src/components/RetrospectiveModal";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const referenceDate = "2026-06-30T12:00:00Z";
const EVENTS: RetrospectiveEventInput[] = [
  {
    repoFullName: "vercel/next.js",
    decision: "keep",
    timestamp: "2026-06-20T08:00:00Z",
    language: "TypeScript",
    topics: ["react", "framework"],
    stars: 132_000,
    curators: ["ada", "bob"],
    hasPersonalNote: true,
  },
  {
    repoFullName: "rust-lang/rust",
    decision: "keep",
    timestamp: "2026-06-20T09:00:00Z",
    language: "Rust",
    stars: 98_000,
    curators: ["ada"],
  },
  { repoFullName: "a/skipped", decision: "skip", timestamp: "2026-06-21T09:00:00Z" },
];
const SUMMARY = computeCurationRetrospective(EVENTS, { referenceDate });
const EMPTY = computeCurationRetrospective([], { referenceDate });
const ONLY_SKIPPED = computeCurationRetrospective(EVENTS.slice(2), { referenceDate });
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const en = RETROSPECTIVE_STRINGS.en;

type Props = ComponentProps<typeof RetrospectiveModal>;

function setup(props: Partial<Props> = {}) {
  const all: Props = {
    open: true,
    summary: SUMMARY,
    locale: "en",
    onPeriodChange: vi.fn(),
    onClose: vi.fn(),
    ...props,
  };
  const view = render(<RetrospectiveModal {...all} />);
  return {
    onPeriodChange: all.onPeriodChange,
    onClose: all.onClose,
    update: (next: Partial<Props>) => view.rerender(<RetrospectiveModal {...all} {...next} />),
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const panel = () => screen.getByRole("tabpanel");
const current = () => Number(panel().dataset.slide);
const press = (key: string, init = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

const stubClipboard = (writeText: (text: string) => Promise<void>) =>
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);

describe("RetrospectiveModal: shell", () => {
  it("renders nothing while closed", () => {
    setup({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a named modal dialog that takes the focus", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);
  });

  it("closes with Escape", () => {
    const { onClose } = setup();
    press("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with the close button and the backdrop", () => {
    const { onClose } = setup();
    fireEvent.click(button(en.close));
    fireEvent.click(screen.getByTestId("retrospective-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("starts at the first card again after reopening", () => {
    const { update } = setup();
    press("End");
    update({ open: false });
    update({ open: true });
    expect(current()).toBe(1);
  });
});

describe("RetrospectiveModal: navigation", () => {
  it("shows four dots tied to the panel, one of them selected", () => {
    setup();
    const tabs = within(screen.getByRole("tablist")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual([...en.slides]);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
    expect(tabs[0].getAttribute("aria-controls")).toBe(panel().id);
    expect(panel().getAttribute("aria-labelledby")).toBe(tabs[0].id);
  });

  it("walks through all four cards with Next and back with Previous", () => {
    setup();
    for (const expected of [2, 3, 4]) {
      fireEvent.click(button(en.next));
      expect(current()).toBe(expected);
    }
    fireEvent.click(button(en.previous));
    expect(current()).toBe(3);
  });

  it("stops at both ends without dropping the button from the tab order", () => {
    setup();
    fireEvent.click(button(en.previous));
    expect(current()).toBe(1);
    expect(button(en.previous).getAttribute("aria-disabled")).toBe("true");
    expect(button(en.previous).hasAttribute("disabled")).toBe(false);
    press("End");
    fireEvent.click(button(en.next));
    expect(current()).toBe(4);
    expect(button(en.next).getAttribute("aria-disabled")).toBe("true");
  });

  it("jumps with a dot", () => {
    setup();
    fireEvent.click(screen.getByRole("tab", { name: en.slides[2] }));
    expect(current()).toBe(3);
  });

  it("moves with ArrowRight and ArrowLeft and stops at the ends", () => {
    setup();
    press("ArrowLeft");
    expect(current()).toBe(1);
    press("ArrowRight");
    press("ArrowRight");
    expect(current()).toBe(3);
    press("ArrowLeft");
    expect(current()).toBe(2);
  });

  it("jumps with Home and End", () => {
    setup();
    press("End");
    expect(current()).toBe(4);
    press("Home");
    expect(current()).toBe(1);
  });

  it("leaves shortcuts with a modifier to the browser", () => {
    setup();
    press("ArrowRight", { altKey: true });
    press("End", { ctrlKey: true });
    expect(current()).toBe(1);
  });

  it("moves the focus along with the dots", () => {
    setup();
    screen.getByRole("tab", { name: en.slides[0] }).focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: en.slides[1] }));
  });

  it("keeps the focus in the dialog when the focused control leaves with its card", () => {
    setup();
    press("End");
    screen.getByTestId("retrospective-copy").focus();
    press("ArrowLeft");
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    press("ArrowLeft");
    expect(current()).toBe(2);
  });

  it("announces the current card", () => {
    setup();
    press("ArrowRight");
    expect(screen.getByRole("status").textContent).toBe(`2 / 4 ${en.slides[1]}`);
  });
});

describe("RetrospectiveModal: period", () => {
  it("marks the period of the summary", () => {
    setup();
    const group = screen.getByRole("group", { name: en.periodGroup });
    const pressed = within(group)
      .getAllByRole("button")
      .map((item) => [item.textContent, item.getAttribute("aria-pressed")]);
    expect(pressed).toEqual([
      ["30d", "true"],
      ["90d", "false"],
      ["365d", "false"],
    ]);
  });

  it("reports only a different period", () => {
    const { onPeriodChange } = setup();
    for (const name of ["30d", "90d", "365d"]) fireEvent.click(button(name));
    expect(vi.mocked(onPeriodChange).mock.calls).toEqual([[90], [365]]);
  });
});

describe("RetrospectiveModal: cards", () => {
  it("shows the overview numbers and the busiest day", () => {
    setup();
    const text = panel().textContent ?? "";
    expect(text).toContain("66.7%");
    expect(within(panel()).getByText(en.reviewed).nextElementSibling?.textContent).toBe("3");
    expect(within(panel()).getByText(en.kept).nextElementSibling?.textContent).toBe("2");
    expect(within(panel()).getByText(en.activeDays).nextElementSibling?.textContent).toBe("2");
    expect(text).toContain("Jun 20, 2026");
  });

  it("shows language bars and topics", () => {
    setup();
    press("ArrowRight");
    const rows = screen.getAllByTestId("retrospective-language");
    expect(rows.map((row) => row.textContent)).toEqual(["Rust150%", "TypeScript150%"]);
    expect(rows[0].querySelector<HTMLElement>("[style]")?.style.width).toBe("50%");
    expect(screen.getAllByTestId("retrospective-topic")).toHaveLength(2);
  });

  it("ranks the curators", () => {
    setup();
    fireEvent.click(screen.getByRole("tab", { name: en.slides[2] }));
    const rows = screen.getAllByTestId("retrospective-curator").map((row) => row.textContent);
    expect(rows[0]).toContain("@ada");
    expect(rows[0]).toContain("2 kept");
    expect(rows[1]).toContain("@bob");
  });

  it("links the standout repositories to GitHub", () => {
    setup();
    press("End");
    const link = screen.getByRole("link", { name: "vercel/next.js" });
    expect(link.getAttribute("href")).toBe("https://github.com/vercel/next.js");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("renders hostile names as text, without a link", () => {
    const fullName = '<img src=x onerror="alert(1)">';
    setup({
      summary: {
        ...SUMMARY,
        standoutRepos: [{ fullName, language: null, stars: 1, curatorsCount: 0 }],
      },
    });
    press("End");
    expect(screen.getByText(fullName)).toBeTruthy();
    expect(panel().querySelector("img, a")).toBeNull();
  });

  it("explains each card that has no data although something was reviewed", () => {
    setup({ summary: ONLY_SKIPPED });
    for (const note of [en.noLanguages, en.noCurators, en.noStandouts]) {
      press("ArrowRight");
      expect(panel().textContent).toContain(note);
    }
  });

  it("encourages without data and keeps only the period switch", () => {
    const { onPeriodChange } = setup({ summary: EMPTY });
    expect(screen.getByTestId("retrospective-empty").textContent).toContain(en.emptyTitle);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: en.next })).toBeNull();
    press("ArrowRight");
    fireEvent.click(button("90d"));
    expect(onPeriodChange).toHaveBeenCalledWith(90);
  });
});

describe("RetrospectiveModal: copy", () => {
  it("copies the Markdown recap, confirms it and resets", async () => {
    vi.useFakeTimers();
    const writeText = stubClipboard(async () => undefined);
    setup({ locale: "ja" });
    press("End");
    await act(async () => {
      fireEvent.click(screen.getByTestId("retrospective-copy"));
    });
    const ja = RETROSPECTIVE_STRINGS.ja;
    expect(writeText).toHaveBeenCalledWith(formatRetrospectiveMarkdown(SUMMARY, "ja"));
    expect(screen.getByTestId("retrospective-copy").textContent).toBe(ja.copied);
    expect(screen.getByRole("status").textContent).toBe(ja.copied);
    act(() => void vi.advanceTimersByTime(2500));
    expect(screen.getByTestId("retrospective-copy").textContent).toBe(ja.copy);
  });

  it("says so when the clipboard is refused", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    setup();
    press("End");
    await act(async () => {
      fireEvent.click(screen.getByTestId("retrospective-copy"));
    });
    expect(panel().textContent).toContain(en.copyFailed);
    expect(screen.getByTestId("retrospective-copy").textContent).toBe(en.copy);
  });

  it("does not confirm a recap that is no longer shown", async () => {
    let finish = () => {};
    stubClipboard(() => new Promise<void>((done) => (finish = done)));
    const { update } = setup();
    press("End");
    fireEvent.click(screen.getByTestId("retrospective-copy"));
    update({ summary: { ...SUMMARY, periodDays: 90 } });
    await act(async () => finish());
    expect(screen.getByTestId("retrospective-copy").textContent).toBe(en.copy);
  });
});

describe("RetrospectiveModal: locales and accessibility", () => {
  it.each(LOCALES)("speaks %s on every card", (locale) => {
    const t = RETROSPECTIVE_STRINGS[locale];
    setup({ locale });
    expect(screen.getByRole("dialog", { name: t.title }).getAttribute("lang")).toBe(locale);
    for (const title of t.slides) {
      expect(within(panel()).getByRole("heading", { level: 3 }).textContent).toBe(title);
      press("ArrowRight");
    }
  });

  it("falls back to English for an unknown or missing locale", () => {
    const { update } = setup({ locale: "fr" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
    update({ locale: undefined });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
  });

  it.each(LOCALES)("gives every %s button a type and a name with its visible label", (locale) => {
    setup({ locale });
    for (let i = 0; i < 4; i += 1) {
      for (const el of screen.getByRole("dialog").querySelectorAll("button")) {
        const visible = el.textContent?.trim() ?? "";
        const label = el.getAttribute("aria-label");
        expect(el.getAttribute("type")).toBe("button");
        expect(label ?? visible).not.toBe("");
        if (label) expect(label).toContain(visible);
      }
      press("ArrowRight");
    }
  });

  it("injects no HTML and never hides the focus outline", () => {
    const source = readFileSync(
      resolve(import.meta.dirname, "../src/components/RetrospectiveModal.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source).not.toMatch(/outline-none|outline:\s*["']?none/);
  });
});
