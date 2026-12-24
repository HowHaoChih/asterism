// @vitest-environment happy-dom
/** The recap since the last visit: sections, marking it as seen, storage, export and copy. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  LAST_VISIT_MAX_REPOS,
  SINCE_LAST_VISIT_LOCALES,
  createLastVisitSnapshot,
  type LastVisitRepo,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SinceLastVisitModal,
  buildSinceLastVisitFilename,
  type SinceLastVisitModalProps,
} from "../src/components/SinceLastVisitModal";
import { SINCE_LAST_VISIT_STRINGS } from "../src/components/sinceLastVisitStrings";
import {
  LAST_VISIT_MAX_CHARS,
  lastVisitStorageKey,
  readLastVisit,
  writeLastVisit,
} from "../src/lib/lastVisitStorage";

const NOW = "2026-12-24T12:00:00.000Z";
const VISIT = "2026-12-17T12:00:00.000Z";
const KEY = lastVisitStorageKey("test");
const get = (name: string) => screen.getByTestId(`since-last-visit-${name}`);
const query = (name: string) => screen.queryByTestId(`since-last-visit-${name}`);

const repo = (fullName: string, patch: Partial<LastVisitRepo> = {}): LastVisitRepo => ({
  fullName,
  archived: false,
  stars: 1000,
  license: "MIT",
  pushedAt: "2026-12-01T00:00:00.000Z",
  latestRelease: { tagName: "v1.0.0", publishedAt: "2026-11-01T00:00:00.000Z", isMajor: false },
  vitality: 70,
  savedAt: "2026-06-01T00:00:00.000Z",
  ...patch,
});
const BEFORE = [repo("acme/old"), repo("acme/strict"), repo("acme/gone"), repo("acme/same")];
const AFTER = [
  repo("acme/new", { savedAt: "2026-12-20T00:00:00.000Z" }),
  repo("acme/old", { archived: true }),
  repo("acme/strict", { license: "AGPL-3.0", pushedAt: "2026-12-23T00:00:00.000Z" }),
  repo("acme/same"),
];

const visited = (repos = BEFORE, visitAt = VISIT) =>
  expect(writeLastVisit("test", createLastVisitSnapshot(repos, visitAt))).toBe(true);
function renderRecap(over: Partial<SinceLastVisitModalProps> = {}) {
  const props: SinceLastVisitModalProps = {
    open: true,
    locale: "en",
    repos: AFTER,
    referenceDate: NOW,
    scope: "test",
    onOpenRepo: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  return { ...render(<SinceLastVisitModal {...props} />), props };
}
const status = () => get("modal").dataset.status;
const listed = (name: string) =>
  within(get(`list-${name}`))
    .getAllByTestId("since-last-visit-item")
    .map((item) => item.textContent);

/** The rules of axe that matter here: names, unique ids, references and heading order. */
function expectAccessible() {
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  const ids = [...dialog.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const attribute of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
    for (const element of [dialog, ...dialog.querySelectorAll(`[${attribute}]`)]) {
      const target = element.getAttribute(attribute);
      if (target) expect(document.getElementById(target)?.textContent, `${attribute} ${target}`).toBeTruthy();
    }
  }
  for (const button of within(dialog).getAllByRole("button")) {
    expect((button.getAttribute("aria-label") ?? button.textContent)!.trim()).not.toBe("");
    // Speech input: a button with visible text is named by that text.
    if (button.textContent) expect(button.hasAttribute("aria-label")).toBe(false);
  }
  const levels = [...dialog.querySelectorAll("h1,h2,h3,h4")].map(({ tagName }) => Number(tagName[1]));
  expect(levels[0]).toBe(2);
  for (const [i, level] of levels.entries()) if (i > 0) expect(level - levels[i - 1]!).toBeLessThanOrEqual(1);
  for (const list of dialog.querySelectorAll("ul")) {
    expect([...list.children].every((child) => child.tagName === "LI")).toBe(true);
  }
  expect(dialog.querySelector("[tabindex]:not([tabindex='0']):not([tabindex='-1'])")).toBeNull();
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the recap", () => {
  it("renders nothing while closed, and saves nothing", () => {
    renderRecap({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("sums up the changes and shows what matters first", () => {
    visited();
    renderRecap();
    expect(document.activeElement).toBe(get("modal"));
    expect(status()).toBe("changes");
    expect(get("date").textContent).toMatch(/2026, 7 days ago$/);
    expect(get("facts").textContent).toBe("4 projects changedLibrary 4 → 41 with new commits");
    expect(listed("highlights")).toEqual([
      "acme/strict License became stricter · MIT → AGPL-3.0",
      "acme/old Archived, no more updates",
    ]);
    expect(within(get("actions")).getAllByRole("listitem")[0]!.textContent).toBe(
      "Check that the new license of 1 project still suits your useStart with acme/strict",
    );
  });

  it("folds every section to its name and count", () => {
    visited();
    renderRecap();
    const names = ["archived", "license", "added", "removed"];
    for (const name of names) {
      const button = get(`section-${name}`);
      expect(button.getAttribute("aria-expanded")).toBe("false");
      expect(query(`list-${name}`)).toBeNull();
      fireEvent.click(button);
      expect(button.getAttribute("aria-expanded")).toBe("true");
      expect(get(`list-${name}`)).toBeTruthy();
    }
    expect(query("section-stars")).toBeNull();
    expect(screen.getByRole("button", { name: /^Newly archived\s*, 1 project$/ })).toBe(get("section-archived"));
    expect(listed("added")).toEqual(["acme/new Added · Saved 2026-12-20"]);
    fireEvent.click(get("section-added"));
    expect(query("list-added")).toBeNull();
    expectAccessible();
  });

  it("opens the first section when there is nothing to highlight", () => {
    visited([repo("acme/same")]);
    renderRecap({ repos: [repo("acme/same"), repo("acme/new")] });
    expect(query("list-highlights")).toBeNull();
    expect(listed("added")).toHaveLength(1);
    fireEvent.click(get("section-added"));
    expect(query("list-added")).toBeNull();
  });

  it("says how many projects a long section leaves out", () => {
    visited([repo("acme/same")]);
    renderRecap({ repos: Array.from({ length: 60 }, (_, i) => repo(`acme/n${i}`)) });
    expect(listed("added")).toHaveLength(50);
    expect(get("modal").textContent).toContain("10 more not listed.");
  });

  it("opens a project, except one that left the library", () => {
    visited();
    const { props } = renderRecap();
    fireEvent.click(screen.getByRole("button", { name: "Open acme/old" }));
    fireEvent.click(screen.getByRole("button", { name: "Start with acme/new" }));
    expect(vi.mocked(props.onOpenRepo!).mock.calls).toEqual([["acme/old"], ["acme/new"]]);
    fireEvent.click(get("section-removed"));
    expect(listed("removed")).toEqual(["acme/gone Removed"]);
    expect(within(get("list-removed")).queryByRole("button")).toBeNull();
    cleanup();
    renderRecap({ onOpenRepo: undefined });
    expect(query("open")).toBeNull();
    expect(screen.queryByRole("button", { name: /Start with/ })).toBeNull();
  });

  it("closes with Escape, the button and the backdrop, and stays unseen", () => {
    visited();
    const saved = localStorage.getItem(KEY);
    const { props } = renderRecap();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.click(get("close"));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(props.onClose).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem(KEY)).toBe(saved);
  });
});

describe("marking the visit as seen", () => {
  it("moves the snapshot forward, keeps the recap on screen and the focus on the button", () => {
    visited();
    const { props } = renderRecap();
    const button = get("mark");
    expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toContain("comes back");
    button.focus();
    fireEvent.click(button);
    expect(get("seen").textContent).toBe("Marked. The next recap starts from now.");
    expect(listed("highlights")).toHaveLength(2);
    expect(document.activeElement).toBe(get("done"));
    expect(readLastVisit("test")).toEqual(createLastVisitSnapshot(AFTER, NOW));
    fireEvent.click(get("done"));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    cleanup();
    renderRecap();
    expect(status()).toBe("no_changes");
    expect(get("calm").textContent).toContain("All quiet");
    expect(get("date").textContent).toContain("less than a day ago");
  });

  it("can be marked while nothing has changed", () => {
    visited(AFTER);
    renderRecap();
    fireEvent.click(get("mark"));
    expect(readLastVisit("test")!.visitAt).toBe(NOW);
    expect(get("done")).toBeTruthy();
  });

  it("remembers the library on the first visit, without a button to press", () => {
    renderRecap();
    expect(status()).toBe("first_visit");
    expect(get("calm").textContent).toContain("the 4 projects in your library");
    expect(query("mark")).toBeNull();
    expect(query("date")).toBeNull();
    expect(readLastVisit("test")!.repos).toHaveLength(4);
    expectAccessible();
    cleanup();
    renderRecap({ scope: "someone-else" });
    expect(status()).toBe("first_visit");
  });

  it("never replaces a visit with an empty library", () => {
    visited();
    const saved = localStorage.getItem(KEY);
    for (const repos of [[], null, undefined]) {
      renderRecap({ repos });
      expect(status()).toBe("empty");
      expect(get("calm").textContent).toContain("Your library is empty right now");
      expect(query("mark")).toBeNull();
      expectAccessible();
      cleanup();
    }
    expect(localStorage.getItem(KEY)).toBe(saved);
    localStorage.clear();
    renderRecap({ repos: [] });
    expect(localStorage.length).toBe(0);
  });

  it("starts the record once a library that was still loading is there", () => {
    const { rerender, props } = renderRecap({ repos: [] });
    rerender(<SinceLastVisitModal {...props} repos={AFTER} />);
    expect(status()).toBe("first_visit");
    expect(readLastVisit("test")!.repos).toHaveLength(4);
  });
});

describe("storage", () => {
  it("keeps every compared field, and nothing else", () => {
    const noted = { ...AFTER[0]!, note: "private", tags: ["private"] } as LastVisitRepo;
    const repos = [noted, repo("a/bare", { archived: null, stars: null, license: "", pushedAt: null, latestRelease: null, vitality: null, savedAt: null }), { fullName: "a/name" }];
    const snapshot = createLastVisitSnapshot(repos, NOW);
    writeLastVisit("test", snapshot);
    expect(readLastVisit("test")).toEqual(snapshot);
    expect(localStorage.getItem(KEY)).not.toContain("private");
  });

  it("treats every kind of broken payload as a first visit", () => {
    const broken = [
      "", "{", "null", "[]", "7", '"x"', "{}", '{"repos":{}}', '{"repos":[]}', '{"repos":[null,7,"a/b",{}]}',
      '{"visitAt":"2026-12-17T00:00:00Z","repos":[["no-slash"],["<img>/x"],[null],[["a/b"]]]}',
      `{"repos":[["a/b"]],"pad":"${"x".repeat(LAST_VISIT_MAX_CHARS)}"}`,
    ];
    for (const payload of broken) {
      localStorage.setItem(KEY, payload);
      expect(readLastVisit("test"), payload.slice(0, 80)).toBeNull();
      renderRecap();
      expect(status(), payload.slice(0, 80)).toBe("first_visit");
      cleanup();
    }
  });

  it("drops broken fields and keeps comparing the rest", () => {
    localStorage.setItem(
      KEY,
      '{"visitAt":"soon","repos":[["__proto__/x"],["acme/old",0,"many",{},1e300,"v1","x",2,900,-1e12]]}',
    );
    renderRecap();
    expect(get("date").textContent).toBe("Date of the last visit unknown");
    expect(listed("highlights")).toEqual(["acme/old Archived, no more updates"]);
    expect(get("modal").textContent).not.toMatch(/NaN|Invalid|undefined/);
  });

  it("fits a library of 5,000 projects, and cuts off a larger one", () => {
    const large = Array.from({ length: LAST_VISIT_MAX_REPOS + 500 }, (_, i) =>
      repo(`some-organization-${i}/a-repository-name-${i}`, { license: "Apache-2.0" }),
    );
    writeLastVisit("test", createLastVisitSnapshot(large.slice(0, 5000), NOW));
    expect(localStorage.getItem(KEY)!.length).toBeLessThan(700_000);
    writeLastVisit("test", createLastVisitSnapshot(large, NOW));
    const saved = readLastVisit("test")!;
    expect(saved.repos).toHaveLength(LAST_VISIT_MAX_REPOS);
    expect(saved.truncated).toBe(true);
    renderRecap({ repos: large });
    expect(status()).toBe("no_changes");
  });

  it("builds a safe key from any scope", () => {
    expect(lastVisitStorageKey("live-Octo_Cat/../x")).toBe("asterism:last-visit:live-octo-cat-x");
    expect(lastVisitStorageKey("")).toBe("asterism:last-visit:default");
  });

  it("keeps working, and says so, when the browser blocks or runs out of storage", () => {
    const blocked = () => {
      throw new DOMException("no", "SecurityError");
    };
    const snapshot = createLastVisitSnapshot(BEFORE, VISIT);
    expect(readLastVisit("test", { getItem: blocked })).toBeNull();
    expect(readLastVisit("test", null)).toBeNull();
    expect(writeLastVisit("test", snapshot, { getItem: blocked, setItem: blocked })).toBe(false);
    expect(writeLastVisit("test", snapshot, null)).toBe(false);
    expect(writeLastVisit("test", { ...snapshot, visitAt: null })).toBe(false);

    visited();
    const saved = localStorage.getItem(KEY);
    vi.stubGlobal("localStorage", { getItem: () => saved, setItem: blocked });
    renderRecap();
    fireEvent.click(get("mark"));
    expect(get("not-saved").textContent).toContain("cannot save");
    // Still there, for another try.
    expect(get("mark")).toBeTruthy();
    expect(get("seen").textContent).toBe("");
    cleanup();

    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    renderRecap();
    expect(status()).toBe("first_visit");
    expect(get("not-saved")).toBeTruthy();
    expect(get("calm").textContent).not.toContain("has noted");
  });
});

describe("the summary", () => {
  beforeEach(() => visited());

  it("copies Markdown without project names", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderRecap();
    fireEvent.click(get("copy"));
    await waitFor(() => expect(get("export-status").textContent).toBe("Summary copied"));
    const markdown = writeText.mock.calls[0]![0];
    expect(markdown).toContain("# Since your last visit");
    expect(markdown).toContain("- Newly archived: 1");
    expect(markdown).not.toMatch(/acme|AGPL/);
  });

  it("reports a failed copy", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    renderRecap();
    fireEvent.click(get("copy"));
    await waitFor(() => expect(get("export-status").textContent).toBe("Copy failed, try again"));
  });

  it("downloads under a safe name", () => {
    const names: string[] = [];
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    renderRecap();
    fireEvent.click(get("download"));
    expect(names).toEqual(["asterism-since-last-visit-2026-12-24.md"]);
    expect(get("export-status").textContent).toBe("Summary downloaded");
    createObjectURL.mockImplementation(() => {
      throw new Error("no");
    });
    fireEvent.click(get("download"));
    expect(get("export-status").textContent).toBe("Download failed, try again");
    for (const bad of ["../../etc/passwd", "2026-12-24/../x", "", null, 4]) {
      expect(buildSinceLastVisitFilename(bad)).toBe("asterism-since-last-visit-recap.md");
    }
  });
});

