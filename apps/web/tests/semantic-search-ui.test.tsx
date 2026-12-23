// @vitest-environment happy-dom
/** Cmd+K: repositories found by concept follow the literal matches, with a similarity badge. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type Repo } from "@asterism/core";
import {
  CommandPalette,
  PALETTE_LIMITS,
  paletteActions,
  searchCommandPalette,
  type CommandPaletteProps,
} from "../src/components/CommandPalette";

function repo(fullName: string, description: string, extra: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description,
    language: "Rust",
    stars: 100,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-06-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...extra,
  };
}

const byName = (list: Repo[]) => Object.fromEntries(list.map((r) => [r.fullName, r]));
const REPOS = byName([
  repo("milvus-io/milvus", "Cloud-native vector database"),
  repo("qdrant/qdrant", "Massive-scale similarity search engine", { stars: 20_000 }),
  repo("zellij-org/zellij", "A terminal workspace with batteries included"),
  repo("tmux/tmux", "tmux source code", { language: "C" }),
  repo("facebook/react", "The library for user interfaces", { language: "JavaScript" }),
]);

afterEach(cleanup);

function open(props: Partial<CommandPaletteProps> = {}) {
  const handlers = {
    onClose: vi.fn(),
    onAction: vi.fn(),
    onOpenRepo: vi.fn(),
    onSelectTastemaker: vi.fn(),
  };
  render(
    <CommandPalette
      locale="en"
      mode="live"
      repos={REPOS}
      events={[{ login: "alice", repo: "qdrant/qdrant", starredAt: "2026-06-01T00:00:00Z", starsWhenSeen: null }]}
      decisions={{ "qdrant/qdrant": { repo: "qdrant/qdrant", decision: "keep", decidedAt: "2026-06-05T00:00:00Z" } }}
      tastemakers={[]}
      me=""
      {...handlers}
      {...props}
    />,
  );
  const input = screen.getByRole("combobox");
  return { ...handlers, input, type: (value: string) => fireEvent.change(input, { target: { value } }) };
}

const keys = () => screen.queryAllByRole("option").map((option) => option.dataset.key);
const selectedKey = () =>
  screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.dataset.key;

describe("concept queries in the command palette", () => {
  it("lists related repos after the literal match", () => {
    open().type("vector database");
    expect(keys()).toEqual(["repo:milvus-io/milvus", "repo:qdrant/qdrant"]);
  });

  it("finds repos when nothing matches literally", () => {
    open().type("terminal multiplexer");
    expect(keys().sort()).toEqual(["repo:tmux/tmux", "repo:zellij-org/zellij"]);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shows a percentage on related repos only", () => {
    open().type("vector database");
    const [literal, related] = screen.getAllByRole("option");
    expect(within(literal!).queryByTestId("semantic-badge")).toBeNull();
    const badge = within(related!).getByTestId("semantic-badge");
    expect(badge.querySelector('[aria-hidden="true"]')!.textContent).toMatch(/^[1-9]\d?%$/);
  });

  it.each(SUPPORTED_LOCALES)("announces what the percentage means in %s", (locale) => {
    open({ locale }).type("terminal multiplexer");
    const badge = screen.getAllByTestId("semantic-badge")[0]!;
    const percent = badge.querySelector('[aria-hidden="true"]')!.textContent!;
    const spoken = badge.querySelector(".sr-only")!.textContent!;
    expect(spoken).toContain(percent);
    expect(spoken.length).toBeGreaterThan(percent.length);
    expect(spoken).not.toContain("drawer.");
    // The same words for mouse users.
    expect(badge.title).toBe(spoken);
  });

  it("moves through literal and related rows with the arrow keys", () => {
    const { input, type } = open();
    type("vector database");
    expect(selectedKey()).toBe("repo:milvus-io/milvus");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedKey()).toBe("repo:qdrant/qdrant");
    const active = document.getElementById(input.getAttribute("aria-activedescendant")!);
    expect(active?.dataset.key).toBe("repo:qdrant/qdrant");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedKey()).toBe("repo:milvus-io/milvus");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(selectedKey()).toBe("repo:qdrant/qdrant");
  });

  it("opens the drawer for a related repo with Enter, passing its starrers", () => {
    const { input, type, onOpenRepo, onClose } = open();
    type("vector database");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenRepo).toHaveBeenCalledExactlyOnceWith("qdrant/qdrant", [
      { login: "alice", starredAt: "2026-06-01T00:00:00Z" },
    ]);
  });

  it("opens a related repo on click and keeps its saved status visible", () => {
    const { type, onOpenRepo } = open();
    type("vector database");
    const row = screen.getAllByRole("option")[1]!;
    expect(row.textContent).toContain("Saved");
    fireEvent.click(row);
    expect(onOpenRepo.mock.calls[0]![0]).toBe("qdrant/qdrant");
  });

  it("still reports no results for unknown and generic words", () => {
    const { type } = open();
    for (const query of ["qwertyuiop zxcvbnm", "fast simple tool"]) {
      type(query);
      expect(keys()).toEqual([]);
      expect(screen.getByRole("status").textContent).toBe("No matching results");
    }
  });

  it("survives an empty library, incomplete repos and odd input", () => {
    const broken = { fullName: "a/b", stars: 0 } as Repo;
    for (const repos of [byName([]), byName([broken])]) {
      const { type } = open({ repos });
      for (const query of ['"', "-", "lang:", "🚀 \ud800", "((( [", "向量資料庫", " "]) {
        expect(() => type(query)).not.toThrow();
      }
      cleanup();
    }
  });
});

describe("searchCommandPalette with related repos", () => {
  const search = (query: string, repos: Record<string, Repo> = REPOS) =>
    searchCommandPalette(query, {
      actions: paletteActions("en"),
      repos,
      events: [],
      decisions: {},
      tastemakers: [],
      me: "",
    }).repos;

  it("adds nothing to a one-word query with literal matches", () => {
    expect(search("vector").map((r) => r.repo.fullName)).toEqual(["milvus-io/milvus"]);
  });

  it("does not guess at library filters, which the palette cannot apply", () => {
    expect(search("lang:c terminal multiplexer")).toEqual([]);
    expect(search("@nobody")).toEqual([]);
  });

  it("keeps the group limit, literal matches first", () => {
    const literal = Array.from({ length: 5 }, (_, i) => repo(`a/lit-${i}`, "vector database"));
    const related = Array.from({ length: 9 }, (_, i) => repo(`b/rel-${i}`, "nearest neighbor index"));
    const found = search("vector database", byName([...related, ...literal]));
    expect(found).toHaveLength(PALETTE_LIMITS.repos);
    expect(found.map((r) => r.semanticScore === undefined)).toEqual([
      true, true, true, true, true, false, false, false,
    ]);
  });
});
