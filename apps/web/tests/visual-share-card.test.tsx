// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Repo, TriageBrief } from "@asterism/core";
import {
  SHARE_CARD_THEMES,
  buildShareCardSvg,
  measureText,
  shareCardFilename,
  wrapText,
} from "../src/components/shareCardSvg";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { downloadTextFile } from "../src/lib/download";
import { formatRepoShareMarkdown } from "../src/views/explore/shareCard";

vi.mock("../src/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/download")>()),
  downloadTextFile: vi.fn(),
}));
const downloads = vi.mocked(downloadTextFile);

const repo: Repo = {
  fullName: "acme/widget",
  description: "A widget toolkit",
  language: "Rust",
  stars: 12_345,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-02T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/widget",
};

const brief: TriageBrief = {
  repo: repo.fullName,
  oneLiner: "Builds widgets without configuration",
  verdict: "strong_fit",
  highlights: ["Zero-config caching"],
  libraryComparison: null,
  healthSignal: "",
  evidence: [],
  mode: "agent",
  generatedAt: "2026-01-03T00:00:00Z",
  whyTrending: "Version 2 removed the build step",
};

const starredBy = [
  { login: "antfu", starredAt: "2026-01-02T00:00:00Z" },
  { login: "sindresorhus", starredAt: "2026-01-02T00:00:00Z" },
];

