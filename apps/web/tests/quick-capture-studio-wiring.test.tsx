// @vitest-environment happy-dom
/** The Quick Capture studio in the real App: from the palette to what is saved. */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  state: null as unknown,
  saved: [] as unknown[],
  requests: [] as string[],
}));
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
      request: async ({ url }: { url: string }) => {
        store.requests.push(url);
        return { status: 500, headers: {}, text: "" };
      },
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
const { QUICK_CAPTURE_STUDIO_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions, searchCommandPalette } = await import("../src/components/CommandPalette");
const { QUICK_CAPTURE_STUDIO_STRINGS } = await import("../src/components/quickCaptureStudioStrings");
const { QuickCaptureModal, readQuickCaptureTags } = await import("../src/components/QuickCaptureModal");
const { addCapturedToQueue } = await import("../src/components/QuickCaptureHost");
const { applyQuickCapture } = await import("../src/store/quickCapture");
const { MAX_READING_QUEUE_ITEMS, readReadingQueue, setReadingQueueStatus, upsertReadingQueueItem, writeReadingQueue } =
  await import("../src/lib/readingQueue");
await preloadLazyViews();

const ID = "quick-capture-studio";
const NOW = "2026-12-20T10:00:00.000Z";
const queueOf = (...names: string[]) =>
  names.reduceRight((queue, fullName) => upsertReadingQueueItem(queue, { fullName }), readReadingQueue(null));

