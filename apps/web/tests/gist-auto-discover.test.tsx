// @vitest-environment happy-dom
/** Finding the sync gists of an account, and what the reader sees for each result. */
import { StrictMode, useState, type Dispatch, type SetStateAction } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIST_SYNC_FILENAME, type AsterismState, type HttpResponse } from "@asterism/core";
import { registerGistSignIn, registerGistStudioOpener } from "../src/components/gistOnboarding";
import { GIST_ONBOARDING_STRINGS } from "../src/components/gistOnboardingStrings";
import { searchSyncGists } from "../src/components/gistSearch";
import { createTranslator } from "../src/i18n";
import { discoverSyncGists, getGistAuthorizationRevision, registerGistStudio } from "../src/store/gistStudioAccess";
import { GistNextStep } from "../src/views/settings/GistNextStep";

const s = GIST_ONBOARDING_STRINGS.en;
const row = (id: string, day = 1, file = GIST_SYNC_FILENAME) => ({
  id, owner: { id: 1 }, public: false, description: `Gist ${id}`, created_at: "2026-01-01T00:00:00Z",
  updated_at: `2026-02-0${day}T00:00:00Z`, files: { [file]: { filename: file } },
});
type Answer = (url: string, headers: Record<string, string>) => HttpResponse | Promise<HttpResponse>;
const NEXT = { Link: '<https://external.invalid/continue>; rel="next"' };
const reply = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse =>
  ({ status, headers, text: JSON.stringify(body) });

const undo: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const step of undo.splice(0)) step();
});

function signedIn(answer: Answer, token = "gho_first", generation = () => 0) {
  const request = vi.fn(async (req: { url: string; headers?: Record<string, string> }) =>
    req.url.endsWith("/user") ? reply(200, { id: 1 }) : answer(req.url, req.headers ?? {}));
  let state = { config: {} } as AsterismState;
  const setState = vi.fn((update: SetStateAction<AsterismState>) => {
    state = typeof update === "function" ? update(state) : update;
  });
  undo.push(registerGistStudio({
    http: { request }, token, hasAuth: true, getState: () => state,
    setState, getGeneration: generation, runExclusive: async (_direction, task) => task(0),
  }));
  return { request, setState };
}

describe("searchSyncGists", () => {
  it("lists every page, newest first, and links nothing", async () => {
    const others = Array.from({ length: 100 }, (_, i) => row(`n${i}`, 1, "notes.md"));
    const { request, setState } = signedIn((url) => url.includes("page=2") ? reply(200, [row("old"), row("new", 3)]) : reply(200, others, NEXT));
    const result = await searchSyncGists();
    expect(result.ok && result.gists.map((gist) => gist.id)).toEqual(["new", "old"]);
    expect(request.mock.calls.map(([req]) => req.url)).toEqual([
      "https://api.github.com/user",
      "https://api.github.com/gists?per_page=100",
      "https://api.github.com/gists?per_page=100&page=2",
    ]);
    expect(setState).not.toHaveBeenCalled();
  });

  it.each([
    [401, {}, "gist_sync.unauthorized"],
    [403, {}, "gist_sync.missing_scope"],
    [403, { "x-ratelimit-remaining": "0" }, "gist_sync.rate_limit"],
    [429, {}, "gist_sync.rate_limit"],
    [502, {}, "gist_sync.network_error"],
  ])("reports HTTP %i %j as a failure, never as an empty account", async (status, headers, code) => {
    signedIn(() => reply(status, {}, headers as Record<string, string>));
    expect(await searchSyncGists()).toEqual({ ok: false, code });
  });

  it("does not take a half-read list for an answer", async () => {
    const full = Array.from({ length: 100 }, (_, i) => row(`n${i}`, 1, "notes.md"));
    signedIn((url) => {
      if (url.includes("page=2")) throw new Error("offline");
      return reply(200, full, NEXT);
    });
    expect(await searchSyncGists()).toEqual({ ok: false, code: "gist_sync.network_error" });
  });

  it("tells a sign-in without the gist scope from an account without gists", async () => {
    signedIn(() => reply(200, [], { "X-OAuth-Scopes": "read:user" }));
    expect(await searchSyncGists()).toEqual({ ok: false, code: "gist_sync.missing_scope" });
    signedIn(() => reply(200, [], { "X-OAuth-Scopes": "gist, read:user" }));
    expect(await searchSyncGists()).toMatchObject({ ok: true, gists: [] });
  });

  it("leaves the token to the bridge when the app has none", async () => {
    const { request } = signedIn(() => reply(200, [row("one")]), "");
    expect(await searchSyncGists()).toMatchObject({ ok: true });
    expect(Object.keys(request.mock.calls[0][0].headers ?? {}).map((name) => name.toLowerCase()))
      .not.toContain("authorization");
  });

  it.each(["answer", "failure"])("drops a late %s after the account changed", async (kind) => {
    let release = (_: HttpResponse) => {};
    signedIn(() => new Promise((resolve) => (release = resolve)));
    const late = searchSyncGists();
    await vi.waitFor(() => expect(release.length).toBe(1));
    signedIn(() => reply(200, []), "gho_second");
    release(kind === "answer" ? reply(200, [row("theirs")]) : reply(401, {}));
    expect(await late).toEqual({ ok: false, code: "gist_sync.superseded" });
  });

  it("drops an answer when the local data was replaced", async () => {
    let generation = 0;
    signedIn(() => {
      generation += 1;
      return reply(200, [row("one")]);
    }, "gho_first", () => generation);
    expect(await searchSyncGists()).toEqual({ ok: false, code: "gist_sync.superseded" });
  });
});

