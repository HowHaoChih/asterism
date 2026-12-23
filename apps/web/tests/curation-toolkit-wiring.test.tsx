// @vitest-environment happy-dom
/** Reading queue, article scout and comparison export, reached through the real App. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/i18n";

const store = vi.hoisted(() => ({ state: null as unknown, saved: [] as unknown[] }));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async (state: unknown) => {
        store.saved.push(state);
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async () => ({ status: 500, headers: {}, text: "" }),
    },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { paletteActions } = await import("../src/components/CommandPalette");
const { ARTICLE_SCOUT_LABEL, READING_QUEUE_LABEL } = await import("../src/lib/curationLabels");
const { MAX_READING_QUEUE_ITEMS, readReadingQueue, upsertReadingQueueItem, writeReadingQueue } =
  await import("../src/lib/readingQueue");
const { blankRepo } = await import("../src/store/quickCapture");
const { CompareDialog } = await import("../src/views/library/CompareDialog");
await preloadLazyViews();

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const lastSaved = () => store.saved.at(-1) as AsterismState | undefined;
const toast = () => screen.getByTestId("toast-region").textContent;

beforeEach(() => {
  localStorage.clear();
  store.saved = [];
  const base = createDemoState();
  store.state = { ...base, config: { ...base.config, uiLanguage: "en" } };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

async function runPalette(query: string, key: string) {
  fireEvent.click(screen.getByTestId("open-command-palette"));
  const palette = await screen.findByTestId("command-palette");
  fireEvent.change(within(palette).getByRole("combobox"), { target: { value: query } });
  const option = within(palette).getAllByRole("option")[0]!;
  expect(option.dataset.key).toBe(key);
  fireEvent.click(option);
}

describe("palette entries", () => {
  it.each(LOCALES)("names both tools in %s and keeps English searchable", (locale) => {
    const actions = new Map(paletteActions(locale).map((action) => [action.id, action]));
    expect(actions.get("scout")).toMatchObject({
      label: ARTICLE_SCOUT_LABEL[locale],
      keywords: ARTICLE_SCOUT_LABEL.en,
    });
    expect(actions.get("queue")).toMatchObject({
      label: READING_QUEUE_LABEL[locale],
      keywords: READING_QUEUE_LABEL.en,
    });
  });
});

describe("reading queue", () => {
  const entry = () => screen.getByTestId("open-reading-queue");
  const add = (value: string) => {
    fireEvent.change(screen.getByRole("combobox", { name: "Add a project" }), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
  };

  it("adds, stages and saves projects, and counts the unfinished ones in the sidebar", async () => {
    await openApp();
    expect(entry().textContent).toBe("Reading queue");
    fireEvent.click(entry());
    await screen.findByTestId("reading-queue-drawer");

    add("https://github.com/acme/rocket");
    add("acme/boat");
    expect(readReadingQueue().map((item) => item.fullName)).toEqual(["acme/boat", "acme/rocket"]);
    expect(entry().textContent).toBe("Reading queue2");

    add("ACME/Rocket");
    expect(screen.getByRole("alert").textContent).toContain("already in the queue");
    add("https://evil.example/acme/rocket");
    expect(screen.getByRole("alert").textContent).toContain("Enter owner/repo");
    expect(readReadingQueue()).toHaveLength(2);

    const row = screen
      .getAllByTestId("reading-queue-item")
      .find((item) => item.dataset.fullname === "acme/boat")!;
    fireEvent.click(within(row).getByRole("button", { name: "Done" }));
    expect(entry().textContent).toBe("Reading queue1");
    fireEvent.click(screen.getByTestId("reading-queue-clear-completed"));
    expect(readReadingQueue().map((item) => item.fullName)).toEqual(["acme/rocket"]);
  });

  it("restores the saved queue, opens from the palette and hands a project to the drawer", async () => {
    const known = Object.keys((store.state as AsterismState).repos)[0]!;
    writeReadingQueue(upsertReadingQueueItem([], { fullName: known }));
    await openApp();
    expect(entry().textContent).toBe("Reading queue1");
    await runPalette("reading queue", "queue");
    const drawer = await screen.findByTestId("reading-queue-drawer");
    fireEvent.click(within(drawer).getByRole("button", { name: known }));
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe(known);
  });

  it("never drops an unfinished project to make room", async () => {
    let items = readReadingQueue();
    for (let i = 0; i < MAX_READING_QUEUE_ITEMS; i++) {
      items = upsertReadingQueueItem(items, { fullName: `acme/project-${i}` });
    }
    writeReadingQueue(items);
    await openApp();
    fireEvent.click(entry());
    await screen.findByTestId("reading-queue-drawer");
    add("acme/one-more");
    expect(screen.getByRole("alert").textContent).toContain("full");
    expect(readReadingQueue().some((item) => item.fullName === "acme/project-0")).toBe(true);
  });

  it("follows a change made in another tab", async () => {
    await openApp();
    writeReadingQueue(upsertReadingQueueItem([], { fullName: "acme/rocket" }));
    fireEvent(window, new StorageEvent("storage", { key: "asterism:reading-queue" }));
    await waitFor(() => expect(entry().textContent).toBe("Reading queue1"));
  });
});

describe("article scout", () => {
  const paste = (value: string) =>
    fireEvent.change(screen.getByTestId("article-scout-input"), { target: { value } });

  it("opens from People, saves the picked repositories and follows the picked curators", async () => {
    await openApp();
    fireEvent.click(screen.getByTestId("nav-people"));
    fireEvent.click(await screen.findByTestId("open-article-scout"));
    await screen.findByTestId("article-scout-dialog");
    paste("Try https://github.com/acme/rocket and https://github.com/other/boat today.");

    fireEvent.click(screen.getByTestId("article-scout-repo-checkbox-acme/rocket"));
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    await waitFor(() => expect(toast()).toContain("Saved to Library: 1"));
    await waitFor(() => expect(lastSaved()?.decisions["acme/rocket"]?.decision).toBe("keep"));
    expect(lastSaved()?.decisions["other/boat"]).toBeUndefined();

    // Asked for again: nothing new, and both messages say so.
    await waitFor(() =>
      expect(screen.getByTestId("article-scout-add-repos")).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByTestId("article-scout-add-repos"));
    await waitFor(() => expect(toast()).toContain("Already there"));
    await waitFor(() =>
      expect(screen.getByTestId("article-scout-status").textContent).toBe("Added 0 repos."),
    );

    fireEvent.click(screen.getByTestId("article-scout-tab-curators"));
    fireEvent.click(screen.getByTestId("article-scout-curator-checkbox-acme"));
    fireEvent.click(screen.getByTestId("article-scout-curator-checkbox-other"));
    fireEvent.click(screen.getByTestId("article-scout-follow-curators"));
    await waitFor(() => expect(toast()).toContain("Curators added to your list: 2"));
    await waitFor(() =>
      expect(lastSaved()?.config.tastemakers.map((person) => person.login)).toEqual(
        expect.arrayContaining(["acme", "other"]),
      ),
    );
  });

  it("opens from the palette and is offered on the Discover tab, not on Taste", async () => {
    await openApp();
    await runPalette("scout", "scout");
    fireEvent.click(await screen.findByTestId("article-scout-close"));
    expect(screen.queryByTestId("article-scout-dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("nav-people"));
    fireEvent.click(await screen.findByRole("tab", { name: /Discover/ }));
    screen.getByTestId("open-article-scout");
    fireEvent.click(document.getElementById("people-tab-taste")!);
    expect(screen.queryByTestId("open-article-scout")).toBeNull();
  });
});

describe("comparison export", () => {
  const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
    ...blankRepo(fullName),
    stars: 10,
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    license: "MIT",
    ...patch,
  });
  const renderDialog = (locale: SupportedLocale, repos: Repo[]) => {
    document.documentElement.lang = locale;
    render(
      <CompareDialog
        tr={(key, params) => t(locale, key, params)}
        title="tools"
        repos={repos}
        events={[]}
        tastemakers={[]}
        onClose={() => {}}
      />,
    );
    return within(screen.getByTestId("compare-export"));
  };
  const stubClipboard = (writeText: (text: string) => Promise<void>) =>
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);

  it.each([
    ["zh-TW", "複製", "下載"],
    ["zh-CN", "复制", "下载"],
    ["en", "Copy", "Download"],
    ["ja", "コピー", "ダウンロード"],
    ["ko", "복사", "다운로드"],
  ] as const)("copies the chosen format and says so (%s)", async (locale, copy, download) => {
    const written: string[] = [];
    stubClipboard(async (text) => void written.push(text));
    const bar = renderDialog(locale, [repo("acme/one"), repo("acme/two", { stars: 5 })]);
    bar.getByRole("button", { name: `${download} Markdown` });
    fireEvent.click(bar.getByRole("button", { name: `${copy} Markdown` }));
    await waitFor(() =>
      expect(bar.getByRole("status").textContent).toBe(t(locale, "library.copied")),
    );
    expect(written[0]).toContain("| acme/one | acme/two |");

    fireEvent.click(bar.getByRole("button", { name: "JSON" }));
    fireEvent.click(bar.getByRole("button", { name: `${copy} JSON` }));
    await waitFor(() => expect(written).toHaveLength(2));
    const parsed = JSON.parse(written[1]!);
    expect(parsed).toMatchObject({ locale, repoCount: 2 });
    expect(parsed.repos[0]).not.toHaveProperty("personalNote");
  });

  it("reports a failed copy and keeps unknown counts out of the table", async () => {
    let attempted = "";
    stubClipboard(async (text) => {
      attempted = text;
      throw new Error("denied");
    });
    const bar = renderDialog("en", [repo("acme/one"), blankRepo("acme/unknown")]);
    fireEvent.click(bar.getByRole("button", { name: "Copy Markdown" }));
    await waitFor(() =>
      expect(bar.getByRole("status").textContent).toBe(t("en", "library.copyFailed")),
    );
    expect(attempted).toContain("| Stars | 10 |  |");
    expect(attempted).not.toMatch(/Forks|Open issues/);
  });

  it("downloads a CSV file that spreadsheets read as UTF-8", async () => {
    const blobs: Blob[] = [];
    const names: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:test";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const bar = renderDialog("en", [repo("acme/one"), repo("acme/two")]);
    fireEvent.click(bar.getByRole("button", { name: "CSV" }));
    fireEvent.click(bar.getByRole("button", { name: "Download CSV" }));
    expect(names[0]).toMatch(/^asterism-comparison-\d{4}-\d{2}-\d{2}\.csv$/);
    expect([...new Uint8Array(await blobs[0]!.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
