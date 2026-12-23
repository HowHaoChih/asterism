// @vitest-environment happy-dom
/**
 * closing the triage drawer must return keyboard focus to the row
 * control that opened it — not to <main>/<body>. When that row no longer exists
 * (e.g. a decision removed it), focus goes to a neighbouring row or the list.
 */
import { useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Repo } from "@asterism/core";
import { TriageDrawer } from "./TriageDrawer";

afterEach(() => {
  cleanup();
});

function makeRepo(fullName: string): Repo {
  return {
    fullName,
    description: "Fixture repository",
    language: "TypeScript",
    stars: 1200,
    topics: ["cli"],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-01-02T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

interface SceneController {
  open: (repo: string) => void;
  close: () => void;
  removeRow: (repo: string) => void;
}

interface SceneProps {
  initialRows: string[];
  controller: { current: SceneController | null };
  decideRemovesRow?: boolean;
}

function Scene({ initialRows, controller, decideRemovesRow = false }: SceneProps) {
  const [openRepo, setOpenRepo] = useState<string | null>(null);
  const [rows, setRows] = useState(initialRows);

  useEffect(() => {
    controller.current = {
      open: setOpenRepo,
      close: () => setOpenRepo(null),
      removeRow: (repo) => setRows((prev) => prev.filter((name) => name !== repo)),
    };
  }, [controller]);

  return (
    <>
      <main data-app-chrome data-dialog-return-fallback tabIndex={-1} data-testid="main">
        <ul role="list" tabIndex={0} data-testid="list">
          {rows.map((name) => (
            <li
              key={name}
              data-testid="repo-row"
              data-repo={name}
              data-selected={name === rows[0] ? "true" : "false"}
            >
              <button type="button" data-testid={`open-${name}`}>
                {name}
              </button>
              <button type="button">keep</button>
            </li>
          ))}
        </ul>
      </main>
      <button type="button" data-testid="outside">
        outside
      </button>
      <TriageDrawer
        repo={openRepo ? makeRepo(openRepo) : null}
        brief={null}
        starredBy={[]}
        loading={false}
        llmEnabled={false}
        locale="zh-TW"
        onClose={() => setOpenRepo(null)}
        onRefresh={() => undefined}
        onDecide={() => {
          if (!openRepo) return;
          if (decideRemovesRow) setRows((prev) => prev.filter((name) => name !== openRepo));
          setOpenRepo(null);
        }}
        onUndo={() => undefined}
      />
    </>
  );
}

function pressEscape(): void {
  act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

describe("TriageDrawer focus return", () => {
  it("returns focus to the row opener on Escape when the drawer was opened from <body>", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(<Scene initialRows={["acme/one", "acme/two"]} controller={controller} />);
    expect(document.activeElement).toBe(document.body);

    act(() => controller.current!.open("acme/one"));
    const panel = screen.getByTestId("triage-drawer");
    expect(document.activeElement).toBe(panel);

    pressEscape();
    expect(screen.queryByTestId("triage-drawer")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-acme/one"));
  });

  it("returns focus to the row opener when the close button is used", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(<Scene initialRows={["acme/one", "acme/two"]} controller={controller} />);

    act(() => controller.current!.open("acme/two"));
    const panel = screen.getByTestId("triage-drawer");
    const closeButton = panel.querySelector('button[aria-label="關閉抽屜"]') as HTMLButtonElement;
    expect(closeButton).not.toBeNull();

    fireEvent.click(closeButton);
    expect(screen.queryByTestId("triage-drawer")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-acme/two"));
  });

  it("restores the exact row control that had focus before opening", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(<Scene initialRows={["acme/one", "acme/two"]} controller={controller} />);
    const opener = screen.getByTestId("open-acme/two");
    opener.focus();

    act(() => controller.current!.open("acme/two"));
    expect(document.activeElement).toBe(screen.getByTestId("triage-drawer"));

    pressEscape();
    expect(document.activeElement).toBe(opener);
  });

  it("moves focus to a neighbouring row when a decision removed the triggering row", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(
      <Scene
        initialRows={["acme/one", "acme/two", "acme/three"]}
        controller={controller}
        decideRemovesRow
      />,
    );

    act(() => controller.current!.open("acme/one"));
    const panel = screen.getByTestId("triage-drawer");
    const keepButton = panel.querySelector('button[aria-keyshortcuts="S"]') as HTMLButtonElement;
    fireEvent.click(keepButton);

    expect(screen.queryByTestId("triage-drawer")).toBeNull();
    expect(screen.queryByTestId("open-acme/one")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-acme/two"));
  });

  it("moves focus to the previous neighbour when the last row was removed", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(<Scene initialRows={["acme/one", "acme/two"]} controller={controller} />);

    act(() => controller.current!.open("acme/two"));
    act(() => controller.current!.removeRow("acme/two"));
    pressEscape();

    expect(document.activeElement).toBe(screen.getByTestId("open-acme/one"));
  });

  it("moves focus to the list container when no rows remain, never <body> or <main>", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(<Scene initialRows={["acme/one"]} controller={controller} />);

    act(() => controller.current!.open("acme/one"));
    act(() => controller.current!.removeRow("acme/one"));
    pressEscape();

    expect(document.activeElement).toBe(screen.getByTestId("list"));
  });

  it("follows the last repo viewed inside the drawer when navigating away from the opener", () => {
    const controller: { current: SceneController | null } = { current: null };
    render(
      <Scene initialRows={["acme/one", "acme/two", "acme/three"]} controller={controller} />,
    );

    act(() => controller.current!.open("acme/one"));
    act(() => controller.current!.open("acme/three"));
    pressEscape();

    expect(document.activeElement).toBe(screen.getByTestId("open-acme/three"));
  });
});

