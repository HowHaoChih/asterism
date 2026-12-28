// @vitest-environment happy-dom
/**
 * The Gist sync dialog with an owner that only records what it is asked, its copy in every
 * language, and its row on the Settings page.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildGistSyncPayload,
  compareGistSyncPayloads,
  GIST_SYNC_SECTIONS,
  SUPPORTED_LOCALES,
  type GistSyncLostNote,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { GistSyncDialog, type GistSyncDialogProps } from "../src/components/GistSyncDialog";
import { GIST_SYNC_STRINGS } from "../src/components/gistSyncStrings";
import { ensureLocaleLoaded } from "../src/i18n";
import { DEFAULT_APPEARANCE_PREFERENCES } from "../src/lib/appearancePreferences";
import { preloadLazyViews } from "../src/lib/lazyView";
import type { GistStudioDone, GistStudioPreview } from "../src/store/gistStudio";
import { GIST_STUDIO_SECTION_COPY } from "../src/views/settings/GistStudioSection";
import { SettingsView } from "../src/views/SettingsView";

const GIST_ID = "abc123def456";
const now = "2026-12-25T00:00:00.000Z";
const payload = (notes: Record<string, string>) =>
  buildGistSyncPayload(
    {
      decisions: Object.fromEntries(
        Object.entries(notes).map(([repo, note]) => [repo, { repo, decision: "keep", decidedAt: now, note }]),
      ),
    },
    { now },
  );
const EMPTY = { added: 0, updated: 0, removed: 0 };
const LOST: GistSyncLostNote = { section: "notes", key: "a/a", repo: "a/a" };

function previewOf(
  over: Partial<GistStudioPreview> = {},
  [mine, theirs]: [Record<string, string>, Record<string, string>] = [{ "a/a": "mine" }, { "a/a": "theirs" }],
): GistStudioPreview {
  const outcome = { device: EMPTY, gist: { ...EMPTY, updated: 1 }, atRisk: [] as GistSyncLostNote[], leftOut: 0 };
  return {
    gistId: GIST_ID,
    linked: false,
    remoteUpdatedAt: now,
    comparison: compareGistSyncPayloads(payload(mine), payload(theirs)),
    outcomes: { merge: outcome, push: { ...outcome, atRisk: [LOST] }, pull: { ...outcome, atRisk: [LOST] } },
    remoteText: "",
    conflicts: [],
    ...over,
  };
}
const DONE: GistStudioDone = {
  ok: true,
  mode: "merge",
  gistId: GIST_ID,
  device: EMPTY,
  gist: EMPTY,
  stored: true,
};

beforeAll(async () => {
  await Promise.all(SUPPORTED_LOCALES.map(ensureLocaleLoaded));
  await preloadLazyViews();
}, 60_000);
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function open(props: Partial<GistSyncDialogProps> = {}) {
  const owner = {
    onPreview: vi.fn<GistSyncDialogProps["onPreview"]>(async () => previewOf()),
    onCreate: vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ...DONE, mode: "create" })),
    onSync: vi.fn<GistSyncDialogProps["onSync"]>(async () => DONE),
    onUnlink: vi.fn<GistSyncDialogProps["onUnlink"]>(async () => ({ ok: true })),
    onOpenGithubSettings: vi.fn(),
    onClose: vi.fn(),
  };
  const all: GistSyncDialogProps = {
    locale: "en",
    shared: {
      safety: "safe",
      visibility: "unlisted",
      open: "Open Gist",
      lastSync: "Last pushed today",
      error: (code) => `error ${code}`,
    },
    hasAuth: true,
    content: compareGistSyncPayloads(payload({ "a/a": "x" }), payload({})),
    ...owner,
    ...props,
  };
  const view = render(<GistSyncDialog {...all} />);
  return { ...all, ...owner, ...props, rerender: (next: Partial<GistSyncDialogProps>) => view.rerender(<GistSyncDialog {...all} {...next} />) };
}
const el = <T extends HTMLElement = HTMLButtonElement>(name: string) => screen.getByTestId<T>(`gist-sync-${name}`);
const none = (name: string) => screen.queryByTestId(`gist-sync-${name}`) === null;
const click = (name: string) => fireEvent.click(el(name));
const check = async (text: string) => {
  fireEvent.change(el<HTMLInputElement>("reference"), { target: { value: text } });
  click("check");
};

describe("the dialog", () => {
  it("asks for nothing until the reader acts, then links by URL through a preview", async () => {
    const owner = open();
    expect(owner.onPreview).not.toHaveBeenCalled();
    await check("https://gist.github.com/reader");
    expect(el("bad-reference").textContent).toBe(GIST_SYNC_STRINGS.en.invalidReference);
    expect(owner.onPreview).not.toHaveBeenCalled();

    await check(`https://gist.github.com/reader/${GIST_ID}`);
    await screen.findByTestId("gist-sync-preview");
    expect(owner.onPreview).toHaveBeenCalledWith(GIST_ID);
    expect(owner.onSync).not.toHaveBeenCalled();
    click("confirm");
    await screen.findByTestId("gist-sync-done");
    expect(owner.onSync).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "merge", acknowledged: false }),
    );
  });

  it("compares a linked gist once, on its own", async () => {
    const owner = open({ linkedId: GIST_ID });
    await screen.findByTestId("gist-sync-preview");
    expect(owner.onPreview).toHaveBeenCalledTimes(1);
    expect(owner.onPreview).toHaveBeenCalledWith(undefined);
    expect(el("last").textContent).toBe("Last pushed today");
    expect(none("create")).toBe(true);
  });

  it("does not compare a gist that it has just created", async () => {
    const owner = open();
    click("create");
    await screen.findByTestId("gist-sync-done");
    owner.rerender({ linkedId: GIST_ID });
    expect(owner.onPreview).not.toHaveBeenCalled();
  });

  it("asks for a yes before notes are replaced, and again for another direction", async () => {
    const owner = open({ linkedId: GIST_ID });
    await screen.findByTestId("gist-sync-preview");
    expect(el("confirm").disabled).toBe(false);
    const choose = (mode: string) => fireEvent.click(el("mode-" + mode).querySelector("input")!);
    choose("push");
    expect(el("at-risk").textContent).toContain("a/a");
    expect(el("confirm").disabled).toBe(true);
    click("acknowledge");
    choose("pull");
    expect(el<HTMLInputElement>("acknowledge").checked).toBe(false);
    expect(el("confirm").disabled).toBe(true);
    click("acknowledge");
    click("confirm");
    await screen.findByTestId("gist-sync-done");
    expect(owner.onSync).toHaveBeenCalledWith(expect.objectContaining({ mode: "pull", acknowledged: true }));
  });

  it("shows the new comparison when the old one no longer holds", async () => {
    const preview = previewOf({ linked: true });
    const owner = open({
      linkedId: GIST_ID,
      onSync: vi.fn<GistSyncDialogProps["onSync"]>(async () => ({ ok: false, code: "outdated", preview })),
    });
    await screen.findByTestId("gist-sync-preview");
    fireEvent.click(el("mode-push").querySelector("input")!);
    click("acknowledge");
    click("confirm");
    await screen.findByTestId("gist-sync-outdated");
    expect(el("mode-merge").querySelector("input")!.checked).toBe(true);
    expect(owner.onClose).not.toHaveBeenCalled();
  });

  it("links an identical gist without writing to it", async () => {
    const same = previewOf({}, [{ "a/a": "x" }, { "a/a": "x" }]);
    same.outcomes.pull.atRisk = [];
    const owner = open({ onPreview: async () => same });
    await check(GIST_ID);
    await screen.findByTestId("gist-sync-identical");
    expect(el("confirm").textContent).toBe(GIST_SYNC_STRINGS.en.link);
    click("confirm");
    await screen.findByTestId("gist-sync-done");
    expect(owner.onSync).toHaveBeenCalledWith(expect.objectContaining({ mode: "pull" }));
  });

  it("stays open while it writes", async () => {
    let finish = (_: GistStudioDone) => {};
    const owner = open({ onCreate: () => new Promise((done) => (finish = done)) });
    click("create");
    expect(el("close").disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(owner.onClose).not.toHaveBeenCalled();
    finish({ ...DONE, mode: "create" });
    await screen.findByTestId("gist-sync-done");
    fireEvent.click(el("finish"));
    expect(owner.onClose).toHaveBeenCalledTimes(1);
  });

  it("explains failures, also those that throw, and never shows a raw message", async () => {
    const owner = open({ onPreview: async () => Promise.reject(new Error("ghp_raw")) });
    await check(GIST_ID);
    await waitFor(() => expect(el("problem").textContent).toBe("error unknown"));
    cleanup();
    open({
      linkedId: GIST_ID,
      onSync: async () => ({ ok: false, code: "gist_sync.not_writable", localApplied: true }),
    });
    await screen.findByTestId("gist-sync-preview");
    click("confirm");
    await waitFor(() => expect(el("problem").textContent).toContain(GIST_SYNC_STRINGS.en.notWritable));
    expect(el("problem").textContent).toContain(GIST_SYNC_STRINGS.en.localApplied);
    cleanup();
    open({ ...owner, onPreview: async () => ({ ok: false, code: "gist_sync.missing_scope" }) });
    await check(GIST_ID);
    fireEvent.click(await screen.findByTestId("gist-sync-fix-token"));
    expect(owner.onOpenGithubSettings).toHaveBeenCalledTimes(1);
  });

  it("unlinks only after a second click", async () => {
    const owner = open({ linkedId: GIST_ID });
    await screen.findByTestId("gist-sync-preview");
    click("unlink");
    expect(document.activeElement).toBe(el("unlink-cancel"));
    click("unlink-cancel");
    expect(document.activeElement).toBe(el("unlink"));
    expect(owner.onUnlink).not.toHaveBeenCalled();
    click("unlink");
    click("unlink-yes");
    await screen.findByTestId("gist-sync-unlinked");
    owner.rerender({ linkedId: undefined });
    expect(none("linked")).toBe(true);
    expect(owner.onPreview).toHaveBeenCalledTimes(1);
  });

  it("without a token offers the way to one, and only that", () => {
    const owner = open({ hasAuth: false, linkedId: GIST_ID });
    expect(owner.onPreview).not.toHaveBeenCalled();
    expect(none("create")).toBe(true);
    expect(none("reference")).toBe(true);
    click("open-github");
    expect(owner.onOpenGithubSettings).toHaveBeenCalledTimes(1);
  });

  it("says when the browser kept only a part", async () => {
    open({
      linkedId: GIST_ID,
      onSync: async () => ({ ...DONE, stored: false }),
    });
    await screen.findByTestId("gist-sync-preview");
    click("confirm");
    await screen.findByTestId("gist-sync-not-stored");
  });
});

describe("the copy", () => {
  /** Every sentence with its place, with functions called for one and for several. */
  const flatten = (value: unknown, path = ""): Array<[string, string]> => {
    if (typeof value === "string") return [[path, value]];
    if (typeof value === "function") {
      return [1, 3].map((n) => {
        const arg = path.endsWith("effect") ? { added: n, updated: n, removed: n } : n;
        return [`${path}(${n})`, String((value as (arg: unknown) => string)(arg))];
      });
    }
    return Object.entries(value as object).flatMap(([key, inner]) => flatten(inner, `${path}.${key}`));
  };

  it.each([
    ["dialog", GIST_SYNC_STRINGS],
    ["row", GIST_STUDIO_SECTION_COPY],
  ])("is complete in five languages (%s)", (_, copy) => {
    const english = flatten(copy.en);
    for (const locale of SUPPORTED_LOCALES) {
      const own = flatten(copy[locale]);
      expect(own.map(([path]) => path)).toEqual(english.map(([path]) => path));
      for (const [path, text] of own) {
        expect(text.trim(), `${locale}${path}`).not.toBe("");
        expect(text, `${locale}${path}`).not.toMatch(/undefined|\[object|NaN/);
      }
      if (locale !== "en") {
        const long = own.filter(([, text], i) => text === english[i][1] && text.length > 6);
        expect(long, locale).toEqual([]);
      }
    }
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(GIST_SYNC_STRINGS[locale].sections)).toEqual([...GIST_SYNC_SECTIONS]);
    }
  });
});

