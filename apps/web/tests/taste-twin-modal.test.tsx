// @vitest-environment happy-dom
/** The Taste Twin dialog on its own, with the real engine behind it. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  compareTasteTwin,
  SUPPORTED_LOCALES,
  TASTE_TWIN_MAX_IMPORT_BYTES,
  type TasteTwinRepoInput,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TasteTwinModal,
  tasteTwinFilename,
  type TasteTwinModalProps,
} from "../src/components/TasteTwinModal";
import { TASTE_TWIN_STRINGS } from "../src/components/tasteTwinStrings";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const repo = (fullName: string, topics: string[], stars = 500): TasteTwinRepoInput => ({
  fullName,
  topics,
  stars,
});
const MINE: TasteTwinRepoInput[] = [
  repo("acme/engine", ["inference"]),
  repo("acme/runtime", ["inference"]),
  repo("acme/database", ["storage"]),
  { ...repo("acme/secret-plan", ["storage"]), localOnly: true },
];
const THEIRS: TasteTwinRepoInput[] = [
  repo("acme/engine", ["inference"]),
  repo("acme/secret-plan", ["storage"]),
  repo("small/llm", ["inference"], 80),
  { ...repo("glow/shade", ["shaders"], 120), description: "<img src=x onerror=alert(1)>" },
  repo("glow/light", ["shaders"], 4000),
];
const LIST = THEIRS.map((item) => item.fullName).join("\n");

const writeText = vi.fn<(text: string) => Promise<void>>();

function open(props: Partial<TasteTwinModalProps> = {}, curators = [{ login: "ada", repos: ["glow/shade", "glow/light"] }]) {
  const handlers = {
    onClose: vi.fn(),
    onFollow: vi.fn(() => true),
    onQueue: vi.fn(() => true),
  };
  const view = render(
    <TasteTwinModal
      locale="en"
      myLogin="me"
      libraryCount={MINE.length}
      people={[{ login: "twin", count: THEIRS.length }]}
      getKnownStars={() => THEIRS}
      onCompare={(theirs, twinLogin) =>
        compareTasteTwin({ mine: MINE, theirs }, { twinLogin: twinLogin ?? undefined, myLogin: "me", curators })
      }
      isQueued={() => false}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, view };
}

const tab = (name: RegExp | string) => screen.getByRole("tab", { name });
const compare = () => fireEvent.click(screen.getByTestId("taste-twin-compare"));
const paste = (text: string) => {
  fireEvent.click(tab("Paste a list"));
  fireEvent.change(screen.getByTestId("taste-twin-paste"), { target: { value: text } });
};
const rows = () => screen.queryAllByTestId("taste-twin-repo").map((row) => row.querySelector("a")!.getAttribute("href"));
const status = () => screen.getByTestId("taste-twin-status").textContent;
const problem = () => screen.getByRole("alert").textContent;

beforeEach(() => {
  vi.mocked(downloadTextFile).mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(cleanup);

describe("choosing the other side", () => {
  it("compares with a synced curator and moves the focus to the result", () => {
    open();
    expect(screen.getByRole("combobox", { name: "Curator" }).textContent).toBe("@twin (5 stars)");
    compare();
    expect(document.activeElement?.textContent).toBe("@me × @twin");
    expect(screen.getByTestId("taste-twin-score").textContent).toMatch(/\d+ \/ 100/);
    expect(tab(/^Shared/).textContent).toContain("2");
    fireEvent.click(screen.getByTestId("taste-twin-back"));
    expect(document.activeElement).toBe(screen.getByTestId("taste-twin-person"));
  });

  it("reads public stars, and says when there are more", async () => {
    const fetchStars = vi.fn(async () => ({ repos: THEIRS, truncated: true }));
    open({ people: [], fetchStars });
    expect(tab("GitHub account").getAttribute("aria-selected")).toBe("true");
    fireEvent.change(screen.getByTestId("taste-twin-login"), {
      target: { value: "https://github.com/octocat" },
    });
    compare();
    expect(screen.getByRole("status").textContent).toBe("Reading the public stars of @octocat…");
    expect(document.activeElement).toBe(screen.getByRole("status"));
    await screen.findByTestId("taste-twin-score");
    expect(fetchStars).toHaveBeenCalledWith("octocat", expect.any(AbortSignal));
    expect(screen.getByTestId("taste-twin-notes").textContent).toBe("Only the newest 5 stars were read.");
    expect(screen.getByRole("heading", { name: "@me × @octocat" })).toBeTruthy();
  });

  it("explains a failed request, an account without stars and a bad name", async () => {
    const fetchStars = vi
      .fn<NonNullable<TasteTwinModalProps["fetchStars"]>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("?"))
      .mockResolvedValueOnce({ repos: [], truncated: false });
    const describeError = (error: unknown) =>
      (error as Error).message === "offline" ? "GitHub is out of reach." : "";
    open({ people: [], fetchStars, describeError });
    const input = () => screen.getByTestId("taste-twin-login");
    for (const [value, text] of [
      ["octocat", "GitHub is out of reach."],
      ["octocat", TASTE_TWIN_STRINGS.en.problems.failed],
      ["octocat", TASTE_TWIN_STRINGS.en.problems.noStars],
      ["no such name", TASTE_TWIN_STRINGS.en.problems.login],
      ["@ME", TASTE_TWIN_STRINGS.en.problems.self],
    ] as const) {
      fireEvent.change(input(), { target: { value } });
      compare();
      expect((await screen.findByRole("alert")).textContent).toBe(text);
      expect(input().getAttribute("aria-invalid")).toBe("true");
      fireEvent.change(input(), { target: { value: "x" } });
      expect(screen.queryByRole("alert")).toBeNull();
    }
    expect(fetchStars).toHaveBeenCalledTimes(3);
  });

  it("aborts a request that is cancelled or closed, and ignores its answer", async () => {
    let answer!: (value: { repos: TasteTwinRepoInput[]; truncated: boolean }) => void;
    const signals: AbortSignal[] = [];
    const { view } = open({
      people: [],
      fetchStars: (_login, signal) => {
        signals.push(signal);
        return new Promise((done) => (answer = done));
      },
    });
    fireEvent.change(screen.getByTestId("taste-twin-login"), { target: { value: "octocat" } });
    compare();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(signals[0]!.aborted).toBe(true);
    await act(async () => answer({ repos: THEIRS, truncated: false }));
    expect(screen.queryByTestId("taste-twin-score")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("taste-twin-login"));
    compare();
    view.unmount();
    expect(signals[1]!.aborted).toBe(true);
  });

  it("offers a pasted list when GitHub is not connected", () => {
    const onOpenSettings = vi.fn();
    open({ people: [], onOpenSettings });
    expect(tab("Paste a list").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("GitHub account"));
    expect(screen.queryByTestId("taste-twin-login")).toBeNull();
    expect(screen.queryByTestId("taste-twin-compare")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId("taste-twin-use-paste"));
    expect(document.activeElement).toBe(tab("Paste a list"));
    expect(screen.getByTestId("taste-twin-paste")).toBeTruthy();
  });

  it("reads a pasted list and names what it skipped", () => {
    open();
    paste(`${LIST}\nnot a repo\nx/awesome-list`);
    compare();
    expect(screen.getByRole("heading", { name: "@me × The other curator" })).toBeTruthy();
    expect(screen.getByTestId("taste-twin-notes").textContent).toBe(
      "Entries that could not be read: 1. Curated lists left out: 1.",
    );
  });

  it.each([
    ["", "empty"],
    ["[{", "invalidJson"],
    ["plain words\nand more", "unknownFormat"],
    ["[]", "noRepos"],
  ] as const)("explains the list %j", (text, kind) => {
    open();
    paste(text);
    compare();
    expect(problem()).toBe(TASTE_TWIN_STRINGS.en.problems[kind]);
  });

  it("checks the optional account of a pasted list", () => {
    open();
    paste(LIST);
    const name = screen.getByTestId("taste-twin-paste-login");
    fireEvent.change(name, { target: { value: "a b" } });
    compare();
    expect(problem()).toBe(TASTE_TWIN_STRINGS.en.problems.login);
    fireEvent.change(name, { target: { value: "Me" } });
    compare();
    expect(problem()).toBe(TASTE_TWIN_STRINGS.en.problems.self);
    fireEvent.change(name, { target: { value: "@octocat" } });
    compare();
    expect(screen.getByRole("heading", { name: "@me × @octocat" })).toBeTruthy();
  });

  it("reads a file, and refuses one that is too large or unreadable", async () => {
    open();
    fireEvent.click(tab("Paste a list"));
    const pick = async (file: Partial<File>) =>
      act(async () => {
        fireEvent.change(screen.getByTestId("taste-twin-file"), { target: { files: [file] } });
      });
    await pick({ size: TASTE_TWIN_MAX_IMPORT_BYTES + 1 });
    expect(problem()).toBe(TASTE_TWIN_STRINGS.en.problems.tooLarge);
    await pick({ size: 1, text: () => Promise.reject(new Error("gone")) });
    expect(problem()).toBe(TASTE_TWIN_STRINGS.en.problems.file);
    await pick({ size: 1, text: async () => LIST });
    expect(screen.getByTestId("taste-twin-score")).toBeTruthy();
  });

  it("says that an empty library cannot be compared", () => {
    open({ libraryCount: 0 });
    expect(screen.getByTestId("taste-twin-empty").textContent).toContain("Your library is still empty");
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("the result", () => {
  it("shows each side, with links to GitHub only", () => {
    open();
    compare();
    fireEvent.click(tab(/^Shared/));
    expect(rows()).toEqual(["https://github.com/acme/engine", "https://github.com/acme/secret-plan"]);
    expect(screen.getByText("Kept locally")).toBeTruthy();
    fireEvent.click(tab(/^Only theirs/));
    expect(rows()).toHaveLength(3);
    // Markup of a description stays text.
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    expect(screen.getByTestId("taste-twin-dialog").querySelector('img[src="x"]')).toBeNull();
    fireEvent.click(tab(/^Only yours/));
    expect(rows()).toHaveLength(2);
    fireEvent.click(tab("Topics"));
    const topics = screen.getAllByTestId("taste-twin-topic").map((row) => row.textContent);
    expect(topics[0]).toContain("#inference");
    expect(topics[0]).toContain("50%");
    expect(topics.at(-1)).toContain("#shaders");
  });

  it("queues suggestions and follows people without reordering them", () => {
    const queued = new Set<string>();
    const { onFollow } = open({
      isQueued: (name) => queued.has(name),
      onQueue: vi.fn((name: string) => Boolean(queued.add(name))),
    });
    compare();
    const people = () => screen.getAllByTestId("taste-twin-follow").map((button) => button.getAttribute("aria-label"));
    expect(people()).toEqual(["Follow: @twin", "Follow: @ada"]);
    fireEvent.click(screen.getAllByTestId("taste-twin-follow")[1]!);
    fireEvent.click(screen.getAllByTestId("taste-twin-follow")[1]!);
    expect(onFollow).toHaveBeenCalledExactlyOnceWith("ada");
    expect(people()).toEqual(["Follow: @twin", "Following: @ada"]);
    // A maker may be an organization, so it is a link only.
    expect(within(screen.getAllByTestId("taste-twin-maker")[0]!).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getAllByTestId("taste-twin-queue")[0]!);
    expect(queued.size).toBe(1);
  });

  it("says when the reading queue is full, or a person could not be followed", () => {
    open({ onQueue: () => false, onFollow: () => false });
    compare();
    fireEvent.click(screen.getAllByTestId("taste-twin-queue")[0]!);
    expect(status()).toBe(TASTE_TWIN_STRINGS.en.queueFull);
    fireEvent.click(screen.getAllByTestId("taste-twin-follow")[0]!);
    expect(screen.getAllByTestId("taste-twin-follow")[0]!.textContent).toBe("Follow");
  });

  it("copies the redacted preview, and more only on request", async () => {
    open();
    compare();
    fireEvent.click(tab("Summary"));
    const preview = () => screen.getByTestId("taste-twin-preview").textContent!;
    expect(preview()).not.toMatch(/@me|@twin|ada|secret-plan/);
    await act(async () => fireEvent.click(screen.getByTestId("taste-twin-copy")));
    expect(writeText).toHaveBeenCalledWith(preview());
    expect(status()).toBe("Copied");
    fireEvent.click(screen.getByTestId("taste-twin-include-logins"));
    expect(status()).toBe("");
    fireEvent.click(screen.getByTestId("taste-twin-include-local"));
    expect(preview()).toContain("@twin");
    expect(preview()).toContain("secret-plan");
    fireEvent.click(screen.getByTestId("taste-twin-format-text"));
    expect(preview()).not.toContain("](");
    fireEvent.click(screen.getByTestId("taste-twin-download"));
    expect(downloadTextFile).toHaveBeenCalledWith({
      filename: "asterism-taste-twin-twin.txt",
      content: preview(),
      mimeType: "text/plain;charset=utf-8",
    });
    expect(status()).toBe("Download started");
  });

  it("reports a refused clipboard and a failed download", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    vi.mocked(downloadTextFile).mockImplementation(() => {
      throw new Error("blocked");
    });
    open();
    compare();
    await act(async () => fireEvent.click(screen.getByTestId("taste-twin-copy")));
    expect(status()).toBe(TASTE_TWIN_STRINGS.en.copyFailed);
    fireEvent.click(screen.getByTestId("taste-twin-download"));
    expect(status()).toBe(TASTE_TWIN_STRINGS.en.downloadFailed);
  });

  it("closes with Escape and with the backdrop", () => {
    const { onClose } = open();
    fireEvent.keyDown(screen.getByTestId("taste-twin-dialog"), { key: "Escape" });
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("file names", () => {
  it("never contain a path", () => {
    expect(tasteTwinFilename("markdown")).toBe("asterism-taste-twin.md");
    expect(tasteTwinFilename("text", "Octo-Cat")).toBe("asterism-taste-twin-octo-cat.txt");
    for (const bad of ["../../etc", "a\\b", "con:", "x\u0000", "a b"]) {
      expect(tasteTwinFilename("markdown", bad)).toBe("asterism-taste-twin.md");
    }
  });
});

describe("texts", () => {
  /** Every text by its path; functions are called with samples. */
  const flatten = (value: unknown, path = ""): Array<[string, string]> =>
    typeof value === "string"
      ? [[path, value]]
      : typeof value === "function"
        ? [[path, (value as (...args: string[]) => string)("AAA", "BBB")]]
        : Object.entries(value as object).flatMap(([key, item]) => flatten(item, `${path}.${key}`));

  it("exist in five languages, with every value in place", () => {
    const keys = flatten(TASTE_TWIN_STRINGS.en).map(([key]) => key);
    for (const locale of SUPPORTED_LOCALES) {
      const texts = flatten(TASTE_TWIN_STRINGS[locale]);
      expect(texts.map(([key]) => key)).toEqual(keys);
      for (const [key, text] of texts) expect(text.trim(), `${locale}${key}`).not.toBe("");
      const both = texts.filter(([key]) => key === ".showing" || key === ".personStars");
      for (const [, text] of both) expect(text).toMatch(/AAA.*BBB|BBB.*AAA/);
    }
  });

  it.each([
    ["zh-TW", "品味雙生"],
    ["zh-CN", "品味双生"],
    ["en", "Taste Twin"],
    ["ja", "テイストツイン"],
    ["ko", "취향 쌍둥이"],
    ["fr", "Taste Twin"],
  ])("speak %s", (locale, title) => {
    open({ locale });
    const dialog = screen.getByRole("dialog", { name: title });
    expect(dialog.getAttribute("lang")).toBe(locale === "fr" ? "en" : locale);
    compare();
    for (const item of screen.getAllByRole("tab")) {
      fireEvent.click(item);
      expect(dialog.textContent).not.toMatch(/undefined|NaN|\[object/);
    }
  });
});

it("uses design tokens and never injects HTML", () => {
  const source = readFileSync(resolve(__dirname, "../src/components/TasteTwinModal.tsx"), "utf8");
  expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  expect(source).not.toMatch(/\b(?:bg|text|border)-(?:white|black|(?:red|blue|gray|zinc|amber|green)-\d)/);
});
