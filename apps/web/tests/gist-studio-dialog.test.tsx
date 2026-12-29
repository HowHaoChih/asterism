// @vitest-environment happy-dom
/**
 * The Gist sync dialog with an owner that only records what it is asked, its copy in every
 * language, and its row on the Settings page.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { GistCreateStatus } from "../src/store/gistCreateRecovery";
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
import { GIST_ONBOARDING_STRINGS } from "../src/components/gistOnboardingStrings";
import type { GistSearchResult } from "../src/components/gistSearch";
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

const found = (...ids: string[]): GistSearchResult => ({
  ok: true,
  isCurrent: () => true,
  select: () => true,
  gists: ids.map((id) => ({ id, description: "", updatedAt: now, createdAt: now, filename: "asterism-sync-v1.json" })),
});

function open(props: Partial<GistSyncDialogProps> = {}) {
  const owner = {
    onFind: vi.fn<GistSyncDialogProps["onFind"]>(async () => found()),
    onPreview: vi.fn<GistSyncDialogProps["onPreview"]>(async () => previewOf()),
    onCreate: vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ...DONE, mode: "create" })),
    onSync: vi.fn<GistSyncDialogProps["onSync"]>(async () => DONE),
    onUnlink: vi.fn<GistSyncDialogProps["onUnlink"]>(async () => ({ ok: true })),
    onOpenGithubSettings: vi.fn(),
    onSignIn: vi.fn(),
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
  fireEvent.change(await screen.findByTestId("gist-sync-reference"), { target: { value: text } });
  click("check");
};

describe("the dialog", () => {
  it("only searches until the reader acts, then links by URL through a preview", async () => {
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
    fireEvent.click(await screen.findByTestId("gist-sync-create"));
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
    fireEvent.click(await screen.findByTestId("gist-sync-create"));
    expect(el("close").disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(owner.onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(finish.length).toBe(1));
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
      onSync: async () => ({ ok: false, code: "gist_sync.not_writable", local: "all" }),
    });
    await screen.findByTestId("gist-sync-preview");
    click("confirm");
    await waitFor(() => expect(el("problem").textContent).toContain(GIST_SYNC_STRINGS.en.notWritable));
    expect(el("problem").textContent).toContain(GIST_SYNC_STRINGS.en.local.all);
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

  describe("the first step", () => {
    const s = GIST_ONBOARDING_STRINGS.en;
    const view = () => screen.getByTestId("gist-sync-state").dataset.view;
    const settled = (name: string) => waitFor(() => expect(view()).toBe(name));

    it("previews the only gist without a choice, and links nothing by itself", async () => {
      const owner = open({ onFind: async () => found(GIST_ID) });
      await settled("one");
      expect(none("create")).toBe(true);
      expect(owner.onPreview).not.toHaveBeenCalled();
      click("preview-gist");
      await screen.findByTestId("gist-sync-preview");
      expect(owner.onPreview).toHaveBeenCalledExactlyOnceWith(GIST_ID);
      expect(owner.onSync).not.toHaveBeenCalled();
    });

    it("previews the chosen one of several", async () => {
      const owner = open({ onFind: async () => found("newer", "older") });
      await settled("many");
      fireEvent.click(screen.getAllByRole("radio")[1]);
      click("preview-gist");
      await screen.findByTestId("gist-sync-preview");
      expect(owner.onPreview).toHaveBeenCalledExactlyOnceWith("older");
    });

    it("goes straight to the gist picked before, if the account has it", async () => {
      const owner = open({ initialGistId: "older", onFind: async () => found("newer", "older") });
      await screen.findByTestId("gist-sync-preview");
      expect(owner.onPreview).toHaveBeenCalledExactlyOnceWith("older");
      cleanup();
      const other = open({ initialGistId: "gone", onFind: async () => found("newer") });
      await settled("one");
      expect(other.onPreview).not.toHaveBeenCalled();
    });

    it("never offers to create after a failed search, and tries again in place", async () => {
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>()
        .mockResolvedValueOnce({ ok: false, code: "gist_sync.network_error" })
        .mockResolvedValueOnce(found());
      open({ onFind });
      await settled("failed");
      expect(none("create")).toBe(true);
      expect(el("state").textContent).toContain(s.problems.offline);
      click("retry");
      await settled("none");
      expect(el("create")).toBeTruthy();
    });

    it("drops the candidates of an earlier search when the next one fails", async () => {
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>()
        .mockResolvedValueOnce(found())
        .mockResolvedValueOnce(found(GIST_ID))
        .mockRejectedValueOnce(new Error("ghp_raw"));
      const owner = open({ onFind });
      await settled("none");
      click("create");
      await settled("one");
      expect(el("appeared")).toBeTruthy();
      expect(owner.onCreate).not.toHaveBeenCalled();
      cleanup();
      open({ linkedId: undefined, onFind });
      await settled("failed");
      expect(screen.queryAllByTestId("gist-sync-candidate")).toEqual([]);
      expect(document.body.textContent).not.toContain("ghp_raw");
    });

    it.each([
      ["gist_sync.unauthorized", s.signInAgain, s.problems.signIn],
      ["gist_sync.missing_scope", s.authorize, s.problems.permission],
    ] as const)("sends an OAuth reader with %s back to sign in, without talk of tokens", async (code, label, text) => {
      const owner = open({ oauth: true, canSignIn: true, onFind: async () => ({ ok: false, code }) });
      await settled("failed");
      expect(el("fix-token").textContent).toBe(label);
      expect(el("state").textContent).toContain(text);
      expect(el("dialog").textContent).not.toMatch(/token/i);
      click("fix-token");
      expect(owner.onSignIn).toHaveBeenCalledTimes(1);
      expect(owner.onOpenGithubSettings).not.toHaveBeenCalled();
    });

    it("searches after a creation without a clear answer, and creates again only on request", async () => {
      let status: GistCreateStatus = "clear";
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>()
        .mockImplementationOnce(async () => {
          status = "search";
          return { ok: false, code: "gist_sync.create_unknown" };
        })
        .mockResolvedValueOnce({ ...DONE, mode: "create" });
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async () => {
        if (status === "search") status = "retry";
        return found();
      });
      open({ onCreate, onFind, creationStatus: () => status, creationAttempt: () => status === "retry" ? "first" : null });
      await settled("none");
      click("create");
      await settled("unsure");
      expect(el("state").textContent).toContain(s.unsureHint);
      expect(none("problem")).toBe(true);
      expect(none("create")).toBe(true);
      click("retry");
      await screen.findByTestId("gist-sync-unsure");
      expect(none("create")).toBe(true);
      expect(onCreate).toHaveBeenCalledTimes(1);
      click("create-anyway");
      click("create");
      await screen.findByTestId("gist-sync-done");
      expect(onCreate).toHaveBeenCalledTimes(2);
    });

    it("does not offer what cannot work after a reload, and says why", async () => {
      open({ creationStatus: () => "locked" });
      await settled("unsure");
      expect(el("state").textContent).toContain(s.unsureLocked);
      expect([none("create"), none("create-anyway")]).toEqual([true, true]);
      expect(el("retry")).toBeTruthy();
      expect(el("reference")).toBeTruthy();
    });

    it("does not create when the search before it lost the permission to", async () => {
      let status: GistCreateStatus = "retry";
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>();
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async () => found());
      open({ onCreate, onFind, creationStatus: () => status, creationAttempt: () => status === "retry" ? "first" : null });
      await screen.findByTestId("gist-sync-unsure");
      click("create-anyway");
      status = "locked";
      click("create");
      await settled("unsure");
      expect(onFind).toHaveBeenCalledTimes(2);
      expect(onCreate).not.toHaveBeenCalled();
    });

    it.each(["clear", "retry"] as const)("raises no doubt while a creation is still running (%s before)", async (before) => {
      let status: GistCreateStatus = before;
      let finish!: (result: GistStudioDone) => void;
      const onCreate = vi.fn(() => {
        status = "search";
        return new Promise<GistStudioDone>((done) => (finish = done));
      });
      open({ onCreate, creationStatus: () => status, creationAttempt: () => status === "retry" ? "first" : null });
      await settled("none");
      if (before === "retry") click("create-anyway");
      click("create");
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
      expect(view()).toBe("none");
      expect(none("unsure")).toBe(before === "clear");
      expect([el("create").disabled, none("retry")]).toEqual([true, true]);
      await act(async () => finish({ ...DONE, mode: "create" }));
      expect(el("done")).toBeTruthy();
    });

    it("asks again when another window replaced the attempt after the yes", async () => {
      let attempt = "first";
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ...DONE, mode: "create" }));
      open({ onCreate, creationStatus: () => "retry", creationAttempt: () => attempt });
      await screen.findByTestId("gist-sync-unsure");
      click("create-anyway");
      attempt = "second";
      click("create");
      await waitFor(() => expect(none("create")).toBe(true));
      await waitFor(() => expect(el<HTMLInputElement>("create-anyway").disabled).toBe(false));
      expect(el<HTMLInputElement>("create-anyway").checked).toBe(false);
      expect(onCreate).not.toHaveBeenCalled();
      click("create-anyway");
      click("create");
      await screen.findByTestId("gist-sync-done");
      expect(onCreate).toHaveBeenCalledExactlyOnceWith("second");
    });

    it.each(SUPPORTED_LOCALES)("leads to a new sign-in when GitHub names no account (%s)", async (locale) => {
      const owner = open({ locale, oauth: true, canSignIn: true, creationStatus: () => "unnamed" });
      await settled("unsure");
      expect(el("state").textContent).toContain(GIST_ONBOARDING_STRINGS[locale].unsureUnnamed);
      expect([none("create"), none("create-anyway")]).toEqual([true, true]);
      click("fix-token");
      expect(owner.onSignIn).toHaveBeenCalledTimes(1);
    });

    it.each(SUPPORTED_LOCALES)("explains an old upload of an unknown account, and binds the yes to one search (%s)", async (locale) => {
      const copy = GIST_ONBOARDING_STRINGS[locale];
      let search = 0;
      // The check before the creation keeps the yes; a search the reader starts does not.
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async (accepted) => {
        if (!accepted) search++;
        return found();
      });
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ok: false, code: "gist_sync.network_error" }));
      open({ locale, onFind, onCreate, creationStatus: () => "legacy", creationAttempt: () => `search-${search}` });
      await screen.findByTestId("gist-sync-unsure");
      expect(el("unsure").textContent).toContain(copy.legacyNone);
      expect(el("unsure").textContent).toContain(copy.legacyCreate);
      // What would be uploaded is on screen beside the question.
      expect([el("dialog").dataset.mobile, view(), none("create")]).toEqual(["page", "none", true]);
      click("create-anyway");
      click("create");
      await waitFor(() => expect(onCreate).toHaveBeenCalledExactlyOnceWith("search-1"));
      expect(onFind).toHaveBeenLastCalledWith("search-1");
      // The yes was good for one try.
      await waitFor(() => expect(none("create")).toBe(true));
      expect(el<HTMLInputElement>("create-anyway").checked).toBe(false);
      click("create-anyway");
      expect(el("create")).toBeTruthy();
      search++;
      click("create");
      await waitFor(() => expect(none("create")).toBe(true));
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it.each(SUPPORTED_LOCALES)("says how to go on when a creation was not sent for an unnamed account (%s)", async (locale) => {
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ok: false, code: "gist_sync.account_unknown" }));
      const owner = open({ locale, oauth: true, canSignIn: true, onCreate });
      await settled("none");
      click("create");
      await screen.findByTestId("gist-sync-problem");
      expect(el("problem").textContent).toBe(GIST_ONBOARDING_STRINGS[locale].problems.account);
      expect(none("create")).toBe(true);
      click("fix-token");
      expect(owner.onSignIn).toHaveBeenCalledTimes(1);
      expect(onCreate).toHaveBeenCalledTimes(1);
    });

    it("asks before it repeats a creation another window left without an answer", async () => {
      let status: GistCreateStatus = "clear";
      const onCreate = vi.fn<GistSyncDialogProps["onCreate"]>(async () => ({ ...DONE, mode: "create" }));
      open({ onCreate, creationStatus: () => status, creationAttempt: () => status === "retry" ? "first" : null });
      await settled("none");
      status = "retry";
      click("create");
      await screen.findByTestId("gist-sync-unsure");
      expect(onCreate).not.toHaveBeenCalled();
      click("create-anyway");
      click("create");
      await screen.findByTestId("gist-sync-done");
      expect(onCreate).toHaveBeenCalledExactlyOnceWith("first");
    });

    it.each(["preview", "creation"])("offers a new sign-in when the %s is refused, but not to the next account", async (step) => {
      let current = true;
      const first = new AbortController().signal;
      const refuse = async () => {
        current = false;
        return { ok: false, code: "gist_sync.unauthorized" } as const;
      };
      const onFind = async (): Promise<GistSearchResult> => {
        const result = found(...(step === "preview" ? [GIST_ID] : []));
        return { ...result, isCurrent: () => current } as GistSearchResult;
      };
      const props = { oauth: true, canSignIn: true, session: first, onFind, onPreview: refuse, onCreate: refuse };
      const owner = open(props);
      await settled(step === "preview" ? "one" : "none");
      click(step === "preview" ? "preview-gist" : "create");
      await settled("failed");
      expect(el("state").textContent).toContain(s.problems.signIn);
      expect(none("retry")).toBe(true);
      click("fix-token");
      expect(owner.onSignIn).toHaveBeenCalledTimes(1);

      owner.rerender({ ...props, session: new AbortController().signal });
      expect(el("dialog").textContent).not.toContain(s.problems.signIn);
      expect(none("fix-token")).toBe(true);
      expect(el("retry")).toBeTruthy();
    });

    it("says that an upload may have arrived when its sign-in ended", async () => {
      const onSync = vi.fn<GistSyncDialogProps["onSync"]>(async () => ({ ok: false, code: "gist_sync.write_unconfirmed" }));
      const owner = open({ onFind: async () => found(GIST_ID), onSync });
      await settled("one");
      click("preview-gist");
      await screen.findByTestId("gist-sync-preview");
      click("confirm");
      await settled("failed");
      expect(el("state").textContent).toContain("error gist_sync.write_unconfirmed");
      expect(none("preview")).toBe(true);
      click("retry");
      await settled("one");
      expect(onSync).toHaveBeenCalledTimes(1);
      expect(owner.onPreview).toHaveBeenCalledTimes(1);
    });

    it("has no doubt after a clear refusal", async () => {
      open({ onCreate: async () => ({ ok: false, code: "gist_sync.rate_limit" }) });
      await settled("none");
      click("create");
      await screen.findByTestId("gist-sync-problem");
      expect(none("unsure")).toBe(true);
      expect(el("create")).toBeTruthy();
    });

    it("confirms a candidate with the search it was picked from", async () => {
      const batch = found(GIST_ID);
      const onSync = vi.fn<GistSyncDialogProps["onSync"]>(async () => DONE);
      open({ onFind: async () => batch, onSync });
      await settled("one");
      click("preview-gist");
      await screen.findByTestId("gist-sync-preview");
      click("confirm");
      await screen.findByTestId("gist-sync-done");
      expect(onSync.mock.calls[0][0].found).toBe(batch);
    });

    it("stops at a linked gist that is not in the account", async () => {
      const owner = open({ linkedId: GIST_ID, verifyWrite: true, onFind: async () => found("mine") });
      await settled("foreign");
      expect(owner.onPreview).not.toHaveBeenCalled();
      click("relink");
      await waitFor(() => expect(owner.onUnlink).toHaveBeenCalledTimes(1));
      owner.rerender({ linkedId: undefined });
      await settled("one");
      expect(owner.onSync).not.toHaveBeenCalled();
    });

    it("compares an unproven link once the account is known to have it", async () => {
      const owner = open({ linkedId: GIST_ID, verifyWrite: true, onFind: async () => found(GIST_ID) });
      await screen.findByTestId("gist-sync-preview");
      expect(owner.onPreview).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it.each(["preview-gist", "confirm"])("clears the screen when %s finds another account signed in", async (at) => {
      const superseded = { ok: false, code: "gist_sync.superseded" } as const;
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async () => found("mine")).mockResolvedValueOnce(found(GIST_ID));
      open({
        onFind,
        onSync: async () => superseded,
        ...(at === "preview-gist" && { onPreview: async () => superseded }),
      });
      await settled("one");
      click("preview-gist");
      if (at === "confirm") {
        await screen.findByTestId("gist-sync-preview");
        click("confirm");
      }
      await settled("failed");
      expect(none("preview")).toBe(true);
      expect(el("dialog").textContent).not.toContain(GIST_ID);
      click("retry");
      await settled("one");
      expect(el("candidate").textContent).toContain("mine");
    });

    it("ignores an answer that comes after closing", async () => {
      let answer = (_: GistSearchResult) => {};
      const owner = open({ initialGistId: GIST_ID, onFind: () => new Promise((done) => (answer = done)) });
      cleanup();
      answer(found(GIST_ID));
      await Promise.resolve();
      expect(owner.onPreview).not.toHaveBeenCalled();
    });
  });

  it.each(["some", "none", "unknown"] as const)("does not call a merge done when the device kept %s of it", async (local) => {
    const t = GIST_SYNC_STRINGS.en;
    for (const mode of ["merge", "pull"] as const) {
      open({ linkedId: GIST_ID, onSync: async () => ({ ...DONE, mode, stored: false, local }) });
      await screen.findByTestId("gist-sync-preview");
      click("confirm");
      expect((await screen.findByTestId("gist-sync-not-stored")).textContent).toBe(t.local[local]);
      expect(el("done").textContent).toContain(t.notKept[mode]);
      expect(el("done").textContent).not.toContain(t.modes[mode].done);
      expect(none("effects")).toBe(true);
      cleanup();
    }
  });

  describe("an upload whose answer got lost", () => {
    const t = GIST_SYNC_STRINGS.en;
    const LOST_UPLOAD = { ok: false, code: "gist_sync.upload_unknown" } as const;
    const overwrite = async () => {
      await screen.findByTestId("gist-sync-preview");
      fireEvent.click(el("mode-push").querySelector("input")!);
      click("acknowledge");
      click("confirm");
      await waitFor(() => expect(el("state").dataset.view).toBe("failed"));
    };

    it.each([
      ["a lost answer", async () => LOST_UPLOAD],
      ["an unexpected error", async () => Promise.reject(new Error("raw"))],
    ])("takes the yes back after %s and only compares again", async (_, answer) => {
      const onSync = vi.fn<GistSyncDialogProps["onSync"]>(answer);
      const owner = open({ linkedId: GIST_ID, onSync });
      await overwrite();
      expect(el("state").textContent).toContain(t.uploadUnknown);
      for (const gone of ["preview", "confirm", "acknowledge", "create"]) expect(none(gone)).toBe(true);
      expect(el("retry").textContent).toBe(t.compareAgain);
      expect(document.activeElement?.textContent).toBe(t.uploadUnknown);

      click("retry");
      await screen.findByTestId("gist-sync-preview");
      expect(owner.onPreview).toHaveBeenCalledTimes(2);
      expect(onSync).toHaveBeenCalledTimes(1);
      // The overwrite is neither chosen nor agreed to any more.
      expect(el("mode-merge").querySelector("input")!.checked).toBe(true);
      fireEvent.click(el("mode-push").querySelector("input")!);
      expect(el<HTMLInputElement>("acknowledge").checked).toBe(false);
      expect(el("confirm").disabled).toBe(true);
    });

    it("compares the same unlinked gist again, through a new search", async () => {
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async () => found("newer", GIST_ID));
      const owner = open({ onFind, initialGistId: GIST_ID, onSync: async () => LOST_UPLOAD });
      await overwrite();
      click("retry");
      await screen.findByTestId("gist-sync-preview");
      expect(onFind).toHaveBeenCalledTimes(2);
      expect(vi.mocked(owner.onPreview).mock.calls).toEqual([[GIST_ID], [GIST_ID]]);
      cleanup();
      const typed = open({ onSync: async () => LOST_UPLOAD });
      await check(GIST_ID);
      await overwrite();
      click("retry");
      await screen.findByTestId("gist-sync-preview");
      expect(vi.mocked(typed.onPreview).mock.calls).toEqual([[GIST_ID], [GIST_ID]]);
    });

    it("says nothing about it to the next account, and does not read the gist for it", async () => {
      const onFind = vi.fn<GistSyncDialogProps["onFind"]>(async () => found(GIST_ID));
      const first = new AbortController().signal;
      const owner = open({ onFind, initialGistId: GIST_ID, session: first, onSync: async () => ({ ...LOST_UPLOAD, local: "some" }) });
      await overwrite();
      expect(el("local").textContent).toBe(t.local.some);
      onFind.mockResolvedValue(found("other"));
      owner.rerender({ onFind, initialGistId: undefined, session: new AbortController().signal });
      expect(el("dialog").textContent).not.toContain(t.uploadUnknown);
      expect(none("local")).toBe(true);
      click("retry");
      await waitFor(() => expect(el("state").dataset.view).toBe("one"));
      expect(owner.onPreview).toHaveBeenCalledTimes(1);
    });

    it("sends one upload for a double press", async () => {
      let answer = (_: GistStudioDone) => {};
      const onSync = vi.fn<GistSyncDialogProps["onSync"]>(() => new Promise((done) => (answer = done)));
      open({ linkedId: GIST_ID, onSync });
      await screen.findByTestId("gist-sync-preview");
      const confirm = el("confirm");
      // Both arrive before the page is drawn again.
      act(() => {
        confirm.click();
        confirm.click();
      });
      expect(onSync).toHaveBeenCalledTimes(1);
      await act(async () => answer(DONE));
      expect(el("done")).toBeTruthy();
    });

    it("keeps the yes when nothing was sent, and says so", async () => {
      open({ linkedId: GIST_ID, onSync: async () => ({ ok: false, code: "gist_sync.network_error" }) });
      await screen.findByTestId("gist-sync-preview");
      click("confirm");
      await waitFor(() => expect(el("problem").textContent).toContain(t.notSent));
      expect(el("confirm").disabled).toBe(false);
    });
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
    ["onboarding", GIST_ONBOARDING_STRINGS],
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
    expect(el("state").dataset.view).toBe("signIn");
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
