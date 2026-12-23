// @vitest-environment happy-dom
/**
 * Reading queue: the persistence engine plus the drawer that renders it.
 *
 * The engine tests care about damage control (broken payloads, hostile keys, a
 * storage that throws); the drawer tests care about what the reader sees and
 * can do: progress, filters, stages, order, notes and keyboard exit.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  MAX_READING_QUEUE_ITEMS,
  READING_QUEUE_STORAGE_KEY,
  clearCompletedReadingQueue,
  isValidReadingQueueFullName,
  normalizeReadingQueueGoalNote,
  readReadingQueue,
  removeReadingQueueItem,
  reorderReadingQueueItem,
  setReadingQueueStatus,
  upsertReadingQueueItem,
  writeReadingQueue,
  type ReadingQueueEntry,
} from "../src/lib/readingQueue";
import {
  READING_QUEUE_LOCALES,
  READING_QUEUE_STRINGS,
  ReadingQueueDrawer,
  resolveReadingQueueLocale,
  type ReadingQueueDrawerProps,
} from "../src/components/ReadingQueueDrawer";

afterEach(() => {
  cleanup();
});

const NOW = "2026-12-24T02:11:00.000Z";

function entry(
  fullName: string,
  status: ReadingQueueEntry["status"] = "queued",
  goalNote = "",
): ReadingQueueEntry {
  return {
    fullName,
    status,
    goalNote,
    addedAt: NOW,
    updatedAt: NOW,
  };
}

function memoryStore() {
  const map = new Map<string, string>();
  return {
    storage: {
      getItem: (key: string): string | null => map.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        map.set(key, value);
      },
    },
    raw: (): string | null => map.get(READING_QUEUE_STORAGE_KEY) ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* readingQueue.ts                                                            */
/* -------------------------------------------------------------------------- */

describe("readingQueue: names", () => {
  it("accepts a plain owner/repo", () => {
    expect(isValidReadingQueueFullName("acme/one")).toBe(true);
  });

  it("refuses a blank name", () => {
    expect(isValidReadingQueueFullName("")).toBe(false);
    expect(isValidReadingQueueFullName("   ")).toBe(false);
  });

  it("refuses a name without a slash", () => {
    expect(isValidReadingQueueFullName("acme")).toBe(false);
  });

  it("refuses a traversal segment", () => {
    expect(isValidReadingQueueFullName("../etc")).toBe(false);
    expect(isValidReadingQueueFullName("acme/..")).toBe(false);
    expect(isValidReadingQueueFullName("acme/a..b")).toBe(false);
  });

  it("refuses control characters", () => {
    expect(isValidReadingQueueFullName("acme/o\u0000ne")).toBe(false);
    expect(isValidReadingQueueFullName("acme/\u200bne")).toBe(false);
  });

  it("refuses names that are not strings", () => {
    expect(isValidReadingQueueFullName(null)).toBe(false);
    expect(isValidReadingQueueFullName(42)).toBe(false);
  });

  it("normalises a goal note and shortens a long one", () => {
    expect(normalizeReadingQueueGoalNote("  read   the\nfts  ")).toBe("read the fts");
    expect(normalizeReadingQueueGoalNote("x".repeat(400))).toHaveLength(200);
  });
});

describe("readingQueue: upsert", () => {
  it("adds a new project at the top of the queue", () => {
    const result = upsertReadingQueueItem([], { fullName: "acme/one", now: NOW });
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      fullName: "acme/one",
      status: "queued",
      goalNote: "",
      addedAt: NOW,
      updatedAt: NOW,
    });
  });

  it("keeps a second project above the first one", () => {
    const first = upsertReadingQueueItem([], { fullName: "acme/one", now: NOW });
    const second = upsertReadingQueueItem(first, { fullName: "acme/two", now: NOW });
    expect(second.map((item) => item.fullName)).toEqual(["acme/two", "acme/one"]);
  });

  it("updates the stage of a project that is already pinned", () => {
    const items = [entry("acme/one")];
    const result = upsertReadingQueueItem(items, {
      fullName: "acme/one",
      status: "reading",
      now: "2026-12-25T00:00:00.000Z",
    });
    expect(result[0].status).toBe("reading");
    expect(result[0].updatedAt).toBe("2026-12-25T00:00:00.000Z");
    expect(result[0].addedAt).toBe(NOW);
  });

  it("treats a differently cased name as the same project", () => {
    const items = [entry("acme/One")];
    const result = upsertReadingQueueItem(items, {
      fullName: "ACME/one",
      status: "done",
      now: NOW,
    });
    expect(result).toHaveLength(1);
    expect(result[0].fullName).toBe("acme/One");
    expect(result[0].status).toBe("done");
  });

  it("refuses an invalid name and leaves the queue untouched", () => {
    const items = [entry("acme/one")];
    expect(upsertReadingQueueItem(items, { fullName: "../evil" })).toEqual(items);
    expect(upsertReadingQueueItem(items, { fullName: "" })).toEqual(items);
  });

  it("writes a goal note", () => {
    const result = upsertReadingQueueItem([], {
      fullName: "acme/one",
      goalNote: "read its SQLite FTS implementation",
      now: NOW,
    });
    expect(result[0].goalNote).toBe("read its SQLite FTS implementation");
  });
});

