// @vitest-environment happy-dom
/** The open formats of the Awesome List dialog: tabs, live preview, copy and download. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AppConfig, TriageBrief } from "@asterism/core";
import { createTranslator } from "../src/i18n";
import { downloadTextFile } from "../src/lib/download";
import type { UnifiedStarItem } from "../src/store/starCollections";
import { AwesomeListDialog } from "../src/views/library/AwesomeListDialog";
import { ExportStudioMenu } from "../src/views/library/ExportStudioMenu";
import { toLibraryEntries } from "../src/views/library/model";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const downloads = vi.mocked(downloadTextFile);

const TOKEN = `ghp_${"a1B2c3D4e5".repeat(4)}`;

function star(name: string, patch: Partial<UnifiedStarItem> = {}): UnifiedStarItem {
  return {
    fullName: `acme/${name}`,
    htmlUrl: `https://github.com/acme/${name}`,
    description: `The ${name} <project> & co`,
    language: "Rust",
    stars: 100,
    topics: ["cli"],
    tags: [],
    collections: [],
    curators: [],
    starredAt: "2026-11-01T00:00:00Z",
    keptAt: null,
    usageStatus: "inbox",
    fromAsterismKeep: false,
    fromGithubStar: true,
    archived: false,
    ...patch,
  } as UnifiedStarItem;
}

const brief = (mode: TriageBrief["mode"], oneLiner: string) =>
  ({ mode, oneLiner, verdict: "strong_fit", highlights: [] }) as unknown as TriageBrief;

const BRIEFS = {
  "acme/kept": brief("agent", "Fits your terminal work"),
  "acme/plain": brief("heuristic", "Rule based guess"),
};
const ENTRIES = toLibraryEntries(
  [star("kept", { note: `my private thought ${TOKEN}`, tags: ["daily"] }), star("plain")],
  { summaries: {}, briefs: BRIEFS },
);
const PEOPLE = [
  { login: "simonw", note: "private remark", weight: 2, displayName: "Simon & Co" },
  { login: "bad login", note: "", weight: 1 },
];
const STATE = { decisions: {}, repos: {}, events: [], summaries: {}, briefs: BRIEFS };

function openDialog(tastemakers: unknown[] = PEOPLE) {
  const config = { tastemakers } as AppConfig;
  render(
    <ExportStudioMenu
      tr={createTranslator("en")}
      locale="en"
      state={STATE}
      getConfig={() => config}
      me="ada"
      entries={ENTRIES}
      savedRepos={[]}
      skippedRepos={[]}
      summaries={{}}
    />,
  );
  fireEvent.click(screen.getByTestId("library-export"));
  fireEvent.click(screen.getByRole("button", { name: "Awesome List generator (Markdown)" }));
  return within(screen.getByTestId("library-awesome-dialog"));
}

const choose = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const preview = () => screen.getByTestId("library-awesome-preview").textContent!;
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const selected = () =>
  screen.getAllByRole("tab").filter((tab) => tab.getAttribute("aria-selected") === "true").map((tab) => tab.textContent);

function stubClipboard(writeText: (text: string) => Promise<void> = async () => undefined) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

/** happy-dom reports a malformed document with a `parsererror` element. */
function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

const FEEDS = [
  ["Obsidian", "asterism-stars.md", ".md", "text/markdown"],
  ["Atom XML", "asterism-stars.atom.xml", ".atom.xml", "application/atom+xml"],
  ["OPML", "asterism-tastemakers.opml", ".opml", "text/x-opml"],
] as const;

