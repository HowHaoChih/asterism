// @vitest-environment happy-dom
/**
 * Awesome List README studio: publish a starred list as a README.md.
 *
 * Covers what a curator can do (title, grouping, ordering, options, outline,
 * copy, download), the safety defaults (private notes stay private, credentials
 * are masked, only GitHub links are written) and the accessibility contract
 * (dialog, tabs, keyboard, label-in-name, five locales).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState, type ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AWESOME_README_LOCALES,
  AWESOME_README_STRINGS,
  AwesomeReadmeStudioModal,
  awesomeByteLength,
  awesomeHeadingSlug,
  awesomeReadmeFilename,
  buildAwesomeReadme,
  createAwesomeSlugger,
  formatAwesomeSize,
  isValidAwesomeFullName,
  normalizeAwesomeReadmeResult,
  redactAwesomeSecrets,
  resolveAwesomeReadmeLocale,
  type AwesomeReadmeStudioOptions,
  type AwesomeReadmeStudioRepo,
  type AwesomeReadmeStudioResult,
} from "../src/components/AwesomeReadmeStudioModal";
import * as download from "../src/lib/download";

type Props = ComponentProps<typeof AwesomeReadmeStudioModal>;
type BuildOptions = Parameters<NonNullable<Props["onBuildReadme"]>>[0];

const en = AWESOME_README_STRINGS.en;

const REPOS: AwesomeReadmeStudioRepo[] = [
  {
    fullName: "rust-lang/rust",
    description: "The Rust programming language",
    language: "Rust",
    stars: 90000,
    topics: ["rust", "compiler"],
    license: "MIT",
    pushedAt: "2026-12-20T10:00:00.000Z",
  },
  {
    fullName: "tokio-rs/tokio",
    description: "An asynchronous runtime for Rust",
    language: "Rust",
    stars: 25000,
    topics: ["rust", "async"],
    license: "MIT",
    pushedAt: "2026-12-22T10:00:00.000Z",
  },
  {
    fullName: "denoland/deno",
    description: "A modern JavaScript runtime",
    language: "TypeScript",
    stars: 95000,
    topics: ["runtime"],
    license: "Apache-2.0",
    pushedAt: "2026-12-01T10:00:00.000Z",
  },
  {
    fullName: "vuejs/core",
    description: "The progressive JavaScript framework",
    language: "TypeScript",
    stars: 45000,
    topics: ["vue"],
    license: "MIT",
    pushedAt: "2026-12-18T10:00:00.000Z",
  },
  {
    fullName: "old/archived",
    description: "A project that is no longer maintained",
    language: "Rust",
    stars: 10,
    topics: ["rust"],
    archived: true,
    pushedAt: "2019-01-01T10:00:00.000Z",
  },
];

const BASE_OPTIONS: AwesomeReadmeStudioOptions = {
  title: "Awesome starred projects",
  subtitle: "",
  groupBy: "topic",
  sort: "stars_desc",
  includeToc: true,
  includeStarsAndLicense: true,
  excludeArchived: true,
  includePersonalNotes: false,
  locale: "en",
};

const COMPONENT_PATH = [
  "src/components/AwesomeReadmeStudioModal.tsx",
  "apps/web/src/components/AwesomeReadmeStudioModal.tsx",
]
  .map((root) => resolve(process.cwd(), root))
  .find((candidate) => existsSync(candidate));

const SOURCE = COMPONENT_PATH ? readFileSync(COMPONENT_PATH, "utf8") : "";

function renderModal(props: Partial<Props> = {}) {
  const onClose = vi.fn();
  const view = render(
    <AwesomeReadmeStudioModal open locale="en" repos={REPOS} onClose={onClose} {...props} />,
  );
  return { ...view, onClose };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const spy = vi.fn(writeText);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
  return spy;
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const checkbox = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const statusText = () => screen.getByTestId("awesome-readme-status").textContent ?? "";
const statsOf = () =>
  Object.fromEntries(
    [...screen.getByTestId("awesome-readme-stats").querySelectorAll("dt")].map((dt) => [
      dt.textContent ?? "",
      dt.nextElementSibling?.textContent ?? "",
    ]),
  );

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

const showMarkdown = (): string => {
  fireEvent.click(screen.getByRole("tab", { name: en.tabMarkdown }));
  return screen.getByTestId("awesome-readme-code").textContent ?? "";
};

const entryOrder = (markdown: string): string[] =>
  [...markdown.matchAll(/^- \[([^\]]+)\]\(https:\/\/github\.com\//gm)].map(
    (match) => match[1] ?? "",
  );

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("shell", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens as a named modal dialog", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("points aria-labelledby at the visible title", () => {
    renderModal();
    const dialog = screen.getByRole("dialog");
    const id = dialog.getAttribute("aria-labelledby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id as string)?.textContent).toBe(en.title);
  });

  it("closes on Escape", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button", () => {
    const { onClose } = renderModal();
    fireEvent.click(button(en.close));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the backdrop", () => {
    const { onClose } = renderModal();
    fireEvent.click(document.querySelector(".drawer-backdrop") as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the dialog and gives it back on close", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Publish
          </button>
          <AwesomeReadmeStudioModal
            open={open}
            locale="en"
            repos={REPOS}
            onClose={() => setOpen(false)}
          />
        </>
      );
    }
    render(<Host />);
    const opener = button("Publish");
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("gives every button an explicit type", () => {
    renderModal();
    for (const element of screen.getAllByRole("button")) {
      expect(element.getAttribute("type")).toBe("button");
    }
  });

  it("restores the safe defaults every time it opens", () => {
    const props = { locale: "en", repos: REPOS, onClose: () => undefined };
    const { rerender } = render(<AwesomeReadmeStudioModal open {...props} />);
    fireEvent.click(checkbox(en.includeNotes));
    expect(checkbox(en.includeNotes).checked).toBe(true);
    rerender(<AwesomeReadmeStudioModal open={false} {...props} />);
    rerender(<AwesomeReadmeStudioModal open {...props} />);
    expect(checkbox(en.includeNotes).checked).toBe(false);
    expect(checkbox(en.includeToc).checked).toBe(true);
    expect(checkbox(en.excludeArchived).checked).toBe(true);
  });
});

describe("title and subtitle", () => {
  it("uses the localised default title when the field is empty", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "",
      sections: [],
      repoCount: 0,
      sectionCount: 0,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 0,
    }));
    renderModal({ onBuildReadme });
    expect(onBuildReadme.mock.lastCall?.[0].title).toBe(en.defaultTitle);
  });

  it("uses the typed title", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "",
      sections: [],
      repoCount: 0,
      sectionCount: 0,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 0,
    }));
    renderModal({ onBuildReadme });
    fireEvent.change(screen.getByTestId("awesome-readme-title-input"), {
      target: { value: "My Awesome List" },
    });
    expect(onBuildReadme.mock.lastCall?.[0].title).toBe("My Awesome List");
  });

  it("trims the title and keeps the subtitle out when it is empty", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "",
      sections: [],
      repoCount: 0,
      sectionCount: 0,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 0,
    }));
    renderModal({ onBuildReadme });
    fireEvent.change(screen.getByTestId("awesome-readme-title-input"), {
      target: { value: "  Padded  " },
    });
    fireEvent.change(screen.getByTestId("awesome-readme-subtitle-input"), {
      target: { value: "   " },
    });
    expect(onBuildReadme.mock.lastCall?.[0].title).toBe("Padded");
    expect(onBuildReadme.mock.lastCall?.[0].subtitle).toBe("");
  });

  it("writes the title and the subtitle into the document", () => {
    renderModal();
    fireEvent.change(screen.getByTestId("awesome-readme-title-input"), {
      target: { value: "Cool Tools" },
    });
    fireEvent.change(screen.getByTestId("awesome-readme-subtitle-input"), {
      target: { value: "A short list" },
    });
    const markdown = showMarkdown();
    expect(markdown.startsWith("# Cool Tools")).toBe(true);
    expect(markdown).toContain("A short list");
  });
});

describe("grouping", () => {
  it("offers four grouping pills, one pressed at a time", () => {
    renderModal();
    const pills = [
      screen.getByTestId("awesome-readme-group-topic"),
      screen.getByTestId("awesome-readme-group-language"),
      screen.getByTestId("awesome-readme-group-list"),
      screen.getByTestId("awesome-readme-group-flat"),
    ];
    expect(pills.filter((pill) => pill.getAttribute("aria-pressed") === "true")).toHaveLength(1);
    expect(screen.getByTestId("awesome-readme-group-topic").getAttribute("aria-pressed")).toBe("true");
  });

  it("groups by topic by default", () => {
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: en.tabOutline }));
    const outline = screen.getByTestId("awesome-readme-outline");
    expect(within(outline).getAllByText("rust").length).toBeGreaterThan(0);
    expect(within(outline).getAllByText("vue").length).toBeGreaterThan(0);
    expect(screen.getByTestId("awesome-readme-outline-rust")).toBeTruthy();
  });

  it("groups by language", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("awesome-readme-group-language"));
    fireEvent.click(screen.getByRole("tab", { name: en.tabOutline }));
    const outline = screen.getByTestId("awesome-readme-outline");
    expect(within(outline).getAllByText("Rust").length).toBeGreaterThan(0);
    expect(within(outline).getAllByText("TypeScript").length).toBeGreaterThan(0);
  });

  it("groups by list", () => {
    renderModal({
      repos: [{ fullName: "a/b", topics: ["x"], collections: ["Reading list"] }],
    });
    fireEvent.click(screen.getByTestId("awesome-readme-group-list"));
    fireEvent.click(screen.getByRole("tab", { name: en.tabOutline }));
    expect(within(screen.getByTestId("awesome-readme-outline")).getAllByText("Reading list").length).toBeGreaterThan(0);
  });

  it("puts everything in one section when there is no grouping", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("awesome-readme-group-flat"));
    fireEvent.click(screen.getByRole("tab", { name: en.tabOutline }));
    const items = screen.getAllByTestId(/^awesome-readme-outline-/);
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain(en.allSection);
  });

  it("sends the grouping to an injected generator", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "- [a/b](https://github.com/a/b)",
      sections: [{ label: "x", anchor: "x", count: 1 }],
      repoCount: 1,
      sectionCount: 1,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 30,
    }));
    renderModal({ onBuildReadme });
    fireEvent.click(screen.getByTestId("awesome-readme-group-list"));
    expect(onBuildReadme.mock.lastCall?.[0].groupBy).toBe("list");
  });
});

describe("ordering", () => {
  it("offers three ordering pills, one pressed at a time", () => {
    renderModal();
    const pills = [
      screen.getByTestId("awesome-readme-sort-stars_desc"),
      screen.getByTestId("awesome-readme-sort-name_asc"),
      screen.getByTestId("awesome-readme-sort-recent_push"),
    ];
    expect(pills.filter((pill) => pill.getAttribute("aria-pressed") === "true")).toHaveLength(1);
  });

  it("sorts by stars, highest first", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("awesome-readme-group-flat"));
    expect(entryOrder(showMarkdown())).toEqual([
      "denoland/deno",
      "rust-lang/rust",
      "vuejs/core",
      "tokio-rs/tokio",
    ]);
  });

  it("sorts by name", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("awesome-readme-group-flat"));
    fireEvent.click(screen.getByTestId("awesome-readme-sort-name_asc"));
    expect(entryOrder(showMarkdown())).toEqual([
      "denoland/deno",
      "rust-lang/rust",
      "tokio-rs/tokio",
      "vuejs/core",
    ]);
  });

  it("sorts by the last push", () => {
    renderModal();
    fireEvent.click(screen.getByTestId("awesome-readme-group-flat"));
    fireEvent.click(screen.getByTestId("awesome-readme-sort-recent_push"));
    expect(entryOrder(showMarkdown())).toEqual([
      "tokio-rs/tokio",
      "rust-lang/rust",
      "vuejs/core",
      "denoland/deno",
    ]);
  });

  it("sends the ordering to an injected generator", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "- [a/b](https://github.com/a/b)",
      sections: [],
      repoCount: 1,
      sectionCount: 0,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 30,
    }));
    renderModal({ onBuildReadme });
    fireEvent.click(screen.getByTestId("awesome-readme-sort-recent_push"));
    expect(onBuildReadme.mock.lastCall?.[0].sort).toBe("recent_push");
  });
});

describe("options", () => {
  it("keeps the table of contents on by default", () => {
    renderModal();
    expect(checkbox(en.includeToc).checked).toBe(true);
    expect(showMarkdown()).toContain(`## ${en.contentsSection}`);
  });

  it("drops the table of contents when it is turned off", () => {
    renderModal();
    fireEvent.click(checkbox(en.includeToc));
    const markdown = showMarkdown();
    expect(markdown).not.toContain(`## ${en.contentsSection}`);
    expect(markdown).toContain("## rust");
  });

  it("shows the stars and the license by default", () => {
    renderModal();
    const markdown = showMarkdown();
    expect(markdown).toContain("★ 90k");
    expect(markdown).toContain(`\`MIT\``);
  });

  it("drops the stars and the license when they are turned off", () => {
    renderModal();
    fireEvent.click(checkbox(en.includeStarsLicense));
    const markdown = showMarkdown();
    expect(markdown).not.toContain("★");
    expect(markdown).not.toContain("MIT");
  });

  it("skips archived repositories by default", () => {
    renderModal();
    expect(showMarkdown()).not.toContain("old/archived");
    expect(statsOf()[en.statArchived]).toBe("1");
  });

  it("keeps archived repositories when they are asked for", () => {
    renderModal();
    fireEvent.click(checkbox(en.excludeArchived));
    expect(showMarkdown()).toContain("old/archived");
    expect(statsOf()[en.statArchived]).toBe("0");
  });

  it("keeps private notes off by default and warns about them", () => {
    renderModal();
    expect(checkbox(en.includeNotes).checked).toBe(false);
    expect(screen.getByText(en.includeNotesWarning)).toBeTruthy();
  });

  it("writes the private note only once it is asked for", () => {
    const repos: AwesomeReadmeStudioRepo[] = [
      { fullName: "a/b", description: "A project", personalNote: "My private remark" },
    ];
    renderModal({ repos });
    expect(showMarkdown()).not.toContain("My private remark");
    fireEvent.click(checkbox(en.includeNotes));
    expect(showMarkdown()).toContain("My private remark");
  });

  it("sends every option to an injected generator", () => {
    const onBuildReadme = vi.fn<(options: BuildOptions) => AwesomeReadmeStudioResult>(() => ({
      markdown: "- [a/b](https://github.com/a/b)",
      sections: [],
      repoCount: 1,
      sectionCount: 0,
      excludedArchivedCount: 0,
      maskedSecretCount: 0,
      byteLength: 30,
    }));
    renderModal({ onBuildReadme });
    expect(onBuildReadme.mock.lastCall?.[0]).toMatchObject({
      includeToc: true,
      includeStarsAndLicense: true,
      excludeArchived: true,
      includePersonalNotes: false,
      locale: "en",
    });
  });
});

describe("counters", () => {
  it("counts the entries and the sections", () => {
    renderModal();
    const stats = statsOf();
    expect(stats[en.statRepos]).toBe("4");
    expect(stats[en.statSections]).toBe("3");
  });

  it("shows a size that is never NaN and never Infinity", () => {
    renderModal();
    const size = statsOf()[en.statSize] ?? "";
    expect(size).not.toContain("NaN");
    expect(size).not.toContain("Infinity");
    expect(size).toMatch(/\d/);
  });

  it("counts the masked credentials", () => {
    const token = ["gh", "p", "_", "A1b2C3d4E5f6G7h8I9j0"].join("");
    renderModal({
      repos: [{ fullName: "a/b", description: `broken link ${token}` }],
    });
    expect(statsOf()[en.statMasked]).toBe("1");
    expect(screen.getByTestId("awesome-readme-mask-warning")).toBeTruthy();
  });

  it("shows no security notice when nothing was masked", () => {
    renderModal();
    expect(screen.queryByTestId("awesome-readme-mask-warning")).toBeNull();
  });

  it("survives a generator that returns nonsense", () => {
    renderModal({
      onBuildReadme: () =>
        ({
          markdown: "- [a/b](https://github.com/a/b)",
          sections: [],
          repoCount: Number.NaN,
          sectionCount: Number.POSITIVE_INFINITY,
          excludedArchivedCount: -4,
          maskedSecretCount: Number.NaN,
          byteLength: Number.NaN,
        }) as unknown as AwesomeReadmeStudioResult,
    });
    const stats = statsOf();
    expect(stats[en.statRepos]).toBe("0");
    expect(stats[en.statSections]).toBe("0");
    expect(stats[en.statSize]).not.toContain("NaN");
  });
});

describe("the two previews", () => {
  it("shows a tablist with two tabs", () => {
    renderModal();
    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });

  it("shows the outline with the section name, the anchor and the count", () => {
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: en.tabOutline }));
    const item = screen.getByTestId("awesome-readme-outline-rust");
    expect(item.textContent).toContain("rust");
    expect(item.textContent).toContain("2");
  });

  it("shows the raw Markdown without turning it into HTML", () => {
    renderModal();
    const markdown = showMarkdown();
    expect(markdown).toContain("# Awesome starred projects");
    expect(markdown).toContain("https://github.com/rust-lang/rust");
    expect(document.querySelector("img")).toBeNull();
  });

  it("moves to the next tab with ArrowRight", () => {
    renderModal();
    const outline = screen.getByRole("tab", { name: en.tabOutline });
    fireEvent.keyDown(outline, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: en.tabMarkdown }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("moves to the previous tab with ArrowLeft", () => {
    renderModal();
    fireEvent.keyDown(screen.getByRole("tab", { name: en.tabOutline }), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("tab", { name: en.tabMarkdown }), { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: en.tabOutline }).getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home and to the last with End", () => {
    renderModal();
    fireEvent.keyDown(screen.getByRole("tab", { name: en.tabOutline }), { key: "End" });
    expect(screen.getByRole("tab", { name: en.tabMarkdown }).getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.keyDown(screen.getByRole("tab", { name: en.tabMarkdown }), { key: "Home" });
    expect(screen.getByRole("tab", { name: en.tabOutline }).getAttribute("aria-selected")).toBe("true");
  });

  it("leaves the modified arrow keys to the browser", () => {
    renderModal();
    fireEvent.keyDown(screen.getByRole("tab", { name: en.tabOutline }), {
      key: "ArrowRight",
      altKey: true,
    });
    expect(screen.getByRole("tab", { name: en.tabOutline }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("keeps the tab and its panel connected", () => {
    renderModal();
    const tab = screen.getByRole("tab", { name: en.tabOutline });
    const controls = tab.getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    expect(document.getElementById(controls as string)?.getAttribute("role")).toBe("tabpanel");
  });
});

describe("copying", () => {
  it("hands the Markdown to the caller", async () => {
    const onCopy = vi.fn();
    renderModal({ onCopy });
    await click(button(en.copyButton));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy.mock.calls[0]?.[0]).toContain("# Awesome starred projects");
    expect(statusText()).toBe(en.copied);
  });

  it("falls back to the clipboard", async () => {
    const writeText = stubClipboard(async () => undefined);
    renderModal();
    await click(button(en.copyButton));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("# Awesome starred projects");
    expect(statusText()).toBe(en.copied);
  });

  it("withdraws the confirmation once an option changes the document", async () => {
    renderModal({ onCopy: () => undefined });
    await click(button(en.copyButton));
    expect(statusText()).toBe(en.copied);
    fireEvent.click(checkbox(en.includeToc));
    expect(statusText()).toBe("");
  });

  it("reports a failed copy", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    renderModal();
    await click(button(en.copyButton));
    expect(statusText()).toBe(en.copyFailed);
  });

  it("reports a copy that the caller refuses", async () => {
    renderModal({
      onCopy: () => {
        throw new Error("nope");
      },
    });
    await click(button(en.copyButton));
    expect(statusText()).toBe(en.copyFailed);
  });
});

describe("downloading", () => {
  it("hands a sanitized file name and the Markdown to the caller", async () => {
    const onDownload = vi.fn();
    renderModal({ onDownload });
    fireEvent.change(screen.getByTestId("awesome-readme-title-input"), {
      target: { value: "My Awesome List" },
    });
    await click(button(en.downloadButton));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload.mock.calls[0]?.[0]).toBe("awesome-my-awesome-list.md");
    expect(onDownload.mock.calls[0]?.[1]).toContain("# My Awesome List");
    expect(statusText()).toBe(en.downloaded);
  });

  it("falls back to a Blob download", async () => {
    const fallback = vi.spyOn(download, "downloadTextFile").mockImplementation(() => undefined);
    renderModal();
    await click(button(en.downloadButton));
    expect(fallback).toHaveBeenCalledTimes(1);
    const options = fallback.mock.calls[0]?.[0];
    expect(options?.filename).toBe("awesome-starred-projects.md");
    expect(options?.content).toContain("# Awesome starred projects");
    expect(statusText()).toBe(en.downloaded);
  });

  it("reports a failed download", async () => {
    renderModal({
      onDownload: () => {
        throw new Error("disk full");
      },
    });
    await click(button(en.downloadButton));
    expect(statusText()).toBe(en.downloadFailed);
  });

  it("shows the file name it will use", () => {
    renderModal();
    expect(screen.getByTestId("awesome-readme-filename").textContent).toContain(
      "awesome-starred-projects.md",
    );
  });
});

describe("empty and failed builds", () => {
  it("explains an empty library and disables both actions", () => {
    renderModal({ repos: [] });
    expect(screen.getByTestId("awesome-readme-empty")).toBeTruthy();
    expect(button(en.copyButton).disabled).toBe(true);
    expect(button(en.downloadButton).disabled).toBe(true);
  });

  it("says so when every repository is archived", () => {
    renderModal({ repos: REPOS.filter((repo) => repo.archived) });
    expect(screen.getByTestId("awesome-readme-empty").textContent).toContain(en.emptyArchivedHint);
    fireEvent.click(checkbox(en.excludeArchived));
    expect(screen.queryByTestId("awesome-readme-empty")).toBeNull();
  });

  it("recovers as soon as a repository shows up", () => {
    const props = { locale: "en", onClose: () => undefined } as const;
    const { rerender } = render(
      <AwesomeReadmeStudioModal open repos={[]} {...props} />,
    );
    expect(screen.getByTestId("awesome-readme-empty")).toBeTruthy();
    rerender(<AwesomeReadmeStudioModal open repos={REPOS} {...props} />);
    expect(screen.queryByTestId("awesome-readme-empty")).toBeNull();
    expect(button(en.downloadButton).disabled).toBe(false);
  });

  it("stays open and says so when the generator throws", () => {
    renderModal({
      onBuildReadme: () => {
        throw new Error("boom");
      },
    });
    expect(screen.getByRole("alert").textContent).toBe(en.buildFailed);
    expect(button(en.downloadButton).disabled).toBe(true);
  });

  it("treats a generator that returns nothing as a failure", () => {
    renderModal({
      onBuildReadme: () => undefined as unknown as AwesomeReadmeStudioResult,
    });
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("locales", () => {
  it.each(AWESOME_README_LOCALES)("renders the whole dialog in %s", (locale) => {
    const copy = AWESOME_README_STRINGS[locale];
    renderModal({ locale });
    expect(screen.getByRole("dialog", { name: copy.title }).lang).toBe(locale);
    expect(checkbox(copy.includeToc).checked).toBe(true);
    expect(checkbox(copy.includeNotes).checked).toBe(false);
    expect(button(copy.copyButton)).toBeTruthy();
    expect(button(copy.downloadButton)).toBeTruthy();
    expect(screen.getByRole("tablist", { name: copy.tabsLabel })).toBeTruthy();
  });

  it("has every string in every locale", () => {
    for (const locale of AWESOME_README_LOCALES) {
      const copy = AWESOME_README_STRINGS[locale];
      expect(Object.keys(copy).sort()).toEqual(Object.keys(en).sort());
      for (const text of Object.values(copy)) expect(text.trim()).not.toBe("");
      expect(copy.maskedWarning).toContain("{count}");
      expect(copy.outlineCount).toContain("{count}");
    }
  });

  it("falls back to English for an unknown locale", () => {
    renderModal({ locale: "fr-FR" });
    expect(screen.getByRole("dialog", { name: en.title })).toBeTruthy();
    expect(resolveAwesomeReadmeLocale(undefined)).toBe("en");
    expect(resolveAwesomeReadmeLocale("")).toBe("en");
    expect(resolveAwesomeReadmeLocale("xx")).toBe("en");
  });

  it("understands the regional and script tags", () => {
    expect(resolveAwesomeReadmeLocale("zh_Hant_HK")).toBe("zh-TW");
    expect(resolveAwesomeReadmeLocale("zh-Hans-TW")).toBe("zh-CN");
    expect(resolveAwesomeReadmeLocale("ja-JP")).toBe("ja");
    expect(resolveAwesomeReadmeLocale("ko-KR")).toBe("ko");
    expect(resolveAwesomeReadmeLocale("EN-GB")).toBe("en");
  });

  it("writes the localised section names", () => {
    renderModal({ locale: "zh-TW" });
    const markdown = showMarkdown();
    expect(markdown).toContain("# Awesome 收藏專案");
  });
});

describe("the fallback generator", () => {
  it("only accepts a plain owner/repo pair", () => {
    expect(isValidAwesomeFullName("rust-lang/rust")).toBe(true);
    expect(isValidAwesomeFullName("https://github.com/a/b")).toBe(false);
    expect(isValidAwesomeFullName("a/b/c")).toBe(false);
    expect(isValidAwesomeFullName("../etc/passwd")).toBe(false);
    expect(isValidAwesomeFullName("javascript:alert(1)")).toBe(false);
    expect(isValidAwesomeFullName("")).toBe(false);
  });

  it("writes the title, the contents and the sections", () => {
    const result = buildAwesomeReadme(REPOS, BASE_OPTIONS);
    expect(result.markdown.startsWith("# Awesome starred projects")).toBe(true);
    expect(result.markdown).toContain("## Contents");
    expect(result.markdown).toContain("- [rust](#rust)");
    expect(result.repoCount).toBe(4);
    expect(result.sectionCount).toBe(3);
  });

  it("only ever links to GitHub", () => {
    const result = buildAwesomeReadme(REPOS, BASE_OPTIONS);
    const links = [...result.markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1] ?? "");
    expect(links.length).toBeGreaterThan(0);
    const external = links.filter((link) => !link.startsWith("#"));
    expect(external.length).toBeGreaterThan(0);
    for (const link of external) expect(link.startsWith("https://github.com/")).toBe(true);
  });

  it("ignores a URL that tries to smuggle another host", () => {
    const result = buildAwesomeReadme(
      [{ fullName: "https://evil.example/a" as unknown as string }],
      BASE_OPTIONS,
    );
    expect(result.repoCount).toBe(0);
    expect(result.markdown).not.toContain("evil.example");
  });

  it("refuses a path traversal", () => {
    const result = buildAwesomeReadme([{ fullName: "../../etc/passwd" }], BASE_OPTIONS);
    expect(result.repoCount).toBe(0);
  });

  it("refuses a name that looks like a credential", () => {
    const token = ["gh", "p", "_", "A1b2C3d4E5f6G7h8I9j0"].join("");
    const result = buildAwesomeReadme([{ fullName: `${token}/repo` }], BASE_OPTIONS);
    expect(result.repoCount).toBe(0);
  });

  it("never writes a private note by default", () => {
    const result = buildAwesomeReadme(
      [{ fullName: "a/b", personalNote: "A private remark" }],
      BASE_OPTIONS,
    );
    expect(result.markdown).not.toContain("A private remark");
  });

  it("writes a private note only when it is asked for", () => {
    const result = buildAwesomeReadme([{ fullName: "a/b", personalNote: "A private remark" }], {
      ...BASE_OPTIONS,
      includePersonalNotes: true,
    });
    expect(result.markdown).toContain("A private remark");
  });

  it("masks a suspected credential and counts it", () => {
    const token = ["gh", "p", "_", "A1b2C3d4E5f6G7h8I9j0"].join("");
    const result = buildAwesomeReadme(
      [{ fullName: "a/b", description: `leaked ${token} here` }],
      BASE_OPTIONS,
    );
    expect(result.markdown).not.toContain(token);
    expect(result.markdown).toContain("redacted");
    expect(result.maskedSecretCount).toBe(1);
  });

  it("counts the archived repositories it left out", () => {
    const result = buildAwesomeReadme(REPOS, BASE_OPTIONS);
    expect(result.excludedArchivedCount).toBe(1);
    expect(result.markdown).not.toContain("old/archived");
  });

  it("keeps a topic named __proto__ an ordinary section", () => {
    const result = buildAwesomeReadme([{ fullName: "a/b", topics: ["__proto__"] }], BASE_OPTIONS);
    expect(result.sections[0]?.label).toBe("__proto__");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("keeps a list named constructor an ordinary section", () => {
    const result = buildAwesomeReadme(
      [{ fullName: "a/b", collections: ["constructor"] }],
      { ...BASE_OPTIONS, groupBy: "list" },
    );
    expect(result.sections[0]?.label).toBe("constructor");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("renders the same bytes for the same input", () => {
    const first = buildAwesomeReadme(REPOS, BASE_OPTIONS);
    const second = buildAwesomeReadme([...REPOS].reverse(), BASE_OPTIONS);
    expect(first.markdown).toBe(second.markdown);
    expect(first.byteLength).toBe(second.byteLength);
  });

  it("counts the UTF-8 bytes of the document", () => {
    const result = buildAwesomeReadme([{ fullName: "a/b", description: "café" }], BASE_OPTIONS);
    expect(result.byteLength).toBe(awesomeByteLength(result.markdown));
    expect(result.byteLength).toBeGreaterThan(result.markdown.length);
  });

  it("numbers the repeated anchors like GitHub", () => {
    const slug = createAwesomeSlugger();
    expect(slug("Rust")).toBe("rust");
    expect(slug("Rust")).toBe("rust-1");
    expect(slug("Rust")).toBe("rust-2");
    expect(awesomeHeadingSlug("C++ and C#")).toBe("c-and-c");
  });

  it("sanitizes the file name", () => {
    expect(awesomeReadmeFilename("My Awesome List")).toBe("awesome-my-awesome-list.md");
    expect(awesomeReadmeFilename("../../etc/passwd")).toBe("awesome-etc-passwd.md");
    expect(awesomeReadmeFilename("Awesome CLI")).toBe("awesome-cli.md");
    expect(awesomeReadmeFilename("Awesome")).toBe("awesome-readme.md");
    expect(awesomeReadmeFilename("Awesomeness")).toBe("awesome-awesomeness.md");
    expect(awesomeReadmeFilename("password=hunter2hunter2")).toBe("awesome-password-redacted.md");
    expect(awesomeReadmeFilename("   ")).toBe("awesome-readme.md");
    expect(awesomeReadmeFilename("收藏專案")).toBe("awesome-readme.md");
    expect(awesomeReadmeFilename("x".repeat(200)).length).toBeLessThan(80);
  });

  it("formats a size that never breaks", () => {
    expect(formatAwesomeSize(0)).toBe("0 B");
    expect(formatAwesomeSize(512)).toBe("512 B");
    expect(formatAwesomeSize(2048)).toBe("2.0 KB (2048 B)");
    expect(formatAwesomeSize(Number.NaN)).toBe("0 B");
    expect(formatAwesomeSize(Number.POSITIVE_INFINITY)).toBe("0 B");
  });

  it("masks the shapes it knows", () => {
    expect(redactAwesomeSecrets("hello").text).toBe("hello");
    expect(redactAwesomeSecrets("api_key = abcdefgh12345").masked).toBeGreaterThan(0);
    expect(redactAwesomeSecrets("api_key = abcdefgh12345").text).not.toContain("abcdefgh12345");
  });

  it("normalizes whatever a caller returns", () => {
    expect(normalizeAwesomeReadmeResult(undefined)).toBeNull();
    expect(normalizeAwesomeReadmeResult({ markdown: 42 })).toBeNull();
    const normalized = normalizeAwesomeReadmeResult({
      markdown: "hi",
      sections: [{ label: "x", anchor: "x", count: 1 }],
      repoCount: Number.NaN,
      sectionCount: 2,
      excludedArchivedCount: -1,
      maskedSecretCount: Number.POSITIVE_INFINITY,
      byteLength: 10,
    });
    expect(normalized?.repoCount).toBe(0);
    expect(normalized?.sectionCount).toBe(2);
    expect(normalized?.excludedArchivedCount).toBe(0);
    expect(normalized?.maskedSecretCount).toBe(0);
    expect(normalized?.byteLength).toBe(10);
  });
});

describe("safety and accessibility", () => {
  it("never injects HTML", () => {
    expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  });

  it("never hardcodes a colour", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(SOURCE).not.toMatch(/\brgba?\(/);
    expect(SOURCE).not.toMatch(/\bhsla?\(/);
  });

  it("does not reach into the core engine", () => {
    expect(SOURCE).not.toMatch(/@asterism\/core/);
  });

  it("renders a hostile description as plain text", () => {
    renderModal({
      repos: [{ fullName: "a/b", description: "<img src=x onerror=\"alert(1)\">" }],
    });
    const markdown = showMarkdown();
    expect(markdown).toContain("alert(1)");
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });

  it("keeps the visible label inside every accessible name (WCAG 2.5.3)", () => {
    renderModal();
    const labelled = document.querySelectorAll(
      "button[aria-label], input[aria-label], select[aria-label], textarea[aria-label], a[aria-label]",
    );
    expect(labelled.length).toBeGreaterThan(0);
    for (const element of labelled) {
      const label = element.getAttribute("aria-label") ?? "";
      const visible = (element.textContent ?? "").trim();
      expect(label).not.toBe("");
      if (visible) expect(label).toContain(visible);
    }
  });

  it("labels every option checkbox", () => {
    renderModal();
    for (const name of [
      en.includeToc,
      en.includeStarsLicense,
      en.excludeArchived,
      en.includeNotes,
    ]) {
      const control = screen.getByRole("checkbox", { name });
      const label = document.querySelector(`label[for="${control.id}"]`);
      expect(label?.textContent).toContain(name);
    }
  });

  it("keeps the layout inside a 390px screen", () => {
    expect(SOURCE).toContain("overflow-x-hidden");
    expect(SOURCE).toContain("min-w-0");
    const widths = [...SOURCE.matchAll(/min-w-\[(\d+)px\]/g)].map((match) => Number(match[1]));
    for (const width of widths) expect(width).toBeLessThanOrEqual(390);
  });
});
