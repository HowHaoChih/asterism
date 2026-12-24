// @vitest-environment happy-dom
/** The contribution plan of one project: the real engine and storage, at a fixed time. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CONTRIBUTION_BLUEPRINT_STEPS, type Repo, type SupportedLocale } from "@asterism/core";
import { ContributionBlueprintSection } from "../src/components/ContributionBlueprintSection";
import {
  CONTRIBUTION_BLUEPRINT_STORAGE_KEY,
  MAX_CONTRIBUTION_BLUEPRINTS,
  readContributionSteps,
  writeContributionSteps,
} from "../src/lib/contributionBlueprintStorage";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;

const repo: Repo = {
  fullName: "Acme/Tool",
  description: "A small tool",
  language: "Rust",
  stars: 2000,
  topics: ["cli"],
  createdAt: "2020-01-01T00:00:00Z",
  pushedAt: new Date(NOW - 5 * DAY).toISOString(),
  archived: false,
  htmlUrl: "https://evil.example/Acme/Tool",
  license: "MIT",
  homepage: "https://tool.example.com",
  forks: 40,
  openIssues: 25,
};

const view = (patch: Partial<Repo> = {}, locale: SupportedLocale = "en") => (
  <ContributionBlueprintSection repo={{ ...repo, ...patch }} locale={locale} />
);
const get = (id: string) => screen.getByTestId(`blueprint-${id}`);
const query = (id: string) => screen.queryByTestId(`blueprint-${id}`);
const section = () => screen.getByTestId("contribution-blueprint-section");
const stored = () => JSON.parse(localStorage.getItem(CONTRIBUTION_BLUEPRINT_STORAGE_KEY) ?? "null");
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
function open(patch: Partial<Repo> = {}, locale?: SupportedLocale) {
  const result = render(view(patch, locale));
  fireEvent.click(get("toggle"));
  return result;
}
function stubClipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: writeText && { writeText } } }));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(downloadTextFile).mockReset();
  localStorage.clear();
});

describe("contribution blueprint section", () => {
  it("shows the readiness while folded, and the plan on request", () => {
    render(view());
    const panel = document.getElementById(get("toggle").getAttribute("aria-controls")!)!;
    expect(section().dataset.level).toBe("ready");
    expect(get("status").textContent).toBe("Readiness 100 / 100 · A good place to start");
    expect(get("toggle").getAttribute("aria-expanded")).toBe("false");
    expect(panel.hidden).toBe(true);
    expect(panel.childElementCount).toBe(0);

    fireEvent.click(get("toggle"));
    expect(get("toggle").getAttribute("aria-expanded")).toBe("true");
    expect(panel.hidden).toBe(false);
    expect(query("warnings")).toBeNull();
    expect(within(get("steps")).getAllByRole("checkbox")).toHaveLength(CONTRIBUTION_BLUEPRINT_STEPS.length);
    expect(within(get("ideas")).getAllByRole("listitem")).toHaveLength(4);
    expect(within(get("factors")).getAllByRole("listitem")).toHaveLength(5);
    expect(get("commands").textContent).toContain("cargo test");
    expect(stored()).toBeNull();

    fireEvent.click(get("toggle"));
    expect(panel.childElementCount).toBe(0);
  });

  it("describes the meter in numbers and words", () => {
    open({ license: undefined, homepage: undefined });
    const meter = screen.getByRole("meter", { name: "Contribution blueprint" });
    expect(meter.getAttribute("aria-valuenow")).toBe("87");
    expect(meter.getAttribute("aria-valuemax")).toBe("100");
    expect(meter.getAttribute("aria-valuetext")).toBe(get("status").textContent);
    expect((meter.firstElementChild as HTMLElement).style.width).toBe("87%");
    expect(get("warnings").querySelector('[data-warning="license-unknown"]')).toBeTruthy();
  });

  it("opens only checked links, in a new tab and without a way back", () => {
    open();
    const links = screen.getAllByRole<HTMLAnchorElement>("link");
    expect(links.map((link) => link.dataset.link)).toEqual([
      "repository", "homepage", "contributing", "community", "good-first-issues", "help-wanted", "issues",
      "discussions", "fork",
    ]);
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(/^https:\/\/(?:github\.com\/Acme\/Tool|tool\.example\.com\/$)/);
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
    cleanup();
    open({ homepage: "javascript:alert(1)" });
    expect(document.querySelector('[data-link="homepage"]')).toBeNull();
  });

  it("remembers finished steps for this project only", () => {
    const { unmount } = open();
    expect(get("progress").textContent).toBe("0 of 6 steps done");
    fireEvent.click(box(/small issue/));
    fireEvent.click(box(/README/));
    expect(box(/README/).checked).toBe(true);
    expect(get("progress").textContent).toBe("2 of 6 steps done");
    expect(stored()).toEqual({ "acme/tool": ["readme", "issue"] });
    unmount();

    open({ fullName: "acme/other" });
    expect(get("progress").textContent).toBe("0 of 6 steps done");
    cleanup();
    open();
    expect(box(/small issue/).checked).toBe(true);
    fireEvent.click(box(/small issue/));
    fireEvent.click(box(/README/));
    expect(stored()).toEqual({});
  });

  it("copies and downloads the plan with its progress", async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    open({ description: `Log in with ghp_${"a1B2".repeat(9)}` });
    fireEvent.click(box(/README/));
    fireEvent.click(get("copy"));
    await waitFor(() => expect(get("message").textContent).toBe("Copied as Markdown."));
    const [text] = writeText.mock.calls[0] as unknown as [string];
    expect(text).toContain("- [x] **Read the README**");
    expect(text).not.toContain("ghp_");

    // What was copied no longer matches the plan.
    fireEvent.click(box(/README/));
    expect(get("message").textContent).toBe("");
    fireEvent.click(get("download"));
    expect(downloadTextFile).toHaveBeenCalledWith({
      filename: "contribution-acme-tool.md",
      content: expect.stringContaining("- [ ] **Read the README**"),
      mimeType: "text/markdown;charset=utf-8",
    });
    expect(get("message").textContent).toBe("Downloaded contribution-acme-tool.md.");
    expect(get("message").getAttribute("role")).toBe("status");
  });

  it("suggests the download when copying is blocked or missing", async () => {
    for (const writeText of [undefined, () => Promise.reject(new Error("NotAllowedError"))]) {
      stubClipboard(writeText);
      open();
      fireEvent.click(get("copy"));
      await waitFor(() => expect(get("message").textContent).toContain("Download it instead"));
      cleanup();
    }
  });

  it("stays calm for an archived project", () => {
    writeContributionSteps(repo.fullName, ["readme"]);
    open({ archived: true });
    expect(section().dataset.level).toBe("closed");
    expect(get("status").textContent).toBe("Archived, takes no contributions");
    expect(get("warnings").textContent).toContain("read-only");
    expect(screen.getAllByRole("link").map((link) => link.dataset.link)).toEqual(["repository", "forks"]);
    for (const id of ["meter", "steps", "ideas", "factors", "copy", "download"]) expect(query(id)).toBeNull();
  });

  it("explains itself without a usable name", () => {
    render(view({ fullName: "not a repo" }));
    expect(section().dataset.level).toBe("none");
    expect(get("empty").textContent).toContain("no valid GitHub name");
    expect(query("toggle")).toBeNull();
  });

  it("keeps working and says so when nothing can be stored", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      clear: () => undefined,
    });
    open();
    expect(query("unsaved")).toBeNull();
    fireEvent.click(box(/README/));
    expect(box(/README/).checked).toBe(true);
    expect(get("unsaved").getAttribute("role")).toBe("alert");
  });

  it("speaks all five languages, and English for any other", () => {
    const read = (locale: string) => {
      const { unmount } = open({}, locale as SupportedLocale);
      const result = [section().lang, section().textContent!] as const;
      unmount();
      return result;
    };
    const texts = new Map(LOCALES.map((locale) => [locale, read(locale)]));
    for (const [locale, [lang]] of texts) expect(lang).toBe(locale);
    expect(new Set([...texts.values()].map(([, text]) => text)).size).toBe(LOCALES.length);
    expect(read("fr")).toEqual(texts.get("en"));
  });

  it("labels its controls and describes each step", () => {
    open();
    expect(screen.getByRole("button", { name: "Hide blueprint — Contribution blueprint" })).toBe(get("toggle"));
    for (const name of ["Steps to a first contribution", "Ideas for a first task", "What the score is based on"]) {
      expect(screen.getByRole("list", { name })).toBeTruthy();
    }
    const details = document.getElementById(box(/README/).getAttribute("aria-describedby")!);
    expect(details?.textContent).toContain("which problem");
    for (const button of screen.getAllByRole("button")) expect(button.getAttribute("type")).toBe("button");
  });

  it("uses theme colors and never injects HTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/ContributionBlueprintSection.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  });
});

describe("checklist storage", () => {
  const store = (value: string) => localStorage.setItem(CONTRIBUTION_BLUEPRINT_STORAGE_KEY, value);

  it("ignores the case of the name", () => {
    expect(writeContributionSteps("Acme/Tool", ["readme"])).toBe(true);
    expect(readContributionSteps("acme/tool")).toEqual(["readme"]);
    expect(readContributionSteps("acme/other")).toEqual([]);
  });

  it.each(["", "{", "null", "7", '"x"', "[]", '{"acme/tool":5}', '{"acme/tool":{}}', '{"__proto__":["readme"]}'])(
    "reads %j as empty and can be written afterwards",
    (payload) => {
      store(payload);
      expect(readContributionSteps("acme/tool")).toEqual([]);
      expect(readContributionSteps("__proto__")).toEqual([]);
      expect(writeContributionSteps("acme/tool", ["issue"])).toBe(true);
      expect(readContributionSteps("acme/tool")).toEqual(["issue"]);
    },
  );

  it("drops unknown and repeated steps", () => {
    store('{"acme/tool":["issue","readme","issue","hack",3,null]}');
    expect(readContributionSteps("acme/tool")).toEqual(["readme", "issue"]);
  });

  it("keeps the other projects, and drops the oldest change above the limit", () => {
    const many = Array.from({ length: MAX_CONTRIBUTION_BLUEPRINTS }, (_, i) => [`acme/tool-${i}`, ["readme"]]);
    store(JSON.stringify(Object.fromEntries(many)));
    writeContributionSteps("acme/new", ["readme"]);
    const names = Object.keys(stored());
    expect(names).toHaveLength(MAX_CONTRIBUTION_BLUEPRINTS);
    expect([names[0], names.at(-1)]).toEqual(["acme/tool-1", "acme/new"]);
  });

  it("never throws without a usable storage", () => {
    const fail = () => {
      throw new Error("SecurityError");
    };
    const blocked = { getItem: fail, setItem: fail };
    expect(readContributionSteps("acme/tool", blocked)).toEqual([]);
    expect(writeContributionSteps("acme/tool", ["readme"], blocked)).toBe(false);
    expect(readContributionSteps("acme/tool", null)).toEqual([]);
    expect(writeContributionSteps("acme/tool", ["readme"], null)).toBe(false);
    vi.stubGlobal("localStorage", undefined);
    expect(writeContributionSteps("acme/tool", ["readme"])).toBe(false);
  });
});