describe("readingQueue: the 25 item ceiling", () => {
  function full(count: number): ReadingQueueEntry[] {
    return Array.from({ length: count }, (_, index) =>
      entry("acme/repo-" + index, "queued"),
    );
  }

  it("keeps a queue of 25 items", () => {
    expect(upsertReadingQueueItem(full(24), { fullName: "acme/new", now: NOW })).toHaveLength(
      25,
    );
  });

  it("drops the oldest finished project to make room", () => {
    const items = full(25);
    items[3] = entry("acme/repo-3", "done");
    const result = upsertReadingQueueItem(items, { fullName: "acme/new", now: NOW });
    expect(result).toHaveLength(25);
    expect(result.some((item) => item.fullName === "acme/repo-3")).toBe(false);
    expect(result.some((item) => item.fullName === "acme/new")).toBe(true);
  });

  it("never overflows when nothing is finished", () => {
    const result = upsertReadingQueueItem(full(25), { fullName: "acme/new", now: NOW });
    expect(result.length).toBeLessThanOrEqual(MAX_READING_QUEUE_ITEMS);
  });

  it("caps a queue that was written with too many items", () => {
    const store = memoryStore();
    writeReadingQueue(full(40), store.storage);
    expect(readReadingQueue(store.storage)).toHaveLength(MAX_READING_QUEUE_ITEMS);
  });
});

describe("readingQueue: stage, order and removal", () => {
  const items = [
    entry("acme/one", "queued"),
    entry("acme/two", "reading"),
    entry("acme/three", "done"),
  ];

  it("switches the stage of a project", () => {
    const result = setReadingQueueStatus(items, "acme/one", "done", NOW);
    expect(result[0].status).toBe("done");
    expect(result).not.toBe(items);
  });

  it("ignores a stage change for an unknown project", () => {
    expect(setReadingQueueStatus(items, "acme/nope", "done", NOW)).toEqual(items);
  });

  it("ignores an invalid stage", () => {
    expect(
      setReadingQueueStatus(items, "acme/one", "later" as never, NOW),
    ).toEqual(items);
  });

  it("removes a project", () => {
    const result = removeReadingQueueItem(items, "acme/two");
    expect(result.map((item) => item.fullName)).toEqual(["acme/one", "acme/three"]);
  });

  it("removes a project whatever its case", () => {
    expect(removeReadingQueueItem(items, "ACME/ONE")).toHaveLength(2);
  });

  it("moves a project up", () => {
    const result = reorderReadingQueueItem(items, "acme/two", "up");
    expect(result.map((item) => item.fullName)).toEqual([
      "acme/two",
      "acme/one",
      "acme/three",
    ]);
  });

  it("moves a project down", () => {
    const result = reorderReadingQueueItem(items, "acme/one", "down");
    expect(result.map((item) => item.fullName)).toEqual([
      "acme/two",
      "acme/one",
      "acme/three",
    ]);
  });

  it("keeps the first project in place", () => {
    expect(reorderReadingQueueItem(items, "acme/one", "up")).toEqual(items);
  });

  it("keeps the last project in place", () => {
    expect(reorderReadingQueueItem(items, "acme/three", "down")).toEqual(items);
  });

  it("clears the finished projects and keeps the rest", () => {
    const result = clearCompletedReadingQueue(items);
    expect(result.map((item) => item.fullName)).toEqual(["acme/one", "acme/two"]);
  });
});

