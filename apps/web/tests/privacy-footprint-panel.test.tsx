// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  FOOTPRINT_CATEGORIES,
  buildPrivacyFootprint,
  footprintCopy,
  formatFootprintSummary,
  type FootprintInput,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const download = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/download", () => ({ downloadTextFile: download }));

const { PRIVACY_FOOTPRINT_PANEL_COPY, PrivacyFootprintPanel } = await import(
  "../src/components/PrivacyFootprintPanel"
);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const measuredAt = Date.parse("2026-12-24T10:00:00Z");
const INPUT: FootprintInput = {
  metrics: [
    { category: "library", items: 1200, bytes: 750_000 },
    { category: "queue", items: 3, bytes: 100 },
    { category: "watchlist", items: 2, bytes: 249_900 },
    { category: "cache" },
  ],
  storage: { usage: 25, quota: 200, persisted: false },
  facts: { platform: "browser", credentials: "browser", githubSync: false, gistBackup: "off", aiProvider: "off" },
};
const report = (input: FootprintInput = {}, locale = "en") =>
  buildPrivacyFootprint({ ...INPUT, ...input }, { locale, measuredAt });
const id = (name: string) => screen.getByTestId(`privacy-footprint-${name}`);

const writeText = vi.fn();
beforeEach(() => {
  download.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(cleanup);

describe("figures", () => {
  it("draws the storage as a labelled progress bar", () => {
    render(<PrivacyFootprintPanel report={report()} locale="en" />);
    const bar = screen.getByRole("progressbar", { name: "Browser storage" });
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("12.5");
    expect(bar.getAttribute("aria-valuetext")).toBe("12.5%, 25 B used of about 200 B");
    expect(bar.dataset.level).toBe("ok");
    expect(id("persistence").textContent).toContain("may clear this data");
  });

  it("warns when the storage is nearly full, and stays inside the bar", () => {
    render(<PrivacyFootprintPanel report={report({ storage: { usage: 500, quota: 200 } })} locale="en" />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("100");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("100%");
    expect(bar.dataset.level).toBe("high");
    expect(id("persistence").textContent).toContain("nearly full");
  });

  it("lists every category in a table with row and column headers", () => {
    render(<PrivacyFootprintPanel report={report()} locale="en" />);
    const table = screen.getByRole("table", { name: "What is stored" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Category",
      "Items",
      "Size",
      "Share",
    ]);
    const cells = (name: string) =>
      [...id(name).querySelectorAll("td")].map((cell) => cell.textContent);
    expect(cells("library")).toEqual(["1,200", "732.4 KB", "75%"]);
    expect(cells("queue")).toEqual(["3", "100 B", "<0.1%"]);
    expect(cells("cache")).toEqual(["—", "Not measured", "—"]);
    expect(within(id("library")).getByRole("rowheader").textContent).toContain("Library");
    // The bars only repeat the share, so assistive technology skips them.
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(id("headline").textContent).toContain("at least");
  });

  it("writes the state of every promise out, not only as a colour", () => {
    render(<PrivacyFootprintPanel report={report()} locale="en" />);
    const items = within(id("guarantees")).getAllByRole("listitem");
    expect(items.map((item) => [item.dataset.guarantee, item.dataset.status])).toEqual([
      ["local_only", "kept"],
      ["credentials", "notice"],
      ["clean_exports", "kept"],
      ["outbound", "kept"],
      ["no_telemetry", "kept"],
      ["control", "kept"],
    ]);
    expect(items[1].textContent).toContain("Please note");
    expect(items[1].textContent).toContain("without encryption");
  });
});

describe("states", () => {
  it("shows a calm placeholder while the first measurement runs", () => {
    render(<PrivacyFootprintPanel report={null} measuring locale="en" onRefresh={() => {}} />);
    expect(id("panel").getAttribute("aria-busy")).toBe("true");
    expect(id("skeleton").getAttribute("aria-hidden")).toBe("true");
    expect(id("status").textContent).toBe("Measuring…");
    expect(screen.queryByTestId("privacy-footprint-copy")).toBeNull();
  });

  it("says that nothing is stored yet, without an empty table", () => {
    const metrics = FOOTPRINT_CATEGORIES.map((category) => ({ category, items: 0, bytes: 0 }));
    render(<PrivacyFootprintPanel report={report({ metrics })} locale="en" />);
    expect(id("headline").textContent).toBe("Nothing is stored on this device yet.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(id("guarantees")).toBeTruthy();
  });

  it("explains a browser that reports nothing", () => {
    render(<PrivacyFootprintPanel report={report({ metrics: [], storage: null })} locale="en" />);
    expect(id("headline").textContent).toContain("cannot be measured");
    expect(id("unsupported").textContent).toContain("does not report a storage limit");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByTestId("privacy-footprint-persistence")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("keeps the figures and the focus while measuring again, but ignores further clicks", () => {
    const onRefresh = vi.fn();
    const view = render(<PrivacyFootprintPanel report={report()} locale="en" onRefresh={onRefresh} />);
    const button = id("refresh") as HTMLButtonElement;
    button.focus();
    fireEvent.click(button);
    view.rerender(<PrivacyFootprintPanel report={report()} measuring locale="en" onRefresh={onRefresh} />);
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("offers nothing that changes data", () => {
    render(<PrivacyFootprintPanel report={report()} locale="en" onRefresh={() => {}} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Measure again",
      "Copy summary",
      "Download summary",
    ]);
  });
});

describe("export", () => {
  it("copies the summary and says so", async () => {
    render(<PrivacyFootprintPanel report={report()} locale="en" />);
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("feedback").textContent).toBe("Summary copied."));
    expect(writeText).toHaveBeenCalledWith(formatFootprintSummary(report()));
  });

  it("points to the download when the clipboard is blocked", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<PrivacyFootprintPanel report={report()} locale="en" />);
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("feedback").textContent).toContain("Download"));
  });

  it("downloads the same document under a safe name", () => {
    render(<PrivacyFootprintPanel report={report()} locale="ja" />);
    fireEvent.click(id("download"));
    expect(download).toHaveBeenCalledWith({
      filename: "asterism-privacy-footprint-2026-12-24.md",
      content: formatFootprintSummary(report(), "ja"),
      mimeType: "text/markdown;charset=utf-8",
    });
  });
});

describe("languages", () => {
  it.each(LOCALES)("renders every text in %s", (locale) => {
    const copy = PRIVACY_FOOTPRINT_PANEL_COPY[locale];
    render(<PrivacyFootprintPanel report={report({}, locale)} locale={locale} onRefresh={() => {}} />);
    const panel = screen.getByRole("region", { name: copy.panel });
    expect(panel.getAttribute("lang")).toBe(locale);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      copy.storage,
      copy.breakdown,
      copy.guarantees,
    ]);
    expect(panel.textContent).toContain(footprintCopy(locale).category.watchlist.label);
    expect(panel.textContent).not.toMatch(/undefined|NaN/);
  });

  it("falls back to English", () => {
    render(<PrivacyFootprintPanel report={null} locale="fr" />);
    expect(screen.getByRole("region", { name: "Local data report" }).getAttribute("lang")).toBe("en");
  });

  it("leaves nothing untranslated", () => {
    const flatten = (value: object) =>
      Object.values(value).map((text) => String(typeof text === "function" ? text("7") : text));
    const english = flatten(PRIVACY_FOOTPRINT_PANEL_COPY.en);
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const texts = flatten(PRIVACY_FOOTPRINT_PANEL_COPY[locale]);
      expect(texts).toHaveLength(english.length);
      texts.forEach((text, i) => expect(text, locale).not.toBe(english[i]));
    }
  });
});

it("writes no markup by hand and uses theme colours only", () => {
  for (const file of [
    "components/PrivacyFootprintPanel.tsx",
    "views/settings/PrivacyFootprintHost.tsx",
    "views/settings/PrivacyFootprintSection.tsx",
  ]) {
    const source = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
    expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source, file).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  }
});
