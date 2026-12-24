// @vitest-environment happy-dom
/** The Star Lists dialog with the real parser; GitHub and saving are stubs. */
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parseStarLists, STAR_LISTS_MAX_BYTES, SUPPORTED_LOCALES } from "@asterism/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STAR_LISTS_EXPORT_COMMAND,
  StarListsImportModal,
  type StarListsFetchOutcome,
  type StarListsImportModalProps,
} from "../src/components/StarListsImportModal";
import { STAR_LISTS_IMPORT_STRINGS } from "../src/components/starListsImportStrings";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LIBRARY = [
  { fullName: "Acme/Known", tags: ["ai"] },
  { fullName: "acme/plain", tags: [] },
];
const LISTS = JSON.stringify([
  { name: "AI", repos: ["acme/known", "acme/plain", "octo/new"] },
  { name: "Web Tools", isPrivate: true, repos: ["octo/new", "octo/web", "not a repo"] },
]);
const parse = (text: string) => parseStarLists(text, { library: LIBRARY });
const EN = STAR_LISTS_IMPORT_STRINGS.en;

function open(props: Partial<StarListsImportModalProps> = {}) {
  const onImport = vi.fn<StarListsImportModalProps["onImport"]>();
  const onClose = vi.fn();
  const view = render(
    <StarListsImportModal locale="en" onParse={parse} onImport={onImport} onClose={onClose} {...props} />,
  );
  const rerender = (next: Partial<StarListsImportModalProps>) =>
    view.rerender(
      <StarListsImportModal locale="en" onParse={parse} onImport={onImport} onClose={onClose} {...props} {...next} />,
    );
  return { ...view, onImport, onClose, rerender };
}
const id = (name: string) => screen.getByTestId(`star-lists-${name}`);
const query = (name: string) => screen.queryByTestId(`star-lists-${name}`);
const load = (text = LISTS) => {
  fireEvent.change(id("paste"), { target: { value: text } });
  fireEvent.click(id("parse"));
};
const section = (name: string) =>
  within(screen.getAllByTestId("star-lists-list").find((el) => el.dataset.list === name)!);
const imported = (onImport: ReturnType<typeof open>["onImport"]) =>
  Object.fromEntries(onImport.mock.calls[0][0].map(({ fullName, tags }) => [fullName, tags]));
const upload = (name: string, content: string, size?: number) => {
  const file = new File([content], name);
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  fireEvent.change(id("file"), { target: { files: [file] } });
};