describe("TriageDrawer focus return from the Library list", () => {
  it("returns focus to the saved-item opener when it opened the drawer", () => {
    function LibraryScene() {
      const [openRepo, setOpenRepo] = useState<string | null>(null);
      return (
        <>
          <main data-app-chrome data-dialog-return-fallback tabIndex={-1}>
            <article data-testid="library-saved-item" data-repo="lib/one">
              <button type="button" onClick={() => setOpenRepo("lib/one")}>
                lib/one
              </button>
            </article>
          </main>
          <TriageDrawer
            repo={openRepo ? makeRepo(openRepo) : null}
            brief={null}
            starredBy={[]}
            loading={false}
            llmEnabled={false}
            locale="zh-TW"
            onClose={() => setOpenRepo(null)}
            onRefresh={() => undefined}
            onDecide={() => undefined}
            onUndo={() => undefined}
          />
        </>
      );
    }
    render(<LibraryScene />);
    const opener = screen.getByRole("button", { name: "lib/one" });
    act(() => {
      opener.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(screen.getByTestId("triage-drawer"));

    pressEscape();
    expect(document.activeElement).toBe(opener);
  });
});

describe("TriageDrawer deep brief fields", () => {
  it("shows the repo kind, why-trending card (once) and community buzz", () => {
    render(
      <TriageDrawer
        repo={makeRepo("the-shop/mitnc")}
        brief={{
          repo: "the-shop/mitnc",
          oneLiner: "A license.",
          verdict: "worth_checking",
          highlights: ["A relicensing row.", "TypeScript"],
          libraryComparison: null,
          healthSignal: "",
          evidence: [],
          mode: "heuristic",
          generatedAt: "2026-12-01T00:00:00Z",
          repoKind: "manifesto-or-license",
          whyTrending: "A relicensing row.",
          communityBuzz: ["HN: license debate"],
        }}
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
    expect(screen.getByTestId("drawer-repo-kind").textContent).toBe("License / position statement");
    expect(screen.getByTestId("drawer-why-trending").textContent).toContain("A relicensing row.");
    expect(screen.getAllByText("A relicensing row.")).toHaveLength(1);
    expect(screen.getByTestId("drawer-community-buzz").textContent).toContain("HN: license debate");
  });
});

describe("TriageDrawer reading layout", () => {
  function renderBrief(onDecide: (...args: unknown[]) => void = () => {}) {
    render(
      <>
        <ul>
          <li
            data-testid="repo-row"
            data-repo="acme/tool"
            aria-posinset={3}
            aria-setsize={24}
          />
        </ul>
        <TriageDrawer
          repo={makeRepo("acme/tool")}
          brief={{
            repo: "acme/tool",
            oneLiner: "A tool.",
            verdict: "worth_checking",
            highlights: ["one", "two", "three", "four", "five", "six"],
            libraryComparison: null,
            healthSignal: "Active",
            evidence: [],
            mode: "agent",
            generatedAt: "2026-12-01T00:00:00Z",
          }}
          starredBy={[]}
          loading={false}
          llmEnabled
          locale="en"
          onClose={() => {}}
          onRefresh={() => {}}
          onDecide={onDecide}
          onUndo={() => {}}
        />
      </>,
    );
  }

  it("shows the list position, four highlights first and closed details", () => {
    renderBrief();
    expect(screen.getByTestId("drawer-header").textContent).toContain("3 of 24");
    expect(screen.queryByTestId("drawer-why-trending")).toBeNull();
    expect(screen.queryByText("five")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(screen.getByText("six")).toBeTruthy();
    expect((screen.getByTestId("drawer-details") as HTMLDetailsElement).open).toBe(false);
  });

  it("keeps the remark collapsed until N, and folds it again when left empty", () => {
    renderBrief();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(screen.getByTestId("triage-drawer"), { key: "n" });
    const input = screen.getByRole("textbox", { name: "Remark to save with" });
    expect(document.activeElement).toBe(input);
    fireEvent.blur(input);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("skips at once with X and with the Skip button, like the Explore list", () => {
    const onDecide = vi.fn();
    renderBrief(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "x" });
    expect(screen.queryByTestId("drawer-skip-menu")).toBeNull();
    fireEvent.keyDown(panel, { key: "x", repeat: true });
    // Caps Lock types a capital without Shift.
    fireEvent.keyDown(panel, { key: "X" });
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onDecide.mock.calls).toEqual([["skip"], ["skip"], ["skip"]]);
  });

  it("opens the reasons with Shift+X or the arrow, closes them outside, and decides with a digit", () => {
    const onDecide = vi.fn();
    renderBrief(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "X", shiftKey: true });
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByTestId("drawer-skip-menu")).toBeTruthy();
    fireEvent.pointerDown(panel);
    expect(screen.queryByTestId("drawer-skip-menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Choose a skip reason" }));
    fireEvent.keyDown(panel, { key: "2" });
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("skip", undefined, "stack");
  });
});
