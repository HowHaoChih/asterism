// @vitest-environment happy-dom
/** What the drawer, the palette and Quick Capture do differently on a phone. */
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type Decision, type Repo, type StarEvent } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../src/components/CommandPalette";
import { QuickCaptureModal } from "../src/components/QuickCaptureModal";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { PHONE_LAYOUT, TAB_BAR_LAYOUT, TOUCH_INPUT } from "../src/hooks/useMediaQuery";

let matching: string[] = [];

beforeEach(() => {
  matching = [PHONE_LAYOUT, TAB_BAR_LAYOUT, TOUCH_INPUT];
  vi.spyOn(window, "matchMedia").mockImplementation(
    (media) =>
      ({
        media,
        matches: matching.includes(media),
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const repo = (fullName: string): Repo => ({
  fullName,
  description: "Fixture",
  language: "TypeScript",
  stars: 10,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-02T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});

describe("reading and triage", () => {
  function Drawer({ onNavigate }: { onNavigate?: (delta: -1 | 1) => void }) {
    const [decision, setDecision] = useState<Decision>();
    return (
      <TriageDrawer
        repo={repo("acme/one")}
        brief={null}
        starredBy={[]}
        decision={decision}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={(kind) =>
          setDecision({ repo: "acme/one", decision: kind, decidedAt: "2026-01-03T00:00:00Z" } as Decision)
        }
        onUndo={() => setDecision(undefined)}
        onNavigate={onNavigate}
      />
    );
  }
  const bar = () => screen.getByTestId("drawer-footer-bar");

  it("keeps skip, next and save in the footer and moves previous to the header", () => {
    const onNavigate = vi.fn();
    render(<Drawer onNavigate={onNavigate} />);
    const keys = within(bar()).getAllByRole("button").map((el) => el.getAttribute("aria-keyshortcuts"));
    expect(keys).toEqual(["N", "X", "Shift+X", "J", "S"]);
    fireEvent.click(within(bar()).getByTestId("drawer-next"));
    fireEvent.click(within(screen.getByTestId("drawer-header")).getByTestId("drawer-prev"));
    expect(onNavigate.mock.calls).toEqual([[1], [-1]]);
  });

  it("keeps the order of the desktop footer", () => {
    matching = [];
    render(<Drawer onNavigate={() => {}} />);
    const keys = within(bar()).getAllByRole("button").map((el) => el.getAttribute("aria-keyshortcuts"));
    expect(keys).toEqual(["K", "J", "N", "X", "Shift+X", "S"]);
  });

  it("does not drop the focus when a decision or its undo swaps the buttons", () => {
    render(<Drawer />);
    const press = (name: string) => {
      const button = within(bar()).getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
    };
    press("Skip");
    expect(document.activeElement).toBe(bar());
    expect(bar().getAttribute("aria-label")).toContain("Skipped");
    press("Undo");
    expect(document.activeElement).toBe(bar());
    expect(within(bar()).getByRole("button", { name: "Save to Library" })).toBeTruthy();
  });

  it("returns the focus from the reasons to their button on Escape", () => {
    render(<Drawer />);
    const opener = within(bar()).getByRole("button", { name: "Choose a skip reason" });
    fireEvent.click(opener);
    const reason = within(screen.getByTestId("drawer-skip-menu")).getAllByRole("button")[0];
    reason.focus();
    fireEvent.keyDown(reason, { key: "Escape" });
    expect(screen.queryByTestId("drawer-skip-menu")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe("search", () => {
  const events: StarEvent[] = [
    { login: "ada", repo: "acme/rocket", starredAt: "2026-01-03T00:00:00Z" } as StarEvent,
  ];
  const onOpenRepo = vi.fn();
  const onSelectTastemaker = vi.fn();
  const onClose = vi.fn();
  beforeEach(() => vi.clearAllMocks());
  const open = () =>
    render(
      <CommandPalette
        locale="en"
        mode="live"
        repos={{ "acme/rocket": repo("acme/rocket"), "acme/themes": repo("acme/themes") }}
        events={events}
        decisions={{}}
        tastemakers={[{ login: "ada" }, { login: "bob" }] as never}
        me=""
        onClose={onClose}
        onAction={() => {}}
        onOpenRepo={onOpenRepo}
        onSelectTastemaker={onSelectTastemaker}
      />,
    );
  const keys = () => screen.getAllByRole("option").map((el) => el.dataset.key!);
  const type = (value: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value } });

  it("lists projects, then people, then tools", () => {
    // Also between 640 and 768px, where only the shell is that of a phone.
    matching = [TAB_BAR_LAYOUT];
    open();
    const kinds = keys().map((key) => (/^(repo|person):/.exec(key)?.[1] ?? "tool"));
    expect(kinds.slice(0, 5)).toEqual(["repo", "repo", "person", "person", "tool"]);
    type("theme");
    expect(keys()[0]).toBe("repo:acme/themes");
    expect(keys()).toContain("theme");
  });

  it("opens a tool that is asked for by its name", () => {
    open();
    type("weekly review");
    expect(keys()[0]).toBe("weekly-review");
  });

  it("answers a keyboard connected to the phone in the order shown", () => {
    open();
    const field = screen.getByRole("combobox");
    const selected = () => screen.getByRole("option", { selected: true }).dataset.key;
    expect(document.activeElement).toBe(field);
    expect(selected()).toBe(keys()[0]);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(selected()).toBe("person:ada");
    fireEvent.keyDown(field, { key: "n", ctrlKey: true });
    expect(selected()).toBe("person:bob");
    fireEvent.keyDown(field, { key: "p", ctrlKey: true });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSelectTastemaker).toHaveBeenCalledExactlyOnceWith("ada");
    expect(onOpenRepo).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("gives the focus back to its opener", () => {
    render(<button type="button">opener</button>);
    const opener = screen.getByRole("button", { name: "opener" });
    opener.focus();
    const { unmount } = open();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps tools first on a computer", () => {
    matching = [];
    open();
    expect(keys()[0]).toBe("sync");
    type("theme");
    expect(keys()[0]).toBe("theme");
  });
});

describe("Quick Capture", () => {
  const open = (locale: string = "en") =>
    render(
      <QuickCaptureModal
        locale={locale}
        libraryKeys={new Set()}
        exploreKeys={new Set()}
        skippedKeys={new Set()}
        queueKeys={new Set()}
        queueRoom={5}
        canQueue={() => true}
        onAdd={() => {}}
        onClose={() => {}}
      />,
    );
  const clipboard = (readText: () => Promise<string>) => {
    const read = vi.fn(readText);
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ readText: read } as unknown as Clipboard);
    return read;
  };
  const press = () => act(async () => void fireEvent.click(screen.getByTestId("quick-capture-paste")));

  it("starts on the paste button and reads the clipboard only when it is pressed", async () => {
    const read = clipboard(async () => "https://github.com/acme/rocket");
    open();
    const paste = screen.getByTestId("quick-capture-paste");
    expect(document.activeElement).toBe(paste);
    expect(read).not.toHaveBeenCalled();
    await press();
    expect(read).toHaveBeenCalledOnce();
    expect(screen.getByTestId("quick-capture-row").dataset.repo).toBe("acme/rocket");
    // The field would raise the keyboard over the preview.
    expect(document.activeElement).toBe(paste);
  });

  it("starts in the field with a mouse and a keyboard", () => {
    matching = [];
    open();
    expect(document.activeElement).toBe(screen.getByTestId("quick-capture-input"));
  });

  it("says in every language when the clipboard holds no text", async () => {
    clipboard(async () => " ");
    for (const locale of SUPPORTED_LOCALES) {
      open(locale);
      await press();
      expect(screen.getByTestId("quick-capture-problem").textContent!.length).toBeGreaterThan(8);
      cleanup();
    }
  });

  it("takes a paste shortcut while a button has the focus", () => {
    open();
    fireEvent.paste(screen.getByTestId("quick-capture-paste"), {
      clipboardData: { getData: () => "acme/boat" },
    });
    expect((screen.getByTestId("quick-capture-input") as HTMLTextAreaElement).value).toBe("acme/boat");
  });
});