describe("readingQueue: storage", () => {
  it("writes under its own key", () => {
    const store = memoryStore();
    writeReadingQueue([entry("acme/one")], store.storage);
    expect(store.raw()).toContain("acme/one");
  });

  it("reads back what it wrote", () => {
    const store = memoryStore();
    writeReadingQueue([entry("acme/one", "reading", "look at the FTS code")], store.storage);
    const read = readReadingQueue(store.storage);
    expect(read).toHaveLength(1);
    expect(read[0].status).toBe("reading");
    expect(read[0].goalNote).toBe("look at the FTS code");
  });

  it("returns an empty queue for broken JSON", () => {
    const store = memoryStore();
    writeReadingQueue([entry("acme/one")], store.storage);
    store.storage.setItem(READING_QUEUE_STORAGE_KEY, "{not json");
    expect(readReadingQueue(store.storage)).toEqual([]);
  });

  it("returns an empty queue when the payload is not a list", () => {
    const store = memoryStore();
    store.storage.setItem(READING_QUEUE_STORAGE_KEY, JSON.stringify({ a: 1 }));
    expect(readReadingQueue(store.storage)).toEqual([]);
  });

  it("drops an entry without a usable name", () => {
    const store = memoryStore();
    store.storage.setItem(
      READING_QUEUE_STORAGE_KEY,
      JSON.stringify([{ status: "queued" }, { fullName: "../evil" }]),
    );
    expect(readReadingQueue(store.storage)).toEqual([]);
  });

  it("drops an entry whose stage is not a known one", () => {
    const store = memoryStore();
    store.storage.setItem(
      READING_QUEUE_STORAGE_KEY,
      JSON.stringify([{ fullName: "acme/one", status: "later" }]),
    );
    expect(readReadingQueue(store.storage)).toEqual([]);
  });

  it("gives an entry without a stage the default one", () => {
    const store = memoryStore();
    store.storage.setItem(
      READING_QUEUE_STORAGE_KEY,
      JSON.stringify([{ fullName: "acme/one" }]),
    );
    expect(readReadingQueue(store.storage)[0].status).toBe("queued");
  });

  it("refuses a payload that tries to touch the prototype", () => {
    const store = memoryStore();
    store.storage.setItem(
      READING_QUEUE_STORAGE_KEY,
      '[{"fullName":"acme/one","__proto__":{"polluted":true}}]',
    );
    expect(readReadingQueue(store.storage)).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("keeps only one of two entries that differ in case", () => {
    const store = memoryStore();
    store.storage.setItem(
      READING_QUEUE_STORAGE_KEY,
      JSON.stringify([{ fullName: "acme/One" }, { fullName: "acme/one" }]),
    );
    expect(readReadingQueue(store.storage)).toHaveLength(1);
  });

  it("survives a storage that throws while reading", () => {
    const hostile = {
      getItem: (): string | null => {
        throw new Error("storage is blocked");
      },
    };
    expect(readReadingQueue(hostile)).toEqual([]);
  });

  it("survives a storage that throws while writing", () => {
    const hostile = {
      setItem: (): void => {
        const error = new Error("QuotaExceededError");
        error.name = "QuotaExceededError";
        throw error;
      },
    };
    expect(() => writeReadingQueue([entry("acme/one")], hostile)).not.toThrow();
  });

  it("does nothing when there is no storage at all", () => {
    expect(readReadingQueue(null)).toEqual([]);
    expect(() => writeReadingQueue([entry("acme/one")], null)).not.toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/* ReadingQueueDrawer                                                          */
/* -------------------------------------------------------------------------- */

const ITEMS: ReadingQueueEntry[] = [
  {
    fullName: "acme/one",
    status: "queued",
    goalNote: "",
    addedAt: NOW,
    updatedAt: NOW,
  },
  {
    fullName: "acme/two",
    status: "reading",
    goalNote: "read its SQLite FTS implementation",
    addedAt: NOW,
    updatedAt: NOW,
  },
  {
    fullName: "acme/three",
    status: "done",
    goalNote: "",
    addedAt: NOW,
    updatedAt: NOW,
  },
];

function renderDrawer(props: Partial<ReadingQueueDrawerProps> = {}) {
  const onSetStatus = vi.fn();
  const onReorder = vi.fn();
  const onRemove = vi.fn();
  const onClose = vi.fn();
  const onUpdateGoalNote = vi.fn();
  const onClearCompleted = vi.fn();
  const onSelectRepo = vi.fn();
  const utils = render(
    <ReadingQueueDrawer
      open
      items={ITEMS}
      locale="en"
      onSetStatus={onSetStatus}
      onReorder={onReorder}
      onRemove={onRemove}
      onClose={onClose}
      onUpdateGoalNote={onUpdateGoalNote}
      onClearCompleted={onClearCompleted}
      onSelectRepo={onSelectRepo}
      {...props}
    />,
  );
  return { ...utils, onSetStatus, onReorder, onRemove, onClose, onUpdateGoalNote, onClearCompleted, onSelectRepo };
}

const drawer = () => screen.getByTestId("reading-queue-drawer");
const filterButton = (name: string) =>
  within(screen.getByTestId("reading-queue-filters")).getByRole("button", { name });
const row = (fullName: string) =>
  screen
    .getAllByTestId("reading-queue-item")
    .find((item) => item.getAttribute("data-fullname") === fullName) as HTMLElement;

describe("ReadingQueueDrawer: shell", () => {
  it("renders nothing while closed", () => {
    renderDrawer({ open: false });
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
  });

  it("renders a modal dialog", () => {
    renderDrawer();
    const panel = drawer();
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows the title and the subtitle", () => {
    renderDrawer();
    expect(screen.getByText("Reading queue")).toBeTruthy();
    expect(screen.getByText("Projects to study this weekend")).toBeTruthy();
  });

  it("welcomes an empty queue", () => {
    renderDrawer({ items: [] });
    expect(screen.getByTestId("reading-queue-empty").textContent).toContain(
      "Your reading queue is empty.",
    );
  });

  it("hides the empty state once the queue has items", () => {
    renderDrawer();
    expect(screen.queryByTestId("reading-queue-empty")).toBeNull();
  });
});

describe("ReadingQueueDrawer: progress and filters", () => {
  it("counts the finished projects", () => {
    renderDrawer();
    expect(screen.getByTestId("reading-queue-progress-text").textContent).toBe("1 of 3 done");
  });

  it("exposes the progress to assistive technology", () => {
    renderDrawer();
    const bar = screen.getByTestId("reading-queue-progress");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(bar.getAttribute("aria-valuemax")).toBe("3");
  });

  it("lists the four filters", () => {
    renderDrawer();
    const filters = within(screen.getByTestId("reading-queue-filters")).getAllByRole("button");
    expect(filters.map((button) => button.textContent)).toEqual([
      "All",
      "To read",
      "Reading",
      "Done",
    ]);
  });

  it("shows every project under the unfiltered tab", () => {
    renderDrawer();
    expect(screen.getAllByTestId("reading-queue-item")).toHaveLength(3);
  });

  it("shows only the finished projects under the done tab", () => {
    renderDrawer();
    fireEvent.click(filterButton("Done"));
    expect(screen.getAllByTestId("reading-queue-item")).toHaveLength(1);
    expect(row("acme/three")).toBeTruthy();
  });

  it("shows only the projects that are being read", () => {
    renderDrawer();
    fireEvent.click(filterButton("Reading"));
    expect(screen.getAllByTestId("reading-queue-item")).toHaveLength(1);
    expect(row("acme/two")).toBeTruthy();
  });

  it("marks the chosen filter as pressed", () => {
    renderDrawer();
    const button = filterButton("To read");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("ReadingQueueDrawer: actions", () => {
  it("switches the stage of a project", () => {
    const { onSetStatus } = renderDrawer();
    fireEvent.click(
      within(row("acme/one")).getByRole("button", { name: "Reading" }),
    );
    expect(onSetStatus).toHaveBeenCalledWith("acme/one", "reading");
  });

  it("moves a project up", () => {
    const { onReorder } = renderDrawer();
    fireEvent.click(within(row("acme/two")).getByRole("button", { name: "Move acme/two up" }));
    expect(onReorder).toHaveBeenCalledWith("acme/two", "up");
  });

  it("moves a project down", () => {
    const { onReorder } = renderDrawer();
    fireEvent.click(
      within(row("acme/one")).getByRole("button", { name: "Move acme/one down" }),
    );
    expect(onReorder).toHaveBeenCalledWith("acme/one", "down");
  });

  it("does not offer to move the first project up", () => {
    renderDrawer();
    const button = within(row("acme/one")).getByRole("button", { name: "Move acme/one up" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not offer to move the last project down", () => {
    renderDrawer();
    const button = within(row("acme/three")).getByRole("button", {
      name: "Move acme/three down",
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("removes a project", () => {
    const { onRemove } = renderDrawer();
    fireEvent.click(
      within(row("acme/one")).getByRole("button", {
        name: "Remove acme/one from the reading queue",
      }),
    );
    expect(onRemove).toHaveBeenCalledWith("acme/one");
  });

  it("opens a project somewhere else", () => {
    const { onSelectRepo } = renderDrawer();
    fireEvent.click(screen.getByRole("button", { name: "acme/two" }));
    expect(onSelectRepo).toHaveBeenCalledWith("acme/two");
  });

  it("keeps the research goal note", () => {
    const { onUpdateGoalNote } = renderDrawer();
    const input = within(row("acme/one")).getByLabelText("Research goal: acme/one");
    fireEvent.change(input, { target: { value: "read the FTS implementation" } });
    expect(onUpdateGoalNote).toHaveBeenCalledWith("acme/one", "read the FTS implementation");
  });

  it("shows the research goal note that is already there", () => {
    renderDrawer();
    const input = within(row("acme/two")).getByLabelText("Research goal: acme/two");
    expect((input as HTMLInputElement).value).toBe("read its SQLite FTS implementation");
  });
});

describe("ReadingQueueDrawer: clearing and closing", () => {
  it("cannot clear the completed projects when there are none", () => {
    renderDrawer({ items: [entry("acme/one")] });
    const button = screen.getByTestId("reading-queue-clear-completed");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the completed projects", () => {
    const { onClearCompleted } = renderDrawer();
    fireEvent.click(screen.getByTestId("reading-queue-clear-completed"));
    expect(onClearCompleted).toHaveBeenCalled();
  });

  it("closes on Escape", () => {
    const { onClose } = renderDrawer();
    fireEvent.keyDown(drawer(), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes from the header button", () => {
    const { onClose } = renderDrawer();
    fireEvent.click(screen.getByRole("button", { name: "Close reading queue" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ReadingQueueDrawer: languages and craft", () => {
  it("speaks the language it is given", () => {
    renderDrawer({ locale: "zh-TW" });
    expect(screen.getByText("研讀清單")).toBeTruthy();
  });

  it("speaks Japanese", () => {
    renderDrawer({ locale: "ja" });
    expect(screen.getByText("読書キュー")).toBeTruthy();
  });

  it("speaks Korean", () => {
    renderDrawer({ locale: "ko" });
    expect(screen.getByText("독서 큐")).toBeTruthy();
  });

  it("speaks simplified Chinese", () => {
    renderDrawer({ locale: "zh-CN" });
    expect(screen.getByText("研读清单")).toBeTruthy();
  });

  it("falls back to English for an unknown language", () => {
    renderDrawer({ locale: "kl" });
    expect(screen.getByText("Reading queue")).toBeTruthy();
    expect(resolveReadingQueueLocale("kl")).toBe("en");
  });

  it("knows all five languages", () => {
    expect(READING_QUEUE_LOCALES).toHaveLength(5);
    for (const locale of READING_QUEUE_LOCALES) {
      expect(READING_QUEUE_STRINGS[locale].title.length).toBeGreaterThan(0);
    }
  });

  it("gives every button a type", () => {
    const { container } = renderDrawer();
    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("never builds markup from a string", () => {
    const { container } = renderDrawer();
    expect(container.innerHTML).not.toContain("<script");
    expect(container.querySelector("script")).toBeNull();
  });

  it("keeps the visible label inside the accessible name", () => {
    const { container } = renderDrawer();
    const buttons = Array.from(container.querySelectorAll("button"));
    for (const button of buttons) {
      const visible = (button.textContent ?? "").trim();
      if (!visible) continue;
      const name = button.getAttribute("aria-label") ?? visible;
      expect(name).toContain(visible);
    }
  });

  it("names the icon-only buttons", () => {
    renderDrawer();
    expect(
      screen.getByRole("button", { name: "Move acme/one up" }).getAttribute("title"),
    ).toBe("Move acme/one up");
  });

  it("shows the full name of a long project in a tooltip", () => {
    const long = "a-very-long-owner-name/a-very-long-repository-name-that-never-ends";
    renderDrawer({ items: [entry(long)] });
    const button = screen.getByRole("button", { name: long });
    expect(button.getAttribute("title")).toBe(long);
    expect(button.className).toContain("truncate");
  });

  it("keeps the drawer narrow enough for a phone", () => {
    renderDrawer();
    expect(drawer().className).toContain("max-w-[min(420px,92vw)]");
  });

  it("shows the repository facts it was given", () => {
    renderDrawer({
      repoMetaByFullName: {
        "acme/one": { language: "TypeScript", stars: 1234, description: "A tool." },
      },
    });
    const text = row("acme/one").textContent ?? "";
    expect(text).toContain("TypeScript");
    expect(text).toContain("1.2k");
    expect(text).toContain("A tool.");
  });
});
