// @vitest-environment happy-dom
/** The SBOM studio behind the manifest matcher of the drawer: real engine, real library records. */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { STACK_MANIFEST_STRINGS, StackManifestModal } from "../src/components/StackManifestModal";
import { preloadLazyViews } from "../src/lib/lazyView";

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
const library = [
  target,
  repo("facebook/react"),
  repo("request/request", { archived: true, license: "Apache-2.0" }),
  // Shares its last part with `@babel/core`, but is another project.
  repo("vuejs/core", { license: "MIT" }),
];
/** Known from a curator, but neither starred nor kept. */
const stranger = repo("lodash/lodash");
const repos = Object.fromEntries([...library, stranger].map((r) => [r.fullName, r]));
const libraryRepos = new Set(library.map(({ fullName }) => fullName.toLowerCase()));
const MANIFEST = JSON.stringify({
  name: "@me/shop",
  version: "3.1.0",
  dependencies: { react: "^19.0.0", request: "2.88.0", lodash: "4.17.21", "@babel/core": "7.0.0" },
  devDependencies: { vitest: "~5.1.0" },
});

const noop = () => undefined;
const onClose = vi.fn();
const showDrawer = (locale: SupportedLocale = "en") =>
  render(
    <TriageDrawer
      repo={target}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale={locale}
      repos={repos}
      libraryRepos={libraryRepos}
      onOpenRepo={noop}
      onClose={onClose}
      onRefresh={noop}
      onDecide={noop}
      onUndo={noop}
    />,
  );
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
function analyze(text: string) {
  fireEvent.change(screen.getByTestId("stack-manifest-paste"), { target: { value: text } });
  click("stack-manifest-analyze");
}
function openMatcher(text = MANIFEST) {
  click("stack-manifest-toggle");
  click("stack-manifest-pick");
  analyze(text);
}
function openStudio() {
  screen.getByTestId("stack-manifest-export-sbom").focus();
  click("stack-manifest-export-sbom");
}
const preview = () => screen.getByTestId("sbom-studio-preview").textContent!;

beforeAll(async () => {
  // The dialog registers with the section, and the studio with the dialog.
  for (let depth = 0; depth < 3; depth++) await preloadLazyViews();
});
afterEach(() => {
  cleanup();
  onClose.mockReset();
  vi.unstubAllGlobals();
});

describe("SBOM studio in the drawer", () => {
  it("exports the dependencies on screen with the data of the library, on the device", () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    showDrawer();
    openMatcher();
    expect(screen.queryByTestId("sbom-studio-modal")).toBeNull();
    openStudio();

    const bom = JSON.parse(preview());
    expect(bom.metadata.component).toMatchObject({ name: "@me/shop", version: "3.1.0" });
    const facts = bom.components.map((item: Record<string, unknown>) => [
      item.purl,
      item.scope,
      (item.licenses as Array<{ license: { id: string } }>)?.[0].license.id,
    ]);
    expect(facts).toEqual([
      ["pkg:npm/%40babel/core@7.0.0", "required", undefined],
      ["pkg:npm/lodash@4.17.21", "required", undefined],
      ["pkg:npm/react", "required", "MIT"],
      ["pkg:npm/request@2.88.0", "required", "Apache-2.0"],
      ["pkg:npm/vitest", "excluded", undefined],
    ]);
    expect(bom.components[3].externalReferences).toEqual([
      { type: "vcs", url: "https://github.com/request/request" },
    ]);
    expect(screen.getByTestId("sbom-studio-stats").textContent).toContain("Archived1");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("closes one dialog at a time and gives the focus back", () => {
    showDrawer();
    openMatcher();
    openStudio();
    const matcher = screen.getByTestId("stack-manifest-modal");
    expect(matcher.inert).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("sbom-studio-modal")).toBeNull();
    expect(screen.getByTestId("stack-manifest-modal")).toBe(matcher);
    expect(matcher.inert).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId("stack-manifest-export-sbom"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("describes the manifest that was analyzed, not a later draft", () => {
    showDrawer();
    openMatcher();
    fireEvent.change(screen.getByTestId("stack-manifest-paste"), { target: { value: "module other" } });
    openStudio();
    expect(JSON.parse(preview()).metadata.component.name).toBe("@me/shop");
    click("sbom-studio-close");
    analyze("module example.com/next\n\nrequire github.com/facebook/react v1.0.0\n");
    openStudio();
    const bom = JSON.parse(preview());
    expect(bom.metadata.component.name).toBe("example.com/next");
    expect(bom.components).toHaveLength(1);
    expect(bom.components[0]).toMatchObject({ purl: "pkg:golang/github.com/facebook/react@v1.0.0" });
  });

  it("offers no export without dependencies or without a host for it", () => {
    showDrawer();
    openMatcher('{ "dependencies": ');
    expect(screen.queryByTestId("stack-manifest-export-sbom")).toBeNull();
    analyze('{ "name": "empty" }');
    expect(screen.getByTestId("stack-manifest-summary")).toBeTruthy();
    expect(screen.queryByTestId("stack-manifest-export-sbom")).toBeNull();
    cleanup();

    render(<StackManifestModal open locale="en" onClose={noop} />);
    analyze(MANIFEST);
    expect(screen.getByTestId("stack-manifest-summary")).toBeTruthy();
    expect(screen.queryByTestId("stack-manifest-export-sbom")).toBeNull();
  });

  it("follows the language of the app", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
      const { unmount } = showDrawer(locale);
      openMatcher();
      const button = screen.getByTestId("stack-manifest-export-sbom");
      expect(button.textContent).toBe(STACK_MANIFEST_STRINGS[locale].exportSbom);
      openStudio();
      expect(screen.getByTestId("sbom-studio-modal").parentElement!.lang).toBe(locale);
      unmount();
    }
  });
});
