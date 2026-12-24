// @vitest-environment happy-dom
/**
 * The decision scorecard in the drawer. The real engine and the real similarity search run on the
 * records of the library; only the clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import * as core from "@asterism/core";
import type { Repo, StarEvent, SupportedLocale } from "@asterism/core";
import { DecisionScorecardSection } from "../src/components/DecisionScorecardSection";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { t } from "../src/i18n";
import type { DownloadTextFileOptions } from "../src/lib/download";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";
import { CompareDialog } from "../src/views/library/CompareDialog";

vi.mock("@asterism/core", async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, findSimilarStarredRepos: vi.fn(actual.findSimilarStarredRepos) };
});

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

/** A record as GitHub reports it: license and homepage are known. */
function repo(fullName: string, description: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description,
    language: "",
    stars: 2000,
    topics: [],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    homepage: "",
    isFork: false,
    forks: 600,
    openIssues: 10,
    ...patch,
  };
}

const target = repo("acme/vecstore", "Vector database", { stars: 60_000, license: "AGPL-3.0" });
const starred = repo("beta/lookup", "Vector database for search", { stars: 300 });
const stranger = repo("gamma/vectors", "Vector database");
const captured = { ...blankRepo("delta/vectors"), description: "Vector database" };
const others = ["Watercolor brushes", "Chess puzzles", "Weather forecast", "Sourdough recipes"].map(
  (description, i) => repo(`far/o${i}`, description),
);
const byName = (...list: Repo[]) => Object.fromEntries(list.map((item) => [item.fullName, item]));
const library = (...list: Repo[]) => new Set(list.map((item) => item.fullName.toLowerCase()));
const repos = byName(target, starred, stranger, captured, ...others);
const libraryRepos = library(starred, captured, ...others);
const tastemakers = Array.from({ length: 5 }, (_, i) => ({ login: `Person${i}`, note: "", weight: 1 }));
const events: StarEvent[] = tastemakers.map(({ login }) => ({
  login,
  repo: target.fullName,
  starredAt: daysAgo(5),
  starsWhenSeen: null,
}));

const noop = () => undefined;
const drawer = (patch: Partial<ComponentProps<typeof TriageDrawer>> = {}) => (
  <TriageDrawer
    repo={target}
    brief={null}
    decision={{
      repo: target.fullName,
      decision: "keep",
      decidedAt: "2026-12-01T00:00:00Z",
      note: "my private thought",
      tags: ["secret-project"],
    }}
    starredBy={[]}
    loading={false}
    llmEnabled={false}
    locale="en"
    repos={repos}
    libraryRepos={libraryRepos}
    events={events}
    tastemakers={tastemakers}
    onClose={noop}
    onRefresh={noop}
    onDecide={noop}
    onUndo={noop}
    {...patch}
  />
);
const section = () => screen.getByTestId("decision-scorecard-section");
const toggle = () => screen.getByTestId("scorecard-toggle");
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
async function open() {
  click("scorecard-toggle");
  return within(await within(section()).findByTestId("decision-scorecard-panel"));
}
const scores = () =>
  Object.fromEntries(
    screen
      .getAllByTestId("scorecard-candidate")
      .map((row) => [
        row.dataset.fullName,
        within(row).getByTestId("scorecard-candidate-total").textContent,
      ]),
  );

let downloads: DownloadTextFileOptions[];
let copied: string[];

