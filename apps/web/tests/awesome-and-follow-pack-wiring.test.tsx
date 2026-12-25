// @vitest-environment happy-dom
/**
 * Awesome List import inside the Library and follow packs inside People. The parsers, the
 * engine and the state transitions are the real ones; only the shell of the app is stubbed.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  buildFollowPack,
  serializeFollowPackJson,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { downloadTextFile } from "../src/lib/download";
import { addTastemakerState } from "../src/store/stateTransitions";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";
import { PeopleView } from "../src/views/PeopleView";
import { awesomeImportToast } from "../src/views/library/AwesomeListImportHost";
import { usePeopleViewSlice } from "../src/views/viewSlices";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const request = vi.fn(async () => ({ status: 500, headers: {}, text: "" }));
const http: HttpPort = { request };
const llm = { enabled: false } as LlmClient;
const notify = vi.fn<(text: string) => void>();
let current: AsterismState;

function initialState(config: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "me",
      tastemakers: [
        { login: "ada", note: "my private note", weight: 1, displayName: "Ada L." },
        { login: "bob", note: "", weight: 1 },
      ],
      excludedPeople: { Dismissed: "Dismissed" },
      excludedTastemakers: ["removed"],
      ...config,
    },
    repos: {},
    events: [],
    decisions: {
      "acme/Owned": {
        repo: "acme/Owned",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        tags: ["daily"],
      },
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [],
    suggestions: [],
  } as AsterismState;
}

beforeAll(() =>
  Promise.all([
    import("../src/views/library/AwesomeListImportHost"),
    import("../src/views/people/FollowPackHost"),
  ]),
);
beforeEach(() => {
  notify.mockReset();
  request.mockClear();
  vi.mocked(downloadTextFile).mockReset();
});
afterEach(cleanup);

describe("Awesome List import", () => {
  function Harness({ locale = "en" }: { locale?: SupportedLocale }) {
    const [state, setState] = useState(initialState);
    const stateRef = useRef(state);
    stateRef.current = state;
    current = state;
    const generationRef = useRef(0);
    const manager = useStarManager({
      http,
      storage,
      stateRef,
      setState,
      generationRef,
      githubToken: "",
      hasInjectedGithubAuth: false,
      llmClient: llm,
    });
    const slice = useMemo(
      () => ({ ...state, me: state.config.me, getConfig: () => state.config }),
      [state],
    );
    return (
      <LibraryView
        slice={slice}
        locale={locale}
        activeSummaries={EMPTY}
        activeBriefs={EMPTY}
        onUndoDecision={noop}
        onUpdateNote={noop}
        onOpenDrawer={noop}
        starManager={manager}
        onNotify={notify}
      />
    );
  }

  const LIST = `# Awesome Things
## Databases
- [Tiny](https://github.com/octo/tiny) - A small database.
- [Owned](https://github.com/ACME/owned) - Saved already.
## Command Line
- [Tiny](https://github.com/Octo/Tiny) - Again.
- [Shell](https://github.com/octo/shell) - A shell.
- [Elsewhere](https://example.com/x/y)`;

  async function openPreview() {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Import stars" }));
    fireEvent.click(screen.getByTestId("library-import-awesome"));
    await screen.findByTestId("awesome-list-import-modal");
    expect(screen.queryByTestId("library-import-dialog")).toBeNull();
    fireEvent.change(screen.getByTestId("awesome-import-markdown"), { target: { value: LIST } });
  }

  it("marks what is saved, then saves the rest once with the section tags", async () => {
    await openPreview();
    expect(screen.getByTestId("awesome-import-stat-found").textContent).toContain("3");
    expect(screen.getByTestId("awesome-import-stat-starred").textContent).toContain("1");
    expect(screen.getByTestId("awesome-import-starred-ACME/owned")).toBeTruthy();
    fireEvent.click(screen.getByTestId("awesome-import-confirm"));

    await waitFor(() => expect(screen.queryByTestId("awesome-list-import-modal")).toBeNull());
    expect(Object.keys(current.decisions).sort()).toEqual(["acme/Owned", "octo/shell", "octo/tiny"]);
    expect(current.decisions["octo/tiny"].decision).toBe("keep");
    expect(current.decisions["octo/tiny"].tags).toEqual(
      expect.arrayContaining(["databases", "command-line"]),
    );
    expect(current.decisions["octo/shell"].tags).toEqual(["command-line"]);
    expect(current.decisions["acme/Owned"].tags).toEqual(["daily"]);
    expect(notify).toHaveBeenCalledExactlyOnceWith("Repositories added from the Awesome List: 2");
    expect(request).not.toHaveBeenCalled();
  });

  it("leaves the section tags out when asked to", async () => {
    await openPreview();
    fireEvent.click(screen.getByTestId("awesome-import-apply-tags"));
    fireEvent.click(screen.getByTestId("awesome-import-confirm"));
    await waitFor(() => expect(current.decisions["octo/tiny"]).toBeDefined());
    expect(current.decisions["octo/tiny"].tags ?? []).toEqual([]);
  });

  it("words the result in every language", () => {
    const texts = SUPPORTED_LOCALES.map((locale) =>
      awesomeImportToast(locale, { addedRepos: 1234, updatedRepos: 2 }),
    );
    expect(new Set(texts).size).toBe(SUPPORTED_LOCALES.length);
    for (const text of texts) expect(text).toMatch(/1,234.*2/);
    for (const locale of SUPPORTED_LOCALES) {
      expect(awesomeImportToast(locale, { addedRepos: 0, updatedRepos: 0 })).not.toBe("");
    }
  });
});

describe("follow packs", () => {
  const onAdd = vi.fn<(login: string, note: string) => void>();

  function Harness({
    locale = "en",
    config,
  }: {
    locale?: SupportedLocale;
    config?: Partial<AsterismState["config"]>;
  }) {
    const [state, setState] = useState(() => initialState(config));
    current = state;
    return (
      <PeopleView
        slice={usePeopleViewSlice(state)}
        locale={locale}
        affinities={[]}
        reflecting={false}
        onNotify={notify}
        onAddTastemaker={(login, note, weight) => {
          onAdd(login, note);
          setState((prev) => {
            const next = addTastemakerState(prev, login, note, weight);
            return next.status === "added" ? next.state : prev;
          });
          return true;
        }}
        onRemoveTastemaker={noop}
        onUpdateWeight={noop}
        onDismissSuggestion={noop}
        onRestoreExcluded={noop}
        onRefreshTasteMemory={noop}
        onTogglePreference={noop}
        onAddPreference={noop}
        onRemovePreference={noop}
      />
    );
  }

  const open = async () => {
    fireEvent.click(screen.getByTestId("people-export"));
    fireEvent.click(screen.getByTestId("open-follow-pack"));
    return screen.findByTestId("follow-pack-dialog");
  };
  const paste = (logins: string[]) =>
    fireEvent.change(document.getElementById("follow-pack-import-input")!, {
      target: {
        value: serializeFollowPackJson(
          buildFollowPack({
            title: "Theirs",
            curators: logins.map((login) => ({ login, pitch: `why ${login}` })),
          }),
        ),
      },
    });
  const exported = () => screen.getByTestId("follow-pack-export-preview").textContent!;

  beforeEach(() => onAdd.mockReset());

  it("exports the roster in three formats, anonymous and without private notes", async () => {
    render(<Harness />);
    await open();
    const pack = JSON.parse(exported());
    expect(pack.schema).toBe("asterism.followpack.v1");
    expect(pack.curators).toEqual([{ login: "ada", displayName: "Ada L." }, { login: "bob" }]);
    expect(pack).not.toHaveProperty("authorHandle");
    for (const [name, expected] of [
      ["Markdown", "[ada](https://github.com/ada)"],
      ["OPML", '<opml version="2.0">'],
    ]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(exported()).toContain(expected);
      expect(exported()).not.toContain("private note");
    }
    fireEvent.click(screen.getByRole("button", { name: /Download/ }));
    expect(vi.mocked(downloadTextFile).mock.calls[0][0].filename).toMatch(/\.opml$/);

    fireEvent.click(screen.getByRole("tab", { name: "JSON" }));
    fireEvent.click(document.getElementById("follow-pack-anonymous")!);
    expect(JSON.parse(exported()).authorHandle).toBe("me");
  });

  it("follows only new people, and leaves out the followed, the exempted and the reader", async () => {
    render(<Harness />);
    const dialog = await open();
    fireEvent.click(screen.getByRole("tab", { name: "Import" }));
    paste(["ADA", "carol", "Carol", "dismissed", "Removed", "Me", "dave"]);
    expect(dialog.textContent).toContain("Exempted by you3");
    fireEvent.click(within(dialog).getByRole("button", { name: /import$/i }));

    await waitFor(() => expect(screen.queryByTestId("follow-pack-dialog")).toBeNull());
    expect(onAdd.mock.calls).toEqual([
      ["carol", "why carol"],
      ["dave", "why dave"],
    ]);
    expect(current.config.tastemakers.map((t) => t.login)).toEqual(["ada", "bob", "carol", "dave"]);
    expect(current.config.excludedPeople).toEqual({ Dismissed: "Dismissed" });
    expect(current.config.excludedTastemakers).toEqual(["removed"]);
    expect(notify).toHaveBeenCalledExactlyOnceWith("Tastemakers followed from the pack: 2");
  });

  it("says why when a pack only holds exempted people", async () => {
    render(<Harness />);
    const dialog = await open();
    fireEvent.click(screen.getByRole("tab", { name: "Import" }));
    paste(["removed"]);
    expect(dialog.textContent).toContain("Nobody to add");
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("starts with the import while nobody is followed", async () => {
    render(<Harness config={{ tastemakers: [] }} />);
    await open();
    expect(screen.getByRole("tab", { name: "Import" }).getAttribute("aria-selected")).toBe("true");
  });

  it.each(SUPPORTED_LOCALES)("names the button and the dialog in %s", async (locale) => {
    render(<Harness locale={locale} />);
    fireEvent.click(screen.getByTestId("people-export"));
    expect(screen.getByTestId("open-follow-pack").textContent).toMatch(/Follow Pack/);
    fireEvent.click(screen.getByTestId("people-export"));
    expect((await open()).getAttribute("aria-label")).toBeTruthy();
  });
});