/** The demo, with one project kept and one skipped. */
function demo(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, uiLanguage: "en" },
    decisions: {
      ...base.decisions,
      "acme/kept": { repo: "acme/kept", decision: "keep", decidedAt: NOW, note: "mine", tags: ["own"] },
      "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: NOW },
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  store.saved = [];
  store.requests = [];
  store.state = demo();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const lastSaved = () => store.saved.at(-1) as AsterismState | undefined;
const input = () => screen.getByTestId(`${ID}-input`) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const rows = () =>
  Object.fromEntries(
    screen.queryAllByTestId(`${ID}-row`).map((row) => [row.dataset.repo, row.dataset.state]),
  );
const row = (name: string) =>
  screen.getAllByTestId(`${ID}-row`).find(({ dataset }) => dataset.repo === name)!;
const status = () => screen.getByTestId(`${ID}-status`).textContent;
const addButton = () => screen.getByTestId(`${ID}-add`) as HTMLButtonElement;
const toast = () => screen.getByTestId("toast-region").textContent;
const toQueue = () => fireEvent.click(screen.getByRole("radio", { name: "Reading queue" }));
const trigger = () => screen.getByTestId("open-command-palette");

async function openStudio(query = "capture studio") {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  trigger().focus();
  fireEvent.click(trigger());
  const palette = await screen.findByTestId("command-palette");
  const field = within(palette).getByRole("combobox");
  fireEvent.change(field, { target: { value: query } });
  expect(within(palette).getAllByRole("option")[0]!.dataset.key).toBe("capture-studio");
  fireEvent.keyDown(field, { key: "Enter" });
  return screen.findByTestId(ID);
}

describe("the palette command", () => {
  it.each(SUPPORTED_LOCALES)("has a name in %s and stays searchable in English", (locale) => {
    const action = paletteActions(locale).find(({ id }) => id === "capture-studio")!;
    expect(action.label).toBe(QUICK_CAPTURE_STUDIO_LABEL[locale]);
    expect(action.keywords).toContain(QUICK_CAPTURE_STUDIO_LABEL.en);
  });

  it("leaves the plain quick capture first for its own name", () => {
    const found = searchCommandPalette("quick capture", {
      actions: paletteActions("en"),
      repos: {},
      events: [],
      decisions: {},
      tastemakers: [],
      me: "",
    }).actions.map(({ id }) => id);
    expect(found.slice(0, 2)).toEqual(["capture", "capture-studio"]);
  });
});

describe("the studio in the app", () => {
  it("opens with the focus in the field, and Escape returns to the opener", async () => {
    const dialog = await openStudio();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(input());
    expect(status()).toBe(QUICK_CAPTURE_STUDIO_STRINGS.en.empty);
    expect(addButton().disabled).toBe(true);
    fireEvent.keyDown(input(), { key: "Escape", isComposing: true });
    expect(screen.queryByTestId(ID)).not.toBeNull();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByTestId(ID)).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("previews a mixed text and marks what needs a decision", async () => {
    await openStudio();
    type(
      [
        "- [Rocket](https://github.com/acme/rocket) - Fast planner #db",
        "- https://github.com/ACME/Rocket/issues/7",
        "- https://github.com/Acme/Kept",
        "- acme/skipped",
        "maybe acme/boat too",
        "https://github.com/settings/tokens and https://gitlab.com/a/b",
      ].join("\n"),
    );
    await waitFor(() =>
      expect(rows()).toEqual({
        "acme/rocket": "picked",
        "Acme/Kept": "there",
        "acme/skipped": "open",
        "acme/boat": "open",
      }),
    );
    expect(status()).toBe("4 repositories found · 1 already there · 1 to check");
    expect(row("acme/rocket").textContent).toContain("Fast planner #db");
    expect(row("acme/rocket").textContent).toContain("Issue #7");
    expect(row("acme/skipped").textContent).toContain("Skipped before");
    expect(row("acme/boat").textContent).toContain("Check the name");
    expect(within(row("Acme/Kept")).getByRole("checkbox").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId(`${ID}-notices`).textContent).toContain("takes the skip back");
    const skipped = screen.getByTestId(`${ID}-skipped`);
    expect(skipped.textContent).toContain("2 links left out");
    expect(skipped.textContent).toContain("A GitHub page, but no repository");
    expect(skipped.textContent).toContain("Not on github.com");
    expect(addButton().textContent).toBe("Add to library (1)");
  });

  it("saves notes and tags per repository to the library, and requests nothing", async () => {
    await openStudio();
    type("- acme/rocket - Fast planner #db\n- acme/boat\n- acme/plane\n- acme/kept - other");
    await waitFor(() => expect(Object.keys(rows())).toHaveLength(4));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/plane" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit the note of acme/boat" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Private note for acme/boat" }), {
      target: { value: " try <b>this</b> " },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Tags for acme/boat" }), {
      target: { value: "#cli, sea" },
    });
    fireEvent.change(screen.getByTestId(`${ID}-shared-tags`), { target: { value: "inbox, DB" } });
    fireEvent.click(addButton());

    expect(screen.queryByTestId(ID)).toBeNull();
    expect(toast()).toContain("Saved to Library: 2");
    await waitFor(() => expect(lastSaved()?.decisions["acme/boat"]).toBeDefined());
    const { decisions } = lastSaved()!;
    expect(decisions["acme/rocket"]).toMatchObject({ decision: "keep", note: "Fast planner", tags: ["inbox", "DB"] });
    expect(decisions["acme/boat"]).toMatchObject({ note: "try <b>this</b>", tags: ["inbox", "DB", "cli", "sea"] });
    expect(decisions["acme/plane"]).toBeUndefined();
    expect(decisions["acme/kept"]).toMatchObject({ note: "mine", tags: ["own"] });
    expect(store.requests.filter((url) => url.includes("acme"))).toEqual([]);
  });

  it("takes a skip back only when asked to", async () => {
    await openStudio();
    type("acme/skipped\nacme/rocket");
    await waitFor(() => expect(rows()).toEqual({ "acme/skipped": "open", "acme/rocket": "picked" }));
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(addButton().textContent).toBe("Add to library (2)");
    fireEvent.click(screen.getByRole("button", { name: "Select none" }));
    expect(addButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/skipped" }));
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(lastSaved()?.decisions["acme/skipped"]?.decision).toBe("keep"));
    expect(lastSaved()?.decisions["acme/rocket"]).toBeUndefined();
  });

  it("adds to the reading queue with goals, and leaves the library alone", async () => {
    writeReadingQueue(queueOf("acme/queued"));
    await openStudio();
    type("acme/rocket - read its scheduler #db\nacme/queued - new goal\nacme/kept\nacme/.github\nacme/skipped");
    toQueue();
    await waitFor(() =>
      expect(rows()).toEqual({
        "acme/rocket": "picked",
        "acme/queued": "there",
        "acme/kept": "picked",
        "acme/.github": "unsupported",
        "acme/skipped": "picked",
      }),
    );
    expect(row("acme/.github").textContent).toContain("Cannot be queued");
    expect(screen.queryByTestId(`${ID}-shared-tags`)).toBeNull();
    fireEvent.click(addButton());
    expect(toast()).toContain("Added to your reading queue: 3");
    expect(readReadingQueue().map(({ fullName, goalNote }) => [fullName, goalNote])).toEqual([
      ["acme/rocket", "read its scheduler"],
      ["acme/kept", ""],
      ["acme/skipped", ""],
      ["acme/queued", ""],
    ]);
    expect(lastSaved()?.decisions["acme/skipped"]?.decision ?? "skip").toBe("skip");
    expect(lastSaved()?.decisions["acme/rocket"]).toBeUndefined();
  });

  it("says how much room the queue has, and adds no more than that", async () => {
    writeReadingQueue(queueOf(...Array.from({ length: MAX_READING_QUEUE_ITEMS - 2 }, (_, i) => `old/r${i}`)));
    await openStudio();
    type("acme/a\nacme/b\nacme/c");
    toQueue();
    await waitFor(() => expect(addButton().textContent).toBe("Add to queue (2)"));
    expect(screen.getByTestId(`${ID}-notices`).textContent).toBe(
      "The reading queue has room for 2. The last 1 selected will not be added.",
    );
    fireEvent.click(addButton());
    const names = readReadingQueue().map(({ fullName }) => fullName);
    expect(names).toHaveLength(MAX_READING_QUEUE_ITEMS);
    expect(names.slice(0, 3)).toEqual(["acme/a", "acme/b", "old/r0"]);
  });

  it("does not claim a save that the browser refused", async () => {
    await openStudio();
    type("acme/rocket");
    toQueue();
    await waitFor(() => expect(addButton().disabled).toBe(false));
    const real = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => real.getItem(key),
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    fireEvent.click(addButton());
    expect(toast()).toContain("could not save it");
  });

  it("explains a text without repositories and clears back into the field", async () => {
    await openStudio();
    type("just and/or some words");
    await waitFor(() => expect(status()).toBe("There is no GitHub repository in this text."));
    expect(addButton().disabled).toBe(true);
    const clear = screen.getByTestId(`${ID}-clear`);
    clear.focus();
    fireEvent.click(clear);
    expect(input().value).toBe("");
    expect(document.activeElement).toBe(input());
  });

  it("pastes from the clipboard behind the text, or says why it cannot", async () => {
    await openStudio();
    const readText = vi.fn().mockResolvedValueOnce("acme/rocket").mockResolvedValueOnce("acme/boat");
    vi.stubGlobal("navigator", new Proxy(navigator, {
      get: (target, key) => (key === "clipboard" ? { readText } : Reflect.get(target, key)),
    }));
    const paste = screen.getByTestId(`${ID}-paste`);
    fireEvent.click(paste);
    await waitFor(() => expect(input().value).toBe("acme/rocket"));
    fireEvent.click(paste);
    await waitFor(() => expect(input().value).toBe("acme/rocket\nacme/boat"));
    readText.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    fireEvent.click(paste);
    expect((await screen.findByRole("alert")).textContent).toContain("does not allow reading the clipboard");
    expect(input().value).toBe("acme/rocket\nacme/boat");
    type("acme/rocket");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the text on a stray click, and closes an empty studio", async () => {
    await openStudio();
    const backdrop = screen.getByTestId(`${ID}-backdrop`);
    const press = () => {
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);
    };
    type("acme/rocket");
    press();
    expect(screen.queryByTestId(ID)).not.toBeNull();
    type("");
    press();
    expect(screen.queryByTestId(ID)).toBeNull();
  });
});