describe("the Settings row", () => {
  const noop = () => {};
  const renderSettings = (gistId?: string, withGist = true) => {
    const state = createDemoState();
    if (gistId) state.config = { ...state.config, gistSync: { gistId } };
    return render(
      <SettingsView
        state={state}
        locale="en"
        theme="light"
        appearance={DEFAULT_APPEARANCE_PREFERENCES}
        onAppearanceChange={noop}
        display={{ theme: "light", onThemeChange: noop, density: "comfortable", onDensityChange: noop }}
        githubToken=""
        llmApiKey=""
        llmEnabled={false}
        llmUsingLocalEnv={false}
        localBridge={{ available: false } as never}
        onSetUiLanguage={noop}
        onSetGithubToken={async () => {}}
        onSetLlmApiKey={async () => {}}
        onUpdateConfig={noop}
        onVerifyGitHub={async () => ({ login: null, remaining: null, limit: null })}
        onTestLlm={async () => ({ ok: true, message: "" })}
        onSync={noop}
        recoveryBackups={[]}
        onExportRecoveryBackup={noop}
        onDiscardRecoveryBackup={noop}
        onImportJson={noop}
        onApplyLocalFollowConfig={noop}
        onApplyLocalLlmProfile={noop}
        onRefreshLocalBridge={async () => {}}
        onResetDemo={noop}
        onNotify={noop}
        {...(withGist && {
          onPushGistSync: async () => ({ ok: false as const, code: "gist_sync.busy" as const, message: "" }),
          onPullGistSync: async () => ({ ok: false as const, code: "gist_sync.busy" as const, message: "" }),
        })}
      />,
    );
  };

  it("has one entry under Cross-device sync and opens the dialog", async () => {
    renderSettings(GIST_ID);
    const row = screen.getByTestId("gist-studio");
    expect(row.closest("[data-section]")?.getAttribute("data-section")).toBe("gist");
    expect(screen.queryByTestId("gist-id-input")).toBeNull();
    expect(screen.getByTestId("gist-studio-state").textContent).toContain(GIST_ID);
    fireEvent.click(screen.getByTestId("gist-studio-open"));
    await screen.findByTestId("gist-sync-dialog");
    // No store is mounted here, so there is no token either.
    expect(el("sign-in")).toBeTruthy();
    click("close");
    await waitFor(() => expect(none("dialog")).toBe(true));
  });

  it("is absent when gist sync is unavailable", () => {
    renderSettings(undefined, false);
    expect(screen.queryByTestId("gist-studio")).toBeNull();
  });

  it("loads the dialog and its engine on demand", () => {
    const source = readFileSync(
      resolve(import.meta.dirname, "../src/views/settings/GistStudioSection.tsx"),
      "utf8",
    );
    expect(source).toMatch(/lazyView\(\(\) => import\("\.\/GistSyncHost"\)/);
    expect(source).not.toMatch(/^import (?!type).*(gistStudio"|GistSyncDialog)/m);
  });
});
