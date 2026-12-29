// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AsterismState, HttpRequest } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/i18n";

const store = vi.hoisted(() => ({
  state: null as unknown, saved: [] as unknown[], token: "", requests: [] as HttpRequest[],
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
    secrets: { getSecret: async (key: string) => key === "github_token" ? store.token : "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        store.requests.push(req);
        if (req.url === "https://api.github.com/user") return { status: 200, headers: {}, text: '{"id":1,"login":"fixture"}' };
        if (req.url === "https://api.github.com/user/starred/acme/tool") {
          return { status: req.method === "GET" ? 404 : 204, headers: {}, text: "" };
        }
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
await preloadLazyViews();

const lastSaved = () => store.saved.at(-1) as AsterismState | undefined;

beforeEach(() => {
  localStorage.clear();
  store.saved = [];
  store.token = "";
  store.requests = [];
  store.state = createDemoState();
});

afterEach(cleanup);

async function openTab(tab: "library" | "settings") {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  fireEvent.click(screen.getByTestId(`nav-${tab}`));
}

describe("store actions reach the views through the real App", () => {
  it("saves a library view, shows it in the rail and deletes it", async () => {
    await openTab("library");
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "stars:>123" } });
    fireEvent.click(await screen.findByTestId("library-save-view"));
    const name = screen.getByRole("textbox", { name: t("zh-TW", "library.savedViews.name") });
    fireEvent.change(name, { target: { value: "Popular" } });
    fireEvent.submit(name.closest("form")!);

    await waitFor(() =>
      expect(lastSaved()?.savedViews).toMatchObject([{ name: "Popular", query: "stars:>123" }]),
    );
    const { id } = lastSaved()!.savedViews![0];
    expect(screen.getByTestId(`library-view-${id}`).textContent).toContain("Popular");

    fireEvent.click(
      screen.getByRole("button", { name: t("zh-TW", "library.savedViews.delete", { name: "Popular" }) }),
    );
    await waitFor(() => expect(lastSaved()?.savedViews).toEqual([]));
  });

  it("offers the import undo after an import and restores the earlier state", async () => {
    await openTab("settings");
    const label = t("zh-TW", "settings.data.restorePreImportBtn");
    await screen.findByText(t("zh-TW", "settings.data.import"));
    expect(screen.queryByRole("button", { name: label })).toBeNull();

    const backup = createDemoState();
    backup.config = { ...backup.config, me: "imported-login" };
    fireEvent.change(document.querySelector('input[type="file"]')!, {
      target: { files: [new File([JSON.stringify(backup)], "backup.json")] },
    });
    fireEvent.click(await screen.findByRole("button", { name: label }));
    await waitFor(() => expect(lastSaved()?.config.me).toBe("imported-login"));

    fireEvent.click(
      await screen.findByRole("button", {
        name: t("zh-TW", "settings.data.restorePreImportConfirmOk"),
      }),
    );
    await waitFor(() => expect(lastSaved()?.config.me).not.toBe("imported-login"));
    expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("offers a retry only for failed sync operations belonging to the verified account", async () => {
    const demo = createDemoState();
    store.token = "fixture-token";
    store.state = {
      ...demo, demoSeed: false,
      config: { ...demo.config, mode: "live", me: "fixture" },
      decisions: {
        "acme/tool": { repo: "acme/tool", decision: "keep", decidedAt: "2026-12-01T00:00:00.000Z" },
      },
    };
    localStorage.setItem("asterism:github-write-permissions:1", JSON.stringify({ star: true, revision: 1 }));
    localStorage.setItem("asterism:github-write-account:1", JSON.stringify({ jobs: [
      { id: "op-1", kind: "star_repo", target: "acme/tool", enqueuedAt: "2026-12-01T00:00:00.000Z",
        attempts: 5, lastError: "HTTP 500", status: "dead_letter" },
    ] }));
    await openTab("settings");
    const retry = await screen.findByTestId("github-sync-queue-retry-failed");
    expect(retry.textContent).toBe(t("zh-TW", "settings.syncQueue.retryFailed", { count: 1 }));
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByTestId("github-sync-queue-retry-failed")).toBeNull());
    expect(store.requests.filter(({ method }) => method === "PUT")).toEqual([
      expect.objectContaining({ url: "https://api.github.com/user/starred/acme/tool" }),
    ]);
  });
});