describe("the dialog on its own", () => {
  const props = {
    locale: "en",
    libraryKeys: new Set<string>(),
    skippedKeys: new Set<string>(),
    queueKeys: new Set<string>(),
    queueRoom: 25,
    canQueue: () => true,
    onAdd: vi.fn(),
    onClose: vi.fn(),
  };

  it("mounts a long list page by page, and adds all of it", async () => {
    const onAdd = vi.fn();
    render(<QuickCaptureModal {...props} onAdd={onAdd} />);
    type(Array.from({ length: 520 }, (_, i) => `acme/r${i}`).join("\n"));
    await waitFor(() => expect(status()).toBe("500 repositories found"));
    expect(screen.getByTestId(`${ID}-notices`).textContent).toContain("20 more are not shown");
    expect(screen.getAllByTestId(`${ID}-row`)).toHaveLength(80);
    fireEvent.click(screen.getByTestId(`${ID}-more`));
    expect(screen.getAllByTestId(`${ID}-row`)).toHaveLength(160);
    fireEvent.click(addButton());
    expect(onAdd.mock.calls[0]![1]).toHaveLength(500);
  });

  it("shows markup as text and masks tokens", async () => {
    render(<QuickCaptureModal {...props} />);
    const token = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
    type(`acme/rocket - <img src=x onerror=alert(1)> ${token}`);
    await waitFor(() => expect(rows()).toEqual({ "acme/rocket": "picked" }));
    const list = screen.getByTestId(`${ID}-list`);
    expect(list.querySelector("img")).toBeNull();
    expect(list.textContent).toContain("<img src=x");
    expect(list.innerHTML).not.toContain(token);
    expect(screen.getByTestId(`${ID}-notices`).textContent).toContain("masked");
    expect(within(list).getByRole("link").getAttribute("href")).toBe("https://github.com/acme/rocket");
  });

  it("shows an error of the host and keeps the text", async () => {
    render(
      <QuickCaptureModal
        {...props}
        onAdd={() => {
          throw new Error("disk");
        }}
      />,
    );
    type("acme/rocket");
    await waitFor(() => expect(addButton().disabled).toBe(false));
    fireEvent.click(addButton());
    expect(screen.getByRole("alert").textContent).toBe("That did not work. Please try again.");
    expect(input().value).toBe("acme/rocket");
  });

  it("falls back to English for an unknown language", () => {
    render(<QuickCaptureModal {...props} locale="fr" />);
    expect(screen.getByRole("dialog", { name: "Quick capture studio" }).getAttribute("lang")).toBe("en");
  });

  it.each(SUPPORTED_LOCALES)("has every text in %s", (locale) => {
    const flat = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : typeof value === "function"
          ? [(value as (...args: unknown[]) => string)("7", "9")]
          : Object.values(value as object).flatMap(flat);
    const texts = flat(QUICK_CAPTURE_STUDIO_STRINGS[locale]);
    expect(texts).toHaveLength(flat(QUICK_CAPTURE_STUDIO_STRINGS.en).length);
    for (const text of texts) expect(text.trim()).not.toBe("");
    render(<QuickCaptureModal {...props} locale={locale} />);
    expect(screen.getByRole("dialog", { name: QUICK_CAPTURE_STUDIO_STRINGS[locale].title })).toBeTruthy();
  });

  it("reads tag fields", () => {
    expect(readQuickCaptureTags(" #ai, AI，cli、 , ##db ")).toEqual(["ai", "cli", "db"]);
    expect(readQuickCaptureTags(Array.from({ length: 30 }, (_, i) => `t${i}`).join(","))).toHaveLength(8);
  });

  it("uses design tokens only and never raw HTML", () => {
    for (const file of ["QuickCaptureModal.tsx", "QuickCaptureHost.tsx"]) {
      const source = readFileSync(`src/components/${file}`, "utf8");
      expect(source, file).not.toMatch(/dangerouslySetInnerHTML|#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i);
    }
  });
});

describe("saving", () => {
  it("adds own notes and tags on top of the shared and earlier ones", () => {
    const { state, added } = applyQuickCapture(
      demo(),
      {
        fullNames: ["acme/Skipped", "acme/rocket"],
        destination: "library",
        tags: ["inbox"],
        note: "shared",
        details: new Map([["acme/skipped", { note: "own", tags: ["Inbox", "db"] }]]),
      },
      NOW,
    );
    expect(added).toEqual(["acme/skipped", "acme/rocket"]);
    expect(state.decisions["acme/skipped"]).toMatchObject({ note: "shared\nown", tags: ["inbox", "db"] });
    expect(state.decisions["acme/rocket"]).toMatchObject({ note: "shared", tags: ["inbox"] });
  });

  it("never replaces a project of the queue, and lets finished ones make room", () => {
    let queue = queueOf(...Array.from({ length: MAX_READING_QUEUE_ITEMS }, (_, i) => `old/r${i}`));
    queue = setReadingQueueStatus(upsertReadingQueueItem(queue, { fullName: "old/r1", goalNote: "keep" }), "old/r0", "done");
    const result = addCapturedToQueue(
      queue,
      [
        { fullName: "OLD/R1", note: "other" },
        { fullName: "acme/a", note: "goal" },
        { fullName: "acme/b", note: "" },
      ],
      NOW,
    );
    expect(result).toMatchObject({ added: ["acme/a"], leftOut: 1 });
    expect(result.items).toHaveLength(MAX_READING_QUEUE_ITEMS);
    expect(result.items[0]).toMatchObject({ fullName: "acme/a", goalNote: "goal" });
    expect(result.items.find(({ fullName }) => fullName === "old/r1")?.goalNote).toBe("keep");
    expect(result.items.some(({ fullName }) => fullName === "old/r0")).toBe(false);
  });
});