/** Strict well-formedness check: DOM parsers of test environments forgive too much. */
function assertWellFormed(xml: string): void {
  const open: string[] = [];
  let roots = 0;
  let at = 0;
  const token =
    /<\/([\w:]+)>|<([\w:]+)((?:\s+[\w:-]+="(?:[^<&"]|&(?:amp|lt|gt|quot|apos);)*")*)\s*(\/?)>|(?:[^<&]|&(?:amp|lt|gt|quot|apos);)+/y;
  while (at < xml.length) {
    token.lastIndex = at;
    const match = token.exec(xml);
    if (!match) throw new Error(`Malformed XML at ${at}: ${xml.slice(at, at + 60)}`);
    at = token.lastIndex;
    const [, closing, opening, attributes, selfClosing] = match;
    if (closing) {
      expect(open.pop()).toBe(closing);
    } else if (opening) {
      if (open.length === 0) roots++;
      const names = Array.from(attributes.matchAll(/([\w:-]+)="/g), (m) => m[1]);
      expect(new Set(names).size, `duplicate attribute in <${opening}>`).toBe(names.length);
      if (!selfClosing) open.push(opening);
    } else {
      expect(open.length, "text outside the root").toBeGreaterThan(0);
    }
  }
  expect(open).toEqual([]);
  expect(roots).toBe(1);
}

const texts = (svg: string) =>
  Array.from(svg.matchAll(/<text [^>]*>(.*?)<\/text>/g), (m) => m[1].replace(/<[^>]+>/g, ""));

beforeEach(() => {
  downloads.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("buildShareCardSvg", () => {
  it.each(SHARE_CARD_THEMES)("draws a well-formed 1200×630 card in the %s theme", (theme) => {
    const svg = buildShareCardSvg({ repo, brief, starredBy }, { theme });
    assertWellFormed(svg);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).toContain('width="1200" height="630" viewBox="0 0 1200 630"');
    expect(texts(svg)).toEqual([
      "acme / widget",
      "12.3k",
      "Rust",
      "Why It&apos;s Trending",
      "Version 2 removed the build step",
      "Builds widgets without configuration",
      "Starred by @antfu, @sindresorhus",
      "Curated with Asterism",
    ]);
  });

  it("gives every theme its own look and doubles only the intrinsic size for the PNG", () => {
    const cards = SHARE_CARD_THEMES.map((theme) => buildShareCardSvg({ repo, brief }, { theme }));
    expect(new Set(cards).size).toBe(3);
    const doubled = buildShareCardSvg({ repo, brief }, { scale: 2 });
    expect(doubled).toContain('width="2400" height="1260" viewBox="0 0 1200 630"');
    expect(doubled.replace('width="2400" height="1260"', 'width="1200" height="630"')).toBe(cards[0]);
  });

  it("escapes markup in every field and drops characters XML forbids", () => {
    const attack = `"><script>alert('x')</script>&\u0000\u0008\ud800\u202e`;
    const svg = buildShareCardSvg({
      repo: { fullName: `a/${attack}`, description: attack, language: attack, stars: Number.NaN },
      brief: { oneLiner: attack, whyTrending: `why ${attack}`, highlights: [attack] },
      starredBy: [{ login: attack }],
    });
    assertWellFormed(svg);
    expect(svg).not.toMatch(/<script|[\u0000\u0008\u202e]|\p{Surrogate}/iu);
    expect(svg).toContain("&lt;script&gt;alert(&apos;x&apos;)&lt;/script&gt;&amp;");
  });

  it("removes credentials and personal paths, also when hidden characters split them", () => {
    const token = `ghp_${"a1B2c3D4e5".repeat(4)}`;
    const svg = buildShareCardSvg({
      repo: { ...repo, description: "" },
      brief: {
        oneLiner: `Use ${token.slice(0, 12)}\u200b${token.slice(12)} now`,
        whyTrending: "Logs in C:\\Users\\Jane Doe\\keys.txt and /home/jane/.ssh/id_rsa",
        highlights: [],
      },
      starredBy: [{ login: `sk-proj-${"abc123DEF4".repeat(4)}` }],
    });
    expect(svg).not.toMatch(/ghp_|a1B2c3|Jane|jane|id_rsa|abc123DEF4/);
    expect(svg).toContain("[redacted-secret]");
    expect(svg).toContain("[redacted-path]");
  });

  it("falls back to the description and leaves out what is missing", () => {
    const svg = buildShareCardSvg({ repo: { ...repo, language: "" }, brief: null });
    assertWellFormed(svg);
    expect(texts(svg)).toEqual([
      "acme / widget",
      "12.3k",
      "A widget toolkit",
      "github.com/acme/widget",
      "Curated with Asterism",
    ]);
  });
});

describe("wrapping", () => {
  it("wraps long Latin and CJK text to at most three lines that fit", () => {
    for (const text of [
      "A remarkably thorough toolkit for building composable widgets ".repeat(8),
      "這是一個用來打造可組合元件的完整工具箱，支援即時預覽、快取與離線模式。".repeat(8),
      "위젯을 조합하여 만드는 완전한 도구 모음입니다 ".repeat(10),
      `https://example.com/${"averylongpathsegment".repeat(20)}`,
    ]) {
      const lines = wrapText(text, 32, 1056, 3);
      expect(lines).toHaveLength(3);
      expect(lines[2]).toMatch(/…$/);
      for (const line of lines) {
        expect(measureText(line, 32)).toBeLessThanOrEqual(1056);
        expect(line).not.toMatch(/^[，。、\s]/);
      }
    }
    expect(wrapText("short text", 32, 1056, 3)).toEqual(["short text"]);
  });

  it("keeps the blocks of an overlong card apart and inside the canvas", () => {
    const long = "超長的專案說明文字與 English words 混排，".repeat(30);
    const svg = buildShareCardSvg({
      repo: { ...repo, fullName: `${"o".repeat(39)}/${"n".repeat(100)}`, description: long },
      brief: { oneLiner: long, whyTrending: `為什麼：${long}`, highlights: [] },
      starredBy: Array.from({ length: 40 }, (_, i) => ({ login: `${"curator-".repeat(4)}${i}` })),
      locale: "zh-TW",
    });
    assertWellFormed(svg);
    const boxes = Array.from(
      svg.matchAll(/<text x="(\d+)" y="([\d.]+)" font-size="(\d+)"[^>]*>(.*?)<\/text>/g),
      ([tag, x, y, size, content]) => ({
        x: Number(x),
        top: Number(y) - Number(size) * 0.9,
        bottom: Number(y) + Number(size) * 0.22,
        right: tag.includes('text-anchor="end"')
          ? Number(x)
          : Number(x) + measureText(content, Number(size)),
      }),
    );
    // Two title lines, two badges, three body lines, label and two lines, two footer texts.
    expect(boxes).toHaveLength(12);
    for (const box of boxes) {
      expect(box.right).toBeLessThanOrEqual(1128.01);
      expect(box.bottom).toBeLessThan(630);
    }
    const columns = boxes.filter((box) => box.x <= 100).sort((a, b) => a.top - b.top);
    for (let i = 1; i < columns.length; i++) {
      if (columns[i].x === columns[i - 1].x || columns[i].top > columns[i - 1].top + 10) {
        expect(columns[i].top).toBeGreaterThanOrEqual(columns[i - 1].bottom);
      }
    }
    expect(texts(svg).at(-2)).toMatch(/^Starred by @curator.* \+\d+$/);
  });

  it("builds file names without path characters", () => {
    expect(shareCardFilename("acme/widget", "paper", "svg")).toBe("asterism-acme-widget-paper.svg");
    expect(shareCardFilename("../../etc:passwd", "paper", "png")).not.toMatch(/[/\\:]|-\./);
  });
});

describe("Visual Share Card Studio", () => {
  const renderDrawer = (onClose = vi.fn()) => {
    render(
      <TriageDrawer
        repo={repo}
        brief={brief}
        starredBy={starredBy}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={onClose}
        onRefresh={() => undefined}
        onDecide={() => undefined}
        onUndo={() => undefined}
      />,
    );
    return onClose;
  };

  const openStudio = async () => {
    const opener = screen.getByRole("button", { name: "Visual share card" });
    opener.focus();
    fireEvent.click(opener);
    return { opener, dialog: await screen.findByTestId("share-card-dialog") };
  };

  const previewSvg = () =>
    decodeURIComponent(
      screen.getByTestId("share-card-preview").getAttribute("src")!.replace(/^[^,]+,/, ""),
    );

  it("opens from the drawer header, next to the untouched text copy button", async () => {
    renderDrawer();
    expect(screen.getByRole("button", { name: "Copy share card" })).toBeTruthy();
    const { dialog } = await openStudio();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(previewSvg()).toBe(buildShareCardSvg({ repo, brief, starredBy, locale: "en" }));
  });

  it("switches themes by click and with the arrow keys", async () => {
    renderDrawer();
    const { dialog } = await openStudio();
    const radios = within(within(dialog).getByRole("radiogroup")).getAllByRole("radio");
    const checked = () => radios.map((radio) => radio.getAttribute("aria-checked"));
    expect(checked()).toEqual(["true", "false", "false"]);

    fireEvent.click(radios[1]);
    expect(checked()).toEqual(["false", "true", "false"]);
    expect(previewSvg()).toContain("#f8f4eb");

    fireEvent.keyDown(radios[1], { key: "ArrowRight" });
    expect(checked()).toEqual(["false", "false", "true"]);
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[2], { key: "ArrowRight" });
    expect(document.activeElement).toBe(radios[0]);
    fireEvent.keyDown(radios[0], { key: "ArrowLeft" });
    expect(checked()).toEqual(["false", "false", "true"]);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("downloads the SVG of the chosen theme", async () => {
    renderDrawer();
    const { dialog } = await openStudio();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Warm Paper" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Download SVG" }));
    expect(downloads).toHaveBeenCalledExactlyOnceWith({
      filename: "asterism-acme-widget-paper.svg",
      content: buildShareCardSvg({ repo, brief, starredBy, locale: "en" }, { theme: "paper" }),
      mimeType: "image/svg+xml;charset=utf-8",
    });
  });

  it("copies the same Markdown as the drawer and reports a blocked clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as never);
    renderDrawer();
    const { dialog } = await openStudio();
    const button = within(dialog).getByRole("button", { name: "Copy Markdown" });
    fireEvent.click(button);
    await within(dialog).findByText("Markdown copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      formatRepoShareMarkdown({ repo, brief, starredBy, locale: "en" }),
    );

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(button);
    await within(dialog).findByText(/^Copy failed/);
  });

  it("exports a 2400×1260 PNG and says so when the browser cannot draw it", async () => {
    let broken = false;
    vi.stubGlobal(
      "Image",
      class {
        onload?: () => void;
        onerror?: () => void;
        set src(_url: string) {
          queueMicrotask(() => (broken ? this.onerror?.() : this.onload?.()));
        }
      },
    );
    const sources: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      sources.push(blob as Blob);
      return "blob:card";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
      done(new Blob(["png"], { type: "image/png" })),
    );
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });

    renderDrawer();
    const { dialog } = await openStudio();
    const button = within(dialog).getByRole("button", { name: "Download 2× PNG" });
    fireEvent.click(button);
    await within(dialog).findByText("PNG download started");
    expect(saved).toEqual(["asterism-acme-widget-observatory.png"]);
    expect(drawImage.mock.calls[0].slice(1)).toEqual([0, 0, 2400, 1260]);
    expect(await sources[0].text()).toContain('width="2400" height="1260"');

    broken = true;
    fireEvent.click(button);
    await within(dialog).findByText(/^Could not create the PNG/);
    expect(saved).toHaveLength(1);
  });

  it("closes on Escape alone, returns the focus and leaves the drawer open", async () => {
    const onClose = renderDrawer();
    const { opener, dialog } = await openStudio();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("share-card-dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
    expect(screen.getByTestId("triage-drawer")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