beforeEach(() => downloads.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("format tabs", () => {
  it("open on the Awesome List and offer the three open formats", () => {
    openDialog();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Awesome List",
      "Obsidian",
      "Atom XML",
      "OPML",
    ]);
    expect(selected()).toEqual(["Awesome List"]);
    expect(preview()).toMatch(/^# Awesome Stars/);
  });

  it("show the options of the Awesome List only there, and remember them", () => {
    openDialog();
    fireEvent.click(screen.getByRole("checkbox", { name: "Star counts" }));
    choose("Atom XML");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    choose("Awesome List");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Star counts" }).checked).toBe(true);
    expect(preview()).toContain("★ 100");
  });

  it("follow the arrow keys, Home and End with a single Tab stop", () => {
    openDialog();
    screen.getByRole("tab", { name: "Awesome List" }).focus();
    for (const [key, name] of [
      ["ArrowRight", "Obsidian"],
      ["End", "OPML"],
      ["ArrowRight", "Awesome List"],
      ["ArrowLeft", "OPML"],
      ["ArrowLeft", "Atom XML"],
      ["Home", "Awesome List"],
    ]) {
      fireEvent.keyDown(document.activeElement!, { key });
      expect(selected()).toEqual([name]);
      expect(document.activeElement).toBe(screen.getByRole("tab", { name }));
      expect(screen.getAllByRole("tab").filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
    }
  });

  it("are tied to a panel whose preview names the format", () => {
    openDialog();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("Export");
    for (const name of ["Obsidian", "Atom XML", "OPML"]) {
      choose(name);
      const tab = screen.getByRole("tab", { name });
      const panel = screen.getByRole("tabpanel", { name });
      expect(tab.getAttribute("aria-controls")).toBe(panel.id);
      const region = within(panel).getByRole("region", { name: `${name} preview` });
      expect(region.tabIndex).toBe(0);
    }
    const ids = Array.from(document.querySelectorAll("[id]"), (el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("close with Escape from any tab and return the focus", () => {
    openDialog();
    choose("OPML");
    screen.getByRole("tab", { name: "OPML" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("library-awesome-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });
});

describe("previews", () => {
  it("Obsidian has frontmatter, the note and only real AI verdicts", () => {
    const dialog = openDialog();
    choose("Obsidian");
    expect(preview()).toMatch(/^---\ntitle: "GitHub Stars"\ntype: asterism-stars\nexported_at: ".+"\ncount: 2\n/);
    expect(preview()).toContain("- Tag: #daily #cli");
    expect(preview()).toContain("> my private thought \\[redacted-secret\\]");
    expect(preview()).toContain("**AI summaries**\n\n> Strong fit\n> Fits your terminal work");
    expect(preview()).not.toContain("Rule based guess");
    dialog.getByText("2 repositories from the current view. Your personal notes are included.");
    expect(dialog.queryByText(/notes are left out/)).toBeNull();
  });

  it.each([
    ["en", "Export format", "Your personal notes are included."],
    ["ja", "エクスポート形式", "個人のメモも含まれます。"],
    ["ko", "내보내기 형식", "개인 메모가 포함됩니다."],
    ["zh-CN", "导出格式", "包含你的个人笔记。"],
    ["zh-TW", "匯出格式", "包含你的個人筆記。"],
  ] as const)("only Obsidian says that notes are included, under one title, in %s", (locale, title, notes) => {
    render(
      <AwesomeListDialog
        tr={createTranslator(locale)}
        locale={locale}
        items={[{ fullName: "a/b", url: "https://github.com/a/b" }]}
        tastemakers={PEOPLE}
        onCopy={() => undefined}
        feedback={null}
        onClose={() => undefined}
      />,
    );
    for (const name of ["Awesome List", "Obsidian", "Atom XML", "OPML"]) {
      choose(name);
      const dialog = screen.getByRole("dialog", { name: title });
      within(dialog).getByRole("heading", { name: title });
      expect(dialog.textContent!.includes(notes)).toBe(name === "Obsidian");
    }
  });

  it("Atom is well-formed and has neither notes nor verdicts", () => {
    const dialog = openDialog();
    choose("Atom XML");
    const doc = parse(preview());
    expect(doc.documentElement.namespaceURI).toBe("http://www.w3.org/2005/Atom");
    expect(Array.from(doc.querySelectorAll("entry > title"), (el) => el.textContent)).toEqual([
      "acme/kept",
      "acme/plain",
    ]);
    expect(doc.querySelector("entry > updated")!.textContent).toBe("2026-11-01T00:00:00.000Z");
    expect(doc.querySelector("author > name")!.textContent).toBe("ada");
    expect(preview()).not.toMatch(/private thought|terminal work|daily/);
    dialog.getByText(/notes are left out/);
  });

  it("OPML lists the followed people without notes and invalid logins", () => {
    openDialog();
    choose("OPML");
    const feeds = parse(preview()).querySelectorAll('outline[type="rss"]');
    expect(Array.from(feeds, (el) => el.getAttribute("xmlUrl"))).toEqual(["https://github.com/simonw.atom"]);
    expect(feeds[0].getAttribute("htmlUrl")).toBe("https://github.com/simonw");
    expect(feeds[0].getAttribute("text")).toBe("Simon & Co (@simonw)");
    expect(preview()).not.toContain("private remark");
  });

  it("no format contains a credential", () => {
    openDialog();
    for (const name of ["Awesome List", "Obsidian", "Atom XML", "OPML"]) {
      choose(name);
      expect(preview()).not.toContain(TOKEN);
    }
  });

  it("OPML explains why there is nothing to export", () => {
    const dialog = openDialog([]);
    choose("OPML");
    dialog.getByText("Follow someone first to export a list");
    expect(button("Download .opml").disabled).toBe(true);
    expect(button("Copy OPML").disabled).toBe(true);
    choose("Obsidian");
    expect(button("Copy Obsidian").disabled).toBe(false);
  });

  it("work without the optional data", () => {
    render(
      <AwesomeListDialog
        tr={createTranslator("en")}
        locale="en"
        items={[{ fullName: "a/b", url: "https://github.com/a/b" }]}
        onCopy={() => undefined}
        feedback={null}
        onClose={() => undefined}
      />,
    );
    choose("Obsidian");
    expect(preview()).toContain("## a/b");
    choose("OPML");
    parse(preview());
  });
});

describe("copy and download", () => {
  it.each(FEEDS)("%s downloads its preview as %s", (name, filename, extension, mimeType) => {
    openDialog();
    choose(name);
    fireEvent.click(button(`Download ${extension}`));
    expect(downloads).toHaveBeenCalledTimes(1);
    expect(downloads.mock.calls[0][0]).toEqual({
      filename,
      content: preview(),
      mimeType: `${mimeType};charset=utf-8`,
    });
  });

  it.each(FEEDS)("%s copies exactly its preview", async (name) => {
    const writeText = stubClipboard();
    const dialog = openDialog();
    choose(name);
    fireEvent.click(button(`Copy ${name}`));
    await dialog.findByText("Copied");
    expect(writeText).toHaveBeenCalledExactlyOnceWith(preview());
  });

  it("reports a failed copy", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const dialog = openDialog();
    choose("Atom XML");
    fireEvent.click(button("Copy Atom XML"));
    await dialog.findByText("Copy failed");
  });

  it.each([
    ["en", "Copy OPML", "Download .opml"],
    ["ja", "OPML をコピー", ".opml をダウンロード"],
    ["ko", "OPML 복사", ".opml 다운로드"],
    ["zh-CN", "复制 OPML", "下载 .opml"],
    ["zh-TW", "複製 OPML", "下載 .opml"],
  ] as const)("names the format on the buttons in %s", (locale, copy, download) => {
    render(
      <AwesomeListDialog
        tr={createTranslator(locale)}
        locale={locale}
        items={[]}
        tastemakers={PEOPLE}
        onCopy={() => undefined}
        feedback={null}
        onClose={() => undefined}
      />,
    );
    choose("OPML");
    button(copy);
    button(download);
  });
});
