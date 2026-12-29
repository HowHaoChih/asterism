// @vitest-environment happy-dom
/** The release notes section by itself: loading, reading, pasting and exporting. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type HttpRequest, type Repo, type SupportedLocale } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReleaseNotesSection } from "../src/components/ReleaseNotesSection";
import * as downloads from "../src/lib/download";
import {
  createReleaseNotesReader,
  publishReleaseNotesReader,
  type ReleaseNotesReader,
} from "../src/store/githubReleaseNotesReader";

const repo: Repo = {
  fullName: "acme/one",
  description: "",
  language: "TypeScript",
  stars: 1,
  topics: [],
  createdAt: "",
  pushedAt: "",
  archived: false,
  htmlUrl: "https://github.com/acme/one",
};
const release = (tag: string, body: string, patch: Record<string, unknown> = {}) => ({
  tag_name: tag,
  name: tag,
  body,
  published_at: "2026-12-01T00:00:00Z",
  html_url: `https://github.com/acme/one/releases/tag/${tag}`,
  author: { login: "octo" },
  ...patch,
});
const SECRET = `ghp_${"a1B2c3D4e5".repeat(4)}`;
const RELEASES = [
  release("v2.0.0", `## Security\n- Fix CVE-2026-1000\n## Breaking changes\n- \`send()\` is gone\n\n${SECRET}\n\n\`\`\`\nnpm i\n\`\`\``, {
    published_at: "2026-12-20T00:00:00Z",
    name: "Winter",
  }),
  ...Array.from({ length: 7 }, (_, i) => release(`v1.${7 - i}.0`, "- Small things", { published_at: `2026-12-0${8 - i}T00:00:00Z` })),
];

const section = (locale: SupportedLocale = "en") => <ReleaseNotesSection repo={repo} locale={locale} />;
const id = (name: string) => screen.getByTestId(`release-notes-${name}`);
const absent = (name: string) => expect(screen.queryByTestId(`release-notes-${name}`)).toBeNull();
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-release]")].map((row) => row.dataset.release);
const item = (at: number) => document.querySelectorAll("[data-release]")[at];
const open = () => fireEvent.click(id("toggle"));
const paste = (text: string) => {
  if (!screen.queryByTestId("release-notes-text")) fireEvent.click(id("paste-toggle"));
  fireEvent.change(id("text"), { target: { value: text } });
  fireEvent.click(id("read"));
};
const connect = (reader: ReleaseNotesReader = async () => RELEASES) => {
  const read = vi.fn(reader);
  publishReleaseNotesReader(read);
  return read;
};
const failWith = (kind: string) => Object.assign(new Error(`internal ${SECRET}`), { kind });

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-25T00:00:00Z"));
});
afterEach(() => {
  cleanup();
  publishReleaseNotesReader(null);
  vi.restoreAllMocks();
});

describe("reading from GitHub", () => {
  it("requests nothing until it is opened, and then once", async () => {
    const read = connect();
    render(section());
    expect(id("status").textContent).toContain("See what changed lately");
    expect(read).not.toHaveBeenCalled();
    open();
    expect(id("notice").textContent).toContain("Loading");
    await screen.findByTestId("release-notes-list");
    expect(read).toHaveBeenCalledExactlyOnceWith("acme/one", expect.any(AbortSignal));
    expect(id("status").textContent).toBe("8 releases · Security 1 · Breaking 1 · about one a day · latest 5 days ago");
    open();
    open();
    expect(read).toHaveBeenCalledOnce();
  });

  it("marks what matters, links to the release and shows the full notes on request", async () => {
    connect();
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    const first = within(document.querySelector<HTMLElement>('[data-release="v2.0.0"]')!);
    const link = first.getByRole("link", { name: "Open v2.0.0 on GitHub" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/one/releases/tag/v2.0.0");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    const highlights = [...first.getByTestId("release-highlights").children].map((item) => item.textContent);
    expect(highlights.slice(0, 2)).toEqual(["Security Fix CVE-2026-1000", "Breaking send() is gone"]);

    const full = first.getByRole("button", { name: "Full notes of v2.0.0" });
    fireEvent.click(full);
    expect(full.getAttribute("aria-expanded")).toBe("true");
    expect(first.getAllByRole("heading", { level: 5 }).map((h) => h.textContent)).toEqual(["Security", "Breaking changes"]);
    expect(first.getByText("npm i").tagName).toBe("PRE");
    expect(document.body.innerHTML).not.toContain(SECRET);
    // A release whose summary says it all has nothing more to open.
    expect(document.querySelector('[data-release="v1.7.0"] button')).toBeNull();
  });

  it("shows more releases and takes the focus there", async () => {
    connect();
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    expect(rows()).toHaveLength(5);
    expect(id("more").textContent).toBe("Show 3 more");
    id("more").focus();
    fireEvent.click(id("more"));
    expect(rows()).toHaveLength(8);
    expect(document.activeElement).toBe(item(5));
    absent("more");
  });

  it("takes the focus there when asked before the effects of the last render ran", async () => {
    connect();
    render(section());
    open();
    // waitFor looks again on each DOM change, and outside act: the press lands between
    // the commit that brings the button and the passive effects of that commit.
    await waitFor(() => id("more").click());
    await waitFor(() => expect(rows()).toHaveLength(8));
    expect(document.activeElement).toBe(item(5));
  });

  it("moves the focus to each new page, and never takes it back", async () => {
    connect(async () => Array.from({ length: 12 }, (_, i) => release(`v${12 - i}.0.0`, "- Small things")));
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    fireEvent.click(id("more"));
    expect(document.activeElement).toBe(item(5));
    fireEvent.click(id("more"));
    expect(document.activeElement).toBe(item(10));

    id("toggle").focus();
    fireEvent.click(id("attention"));
    fireEvent.click(id("attention"));
    expect(document.activeElement).toBe(id("toggle"));
  });

  it("filters the releases that need attention", async () => {
    connect();
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    fireEvent.click(id("attention"));
    expect(rows()).toEqual(["v2.0.0"]);
    fireEvent.click(id("attention"));
    expect(rows()).toHaveLength(5);
  });

  it("says when nothing is marked or nothing is published", async () => {
    connect(async () => [release("v1.0.0", "- Small things")]);
    const { unmount } = render(section());
    open();
    await screen.findByTestId("release-notes-list");
    fireEvent.click(id("attention"));
    expect(id("unmarked")).toBeTruthy();
    absent("copy");
    unmount();

    connect(async () => []);
    render(section());
    open();
    expect((await screen.findByTestId("release-notes-empty")).textContent).toContain("not published any releases");
    expect(id("status").textContent).toBe("No published releases");
  });

  it.each([
    ["rate_limit", "request limit"],
    ["auth", "does not accept"],
    ["forbidden", "denied"],
    ["not_found", "no such project"],
    ["network", "could not be reached"],
    ["constructor", "could not be read"],
  ])("explains a %s failure calmly and tries again", async (kind, words) => {
    const read = connect();
    read.mockRejectedValueOnce(failWith(kind));
    render(section());
    open();
    await waitFor(() => expect(id("notice").textContent).toContain(words));
    expect(document.body.textContent).not.toContain("internal");
    expect(id("load").textContent).toBe("Try again");
    fireEvent.click(id("load"));
    await screen.findByTestId("release-notes-list");
    expect(id("notice").textContent).toBe("");
    expect(id("load").textContent).toBe("Reload");
  });

  it("keeps what is shown when a reload fails", async () => {
    const read = connect();
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    read.mockRejectedValueOnce(failWith("network"));
    fireEvent.click(id("load"));
    await waitFor(() => expect(id("notice").textContent).toContain("could not be reached"));
    expect(rows()).toHaveLength(5);
  });

  it("stops the request when it goes away or the connection does", async () => {
    const signals: AbortSignal[] = [];
    const pending: ReleaseNotesReader = (_name, signal) => {
      signals.push(signal!);
      return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    connect(pending);
    const { unmount } = render(section());
    open();
    await act(async () => publishReleaseNotesReader(null));
    expect(signals[0].aborted).toBe(true);
    expect(id("notice").textContent).toContain("GitHub is not connected");
    absent("load");

    await act(async () => void connect(pending));
    fireEvent.click(id("load"));
    unmount();
    expect(signals[1].aborted).toBe(true);
  });
});

describe("without a connection", () => {
  it("explains itself and reads a pasted changelog", () => {
    render(section());
    open();
    expect(id("notice").textContent).toContain("GitHub is not connected");
    absent("load");
    paste("## [1.1.0] - 2026-12-01\n### Deprecated\n- `old()`\n## 1.0.0\n- First");
    expect(rows()).toEqual(["1.1.0", "1.0.0"]);
    expect(id("notice").textContent).toContain("text you provided");
    // The tags of a file need not exist on GitHub.
    expect(within(id("results")).queryByRole("link")).toBeNull();
    expect(document.activeElement).toBe(id("results"));
    absent("text");
  });

  it("explains text it cannot read and keeps it", () => {
    render(section());
    open();
    paste("");
    expect(screen.getByRole("alert").textContent).toContain("no text yet");
    paste("hello");
    expect(screen.getByRole("alert").textContent).toContain("No versions found");
    expect((id("text") as HTMLTextAreaElement).value).toBe("hello");
    fireEvent.change(id("text"), { target: { value: "x" } });
    absent("paste-error");
  });

  it("reads a file, and refuses one that is too large without reading it", async () => {
    render(section());
    open();
    fireEvent.click(id("paste-toggle"));
    const huge = new File(["x"], "CHANGELOG.md");
    Object.defineProperty(huge, "size", { value: 3 * 1024 * 1024 });
    const text = vi.spyOn(huge, "text");
    fireEvent.change(id("file"), { target: { files: [huge] } });
    expect((await screen.findByRole("alert")).textContent).toContain("over 2 MB");
    expect(text).not.toHaveBeenCalled();
    fireEvent.change(id("file"), { target: { files: [new File([JSON.stringify(RELEASES)], "releases.json")] } });
    await screen.findByTestId("release-notes-list");
    expect(rows()[0]).toBe("v2.0.0");
  });

  it.each([
    ["keeps the focus where the reader went", true],
    ["focuses the results when the reader stayed", false],
  ])("after a file is read, %s", async (_, moves) => {
    render(section());
    open();
    fireEvent.click(id("paste-toggle"));
    let finish = (_: string) => {};
    const file = new File(["x"], "CHANGELOG.md");
    vi.spyOn(file, "text").mockReturnValue(new Promise((done) => (finish = done)));
    id("file").focus();
    fireEvent.change(id("file"), { target: { files: [file] } });
    if (moves) id("toggle").focus();
    await act(async () => finish("## 1.0.0\n- First"));
    expect(document.activeElement).toBe(id(moves ? "toggle" : "results"));
  });

  /** A file that is read only when the test says so. */
  const choose = (name = "CHANGELOG.md", size?: number) => {
    let finish = (_: string) => {};
    let fail = () => {};
    const file = new File(["x"], name);
    if (size) Object.defineProperty(file, "size", { value: size });
    vi.spyOn(file, "text").mockReturnValue(
      new Promise((done, reject) => {
        finish = done;
        fail = () => reject(new Error("gone"));
      }),
    );
    fireEvent.change(id("file"), { target: { files: [file] } });
    return { finish: (text: string) => act(async () => finish(text)), fail: () => act(async () => fail()) };
  };
  const openForm = () => {
    render(section());
    open();
    fireEvent.click(id("paste-toggle"));
  };

  it.each(["read", "text"])("moves to the results when the focus is on the form's %s as it goes away", async (control) => {
    openForm();
    id("file").focus();
    const file = choose();
    id(control).focus();
    await file.finish("## 1.0.0\n- First");
    absent("text");
    expect(document.activeElement).toBe(id("results"));
  });

  it("leaves the focus alone when the form was closed during the read", async () => {
    openForm();
    // A press on the label leaves the focus where it was.
    id("paste-toggle").focus();
    const file = choose();
    fireEvent.click(id("paste-toggle"));
    await file.finish("## 1.0.0\n- First");
    expect(rows()).toEqual(["1.0.0"]);
    expect(document.activeElement).toBe(id("paste-toggle"));
  });

  it.each(["answers", "fails"])("drops an older file that %s after the newer one", async (outcome) => {
    openForm();
    id("file").focus();
    const older = choose("old.md");
    const newer = choose("new.md");
    await newer.finish("## 2.0.0\n- New");
    expect(document.activeElement).toBe(id("results"));
    // Opening the form clears its error, so open it before the older read ends.
    fireEvent.click(id("paste-toggle"));
    id("toggle").focus();
    await (outcome === "fails" ? older.fail() : older.finish("## 1.0.0\n- Old"));
    expect(rows()).toEqual(["2.0.0"]);
    expect(document.activeElement).toBe(id("toggle"));
    expect(id("text")).toBeTruthy();
    absent("paste-error");
  });

  it.each([
    ["cannot be understood", undefined, "No versions found"],
    ["is too large", 3 * 1024 * 1024, "over 2 MB"],
  ])("keeps the error of a newer file that %s", async (_, size, words) => {
    openForm();
    const older = choose("old.md");
    const newer = choose("new.md", size);
    if (!size) await newer.finish("hello");
    id("file").focus();
    await older.finish("## 1.0.0\n- Old");
    expect(id("paste-error").textContent).toContain(words);
    expect(screen.queryByTestId("release-notes-results")).toBeNull();
    expect(document.activeElement).toBe(id("file"));
  });

  it("drops a file when text was read after it was chosen", async () => {
    openForm();
    const file = choose();
    paste("## 2.0.0\n- Typed");
    await file.finish("## 1.0.0\n- Old");
    expect(rows()).toEqual(["2.0.0"]);
  });

  it("drops a file when GitHub was asked after it was chosen", async () => {
    connect();
    openForm();
    await screen.findByTestId("release-notes-list");
    const file = choose();
    await act(async () => void fireEvent.click(id("load")));
    await file.finish("## 1.0.0\n- Old");
    expect(rows()[0]).toBe("v2.0.0");
  });

  it("prefers pasted text over a request that is still running", async () => {
    let answer = (_: unknown[]) => {};
    connect(() => new Promise((done) => (answer = done)));
    render(section());
    open();
    paste("## 9.0.0\n- Mine");
    await act(async () => answer(RELEASES));
    expect(rows()).toEqual(["9.0.0"]);
    expect(id("load").textContent).toBe("Load from GitHub");
  });
});