describe("languages and markup", () => {
  it.each(SINCE_LAST_VISIT_LOCALES)("is accessible with every section open in %s", (locale) => {
    visited();
    renderRecap({ locale });
    expect(get("modal").getAttribute("lang")).toBe(locale);
    expect(get("title").textContent).toBe(SINCE_LAST_VISIT_STRINGS[locale].title);
    for (const name of ["archived", "license", "added", "removed"]) fireEvent.click(get(`section-${name}`));
    expectAccessible();
    fireEvent.click(get("mark"));
    expectAccessible();
    expect(get("modal").textContent).not.toMatch(/undefined|NaN|\[object/);
  });

  it("has the same wording keys in every language, all of them translated", () => {
    const flat = (locale: (typeof SINCE_LAST_VISIT_LOCALES)[number]) =>
      Object.entries(SINCE_LAST_VISIT_STRINGS[locale]).map(([key, value]) => [
        key,
        typeof value === "function" ? (value as (...args: unknown[]) => string)(2, 3) : value,
      ]);
    const english = Object.fromEntries(flat("en"));
    for (const locale of SINCE_LAST_VISIT_LOCALES) {
      expect(flat(locale).map(([key]) => key)).toEqual(Object.keys(english));
      for (const [key, text] of flat(locale)) {
        expect(text, `${locale} ${key}`).toBeTruthy();
        if (locale !== "en") expect(text, `${locale} ${key}`).not.toBe(english[key!]);
      }
    }
  });

  it("falls back to English", () => {
    renderRecap({ locale: "fr" });
    expect(get("title").textContent).toBe("Since your last visit");
  });

  it("uses theme colours and no raw HTML", () => {
    for (const file of ["SinceLastVisitModal.tsx", "SinceLastVisitHost.tsx", "sinceLastVisitStrings.ts"]) {
      const source = readFileSync(resolve(__dirname, "../src/components", file), "utf8");
      expect(source).not.toContain("dangerouslySetInnerHTML");
      expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });
});
