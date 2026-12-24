// @vitest-environment happy-dom
/** The manifest matcher in the drawer: the real engine and dialog on the records of the library. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { STACK_MANIFEST_MAX_BYTES } from "../src/components/StackManifestModal";
import { StackManifestSection } from "../src/components/StackManifestSection";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 2000,
    topics: [],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    homepage: "",
    isFork: false,
    ...patch,
  };
}

const target = repo("acme/target");
const react = repo("facebook/react");
const request = repo("request/request", { archived: true });
/** Known from a curator, but neither starred nor kept. */
const stranger = repo("lodash/lodash");
const repos = Object.fromEntries([target, react, request, stranger].map((r) => [r.fullName, r]));
const libraryRepos = new Set(["acme/target", "facebook/react", "request/request"]);
const MANIFEST = JSON.stringify({
  dependencies: { react: "^19.0.0", request: "2.88.0", lodash: "^4.0.0", target: "github:acme/target" },
});

const noop = () => undefined;
const drawer = (patch: Partial<ComponentProps<typeof TriageDrawer>> = {}) => (
  <TriageDrawer
    repo={target}
    brief={null}
    starredBy={[]}
    loading={false}
    llmEnabled={false}
    locale="en"
    repos={repos}
    libraryRepos={libraryRepos}
    onOpenRepo={noop}
    onClose={noop}
    onRefresh={noop}
    onDecide={noop}
    onUndo={noop}
    {...patch}
  />
);
/** Like the app: opening a repo shows it in the same drawer. */
function App() {
  const [shown, setShown] = useState(target);
  return drawer({ repo: shown, onOpenRepo: setShown });
}

const section = () => screen.getByTestId("stack-manifest-section");
const toggle = () => screen.getByTestId("stack-manifest-toggle");
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const text = (testId: string) => screen.getByTestId(testId).textContent;
const shownRepo = () => screen.getByTestId("triage-drawer").dataset.repo;
function openDialog() {
  click("stack-manifest-toggle");
  screen.getByTestId("stack-manifest-pick").focus();
  click("stack-manifest-pick");
}
function pickFile(content: string, name = "package.json") {
  const file = new File([content], name);
  fireEvent.change(screen.getByTestId("stack-manifest-file"), { target: { files: [file] } });
}
async function match() {
  openDialog();
  pickFile(MANIFEST);
  await screen.findByTestId("stack-manifest-summary");
}
const openMatch = (fullName: string) =>
  fireEvent.click(screen.getByRole("button", { name: `Open ${fullName}` }));

beforeAll(async () => {
  await preloadLazyViews();
  // The dialog registers with the section.
  await preloadLazyViews();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("manifest matcher in the drawer", () => {
  it("starts folded below the scorecard and folds again for another repo", () => {
    const { rerender } = render(drawer());
    const scorecard = screen.getByTestId("decision-scorecard-section");
    expect(scorecard.compareDocumentPosition(section())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!)!;
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    expect(panel.childElementCount).toBe(0);

    click("stack-manifest-toggle");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(text("stack-manifest-scope")).toContain("3 projects");
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();

    rerender(drawer({ repo: react }));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("matches a picked file with the library only, on the device", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    render(drawer());
    await match();
    expect(text("stack-manifest-coverage-value")).toBe("75%");
    expect(text("stack-manifest-archived-count")).toMatch(/ 1$/);
    const names = screen.getAllByTestId("stack-manifest-open-repo").map((el) => el.textContent);
    expect(names.sort()).toEqual(["acme/target", "facebook/react", "request/request"]);
    expect(fetched).not.toHaveBeenCalled();

    // The drawer has no search to offer, so an untracked dependency has no dead button.
    click("stack-manifest-tab-untracked");
    expect(text("stack-manifest-untracked-item")).toContain("lodash");
    expect(screen.queryByTestId("stack-manifest-search-untracked")).toBeNull();
  });

  it("opens a match in the drawer, with a way back", async () => {
    render(<App />);
    await match();
    openMatch("facebook/react");
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();
    expect(shownRepo()).toBe("facebook/react");
    expect(screen.getByTestId("triage-drawer").contains(document.activeElement)).toBe(true);
    click("drawer-back");
    expect(shownRepo()).toBe("acme/target");
  });

  it("only closes the dialog when the match is already on screen", async () => {
    render(<App />);
    await match();
    openMatch("acme/target");
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();
    expect(shownRepo()).toBe("acme/target");
    expect(screen.queryByTestId("drawer-back")).toBeNull();
  });

  it("refuses a file above the limit without reading it", async () => {
    render(drawer());
    openDialog();
    const file = new File(["x".repeat(STACK_MANIFEST_MAX_BYTES + 1)], "package.json");
    const read = vi.spyOn(file, "text");
    fireEvent.change(screen.getByTestId("stack-manifest-file"), { target: { files: [file] } });
    await waitFor(() => expect(text("stack-manifest-error")).toContain("512 KiB"));
    expect(read).not.toHaveBeenCalled();
    expect(screen.queryByTestId("stack-manifest-summary")).toBeNull();
  });

  it("closes only the dialog on Escape and returns to its button", () => {
    const onClose = vi.fn();
    render(drawer({ onClose }));
    openDialog();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId("stack-manifest-pick"));
  });

  it("says when the library is empty instead of matching with nothing", () => {
    render(drawer({ libraryRepos: new Set(["gone/unknown"]) }));
    click("stack-manifest-toggle");
    expect(screen.getByTestId("stack-manifest-no-library")).toBeTruthy();
    expect(screen.queryByTestId("stack-manifest-pick")).toBeNull();
  });

  it("is left out without library data, but does not need data about the repo", () => {
    for (const patch of [{ repos: undefined }, { libraryRepos: undefined }, { onOpenRepo: undefined }]) {
      const { unmount } = render(drawer(patch));
      expect(screen.queryByTestId("stack-manifest-section")).toBeNull();
      unmount();
    }
    render(drawer({ repo: blankRepo("delta/captured") }));
    expect(section()).toBeTruthy();
  });

  it("speaks all five languages, and English for any other", () => {
    const texts = new Map<string, string>();
    const read = () => {
      click("stack-manifest-toggle");
      return section().textContent!;
    };
    for (const locale of LOCALES) {
      const { unmount } = render(drawer({ locale }));
      expect(section().lang).toBe(locale);
      expect(within(section()).getByRole("heading").tagName).toBe("H3");
      texts.set(locale, read());
      unmount();
    }
    expect(new Set(texts.values()).size).toBe(LOCALES.length);

    render(
      <StackManifestSection
        repoFullName={target.fullName}
        repos={repos}
        libraryRepos={libraryRepos}
        locale={"fr" as SupportedLocale}
        onOpenRepo={noop}
      />,
    );
    expect(section().lang).toBe("en");
    expect(read()).toBe(texts.get("en"));
  });
});
