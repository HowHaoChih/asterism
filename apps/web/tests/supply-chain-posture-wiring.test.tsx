// @vitest-environment happy-dom
/**
 * The supply chain card in the drawer. The real engine runs on the record of the library; only the
 * clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { SupplyChainPostureSection } from "../src/components/SupplyChainPostureSection";
import { TriageDrawer } from "../src/components/TriageDrawer";
import type { DownloadTextFileOptions } from "../src/lib/download";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

/** A record as GitHub reports it: license, homepage and fork flag are known. */
function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A tool",
    language: "TypeScript",
    stars: 2000,
    topics: ["cli"],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    homepage: "",
    isFork: false,
    forks: 600,
    openIssues: 10,
    hasSecurityPolicy: true,
    ...patch,
  };
}

const noop = () => undefined;
const drawer = (target: Repo, locale: SupportedLocale = "en") => (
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
    locale={locale}
    onClose={noop}
    onRefresh={noop}
    onDecide={noop}
    onUndo={noop}
  />
);
const card = () => screen.getByTestId("supply-chain-posture-card");
const toggle = () => screen.getByTestId("posture-toggle");
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const statuses = () =>
  Object.fromEntries(
    [...card().querySelectorAll<HTMLElement>("[data-check-row]")].map((row) => [
      row.dataset.checkId,
      row.dataset.status,
    ]),
  );
const detail = (id: string) => screen.getByTestId(`posture-check-detail-${id}`).textContent!;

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

describe("supply chain card in the drawer", () => {
  it("starts folded below the vitality card and folds again for the next project", () => {
    const { rerender } = render(drawer(repo("up/stream")));
    const vitality = screen.getByTestId("repo-vitality-card");
    expect(vitality.compareDocumentPosition(card())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    for (const id of ["posture-checks-panel", "posture-ticket-section", "posture-data-note"]) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
    click("posture-toggle");
    expect(document.getElementById(toggle().getAttribute("aria-controls")!)).toBeTruthy();
    expect(screen.getByTestId("vitality-details").hidden).toBe(true);

    rerender(drawer(repo("next/one"), "zh-TW"));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("posture-repo").textContent).toBe("next/one");
  });

  it("can recommend a project with a security policy, and still warns about the advisories", () => {
    render(drawer(repo("up/stream")));
    expect(card().dataset.verdict).toBe("ready");
    click("posture-toggle");
    expect(statuses()).toEqual({
      maintenance: "pass",
      license: "pass",
      security_policy: "pass",
      advisories: "warn",
      origin_and_docs: "pass",
    });
    expect(detail("advisories")).toContain("not looked up");
    expect(screen.getByTestId("posture-data-note").textContent).toContain(
      '"Ready to adopt" does not mean free of vulnerabilities',
    );
    expect(screen.queryByTestId("posture-unsynced")).toBeNull();
    expect(screen.queryByTestId("posture-policy-unknown")).toBeNull();
    expect(screen.getByTestId("posture-security-link").getAttribute("href")).toBe(
      "https://github.com/up/stream/security",
    );
  });

  it("fails a project without a security policy and asks for a review", () => {
    render(drawer(repo("up/stream", { hasSecurityPolicy: false })));
    expect(card().dataset.verdict).toBe("review_needed");
    click("posture-toggle");
    expect(statuses().security_policy).toBe("fail");
    expect(detail("security_policy")).toContain("No security policy is published");
    expect(screen.queryByTestId("posture-policy-unknown")).toBeNull();
  });

  it("only warns when the security policy is not known, as in a library saved earlier", () => {
    render(drawer(repo("up/stream", { hasSecurityPolicy: undefined })));
    expect(card().dataset.verdict).toBe("review_needed");
    click("posture-toggle");
    expect(statuses()).toMatchObject({ security_policy: "warn", advisories: "warn" });
    expect(detail("security_policy")).toContain("could not be confirmed");
    expect(screen.getByTestId("posture-policy-unknown").textContent).toContain("Connect GitHub");
    expect(screen.queryByTestId("posture-unsynced")).toBeNull();
  });

  it("warns about an archived fork without a license", () => {
    render(drawer(repo("old/fork", { archived: true, isFork: true, license: undefined })));
    expect(card().dataset.verdict).toBe("high_caution");
    click("posture-toggle");
    expect(statuses()).toMatchObject({ maintenance: "fail", license: "fail", origin_and_docs: "warn" });
  });

  it("treats a record that was never synced as unknown, not as a fault", () => {
    const demo = Object.values(createDemoState().repos)[0]!;
    expect(demo.license ?? demo.homepage ?? demo.isFork).toBeUndefined();
    render(drawer({ ...demo, pushedAt: daysAgo(3) }));
    expect(card().dataset.verdict).toBe("review_needed");
    click("posture-toggle");
    expect(Object.values(statuses())).not.toContain("fail");
    expect(detail("license")).toContain("not known yet");
    expect(detail("origin_and_docs")).toContain("not known yet");
    expect(screen.getByTestId("posture-unsynced")).toBeTruthy();
  });

  it("agrees with the license badge about a license outside the short list", () => {
    render(drawer(repo("data/base", { license: "PostgreSQL" })));
    click("posture-toggle");
    expect(statuses().license).toBe("pass");
  });

  it("shows nothing for a project nobody fetched yet", () => {
    render(drawer(blankRepo("just/captured")));
    expect(screen.queryByTestId("supply-chain-posture-card")).toBeNull();
  });

  it("exports the same sheet twice, without private notes or tokens", async () => {
    render(drawer(repo("up/stream", { description: `Leaked ${FAKE_TOKEN}` })));
    click("posture-toggle");
    await act(async () => click("posture-copy-ticket"));
    click("posture-download-ticket");
    expect(copied[0]).toContain("https://github.com/up/stream");
    expect(copied[0]).toContain("not legal advice");
    expect(copied[0]).not.toMatch(/private thought|secret-project/);
    expect(copied[0]).not.toContain(FAKE_TOKEN);
    expect(downloads).toMatchObject([{ filename: "posture-up-stream.md", content: copied[0] }]);
    expect(screen.getByTestId("posture-copy-status").textContent).toBe("Copied to the clipboard");
  });

  it("speaks all five languages, and English for any other", () => {
    const seen = new Set<string>();
    for (const locale of LOCALES) {
      const { unmount } = render(drawer(repo("up/stream", { hasSecurityPolicy: undefined }), locale));
      expect(card().lang).toBe(locale);
      click("posture-toggle");
      seen.add(card().textContent!).add(screen.getByTestId("posture-data-note").textContent!);
      unmount();
    }
    expect(seen.size).toBe(LOCALES.length * 2);

    render(<SupplyChainPostureSection repo={repo("up/stream", { hasSecurityPolicy: undefined })} locale={"fr" as SupportedLocale} />);
    expect(card().lang).toBe("en");
    click("posture-toggle");
    expect(seen.has(card().textContent!)).toBe(true);
    expect(seen.has(screen.getByTestId("posture-data-note").textContent!)).toBe(true);
  });
});
