// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIST_SYNC_FILENAME, type AsterismState, type GistSyncHttpPort } from "@asterism/core";
import { GistDiscovery } from "../src/components/GistDiscovery";
import { registerGistStudio } from "../src/store/gistStudioAccess";

const locale = "en" as const;
const rows = (ids: string[]) => ids.map((id, index) => ({
  id, public: false, description: `Gist ${id}`, created_at: "2026-01-01T00:00:00Z",
  updated_at: `2026-02-0${index + 1}T00:00:00Z`,
  files: { [GIST_SYNC_FILENAME]: { filename: GIST_SYNC_FILENAME } },
}));

afterEach(() => { cleanup(); });

function setup(found: object[], beforeUpdate?: (state: AsterismState) => AsterismState) {
  let state = { config: {} } as AsterismState;
  const http: GistSyncHttpPort = { request: vi.fn(async () => ({ status: 200, headers: {}, text: JSON.stringify(found) })) };
  const unregister = registerGistStudio({
    http, token: "ghp_fixture", hasAuth: true, getState: () => state,
    setState: (update) => {
      const previous = beforeUpdate?.(state) ?? state;
      state = typeof update === "function" ? update(previous) : update;
    },
    getGeneration: () => 0, runExclusive: async (_direction, task) => task(0),
  });
  return { unregister, http, selected: () => state };
}

describe("private sync Gist discovery UI", () => {
  it("links one result without pulling or pushing data", async () => {
    const fixture = setup(rows(["one"]));
    try {
      render(<GistDiscovery locale={locale} />);
      fireEvent.click(screen.getByRole("button", { name: "Find existing sync Gists" }));
      expect((await screen.findByRole("status")).textContent).toContain("last updated");
      expect(fixture.selected().config.gistSync?.gistId).toBe("one");
      expect(fixture.http.request).toHaveBeenCalledTimes(1);
      expect((fixture.http.request as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
        url: "https://api.github.com/gists?per_page=100", method: "GET",
      });
    } finally { fixture.unregister(); }
  });

  it("shows multiple results newest first and links only the chosen Gist", async () => {
    const fixture = setup(rows(["older", "newer"]));
    try {
      render(<GistDiscovery locale={locale} />);
      fireEvent.click(screen.getByRole("button", { name: "Find existing sync Gists" }));
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Use this Gist" })).toHaveLength(2));
      const cards = screen.getByRole("list").querySelectorAll("li");
      expect(cards[0].textContent).toContain("newer");
      expect(cards[1].textContent).toContain("older");
      expect(fixture.selected().config.gistSync?.gistId).toBeUndefined();
      fireEvent.click(screen.getAllByRole("button", { name: "Use this Gist" })[1]);
      expect(fixture.selected().config.gistSync?.gistId).toBe("older");
    } finally { fixture.unregister(); }
  });

  it("removes visible results when the credential session changes", async () => {
    const old = setup(rows(["account-a-gist", "account-a-second"]));
    try {
      render(<GistDiscovery locale={locale} />);
      fireEvent.click(screen.getByRole("button", { name: "Find existing sync Gists" }));
      expect(await screen.findAllByRole("button", { name: "Use this Gist" })).toHaveLength(2);
      let replacement!: ReturnType<typeof setup>;
      act(() => { replacement = setup(rows(["account-b-gist"])); });
      try {
        expect(screen.queryByRole("button", { name: "Use this Gist" })).toBeNull();
        expect(old.selected().config.gistSync).toBeUndefined();
        expect(replacement.selected().config.gistSync).toBeUndefined();
      } finally { act(replacement.unregister); }
    } finally { old.unregister(); }
  });

  it("announces a failed search separately from a successful empty search", async () => {
    const fixture = setup([]);
    vi.mocked(fixture.http.request).mockResolvedValueOnce({ status: 500, headers: {}, text: "{}" });
    try {
      render(<GistDiscovery locale={locale} />);
      fireEvent.click(screen.getByRole("button", { name: "Find existing sync Gists" }));
      expect((await screen.findByRole("status")).textContent).toContain("Could not complete");
      expect(screen.queryByText("No existing private sync Gist was found.")).toBeNull();
      expect(fixture.selected().config.gistSync).toBeUndefined();
    } finally { act(fixture.unregister); }
  });


  it("shows no success if a concurrent link causes the selection updater to skip", async () => {
    const fixture = setup(rows(["account-a-gist"]), (state) => ({
      ...state, config: { ...state.config, gistSync: { gistId: "latest-link" } },
    }));
    const selected = vi.fn();
    try {
      render(<GistDiscovery locale={locale} onSelected={selected} />);
      fireEvent.click(screen.getByRole("button", { name: "Find existing sync Gists" }));
      expect((await screen.findByRole("status")).textContent).toContain("needs a fresh review");
      expect(fixture.selected().config.gistSync?.gistId).toBe("latest-link");
      expect(selected).not.toHaveBeenCalled();
    } finally { act(fixture.unregister); }
  });

});