it.each([false, true])("a refused sign-in withdraws what it had allowed (strict mode: %s)", async (strict) => {
  let state!: AsterismState;
  let setState!: Dispatch<SetStateAction<AsterismState>>;
  function Store() {
    [state, setState] = useState({ config: { mode: "live", me: "reader" } } as AsterismState);
    return null;
  }
  render(<Store />, strict ? { wrapper: StrictMode } : {});
  undo.push(registerGistStudio({
    http: { request: async () => reply(401, {}) }, token: "gho_first", hasAuth: true,
    getState: () => state, setState, getGeneration: () => 0, runExclusive: async (_direction, task) => task(0),
  }));
  const allowed = getGistAuthorizationRevision();
  await act(async () => { expect(await searchSyncGists()).toEqual({ ok: false, code: "gist_sync.unauthorized" }); });
  expect(getGistAuthorizationRevision()).toBe(allowed + 1);
});

describe("the step after signing in", () => {
  const show = (linkedGistId?: string) =>
    render(<GistNextStep tr={createTranslator("en")} locale="en" linkedGistId={linkedGistId} />);
  const action = () => screen.findByTestId<HTMLButtonElement>("gist-next-step-action");

  it("leads to the preview of the only gist", async () => {
    signedIn(() => reply(200, [row("one")]));
    const open = vi.fn();
    undo.push(registerGistStudioOpener(open));
    show();
    fireEvent.click(await action());
    expect(open).toHaveBeenCalledExactlyOnceWith("one");
  });

  it("searches once when it appears, also in strict mode, and again once the link is gone", async () => {
    const { request } = signedIn(() => reply(200, [row("one")]));
    const lists = () => request.mock.calls.filter(([{ url }]) => url.includes("/gists")).length;
    const step = (linkedGistId?: string) => (
      <StrictMode><GistNextStep tr={createTranslator("en")} locale="en" linkedGistId={linkedGistId} /></StrictMode>
    );
    const { rerender } = render(step());
    expect((await action()).textContent).toBe(s.preview);
    expect(lists()).toBe(1);
    rerender(step("one"));
    expect((await action()).textContent).toBe(s.compare);
    expect(lists()).toBe(1);
    rerender(step());
    await waitFor(() => expect(lists()).toBe(2));
    expect((await action()).textContent).toBe(s.preview);
  });

  describe("when an import with a link is undone during the first search", () => {
    type Outcome = HttpResponse | Error;
    /** Holds every list request, so that a test answers them in any order. */
    const twoSearches = async () => {
      let generation = 0;
      const held: Array<(outcome: Outcome) => Promise<void>> = [];
      const { request, setState } = signedIn(() => new Promise<HttpResponse>((resolve, reject) => {
        held.push((outcome) => act(async () => {
          if (outcome instanceof Error) reject(outcome);
          else resolve(outcome);
        }));
      }), "gho_first", () => generation);
      const open = vi.fn();
      undo.push(registerGistStudioOpener(open));
      const step = (linkedGistId?: string) => (
        <StrictMode><GistNextStep tr={createTranslator("en")} locale="en" linkedGistId={linkedGistId} /></StrictMode>
      );
      const { rerender } = render(step());
      await waitFor(() => expect(held).toHaveLength(1));
      generation += 1;
      rerender(step("imported"));
      expect((await action()).textContent).toBe(s.compare);
      generation += 1;
      rerender(step());
      await waitFor(() => expect(held).toHaveLength(2));
      const expectReads = (count: number, revocations = 0) => {
        expect(request.mock.calls.filter(([req]) => req.url.includes("/gists")).map(([req]) => [(req as { method?: string }).method, req.url]))
          .toEqual(Array(count).fill(["GET", "https://api.github.com/gists?per_page=100"]));
        expect(setState).toHaveBeenCalledTimes(revocations);
      };
      return { held, first: held[0], second: held[1], open, expectReads };
    };
    const text = () => screen.getByTestId("gist-next-step").textContent;
    const late: Array<[string, Outcome]> = [
      ["success", reply(200, [row("old")])],
      ["failure", reply(502, {})],
      ["refusal", reply(401, {})],
      ["cancellation", new DOMException("Aborted", "AbortError")],
    ];

    it.each(late)("a late %s of the first leaves the candidate of the second", async (_name, outcome) => {
      const { first, second, open, expectReads } = await twoSearches();
      await second(reply(200, [row("new")]));
      expect((await action()).textContent).toBe(s.preview);
      await first(outcome);
      expect((await action()).textContent).toBe(s.preview);
      fireEvent.click(await action());
      expect(open).toHaveBeenCalledExactlyOnceWith("new");
      expectReads(2);
    });

    it.each(late)("an earlier %s of the first does not end the search that still runs", async (_name, outcome) => {
      const { first, second, open, expectReads } = await twoSearches();
      await first(outcome);
      expect(text()).toBe(s.searching);
      await second(reply(200, [row("new")]));
      fireEvent.click(await action());
      expect(open).toHaveBeenCalledExactlyOnceWith("new");
      expectReads(2);
    });

    it.each([
      [502, s.problems.offline, s.retry, 0],
      [401, s.problems.signIn, s.signInAgain, 1],
    ])("a late answer of the first does not hide that the second got HTTP %i", async (status, hint, label, revocations) => {
      const signIn = vi.fn();
      undo.push(registerGistSignIn(signIn));
      const { held, first, second, open, expectReads } = await twoSearches();
      await second(reply(status, {}));
      await first(reply(200, [row("old")]));
      expect(text()).toContain(hint);
      expect((await action()).textContent).toBe(label);
      expectReads(2, revocations);
      if (status === 401) return;
      // The same account may search again, and that answer counts.
      fireEvent.click(await action());
      await waitFor(() => expect(held).toHaveLength(3));
      expect(text()).toBe(s.searching);
      await held[2](reply(200, [row("new")]));
      fireEvent.click(await action());
      expect(open).toHaveBeenCalledExactlyOnceWith("new");
      expectReads(3);
    });
  });

  it("removes earlier candidates when a new search fails, and recovers in place", async () => {
    let answer = reply(502, {});
    signedIn(() => answer);
    show();
    const button = await action();
    expect(button.textContent).toBe(s.retry);
    expect(screen.getByTestId("gist-next-step").textContent).toContain(s.searchFailed);
    expect(screen.queryByText(s.noneTitle)).toBeNull();
    answer = reply(200, [row("a"), row("b", 2)]);
    fireEvent.click(button);
    await waitFor(async () => expect((await action()).textContent).toBe("Choose a sync Gist"));
  });

  it("takes the candidates of the account before off the screen, and opens only its own", async () => {
    signedIn(() => reply(200, [row("theirs")]));
    const open = vi.fn();
    undo.push(registerGistStudioOpener(open));
    show();
    expect((await action()).textContent).toBe(s.preview);
    act(() => void signedIn(() => reply(200, [row("mine")]), "gho_second"));
    expect((await action()).textContent).toBe(s.retry);
    fireEvent.click(await action());
    await waitFor(async () => expect((await action()).textContent).toBe(s.preview));
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(await action());
    expect(open).toHaveBeenCalledExactlyOnceWith("mine");
  });

  it("takes the candidates off the screen when another search of the account is refused", async () => {
    let answer = reply(200, [row("one"), row("two")]);
    signedIn(() => answer);
    show();
    expect((await action()).textContent).toBe("Choose a sync Gist");
    answer = reply(401, {});
    await act(async () => { await discoverSyncGists().catch(() => {}); });
    expect((await action()).textContent).toBe(s.retry);
  });

  it("offers to sign in again after a 401", async () => {
    signedIn(() => reply(401, {}));
    const signIn = vi.fn();
    undo.push(registerGistSignIn(signIn));
    show();
    fireEvent.click(await action());
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it("does not search for a device that is linked", async () => {
    const { request } = signedIn(() => reply(200, []));
    show("abc");
    expect((await action()).textContent).toBe(s.compare);
    expect(request).not.toHaveBeenCalled();
  });
});
