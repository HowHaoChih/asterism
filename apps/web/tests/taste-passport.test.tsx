// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TastePassportDialog } from "../src/components/TastePassportDialog";
import * as download from "../src/lib/download";
import {
  buildTastePassportMarkdown,
  buildTastePassportSvg,
  deriveTasteArchetype,
  renderSvgToPngBlob,
  type TastePassportData,
  type TastePassportLanguageSlice,
  type TastePassportTheme,
} from "../src/lib/tastePassportSvg";

const THEMES: TastePassportTheme[] = ["obsidian-observatory", "warm-editorial"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const lang = (name: string, percentage: number, count = percentage): TastePassportLanguageSlice => ({
  name,
  percentage,
  count,
});

function makeData(patch: Partial<TastePassportData> = {}): TastePassportData {
  return {
    handle: "octo-curator",
    totalStars: 5234,
    totalCurators: 42,
    topLanguages: [lang("Rust", 48), lang("TypeScript", 22), lang("Go", 12)],
    topTopics: ["compiler", "wasm", "cli"],
    topCurators: [
      { login: "alice", sharedStars: 31, matchScore: 0.92 },
      { login: "bob", sharedStars: 12, matchScore: 71 },
    ],
    earliestGems: [{ fullName: "acme/engine", language: "Rust", stars: 120_000 }],
    generatedAt: "2026-12-23T08:00:00Z",
    locale: "en",
    ...patch,
  };
}

const emptyData: TastePassportData = {
  totalStars: 0,
  totalCurators: 0,
  topLanguages: [],
  topTopics: [],
  topCurators: [],
};

function parse(svg: string): Element {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc.documentElement;
}

/** Every tag closes in order, and every attribute and text is entity-safe. */
function expectWellFormed(svg: string): void {
  const stack: string[] = [];
  const rest = svg.replace(/<(\/?)([a-zA-Z]+)((?: [\w:-]+="[^"<>]*")*)(\/?)>/g, (_, close, name, _attrs, self) => {
    if (close) expect(stack.pop()).toBe(name);
    else if (!self) stack.push(name);
    return "";
  });
  expect(stack).toEqual([]);
  expect(rest).not.toMatch(/[<>]/);
  expect(svg.replace(/&(?:amp|lt|gt|quot|#39);/g, "")).not.toContain("&");
}

const texts = (svg: string) => Array.from(parse(svg).querySelectorAll("text"), (node) => node.textContent ?? "");
const barWidths = (svg: string) =>
  Array.from(svg.matchAll(/<rect x="[\d.]+" y="312" width="([\d.-]+)" height="14" fill/g), (m) => Number(m[1]));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("deriveTasteArchetype", () => {
  const archetype = (languages: TastePassportLanguageSlice[], topTopics: string[] = []) =>
    deriveTasteArchetype(makeData({ topLanguages: languages, topTopics })).id;

  it.each([
    ["ai-systems-scout", [lang("Python", 60), lang("TypeScript", 20)], ["llm", "ai-agents"]],
    ["systems-rust-craftsperson", [lang("Rust", 55), lang("C++", 20)], []],
    ["frontend-design-engineer", [lang("TypeScript", 60), lang("CSS", 15)], ["react", "design-system"]],
    ["infra-devtools-architect", [lang("Go", 50), lang("Shell", 15)], ["kubernetes"]],
    ["data-research-explorer", [lang("Jupyter Notebook", 45), lang("Python", 30)], ["dataset"]],
    ["mobile-native-builder", [lang("Swift", 60), lang("Kotlin", 20)], []],
    [
      "full-stack-polymath",
      [lang("TypeScript", 25), lang("Python", 20), lang("Go", 20), lang("Rust", 18), lang("Swift", 17)],
      [],
    ],
  ])("recognises %s", (id, languages, topics) => {
    expect(archetype(languages, topics)).toBe(id);
  });

  it("lets topics decide when languages are silent", () => {
    expect(archetype([], ["machine-learning", "rag"])).toBe("ai-systems-scout");
    expect(archetype([], ["react-native", "ios"])).toBe("mobile-native-builder");
  });

  it("gives an empty library its own archetype", () => {
    expect(deriveTasteArchetype(emptyData).id).toBe("first-light-stargazer");
  });

  it("writes a different title in each of the five locales and keeps the id", () => {
    const results = LOCALES.map((locale) => deriveTasteArchetype(makeData(), locale));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(new Set(results.map((r) => r.title)).size).toBe(5);
    expect(results.every((r) => r.subtitle.length > 0)).toBe(true);
  });

  it("falls back to English, and prefers the argument over data.locale", () => {
    const data = makeData({ locale: "ja" });
    expect(deriveTasteArchetype(data, "fr").title).toBe("Systems & Rust Craftsperson");
    expect(deriveTasteArchetype(data, "zh-Hant").title).toBe("系統與 Rust 工藝師");
    expect(deriveTasteArchetype(data).title).toBe("システムと Rust の職人");
  });
});

describe("buildTastePassportSvg", () => {
  it.each(THEMES)("draws a well-formed 1200x675 card in %s", (theme) => {
    const svg = buildTastePassportSvg(makeData(), theme);
    expectWellFormed(svg);
    const root = parse(svg);
    expect(root.getAttribute("viewBox")).toBe("0 0 1200 675");
    expect(root.getAttribute("width")).toBe("1200");
    expect(root.getAttribute("height")).toBe("675");
  });

  it("uses each theme's own palette", () => {
    const [dark, warm] = THEMES.map((theme) => buildTastePassportSvg(makeData(), theme));
    for (const color of ["#090c14", "#111827", "#f59e0b", "#f8fafc"]) expect(dark).toContain(color);
    for (const color of ["#faf7f2", "#18181b", "#b45309"]) expect(warm).toContain(color);
    expect(warm).not.toContain("#090c14");
  });

  it.each(THEMES)("loads and runs nothing in %s, so the canvas stays clean", (theme) => {
    const svg = buildTastePassportSvg(makeData(), theme).replace('xmlns="http://www.w3.org/2000/svg"', "");
    expect(svg).not.toMatch(/<script|<foreignObject|<image|<style|<use|href|@import|https?:|\son\w+=/i);
    expect(svg.match(/url\([^)]*\)/g)?.every((ref) => ref.startsWith("url(#"))).toBe(true);
  });

  it("shows every block of the card", () => {
    const all = texts(buildTastePassportSvg(makeData(), "warm-editorial")).join("\n");
    for (const part of [
      "ASTERISM · TASTE PASSPORT",
      "2026-12-23",
      "@octo-curator",
      "Systems & Rust Craftsperson",
      "5,234",
      "Curated Stars",
      "42",
      "Tastemakers",
      "Rust48%",
      "Other 18%",
      "wasm",
      "@alice",
      "31 shared · 92% match",
      "12 shared · 71% match",
      "acme/engine",
      "Rust · ★ 120k",
    ]) {
      expect(all).toContain(part);
    }
  });

  it.each(LOCALES)("labels the card in %s", (locale) => {
    const expected = { "zh-TW": "策展星標", "zh-CN": "策展星标", en: "Curated Stars", ja: "選んだスター", ko: "큐레이션한 스타" };
    expect(texts(buildTastePassportSvg(makeData({ locale }), "obsidian-observatory"))).toContain(expected[locale]);
  });

  it("escapes hostile text in every field", () => {
    const script = "<script>alert(1)</script>";
    const attribute = `" onload="alert('x')`;
    const svg = buildTastePassportSvg(
      makeData({
        handle: script,
        topLanguages: [{ ...lang(attribute, 60), color: `#fff" onload="alert(1)` }, lang(script, 40)],
        topTopics: [script, attribute, "a&b"],
        topCurators: [{ login: attribute }, { login: script }],
        earliestGems: [{ fullName: script, language: attribute }],
        generatedAt: attribute,
      }),
      "obsidian-observatory",
    );
    expectWellFormed(svg);
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain('" onload="');
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("a&amp;b");
    const attributes = Array.from(parse(svg).querySelectorAll("*")).flatMap((el) => el.getAttributeNames());
    expect(attributes.filter((name) => name.startsWith("on"))).toEqual([]);
  });

  it("drops control, bidi and broken surrogate characters", () => {
    const svg = buildTastePassportSvg(
      makeData({ handle: "a\u0000b\u202ec\ud800d\uffff", topTopics: ["x\u0007\n y"] }),
      "warm-editorial",
    );
    expect(texts(svg)).toContain("@a bcd");
    expect(texts(svg)).toContain("x y");
    expect(() => encodeURIComponent(svg)).not.toThrow();
  });

  it("lays out an empty library without broken numbers", () => {
    for (const theme of THEMES) {
      const svg = buildTastePassportSvg({ ...emptyData, locale: "en" }, theme);
      expectWellFormed(svg);
      expect(svg).not.toMatch(/NaN|Infinity|undefined|null/);
      const all = texts(svg);
      expect(all).toContain("@curator");
      expect(all).toContain("No languages yet");
      expect(all).toContain("No topics yet");
      expect(all).toContain("No matching tastemakers yet");
      expect(all).toContain("No early finds yet");
      expect(all.filter((text) => text === "0")).toHaveLength(2);
    }
  });

  it("survives negative, NaN and infinite numbers", () => {
    const svg = buildTastePassportSvg(
      makeData({
        totalStars: Number.NaN,
        totalCurators: -5,
        topLanguages: [lang("Rust", Number.NaN, 3), lang("Go", -20, 1), lang("C", Infinity, Number.NaN)],
        topCurators: [{ login: "alice", sharedStars: -1, matchScore: Number.NaN }],
        earliestGems: [{ fullName: "a/b", stars: Infinity }],
      }),
      "obsidian-observatory",
    );
    expect(svg).not.toMatch(/NaN|Infinity|="-\d/);
    expect(texts(svg)).toContain("Rust75%");
    expect(barWidths(svg).every((width) => width > 0)).toBe(true);
  });

  it("fills the whole bar with a single language", () => {
    const svg = buildTastePassportSvg(makeData({ topLanguages: [lang("Rust", 100)] }), "warm-editorial");
    expect(barWidths(svg)).toEqual([1072]);
    expect(texts(svg)).toContain("Rust100%");
    expect(svg).not.toContain("Other");
  });

  it("scales percentages above 100 back onto the bar", () => {
    const svg = buildTastePassportSvg(
      makeData({ topLanguages: [lang("Rust", 90), lang("Go", 90)] }),
      "warm-editorial",
    );
    expect(barWidths(svg)).toEqual([534, 536]);
  });

  it("keeps five languages, six unique topics, three curators and two finds", () => {
    const all = texts(
      buildTastePassportSvg(
        makeData({
          topLanguages: ["L1", "L2", "L3", "L4", "L5", "L6"].map((name, i) => lang(name, 6 - i)),
          topTopics: ["t1", "T1", "#t1", "t2", "t3", "t4", "t5", "t6", "t7"],
          topCurators: ["c1", "C1", "c2", "c3", "c4"].map((login) => ({ login })),
          earliestGems: ["g/1", "g/2", "g/3"].map((fullName) => ({ fullName })),
        }),
        "warm-editorial",
      ),
    );
    expect(all.filter((text) => /^L\d/.test(text))).toHaveLength(5);
    expect(all.filter((text) => /^t\d$/i.test(text))).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(all.filter((text) => /^@c\d$/i.test(text))).toEqual(["@c1", "@c2", "@c3"]);
    expect(all.filter((text) => /^g\/\d$/.test(text))).toEqual(["g/1", "g/2"]);
  });

  it.each([
    ["latin", "w".repeat(120)],
    ["full-width", "星".repeat(120)],
    ["emoji", "👩‍🚀".repeat(120)],
  ])("cuts 120 %s characters with an ellipsis", (_name, long) => {
    const svg = buildTastePassportSvg(
      makeData({
        handle: long,
        topLanguages: [lang(long, 100)],
        topTopics: Array.from({ length: 6 }, (_, i) => `${i}${long}`),
        topCurators: [{ login: long, sharedStars: 999_999_999, matchScore: 1 }],
        earliestGems: [{ fullName: `${long}/${long}`, language: long, stars: 999_999_999 }],
      }),
      "obsidian-observatory",
    );
    const all = texts(svg);
    expect(all.join("")).not.toContain(long);
    expect(all.filter((text) => text.includes("…")).length).toBeGreaterThanOrEqual(10);
    expect(all.join("")).not.toMatch(/\u200d…/);
    const pills = Array.from(svg.matchAll(/<rect x="([\d.]+)" y="416.5" width="([\d.]+)"/g));
    expect(pills).toHaveLength(6);
    expect(Math.max(...pills.map((m) => Number(m[1]) + Number(m[2])))).toBeLessThanOrEqual(1136);
  });

  it("shortens very large totals without rounding up to 1000k", () => {
    const show = (totalStars: number) => texts(buildTastePassportSvg(makeData({ totalStars }), "warm-editorial"));
    expect(show(120_000)).toContain("120k");
    expect(show(999_999)).toContain("999.9k");
    expect(show(3_400_000)).toContain("3.4M");
  });

  it("is deterministic, and prints no date it was not given", () => {
    const build = () => buildTastePassportSvg(makeData(), "obsidian-observatory");
    expect(build()).toBe(build());
    const undated = buildTastePassportSvg(makeData({ generatedAt: undefined }), "obsidian-observatory");
    expect(texts(undated).some((text) => /^AST-[\dA-F]{4}-[\dA-F]{4}$/.test(text))).toBe(true);
  });

  it("keeps one passport number per library, whatever the language", () => {
    const serial = (patch: Partial<TastePassportData>) =>
      buildTastePassportSvg(makeData(patch), "warm-editorial").match(/AST-[\dA-F]{4}-[\dA-F]{4}/)?.[0];
    expect(serial({ locale: "ja" })).toBe(serial({ locale: "ko" }));
    expect(serial({ totalStars: 1 })).not.toBe(serial({}));
  });

  it("removes a redacted handle everywhere, including its own repos and serial number", () => {
    const build = (handle: string) =>
      buildTastePassportSvg(
        makeData({
          handle,
          redactHandle: true,
          topTopics: [handle.replace("@", ""), "wasm"],
          topCurators: [{ login: handle.replace("@", "").toUpperCase() }, { login: "alice" }],
          earliestGems: [{ fullName: `${handle.replace("@", "")}/engine` }],
        }),
        "obsidian-observatory",
      );
    const svg = build("@octo-curator");
    expect(svg).not.toMatch(/octo-curator/i);
    expect(texts(svg)).toEqual(expect.arrayContaining(["Anonymous Curator", "•••/engine", "@alice"]));
    // The same card for someone else is identical, so nothing on it can be traced back.
    expect(build("@someone")).toBe(svg);
  });
});

describe("buildTastePassportMarkdown", () => {
  it("writes the summary with links to GitHub", () => {
    const markdown = buildTastePassportMarkdown(makeData());
    expect(markdown).toMatch(/^### Asterism · Taste Passport\n/);
    expect(markdown).toContain("**[@octo-curator](https://github.com/octo-curator)** · 2026-12-23");
    expect(markdown).toContain("> **Systems &amp; Rust Craftsperson**");
    expect(markdown).toContain("- **Curated Stars**: 5,234");
    expect(markdown).toContain("- █████░░░░░ Rust 48%");
    expect(markdown).toContain("compiler · wasm · cli");
    expect(markdown).toContain("- [@alice](https://github.com/alice) · 31 shared · 92% match");
    expect(markdown).toContain("- [acme/engine](https://github.com/acme/engine) · Rust · ★ 120k");
  });

  it("hides a redacted handle", () => {
    const markdown = buildTastePassportMarkdown(makeData({ redactHandle: true }));
    expect(markdown).not.toContain("octo-curator");
    expect(markdown).toContain("**Anonymous Curator**");
  });

  it("neutralises HTML, formatting and links in names", () => {
    const markdown = buildTastePassportMarkdown(
      makeData({
        handle: "<img src=x onerror=alert(1)>",
        topTopics: ["[x](javascript:alert(1))", "**bold**\n# title", "https://evil.example"],
        topCurators: [{ login: "a](https://evil.example)" }],
        earliestGems: [{ fullName: "<script>alert(1)</script>/x" }],
      }),
    );
    expect(markdown).not.toMatch(/<[a-z/]/i);
    expect(markdown).toContain("\\[x\\]\\(javascript:alert\\(1\\)\\)");
    expect(markdown).toContain("\\*\\*bold\\*\\* \\# title");
    expect(markdown).not.toContain("https://evil");
  });

  it("leaves out empty sections", () => {
    const markdown = buildTastePassportMarkdown({ ...emptyData, locale: "en" });
    expect(markdown).toContain("First-Light Stargazer");
    expect(markdown).not.toMatch(/Spectrum|Topics|Closest|Earliest|NaN|undefined/);
  });
});

/** Lets a test decide how the browser decodes the SVG and encodes the PNG. */
function stubRaster(options: { imageFails?: boolean; png?: Blob | null } = {}) {
  const png = options.png === undefined ? new Blob(["png"], { type: "image/png" }) : options.png;
  const drawImage = vi.fn();
  const canvases: HTMLCanvasElement[] = [];
  vi.stubGlobal(
    "Image",
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => (options.imageFails ? this.onerror?.() : this.onload?.()));
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    canvases.push(this);
    return { drawImage } as unknown as null;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(png));
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:passport");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return { png, drawImage, canvases, create, revoke };
}

describe("renderSvgToPngBlob", () => {
  it("draws at 2400x1350 by default and releases the object URL", async () => {
    const raster = stubRaster();
    await expect(renderSvgToPngBlob("<svg/>")).resolves.toBe(raster.png);
    expect([raster.canvases[0].width, raster.canvases[0].height]).toEqual([2400, 1350]);
    expect(raster.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2400, 1350);
    expect(raster.revoke).toHaveBeenCalledExactlyOnceWith("blob:passport");
  });

  it("honours a custom scale and ignores an unusable one", async () => {
    const raster = stubRaster();
    await renderSvgToPngBlob("<svg/>", 1);
    await renderSvgToPngBlob("<svg/>", Number.NaN);
    expect(raster.canvases.map((canvas) => canvas.width)).toEqual([1200, 2400]);
  });

  it.each([
    ["the image fails", { imageFails: true }],
    ["the encoder returns nothing", { png: null }],
  ])("rejects and still releases the URL when %s", async (_name, options) => {
    const raster = stubRaster(options);
    await expect(renderSvgToPngBlob("<svg/>")).rejects.toThrow();
    expect(raster.revoke).toHaveBeenCalledExactlyOnceWith("blob:passport");
  });
});

describe("TastePassportDialog", () => {
  const onClose = vi.fn();
  beforeEach(() => onClose.mockReset());

  const open = (patch: Partial<TastePassportData> = {}, locale = "en") =>
    render(<TastePassportDialog open data={makeData(patch)} locale={locale} onClose={onClose} />);
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const previewSvg = () => {
    const src = screen.getByRole("img").getAttribute("src") ?? "";
    const prefix = "data:image/svg+xml;charset=utf-8,";
    expect(src.startsWith(prefix)).toBe(true);
    return decodeURIComponent(src.slice(prefix.length));
  };
  const stubClipboard = (writeText: (text: string) => Promise<void>) => {
    return vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
  };

  it("renders nothing while closed", () => {
    render(<TastePassportDialog open={false} data={makeData()} onClose={onClose} />);
    expect(document.body.textContent).toBe("");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a labelled modal that takes focus and previews the card as an image", () => {
    open();
    const dialog = screen.getByRole("dialog", { name: "Open-Source Taste Passport" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);
    expect(screen.getByRole("img").getAttribute("alt")).toContain("Systems & Rust Craftsperson");
    expect(previewSvg()).toContain("@octo-curator");
    expect(dialog.querySelector("svg[viewBox='0 0 1200 675']")).toBeNull();
    for (const el of screen.getAllByRole("button")) expect(el.getAttribute("type")).toBe("button");
  });

  it("switches the theme and redraws the preview", () => {
    open();
    expect(button("Obsidian Observatory").getAttribute("aria-pressed")).toBe("true");
    expect(previewSvg()).toContain("#090c14");
    fireEvent.click(button("Warm Editorial"));
    expect(button("Warm Editorial").getAttribute("aria-pressed")).toBe("true");
    expect(button("Obsidian Observatory").getAttribute("aria-pressed")).toBe("false");
    expect(previewSvg()).toContain("#faf7f2");
    expect(previewSvg()).not.toContain("#090c14");
  });

  it("hides and shows the handle from the privacy switch", () => {
    open();
    const toggle = screen.getByRole<HTMLInputElement>("checkbox", { name: "Hide account name" });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    expect(previewSvg()).not.toContain("octo-curator");
    expect(previewSvg()).toContain("Anonymous Curator");
    fireEvent.click(toggle);
    expect(previewSvg()).toContain("@octo-curator");
  });

  it("starts redacted when the caller asks for it", () => {
    open({ redactHandle: true });
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
    expect(previewSvg()).not.toContain("octo-curator");
  });

  it("downloads the SVG that is on screen", () => {
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => {});
    open();
    fireEvent.click(button("Warm Editorial"));
    fireEvent.click(button("Download SVG"));
    expect(save).toHaveBeenCalledExactlyOnceWith({
      filename: "asterism-taste-passport-warm-editorial.svg",
      content: previewSvg(),
      mimeType: "image/svg+xml;charset=utf-8",
    });
    expect(screen.getByRole("status").textContent).toBe("SVG downloaded.");
  });

  it("downloads the PNG, showing progress and ignoring a second click", async () => {
    const raster = stubRaster();
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    open();
    fireEvent.click(button("Download 2× PNG"));
    const busy = button("Exporting PNG…");
    expect(busy.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(busy);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("PNG downloaded (2400×1350)."));
    expect(saved).toEqual(["asterism-taste-passport-obsidian-observatory@2x.png"]);
    expect(raster.create).toHaveBeenCalledWith(raster.png);
    expect(button("Download 2× PNG").getAttribute("aria-busy")).toBe("false");
  });

  it("explains a failed PNG export and allows another try", async () => {
    stubRaster({ imageFails: true });
    open();
    fireEvent.click(button("Download 2× PNG"));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be exported");
    expect(button("Download 2× PNG").getAttribute("aria-disabled")).toBe("false");
  });

  it("does not download a PNG that finishes after closing", async () => {
    stubRaster();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const { unmount } = open();
    fireEvent.click(button("Download 2× PNG"));
    unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(click).not.toHaveBeenCalled();
  });

  it("copies the redacted Markdown, says so, then resets", async () => {
    vi.useFakeTimers();
    const writeText = stubClipboard(async () => {});
    open();
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () => {
      fireEvent.click(button("Copy Markdown summary"));
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      buildTastePassportMarkdown(makeData({ redactHandle: true })),
    );
    expect(button("Copied")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(button("Copy Markdown summary")).toBeTruthy();
  });

  it("reports a blocked clipboard", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    open();
    fireEvent.click(button("Copy Markdown summary"));
    expect((await screen.findByRole("alert")).textContent).toContain("clipboard");
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });

  it("closes on Escape, the close button and the backdrop, but not on the panel", () => {
    open();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Close"));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId("taste-passport-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("follows the locale in both the interface and the card", () => {
    const expected: Record<string, [title: string, card: string]> = {
      "zh-TW": ["開源品味護照", "策展星標"],
      "zh-CN": ["开源品味护照", "策展星标"],
      en: ["Open-Source Taste Passport", "Curated Stars"],
      ja: ["オープンソース・テイストパスポート", "選んだスター"],
      ko: ["오픈소스 취향 여권", "큐레이션한 스타"],
      fr: ["Open-Source Taste Passport", "Curated Stars"],
    };
    const view = open();
    for (const [locale, [title, card]] of Object.entries(expected)) {
      view.rerender(<TastePassportDialog open data={makeData()} locale={locale} onClose={onClose} />);
      expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
      expect(previewSvg()).toContain(card);
    }
  });

  it("never injects raw HTML", () => {
    for (const file of ["components/TastePassportDialog.tsx", "lib/tastePassportSvg.ts"]) {
      const source = readFileSync(fileURLToPath(import.meta.url).replace(/tests[\\/][^\\/]+$/, `src/${file}`), "utf8");
      expect(source.length).toBeGreaterThan(1000);
      expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
    }
  });
});
