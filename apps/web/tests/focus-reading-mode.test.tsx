// @vitest-environment happy-dom
/**
 * Focus reading mode and the reading progress hairline of the triage drawer:
 * the header toggle, F shortcut, controlled/uncontrolled preference, the reading
 * measure, reset on close and the 2px compositor-only progress line.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Decision, Repo, SupportedLocale } from "@asterism/core";
import { paletteActions, searchCommandPalette } from "../src/components/CommandPalette";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { MESSAGES } from "../src/i18n/messages";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

const makeRepo = (fullName: string): Repo => ({
  fullName,
  description: "A long-form repository brief",
  language: "TypeScript",
  stars: 1200,
  topics: ["cli", "reading"],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-02T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});

const target = makeRepo("acme/reader");
const kept: Decision = {
  repo: target.fullName,
  decision: "keep",
  decidedAt: "2026-12-01T00:00:00Z",
};

function renderDrawer(
  patch: Partial<Parameters<typeof TriageDrawer>[0]> = {},
) {
  const view = render(
    <TriageDrawer
      repo={target}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale="en"
      onClose={() => {}}
      onRefresh={() => {}}
      onDecide={() => {}}
      onUndo={() => {}}
      {...patch}
    />,
  );
  return view;
}

const toggle = () => screen.getByTestId("drawer-focus-reading-toggle");
const panel = () => screen.getByTestId("triage-drawer");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("focus reading mode toggle", () => {
  it("starts in the standard width with aria-pressed false and a clear tooltip", () => {
    renderDrawer();
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toggle().getAttribute("aria-keyshortcuts")).toBe("F");
    expect(toggle().getAttribute("aria-label")).toBe("Focus reading mode");
    expect(toggle().getAttribute("title")).toBe("Expand into focus reading mode (F)");
  });

  it("clicking the header button expands and restores the standard drawer", () => {
    renderDrawer();
    fireEvent.click(toggle());
    expect(panel().getAttribute("data-reading-mode")).toBe("focus");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(toggle().getAttribute("title")).toBe("Return to the standard drawer width (F)");

    fireEvent.click(toggle());
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(toggle().getAttribute("title")).toBe("Expand into focus reading mode (F)");
  });

  it.each(LOCALES)("speaks the locale's own toggle copy in %s", (locale) => {
    renderDrawer({ locale });
    expect(toggle().getAttribute("aria-label")).toBe(MESSAGES[locale]["drawer.focusReading.toggle"]);
    expect(toggle().getAttribute("title")).toBe(MESSAGES[locale]["drawer.focusReading.enter"]);
    fireEvent.click(toggle());
    expect(toggle().getAttribute("title")).toBe(MESSAGES[locale]["drawer.focusReading.exit"]);
  });

  it("toggles with F while the drawer is open, ignoring key repeat", () => {
    renderDrawer();
    fireEvent.keyDown(panel(), { key: "F" });
    expect(panel().getAttribute("data-reading-mode")).toBe("focus");
    fireEvent.keyDown(panel(), { key: "f", repeat: true });
    expect(panel().getAttribute("data-reading-mode")).toBe("focus");
    fireEvent.keyDown(panel(), { key: "f" });
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
  });

  it("leaves F alone while the reader is typing in the note field", () => {
    renderDrawer({ decision: kept, onUpdateNote: () => {} });
    const note = screen.getByRole("textbox", { name: "Note" });
    note.focus();
    fireEvent.keyDown(note, { key: "f" });
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
  });

  it("leaves F alone while the reader is typing in the remark field", () => {
    renderDrawer();
    fireEvent.keyDown(panel(), { key: "n" });
    const remark = screen.getByRole("textbox", { name: "Remark to save with" });
    remark.focus();
    fireEvent.keyDown(remark, { key: "F" });
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
  });

  it("supports a controlled preference from the app", () => {
    const onFocusReadingChange = vi.fn();
    const { rerender } = renderDrawer({
      focusReading: false,
      onFocusReadingChange,
    });
    fireEvent.click(toggle());
    expect(onFocusReadingChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");

    rerender(
      <TriageDrawer
        repo={target}
        brief={null}
        starredBy={[]}
        loading={false}
        llmEnabled={false}
        locale="en"
        focusReading
        onFocusReadingChange={onFocusReadingChange}
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={() => {}}
        onUndo={() => {}}
      />,
    );
    expect(panel().getAttribute("data-reading-mode")).toBe("focus");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
  });

  it("returns to the standard width after the drawer closes and opens again", () => {
    const { rerender } = renderDrawer();
    fireEvent.click(toggle());
    expect(panel().getAttribute("data-reading-mode")).toBe("focus");

    rerender(
      <TriageDrawer
        repo={null}
        brief={null}
        starredBy={[]}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={() => {}}
        onUndo={() => {}}
      />,
    );
    expect(screen.queryByTestId("triage-drawer")).toBeNull();

    rerender(
      <TriageDrawer
        repo={target}
        brief={null}
        starredBy={[]}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={() => {}}
        onUndo={() => {}}
      />,
    );
    expect(panel().getAttribute("data-reading-mode")).toBe("standard");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
  });
});

describe("reading progress hairline", () => {
  it("starts empty, updates with the scroll offset and reaches full width at the end", () => {
    renderDrawer();
    const el = panel();
    const wrapper = screen.getByTestId("drawer-reading-progress");
    const bar = screen.getByTestId("drawer-reading-progress-bar");
    expect(wrapper.getAttribute("aria-hidden")).toBe("true");
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.style.transform).toBe("scaleX(0)");

    Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 1500 });
    el.scrollTop = 500;
    fireEvent.scroll(el);
    expect(bar.style.transform).toBe("scaleX(0.5)");

    el.scrollTop = 1000;
    fireEvent.scroll(el);
    expect(bar.style.transform).toBe("scaleX(1)");

    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(bar.style.transform).toBe("scaleX(0)");
  });

  it("stays at zero when the brief fits without scrolling", () => {
    renderDrawer();
    const el = panel();
    const bar = screen.getByTestId("drawer-reading-progress-bar");
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 600 });
    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(bar.style.transform).toBe("scaleX(0)");
  });

  it("is a 2px transform-only hairline with a reduced-motion fallback", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../src/components/triageDrawer.css"),
      "utf8",
    );
    expect(css).toMatch(/\.triage-progress\s*\{[^}]*height: 2px/);
    expect(css).toMatch(/\.triage-progress-bar\s*\{[^}]*transform: scaleX\(0\)/);
    expect(css).toMatch(/\.triage-progress-bar\s*\{[^}]*will-change: transform/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.triage-progress-bar[\s\S]*?transition: none/,
    );
  });
});

describe("focus reading layout contract", () => {
  it("widens the drawer and centers a 72ch reading column only in focus mode", () => {
    const css = readFileSync(
      resolve(import.meta.dirname, "../src/components/triageDrawer.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.triage-panel\[data-reading-mode="focus"\]\s*\{[^}]*max-width: min\(1040px, 92vw\)/,
    );
    expect(css).toMatch(/\.triage-measure\s*\{[^}]*width: 100%/);
    expect(css).toMatch(
      /\.triage-panel\[data-reading-mode="focus"\] \.triage-measure\s*\{[^}]*max-width: 72ch[^}]*margin-inline: auto/,
    );
  });

  it("keeps the backdrop sharp when focus mode is on", () => {
    renderDrawer();
    fireEvent.click(toggle());
    const backdrop = document.querySelector(".triage-backdrop");
    expect(backdrop).not.toBeNull();
    expect(backdrop!.className).toContain("triage-backdrop");
    expect(backdrop!.className).not.toContain("blur");
  });
});

describe("the command palette entry", () => {
  const PALETTE_LABELS: Record<SupportedLocale, string> = {
    "zh-TW": "切換專注閱讀模式",
    "zh-CN": "切换专注阅读模式",
    en: "Toggle focus reading mode",
    ja: "集中読書モードを切り替え",
    ko: "집중 읽기 모드 전환",
  };

  it.each(LOCALES)("offers the toggle in %s with its own words and search terms", (locale) => {
    const actions = paletteActions(locale);
    const action = actions.find(({ id }) => id === "focus-reading");
    expect(action).toMatchObject({ id: "focus-reading", label: PALETTE_LABELS[locale] });
    expect(action!.keywords.toLowerCase()).toContain("focus reading");
    const found = searchCommandPalette(action!.label, {
      actions,
      repos: {},
      events: [],
      decisions: {},
      tastemakers: [],
      me: "",
    }).actions;
    expect(found[0]?.id).toBe("focus-reading");
    expect(
      searchCommandPalette("focus reading", {
        actions,
        repos: {},
        events: [],
        decisions: {},
        tastemakers: [],
        me: "",
      }).actions[0]?.id,
    ).toBe("focus-reading");
  });

  it("is grouped with the reading commands instead of the everyday actions", () => {
    const result = searchCommandPalette("", {
      actions: paletteActions("en"),
      repos: {},
      events: [],
      decisions: {},
      tastemakers: [],
      me: "",
    });
    expect(result.actions).toHaveLength(8);
    expect(result.actions.map(({ id }) => id)).not.toContain("focus-reading");
    expect(result.studios.map(({ id }) => id)).toContain("focus-reading");
  });
});