describe("digest", () => {
  it("copies and downloads what is listed, without credentials", async () => {
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const download = vi.spyOn(downloads, "downloadTextFile").mockImplementation(() => {});
    connect();
    render(section());
    open();
    await screen.findByTestId("release-notes-list");
    fireEvent.click(id("attention"));
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("message").textContent).toBe("Copied as Markdown."));
    const markdown = writeText.mock.calls[0][0];
    expect(markdown).toContain("- **Security:** Fix CVE-2026-1000");
    expect(markdown).not.toContain("v1.7.0");
    expect(markdown).not.toContain(SECRET);

    fireEvent.click(id("download"));
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "release-notes-acme-one.md", content: markdown }),
    );
    expect(id("message").textContent).toContain("release-notes-acme-one.md");

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("message").textContent).toContain("Could not copy"));
    vi.unstubAllGlobals();
  });
});

describe("languages and craft", () => {
  it("speaks five languages and English otherwise", () => {
    const texts = SUPPORTED_LOCALES.map((locale) => {
      const { unmount } = render(section(locale));
      open();
      fireEvent.click(id("paste-toggle"));
      expect(id("section").getAttribute("lang")).toBe(locale);
      const text = id("section").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(5);
    render(section("fr" as SupportedLocale));
    expect(id("section").getAttribute("lang")).toBe("en");
  });

  it("carries no hard-coded colour and no raw HTML", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../src/components/ReleaseNotesSection.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
});

describe("the request", () => {
  const TOKEN = "t0ken-of-the-reader";
  const http = (status: number, body: unknown) => {
    const requests: HttpRequest[] = [];
    return {
      requests,
      request: async (req: HttpRequest) => {
        requests.push(req);
        return { status, headers: { etag: '"1"' }, text: JSON.stringify(body) };
      },
    };
  };

  it("goes to api.github.com only and caches no more than the shown fields", async () => {
    const port = http(200, [{ ...RELEASES[0], assets: [{ url: "x" }], author: { login: "octo", id: 7 } }]);
    const setCache = vi.fn(async (_key: string, _entry: unknown) => {});
    const storage = { getCache: async () => null, setCache } as never;
    const releases = await createReleaseNotesReader({ http: port, storage, token: TOKEN })("acme/one.js");
    expect(releases).toHaveLength(1);
    expect(port.requests).toHaveLength(1);
    expect(port.requests[0]).toMatchObject({
      url: "https://api.github.com/repos/acme/one.js/releases?per_page=20",
      method: "GET",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const cached = JSON.stringify(setCache.mock.calls);
    expect(cached).toContain("v2.0.0");
    expect(cached).not.toMatch(/assets|"id"|t0ken/);
  });

  it.each(["acme/..", "acme/.", "acme", "acme/one/two", "acme/one?x", "acme/one#x", "../user", "acme/%2e%2e", ""])(
    "refuses the name %j",
    async (name) => {
      const port = http(200, []);
      await expect(createReleaseNotesReader({ http: port, token: TOKEN })(name)).rejects.toThrow("Invalid");
      expect(port.requests).toEqual([]);
    },
  );

  it("refuses an answer that is no list", async () => {
    await expect(createReleaseNotesReader({ http: http(200, { a: 1 }) })("acme/one")).rejects.toMatchObject({ kind: "other" });
    await expect(createReleaseNotesReader({ http: http(404, {}) })("acme/one")).rejects.toMatchObject({ kind: "not_found" });
  });
});