beforeAll(async () => {
  await preloadLazyViews();
});
beforeEach(() => {
  localStorage.clear();
  downloads = [];
  copied = [];
  vi.spyOn(download, "downloadTextFile").mockImplementation((options) => void downloads.push(options));
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void copied.push(text) },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("decision scorecard in the drawer", () => {
  it("starts folded below the supply chain card, without comparing anything", async () => {
    const search = vi.mocked(core.findSimilarStarredRepos);
    search.mockClear();
    const { rerender } = render(drawer());
    const posture = screen.getByTestId("supply-chain-posture-card");
    expect(posture.compareDocumentPosition(section())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
    expect(panel.childElementCount).toBe(0);
    expect(search).not.toHaveBeenCalled();

    await open();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);

    rerender(drawer({ repo: starred }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("decision-scorecard-panel")).toBeNull();
  });

  it("scores the project against its library, not against strangers or unread captures", async () => {
    render(drawer());
    await open();
    expect(Object.keys(scores())).toEqual(["acme/vecstore", "beta/lookup"]);
    expect(screen.queryByTestId("scorecard-data-note")).toBeNull();
    click("scorecard-preset-commercial_safe");
    expect(Object.keys(scores())).toEqual(["beta/lookup", "acme/vecstore"]);
  });

  it("gives the same scores as the comparison dialog", async () => {
    const view = render(drawer());
    await open();
    const inDrawer = scores();
    view.unmount();

    document.documentElement.lang = "en";
    render(
      <CompareDialog
        tr={(key, params) => t("en", key, params)}
        title="vector tools"
        repos={[target, starred]}
        events={events}
        tastemakers={tastemakers}
        onClose={noop}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Weighted score and ADR" }));
    await screen.findByTestId("decision-scorecard-panel");
    expect(scores()).toEqual(inDrawer);
  });

  it("keeps the preset and the title while folded", async () => {
    render(drawer());
    await open();
    click("scorecard-preset-bleeding_edge");
    fireEvent.change(screen.getByTestId("scorecard-adr-title-input"), { target: { value: "Q1 search" } });
    click("scorecard-toggle");
    expect(document.getElementById(toggle().getAttribute("aria-controls")!)!.hidden).toBe(true);
    click("scorecard-toggle");
    expect(screen.getByTestId("scorecard-preset-bleeding_edge").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId<HTMLInputElement>("scorecard-adr-title-input").value).toBe("Q1 search");
  });

  it("scores a project without alternatives on its own and says so", async () => {
    for (const patch of [
      { repos: undefined, libraryRepos: undefined, events: undefined, tastemakers: undefined },
      { libraryRepos: new Set<string>() },
      { repos: byName(target, ...others), libraryRepos: library(...others) },
    ]) {
      const { unmount } = render(drawer(patch));
      await open();
      expect(Object.keys(scores())).toEqual(["acme/vecstore"]);
      expect(screen.getByTestId("scorecard-alone")).toBeTruthy();
      unmount();
    }
  });

  it("says when a license was never read, but not when a project declares none", async () => {
    const bare = { ...target, license: undefined };
    const view = render(drawer({ repo: bare }));
    await open();
    expect(screen.queryByTestId("scorecard-unsynced")).toBeNull();
    view.unmount();

    render(drawer({ repo: { ...bare, homepage: undefined } }));
    await open();
    expect(screen.getByTestId("scorecard-unsynced")).toBeTruthy();
  });

  it("shows nothing for a project nobody fetched yet", () => {
    render(drawer({ repo: captured }));
    expect(screen.queryByTestId("decision-scorecard-section")).toBeNull();
  });

  it("exports the same record twice, without private notes or tokens", async () => {
    render(drawer({ repo: { ...target, description: `Vector database ${FAKE_TOKEN}` } }));
    await open();
    await act(async () => click("scorecard-copy-adr"));
    click("scorecard-download-adr");
    expect(copied[0]).toContain("vecstore / lookup");
    expect(copied[0]).toContain("https://github.com/acme/vecstore");
    expect(copied[0]).not.toMatch(/private thought|secret-project/);
    expect(copied[0]).not.toContain(FAKE_TOKEN);
    expect(downloads).toMatchObject([{ filename: "adr-decision-scorecard.md", content: copied[0] }]);
    expect(screen.getByTestId("scorecard-copy-status").textContent).toBe("Copied to the clipboard");
  });

  it("shows one title and keeps the headings in order", async () => {
    render(drawer());
    await open();
    const headings = within(section()).getAllByRole("heading");
    expect(headings.map((el) => el.tagName)).toEqual(["H3", "H4", "H4", "H4", "H4"]);
  });

  it("speaks all five languages, and English for any other", async () => {
    const alone = { repos: undefined, repo: { ...target, license: undefined, homepage: undefined } };
    const seen = new Set<string>();
    for (const locale of LOCALES) {
      const { unmount } = render(drawer({ ...alone, locale }));
      expect(section().lang).toBe(locale);
      const folded = section().textContent!;
      await open();
      seen.add(folded).add(section().textContent!);
      unmount();
    }
    expect(seen.size).toBe(LOCALES.length * 2);

    render(
      <DecisionScorecardSection
        {...alone}
        events={events}
        tastemakers={tastemakers}
        locale={"fr" as SupportedLocale}
      />,
    );
    expect(section().lang).toBe("en");
    expect(seen.has(section().textContent!)).toBe(true);
    await open();
    expect(seen.has(section().textContent!)).toBe(true);
  });
});
