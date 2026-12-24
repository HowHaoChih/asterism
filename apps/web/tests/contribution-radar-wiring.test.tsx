// @vitest-environment happy-dom
/** The Contribution Radar from its button in Explore to the library and the GitHub search. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { GitHubApiError, type AsterismState, type HttpRequest, type Repo, type SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  state: null as unknown,
  token: "",
  request: null as unknown as (req: HttpRequest) => Promise<unknown>,
  cached: [] as unknown[],
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async (...entry: unknown[]) => void env.cached.push(entry),
    },
    secrets: { getSecret: async () => env.token, setSecret: async () => {} },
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
const { CONTRIBUTION_RADAR_STRINGS } = await import("../src/components/contributionRadarStrings");
const { ensureLocaleLoaded } = await import("../src/i18n");
const { scanContributions } = await import("../src/lib/contributionScan");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { createGithubSearch, getGithubSearch, publishGithubSearch } = await import("../src/store/githubSearch");
const { blankRepo } = await import("../src/store/quickCapture");
const { contributionStars } = await import("../src/views/explore/ContributionRadarHost");
await preloadLazyViews();

const t = CONTRIBUTION_RADAR_STRINGS.en;
const TOKEN = ["gh", "p_", "x".repeat(36)].join("");
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  language: "Rust",
  topics: ["cli"],
  stars: 100,
  pushedAt: daysAgo(1),
  ...patch,
});
const issue = (name: string, number: number) => ({
  html_url: `https://github.com/${name}/issues/${number}`,
  title: `Issue ${number}`,
  labels: [{ name: "good first issue" }],
  state: "open",
  comments: 1,
  created_at: daysAgo(9),
  updated_at: daysAgo(2),
});

function appState(mode: "live" | "demo", uiLanguage: SupportedLocale = "en"): AsterismState {
  const base = createDemoState();
  const repos = [repo("acme/engine", { openIssues: 4 }), repo("acme/kept"), repo("glow/shade", { archived: true })];
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode, me: "reader", uiLanguage },
    repos: Object.fromEntries(repos.map((item) => [item.fullName, item])),
    events: [
      { login: "Reader", repo: "acme/engine", starredAt: daysAgo(5), starsWhenSeen: 1 },
      { login: "reader", repo: "glow/shade", starredAt: daysAgo(6), starsWhenSeen: 1 },
      { login: "ada", repo: "acme/engine", starredAt: daysAgo(5), starsWhenSeen: 1 },
    ],
    decisions: {
      "acme/kept": { repo: "acme/kept", decision: "keep", decidedAt: daysAgo(3), note: "ask Dana", tags: ["private-tag"] },
    },
  } as unknown as AsterismState;
}

const requests: HttpRequest[] = [];
const searches = () => requests.filter((req) => req.url.includes("/search/issues"));
beforeEach(() => {
  localStorage.clear();
  requests.length = 0;
  env.cached.length = 0;
  env.token = "";
  env.request = async (req) => {
    requests.push(req);
    const found = req.url.includes("/search/issues");
    return {
      status: found ? 200 : 500,
      headers: { etag: '"x"' },
      text: found ? JSON.stringify({ total_count: 1, items: [issue("acme/engine", 7)] }) : "",
    };
  };
  publishGithubSearch(null);
});
afterEach(cleanup);

async function openRadar(state: AsterismState) {
  env.state = state;
  render(<App />);
  const opener = await screen.findByTestId("open-contribution-radar", {}, { timeout: 10_000 });
  opener.focus();
  fireEvent.click(opener);
  return within(await screen.findByTestId("contribution-radar-dialog"));
}

describe("the radar in the running app", () => {
  it("searches the starred projects, with the token for GitHub only", async () => {
    env.token = TOKEN;
    const log = vi.spyOn(console, "log");
    const dialog = await openRadar(appState("live"));
    fireEvent.click(await dialog.findByTestId("contribution-radar-scan"));
    const link = within(await dialog.findByTestId("contribution-radar-item")).getByRole("link");
    expect(link.getAttribute("href")).toBe("https://github.com/acme/engine/issues/7");

    expect(searches()).toHaveLength(1);
    const [sent] = searches();
    const url = new URL(sent!.url);
    expect(url.origin).toBe("https://api.github.com");
    expect(sent!.method).toBe("GET");
    expect(sent!.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    // Neither the archived project nor the one that is only kept here.
    expect(url.searchParams.get("q")!.match(/repo:\S+/g)).toEqual(["repo:acme/engine"]);
    expect(decodeURIComponent(sent!.url)).not.toMatch(/Dana|private-tag|reader/);
    expect(sent!.url).not.toContain(TOKEN);
    // The token and the results stay out of the page, the log and the stored cache.
    expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(env.cached)).not.toMatch(/search\/issues/);
  });

  it.each([
    ["without a connection", "", "live", t.blocked.disconnected],
    ["in demo mode", TOKEN, "demo", t.blocked.demo],
  ] as const)("never asks GitHub %s", async (_label, token, mode, text) => {
    env.token = token;
    const dialog = await openRadar(appState(mode));
    expect(getGithubSearch()).toBeNull();
    expect(dialog.getByTestId("contribution-radar-blocked").textContent).toContain(text);
    expect(dialog.queryByTestId("contribution-radar-scan")).toBeNull();
    fireEvent.click(dialog.getByTestId("contribution-radar-example"));
    fireEvent.click(dialog.getByTestId("contribution-radar-read"));
    expect(dialog.getAllByTestId("contribution-radar-item")).toHaveLength(3);
    expect(requests.filter((req) => req.url.includes("/search/"))).toEqual([]);
  });

  it.each([
    [429, {}, "rateLimited"],
    [403, { "x-ratelimit-remaining": "0" }, "rateLimited"],
    [401, {}, "failed"],
    [0, {}, "offline"],
  ])("explains a %i answer", async (code, headers, kind) => {
    env.token = TOKEN;
    const dialog = await openRadar(appState("live"));
    env.request = async () => {
      if (code === 0) throw new Error("Failed to fetch");
      return { status: code, headers, text: "{}" };
    };
    fireEvent.click(await dialog.findByTestId("contribution-radar-scan"));
    expect((await dialog.findByRole("alert")).dataset.kind).toBe(kind);
    expect(dialog.getByTestId("contribution-radar-use-paste")).toBeTruthy();
  });

  it("returns the focus to its button and leaves the keys of the list alone", async () => {
    await openRadar(appState("live"));
    fireEvent.keyDown(screen.getByTestId("contribution-radar-dialog"), { key: "Escape" });
    expect(screen.queryByTestId("contribution-radar-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-contribution-radar"));
  });

  it.each([
    ["zh-TW", "貢獻雷達"],
    ["zh-CN", "贡献雷达"],
    ["en", "Contribution Radar"],
    ["ja", "貢献レーダー"],
    ["ko", "기여 레이더"],
  ] as const)("speaks %s", async (locale, title) => {
    await ensureLocaleLoaded(locale);
    await openRadar(appState("live", locale));
    expect(screen.getByTestId("open-contribution-radar").textContent).toBe(title);
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
  });
});

describe("the data behind it", () => {
  it("takes the stars of the reader only, without notes and tags", () => {
    const stars = contributionStars(appState("live"));
    expect(stars.map((item) => [item.fullName, item.archived, item.openIssues])).toEqual([
      ["acme/engine", false, 4],
      ["glow/shade", true, null],
    ]);
    expect(JSON.stringify(stars)).not.toMatch(/Dana|private-tag/);
  });

  const signal = () => new AbortController().signal;
  const all = { starredOnly: false, language: "", topic: "" };
  const page = (items: unknown[], more = false) => ({ items, more });
  const failure = (status: number) => new GitHubApiError("x", status, "other");

  it("splits many stars into a few searches, most active first", async () => {
    const starred = Array.from({ length: 150 }, (_, i) => ({ fullName: `o/r${i}`, pushedAt: daysAgo(i + 1) }));
    const search = vi.fn(async () => page([issue("o/r0", 1)], true));
    const scan = await scanContributions(search, starred, { ...all, starredOnly: true }, signal());
    expect(search).toHaveBeenCalledTimes(3);
    const names = search.mock.calls.flatMap((call) => (call as unknown as [string, string])[1].match(/repo:\S+/g)!);
    expect(names).toEqual(starred.slice(0, 120).map((item) => `repo:${item.fullName}`));
    expect(scan).toMatchObject({ searched: 120, available: 150, more: true, incomplete: false });
    expect(scan.issues).toHaveLength(3);
  });

  it("finds public projects first, then their issues", async () => {
    const search = vi.fn(async (kind: string) =>
      page(kind === "repositories" ? [{ full_name: "a/b", language: "Go" }, null, { full_name: 5 }] : [issue("a/b", 1)]),
    );
    const scan = await scanContributions(search, [], { ...all, language: "Go", topic: "CLI" }, signal());
    expect(search.mock.calls.map(([kind]) => kind)).toEqual(["repositories", "issues"]);
    expect((search.mock.calls[0] as unknown[])[1]).toContain('language:"Go" topic:cli');
    expect(scan.repos).toEqual([{ fullName: "a/b", language: "Go", pushedAt: null }]);
  });

  it("asks nothing without a matching project", async () => {
    const search = vi.fn();
    const scan = await scanContributions(search, [], { ...all, starredOnly: true }, signal());
    expect(scan).toMatchObject({ searched: 0, issues: [] });
    expect(search).not.toHaveBeenCalled();
  });

  it("keeps what it got when a part fails, and fails when everything does", async () => {
    const starred = Array.from({ length: 80 }, (_, i) => ({ fullName: `o/r${i}` }));
    const scope = { ...all, starredOnly: true };
    const limited = new GitHubApiError("x", 429, "rate_limit");
    const once = vi.fn().mockResolvedValueOnce(page([issue("o/r0", 1)])).mockRejectedValueOnce(limited);
    expect(await scanContributions(once, starred, scope, signal())).toMatchObject({ incomplete: true, issues: [{}] });
    await expect(
      scanContributions(vi.fn().mockRejectedValueOnce(failure(422)).mockRejectedValue(limited), starred, scope, signal()),
    ).rejects.toBe(limited);
    // Renamed or private projects are no failure of the search.
    expect(await scanContributions(vi.fn().mockRejectedValue(failure(422)), starred, scope, signal())).toMatchObject({
      incomplete: true,
      issues: [],
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      scanContributions(vi.fn().mockRejectedValue(limited), starred, scope, controller.signal),
    ).rejects.toThrow(/abort/i);
  });

  it("reads one page of results and checks their shape", async () => {
    const http = { request: vi.fn(async () => ({ status: 200, headers: {}, text: '{"total_count":3,"items":[1]}' })) };
    const search = createGithubSearch(http, TOKEN);
    expect(await search("issues", 'label:"a b" c&d', { perPage: 10 })).toEqual({ items: [1], more: true });
    const [sent] = http.request.mock.calls[0] as unknown as [HttpRequest];
    expect(sent.url).toBe(
      "https://api.github.com/search/issues?q=label%3A%22a+b%22+c%26d&sort=updated&order=desc&per_page=10",
    );
    http.request.mockResolvedValue({ status: 200, headers: {}, text: "[]" });
    await expect(search("repositories", "x", { perPage: 1 })).rejects.toBeInstanceOf(GitHubApiError);
  });
});