describe("source", () => {
  it("is a labelled modal dialog with a privacy note, and closes on Escape and on the backdrop", () => {
    const { onClose } = open();
    const dialog = screen.getByRole("dialog", { name: EN.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-describedby")!)?.textContent).toBe(EN.subtitle);
    expect(id("privacy").textContent).toBe(EN.privacy);
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(id("backdrop"));
    fireEvent.click(id("backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
    // Releasing a text selection outside of the panel is not a click on the backdrop.
    fireEvent.mouseDown(dialog);
    fireEvent.click(id("backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("previews a pasted text at once, and leaves the field alone when it has no lists", () => {
    open();
    const paste = (text: string) =>
      fireEvent.paste(id("paste"), { clipboardData: { getData: () => text } });
    expect(paste("hello")).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("No GitHub repositories");
    expect(paste(LISTS)).toBe(false);
    expect(id("source").textContent).toBe(EN.pasted);
    expect(document.activeElement).toBe(id("preview"));
  });

  it("reads a file, and goes back to the start", async () => {
    open();
    upload("stars.json", LISTS);
    await waitFor(() => expect(id("source").textContent).toBe("stars.json"));
    fireEvent.click(id("change"));
    expect(document.activeElement).toBe(id("choose"));
    expect(query("confirm")).toBeNull();
  });

  it("takes a dropped file and shows where it goes", async () => {
    open();
    fireEvent.dragOver(id("backdrop"));
    expect(id("dropzone").dataset.dragging).toBe("true");
    const file = new File(["## AI\n- octo/new"], "lists.md");
    fireEvent.drop(id("backdrop"), { dataTransfer: { files: [file] } });
    await waitFor(() => expect(id("source").textContent).toBe("lists.md"));
  });

  it("refuses other types and large files without reading them", () => {
    const parseSpy = vi.fn(parse);
    open({ onParse: parseSpy });
    upload("stars.exe", "x");
    expect(id("error").textContent).toBe(EN.wrongType);
    upload("stars.json", LISTS, STAR_LISTS_MAX_BYTES + 1);
    expect(id("error").textContent).toContain("5 MiB");
    expect(parseSpy).not.toHaveBeenCalled();
  });

  it("only shows the newest of two files", async () => {
    open();
    let finish!: (text: string) => void;
    const slow = new File([""], "slow.json");
    slow.text = () => new Promise((resolve) => (finish = resolve));
    fireEvent.change(id("file"), { target: { files: [slow] } });
    expect(id("working").textContent).toBe(EN.reading);
    upload("fast.md", "## AI\n- octo/new");
    await waitFor(() => expect(id("source").textContent).toBe("fast.md"));
    finish(LISTS);
    await Promise.resolve();
    expect(id("source").textContent).toBe("fast.md");
  });

  it.each([
    ['{"AI": [', "incomplete or damaged"],
    ['{"AI": ["nope"]}', "None of the entries"],
    ["words", "No GitHub repositories"],
  ])("explains why %j cannot be used", (text, message) => {
    open();
    load(text);
    expect(screen.getByRole("alert").textContent).toContain(message);
    expect(query("preview")).toBeNull();
  });

  it("survives a parser or a file that throws", async () => {
    open({
      onParse: () => {
        throw new Error("secret detail");
      },
    });
    load();
    expect(id("error").textContent).toBe(EN.readFailed);
    const broken = new File([""], "x.json");
    broken.text = () => Promise.reject(new Error("secret detail"));
    fireEvent.change(id("file"), { target: { files: [broken] } });
    await waitFor(() => expect(query("working")).toBeNull());
    expect(id("error").textContent).toBe(EN.readFailed);
  });

  it("copies the export command, and says so when that fails", async () => {
    open();
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce();
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("help").textContent).toContain(EN.copied));
    expect(write).toHaveBeenCalledWith(id("command").textContent);
    write.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(id("copy"));
    await waitFor(() => expect(id("help").textContent).toContain(EN.copyFailed));
    // One quoted argument for every shell.
    expect(STAR_LISTS_EXPORT_COMMAND).not.toContain('"');
    expect(STAR_LISTS_EXPORT_COMMAND.split("'")).toHaveLength(3);
  });
});

describe("GitHub", () => {
  const answer = (patch: object = {}): StarListsFetchOutcome =>
    ({ ok: true, result: parse(LISTS), partial: false, ...patch }) as StarListsFetchOutcome;

  it("is only offered with a connection, and only asked on request", async () => {
    const onFetch = vi.fn(async () => answer());
    const { rerender } = open();
    expect(query("fetch")).toBeNull();
    expect(id("not-connected").textContent).toBe(EN.notConnected);
    rerender({ onFetch });
    expect(query("not-connected")).toBeNull();
    expect(onFetch).not.toHaveBeenCalled();
    fireEvent.click(id("fetch"));
    expect(id("working").textContent).toBe(EN.fetching);
    await waitFor(() => expect(id("source").textContent).toBe(EN.fromGithub));
    expect(query("partial")).toBeNull();
    expect(onFetch).toHaveBeenCalledOnce();
  });

  it("warns about an incomplete answer", async () => {
    open({ onFetch: async () => answer({ partial: true }) });
    fireEvent.click(id("fetch"));
    await waitFor(() => expect(id("partial").textContent).toBe(EN.partial));
  });

  it.each(Object.keys(EN.fetchProblems) as Array<keyof typeof EN.fetchProblems>)(
    "explains the problem %s and keeps the other ways open",
    async (problem) => {
      open({ onFetch: async () => ({ ok: false, problem }) });
      fireEvent.click(id("fetch"));
      await waitFor(() => expect(id("error").textContent).toBe(EN.fetchProblems[problem]));
      load();
      expect(id("preview")).toBeTruthy();
      expect(query("error")).toBeNull();
    },
  );

  it("does not show the message of an exception", async () => {
    open({ onFetch: () => Promise.reject(new Error("ghp_secret")) });
    fireEvent.click(id("fetch"));
    await waitFor(() => expect(id("error").textContent).toBe(EN.fetchProblems.failed));
  });

  it("stops when asked to, when the connection changes and when the dialog closes", async () => {
    const signals: AbortSignal[] = [];
    const answers: Array<(outcome: StarListsFetchOutcome) => void> = [];
    const pending = () => (signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<StarListsFetchOutcome>((resolve) => answers.push(resolve));
    };
    const { rerender, unmount } = open({ onFetch: pending() });
    fireEvent.click(id("fetch"));
    expect(id("fetch").textContent).toBe(EN.cancelFetch);
    fireEvent.click(id("fetch"));
    expect(signals[0].aborted).toBe(true);
    expect(id("fetch").textContent).toBe(EN.fetch);
    expect(query("working")).toBeNull();

    fireEvent.click(id("fetch"));
    rerender({ onFetch: pending() });
    expect(signals[1].aborted).toBe(true);
    await waitFor(() => expect(query("working")).toBeNull());

    fireEvent.click(id("fetch"));
    answers.slice(0, 2).forEach((resolve) => resolve(answer()));
    await Promise.resolve();
    expect(query("preview")).toBeNull();
    unmount();
    expect(signals[2].aborted).toBe(true);
  });
});

describe("preview", () => {
  it("shows the lists, their tags, the counts and what was skipped", () => {
    open();
    load();
    expect(["lists", "repos", "new", "owned"].map((key) => id(`stat-${key}`).querySelector("dd")!.textContent)).toEqual(
      ["2", "4", "2", "2"],
    );
    expect(id("notes").textContent).toContain("not GitHub repositories: 1");
    expect(screen.getAllByTestId<HTMLInputElement>("star-lists-tag").map((input) => input.value)).toEqual(["ai", "web-tools"]);
    expect(section("Web Tools").getByText("Private")).toBeTruthy();
    expect(section("AI").queryByText("Private")).toBeNull();
    expect(screen.queryAllByTestId("star-lists-row")).toHaveLength(0);

    const toggle = section("AI").getByTestId("star-lists-toggle");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)?.hidden).toBe(false);
    expect(screen.getAllByTestId("star-lists-row").map((row) => [row.dataset.repo, row.dataset.state])).toEqual([
      ["acme/known", "done"],
      ["acme/plain", "tag"],
      ["octo/new", "new"],
    ]);
    expect(section("AI").getByText("Also in: Web Tools")).toBeTruthy();
    const link = section("AI").getByRole("link", { name: EN.openRepo("octo/new") });
    expect(link.getAttribute("href")).toBe("https://github.com/octo/new");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("saves the additions only", async () => {
    const { onImport } = open();
    load();
    expect(id("selected").textContent).toBe(`${EN.selected("3")} · ${EN.unchanged("1")}`);
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(imported(onImport)).toEqual({
      "acme/plain": ["ai"],
      "octo/new": ["ai", "web-tools"],
      "octo/web": ["web-tools"],
    });
  });

  it("picks whole lists and single rows; a repository gets the tags of the ticked lists", async () => {
    const { onImport } = open();
    load();
    const box = section("AI").getByTestId<HTMLInputElement>("star-lists-select-list");
    expect([box.checked, box.indeterminate]).toEqual([true, false]);
    fireEvent.click(section("AI").getByTestId("star-lists-toggle"));
    fireEvent.click(section("AI").getByRole("checkbox", { name: EN.selectRepo("octo/new", "AI") }));
    expect([box.checked, box.indeterminate]).toEqual([false, true]);
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect([box.checked, box.indeterminate]).toEqual([false, false]);
    expect(section("AI").getByTestId("star-lists-toggle").textContent).toContain("0 of 3");
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(imported(onImport)).toEqual({ "octo/new": ["web-tools"], "octo/web": ["web-tools"] });
  });

  it("uses edited tags, cleans them, and leaves them out when switched off", async () => {
    const { onImport } = open();
    load();
    const [ai, web] = screen.getAllByTestId<HTMLInputElement>("star-lists-tag");
    fireEvent.change(ai, { target: { value: " Machine Learning " } });
    fireEvent.blur(ai);
    expect(ai.value).toBe("machine-learning");
    fireEvent.change(web, { target: { value: "" } });
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(imported(onImport)).toEqual({
      "acme/known": ["machine-learning"],
      "acme/plain": ["machine-learning"],
      "octo/new": ["machine-learning"],
      "octo/web": [],
    });
    fireEvent.click(id("apply-tags"));
    expect(screen.queryAllByTestId("star-lists-tag")).toHaveLength(0);
    expect(id("selected").textContent).toBe(`${EN.selected("2")} · ${EN.unchanged("2")}`);
  });

  it("has shortcuts for all, new and none, and nothing to confirm without a selection", () => {
    open();
    load();
    fireEvent.click(id("pick-none"));
    expect(id("confirm")).toHaveProperty("disabled", true);
    expect(id("confirm").textContent).toBe(EN.nothingToImport);
    fireEvent.click(id("pick-new"));
    expect(id("confirm").textContent).toBe(EN.confirm("2"));
    fireEvent.click(id("pick-all"));
    expect(id("confirm").textContent).toBe(EN.confirm("3"));
  });

  it("saves once while busy, and keeps the selection when saving fails", async () => {
    let reject!: (error: Error) => void;
    const onImport = vi.fn(() => new Promise<void>((_, no) => (reject = no)));
    open({ onImport });
    load();
    fireEvent.click(id("confirm"));
    fireEvent.click(id("confirm"));
    expect(onImport).toHaveBeenCalledOnce();
    expect(id("confirm").getAttribute("aria-busy")).toBe("true");
    reject(new Error("disk full"));
    await waitFor(() => expect(id("error").textContent).toBe(EN.importFailed));
    expect(id("confirm").textContent).toBe(EN.confirm("3"));
  });

  it("opens a single list at once and mounts a long one page by page", () => {
    open();
    load(JSON.stringify({ Big: Array.from({ length: 300 }, (_, i) => `o/r${i}`) }));
    expect(screen.getAllByTestId("star-lists-row")).toHaveLength(80);
    fireEvent.click(id("more"));
    expect(screen.getAllByTestId("star-lists-row")).toHaveLength(160);
  });

  it("shows markup in a name as text", () => {
    open();
    load(JSON.stringify({ "<img src=x onerror=alert(1)>": ["o/a"] }));
    expect(screen.getByRole("dialog").querySelector("img")).toBeNull();
    expect(screen.getByRole("dialog").textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("names the group of repositories without a list and proposes no tag for it", () => {
    open();
    load("o/a\no/b");
    const input = screen.getByTestId<HTMLInputElement>("star-lists-tag");
    expect([input.value, input.placeholder]).toEqual(["", EN.noTag]);
    expect(input.getAttribute("aria-label")).toBe(EN.tagOf("Not in a list"));
  });
});

describe("collections", () => {
  const COLLECTIONS = [{ name: "ai", repoFullNames: ["ACME/known", "own/kept"] }];
  const field = (name: string) => section(name).getByTestId<HTMLInputElement>("star-lists-collection");
  const status = (name: string) => section(name).getByTestId("star-lists-collection-status").textContent;
  const additions = (onImport: ReturnType<typeof open>["onImport"]) => onImport.mock.calls[0][1];

  it("are off unless asked for", async () => {
    const { onImport } = open({ collections: COLLECTIONS });
    load();
    expect(screen.getByRole("checkbox", { name: EN.applyCollections })).toHaveProperty("checked", false);
    expect(query("collection")).toBeNull();
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(additions(onImport)).toEqual([]);
  });

  it("shows for each list whether its collection is new or gets something", async () => {
    const { onImport } = open({ collections: COLLECTIONS });
    load();
    fireEvent.click(id("apply-collections"));
    // The existing one keeps its spelling.
    expect([field("AI").value, status("AI")]).toEqual(["ai", EN.collectionAdd("2", "1")]);
    expect([field("Web Tools").value, status("Web Tools")]).toEqual(["Web Tools", EN.collectionNew("2")]);
    expect(document.getElementById(field("AI").getAttribute("aria-describedby")!)?.textContent).toBe(status("AI"));
    expect(field("AI").getAttribute("aria-label")).toBe(EN.collectionOf("AI"));
    expect(id("selected").textContent).toBe(
      [EN.selected("3"), EN.unchanged("1"), EN.newCollections("1"), EN.filledCollections("1")].join(" · "),
    );
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(additions(onImport)).toEqual([
      { name: "ai", isNew: false, repoFullNames: ["acme/plain", "octo/new"] },
      { name: "Web Tools", isNew: true, repoFullNames: ["octo/new", "octo/web"] },
    ]);
  });

  it("follows the ticked rows, and counts a repository that only joins a collection", async () => {
    const { onImport } = open();
    load();
    fireEvent.click(id("apply-collections"));
    fireEvent.click(id("pick-none"));
    expect(status("AI")).toBe(EN.collectionEmpty);
    expect(id("confirm")).toHaveProperty("disabled", true);
    fireEvent.click(section("AI").getByTestId("star-lists-toggle"));
    const row = section("AI").getAllByTestId("star-lists-row")[0];
    expect([row.dataset.repo, row.dataset.state]).toEqual(["acme/known", "collection"]);
    fireEvent.click(section("AI").getByRole("checkbox", { name: EN.selectRepo("acme/known", "AI") }));
    expect(id("confirm").textContent).toBe(EN.confirm("1"));
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(onImport.mock.calls[0]).toEqual([[], [{ name: "AI", isNew: true, repoFullNames: ["acme/known"] }]]);
  });

  it("takes an edited name, recognizes an existing one, and leaves a blank one out", async () => {
    const { onImport } = open({ collections: COLLECTIONS });
    load();
    fireEvent.click(id("apply-collections"));
    fireEvent.change(field("Web Tools"), { target: { value: " AI " } });
    expect(status("Web Tools")).toBe(EN.collectionAdd("2", "0"));
    fireEvent.blur(field("Web Tools"));
    expect(field("Web Tools").value).toBe("ai");
    fireEvent.change(field("AI"), { target: { value: "" } });
    fireEvent.blur(field("AI"));
    expect([field("AI").value, field("AI").placeholder, status("AI")]).toEqual(["", EN.noCollection, ""]);
    fireEvent.click(id("confirm"));
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    expect(additions(onImport)).toEqual([{ name: "ai", isNew: false, repoFullNames: ["octo/new", "octo/web"] }]);
  });

  it("says when an existing one has everything already, and forgets names with the source", () => {
    open({ collections: [{ name: "AI", repoFullNames: ["acme/known", "acme/plain", "octo/new"] }] });
    load();
    fireEvent.click(id("apply-collections"));
    expect(status("AI")).toBe(EN.collectionDone);
    fireEvent.change(field("AI"), { target: { value: "Other" } });
    fireEvent.click(id("change"));
    load();
    expect(field("AI").value).toBe("AI");
  });
});

describe("texts and styles", () => {
  it("has every text in all five languages, and English for the others", () => {
    const flatten = (value: object): string[] =>
      Object.values(value).flatMap((item) =>
        typeof item === "function" ? [item("7", "9") as string] : typeof item === "object" ? flatten(item as object) : [item as string],
      );
    const english = flatten(EN);
    for (const locale of SUPPORTED_LOCALES) {
      const strings = STAR_LISTS_IMPORT_STRINGS[locale];
      expect(Object.keys(strings)).toEqual(Object.keys(EN));
      const texts = flatten(strings);
      expect(texts.every((text) => text.trim().length > 0)).toBe(true);
      if (locale !== "en") expect(texts.filter((text) => english.includes(text))).toEqual([]);
      const { unmount } = open({ locale });
      expect(screen.getByRole("dialog", { name: strings.title }).lang).toBe(locale);
      unmount();
    }
    open({ locale: "fr" });
    expect(screen.getByRole("dialog", { name: EN.title })).toBeTruthy();
  });

  it("has no fixed colours and never writes HTML", () => {
    const source = readFileSync("src/components/StarListsImportModal.tsx", "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|dangerouslySetInnerHTML|innerHTML|localStorage|\bfetch\(|console\./i);
  });
});
