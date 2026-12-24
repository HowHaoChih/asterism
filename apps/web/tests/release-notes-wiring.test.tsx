// @vitest-environment happy-dom
/** The release notes from the drawer to the store and to GitHub. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, HttpRequest } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "t0ken-of-the-reader";
const env = vi.hoisted(() => ({
  state: null as unknown,
  token: "",
  request: null as unknown as (req: HttpRequest) => Promise<unknown>,
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async (key: string) => (key === "github_token" ? env.token : ""), setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: (req: HttpRequest) => env.request(req) },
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
const { TriageDrawer } = await import("../src/components/TriageDrawer");
const { ensureLocaleLoaded } = await import("../src/i18n");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { blankRepo } = await import("../src/store/quickCapture");
const { getReleaseNotesReader, publishReleaseNotesReader } = await import("../src/store/githubReleaseNotesReader");
await preloadLazyViews();

const REPO = { ...blankRepo("Acme/Known"), description: "A tool", language: "Go", stars: 5, pushedAt: "2026-12-01T00:00:00Z" };
const OTHER = { ...REPO, fullName: "Acme/Other", htmlUrl: "https://github.com/Acme/Other" };

function appState(patch: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "reader", uiLanguage: "en", tastemakers: [], ...patch },
    repos: { "Acme/Known": REPO },
    events: [],
    decisions: { "Acme/Known": { repo: "Acme/Known", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" } },
    starCollections: [],
  } as unknown as AsterismState;
}

const requests: HttpRequest[] = [];
const releaseRequests = () => requests.filter(({ url }) => url.includes("/releases?"));
beforeEach(async () => {
  await ensureLocaleLoaded("en");
  env.state = appState();
  env.token = TOKEN;
  requests.length = 0;
  env.request = async (req) => {
    requests.push(req);
    const body = req.url.includes("/releases?")
      ? [{ tag_name: "v1.0.0", body: "- Fix CVE-2026-1000", published_at: "2026-12-01T00:00:00Z" }]
      : {};
    return { status: 200, headers: {}, text: JSON.stringify(body) };
  };
});
afterEach(() => {
  cleanup();
  publishReleaseNotesReader(null);
  vi.restoreAllMocks();
});

async function openSection() {
  render(<App />);
  fireEvent.click(await screen.findByTestId("nav-library"));
  const name = await waitFor(() => {
    const row = document.querySelector<HTMLElement>('.library-row[data-repo="Acme/Known"] .library-row-name');
    if (!row) throw new Error("The library has no row yet");
    return row;
  });
  fireEvent.click(name);
  return within(await screen.findByTestId("release-notes-section"));
}

describe("release notes in the app", () => {
  it("asks GitHub for one project once the section is opened, and names nobody's token", async () => {
    const log = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    const section = await openSection();
    await waitFor(() => expect(getReleaseNotesReader()).not.toBeNull());
    expect(releaseRequests()).toEqual([]);
    fireEvent.click(section.getByTestId("release-notes-toggle"));
    await section.findByTestId("release-notes-list");
    expect(releaseRequests()).toHaveLength(1);
    expect(releaseRequests()[0]).toMatchObject({
      url: "https://api.github.com/repos/Acme/Known/releases?per_page=20",
      method: "GET",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(section.getByTestId("release-highlights").textContent).toContain("CVE-2026-1000");
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(log.flatMap((spy) => spy.mock.calls))).not.toContain(TOKEN);
    const carriers = requests.filter((request) => JSON.stringify(request).includes(TOKEN));
    expect(new Set(carriers.map(({ url }) => new URL(url).origin))).toEqual(new Set(["https://api.github.com"]));
  });

  it.each([
    ["in demo mode", { mode: "demo" as const }, TOKEN],
    ["without a token", {}, ""],
  ])("never asks GitHub %s; pasting works all the same", async (_name, config, token) => {
    env.state = appState(config);
    env.token = token;
    const section = await openSection();
    expect(getReleaseNotesReader()).toBeNull();
    fireEvent.click(section.getByTestId("release-notes-toggle"));
    expect(section.queryByTestId("release-notes-load")).toBeNull();
    fireEvent.click(section.getByTestId("release-notes-paste-toggle"));
    fireEvent.change(section.getByTestId("release-notes-text"), { target: { value: "## 1.0.0\n- One" } });
    fireEvent.click(section.getByTestId("release-notes-read"));
    expect(section.getByTestId("release-notes-list")).toBeTruthy();
    expect(releaseRequests()).toEqual([]);
  });
});

describe("release notes in the drawer", () => {
  const noop = () => undefined;
  const onDecide = vi.fn();
  const onNavigate = vi.fn();
  const drawer = (repo = REPO) => (
    <TriageDrawer
      repo={repo}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale="en"
      onClose={noop}
      onRefresh={noop}
      onDecide={onDecide}
      onUndo={noop}
      onNavigate={onNavigate}
    />
  );

  it("sits folded behind the README, among the sources", () => {
    render(drawer());
    const readme = screen.getByTestId("drawer-readme");
    const section = screen.getByTestId("release-notes-section");
    expect(readme.compareDocumentPosition(section)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(section.closest("[data-drawer-group]")!.getAttribute("data-drawer-group")).toBe("sources");
    expect(screen.getByTestId("release-notes-toggle").getAttribute("aria-expanded")).toBe("false");
  });

  it("starts over for another project", async () => {
    const read = vi.fn(async (name: string) => [{ tag_name: name === REPO.fullName ? "v1.0.0" : "v2.0.0" }]);
    publishReleaseNotesReader(read);
    const { rerender } = render(drawer());
    fireEvent.click(screen.getByTestId("release-notes-toggle"));
    await waitFor(() => expect(document.querySelector('[data-release="v1.0.0"]')).toBeTruthy());
    rerender(drawer(OTHER));
    expect(document.querySelector("[data-release]")).toBeNull();
    fireEvent.click(screen.getByTestId("release-notes-toggle"));
    await waitFor(() => expect(document.querySelector('[data-release="v2.0.0"]')).toBeTruthy());
    expect(read.mock.calls.map(([name]) => name)).toEqual(["Acme/Known", "Acme/Other"]);
  });

  it("keeps the shortcuts of the drawer out of the text field", () => {
    render(drawer());
    fireEvent.click(screen.getByTestId("release-notes-toggle"));
    fireEvent.click(screen.getByTestId("release-notes-paste-toggle"));
    for (const key of ["j", "k", "s"]) fireEvent.keyDown(screen.getByTestId("release-notes-text"), { key });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId("release-notes-toggle"), { key: "j" });
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(1);
  });
});
