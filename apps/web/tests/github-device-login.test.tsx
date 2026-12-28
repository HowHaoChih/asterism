// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitHubDeviceLoginActions } from "../src/adapters/githubDeviceLogin";
import { registerGistStudioOpener, signInForGist } from "../src/components/gistOnboarding";
import { createTranslator } from "../src/i18n";
import { GitHubDeviceLogin } from "../src/views/settings/GitHubDeviceLogin";

const tr = createTranslator("en");
const start = () => screen.getByRole("button", { name: "Sign in with GitHub" });

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function actions(overrides: Partial<GitHubDeviceLoginActions> = {}): GitHubDeviceLoginActions {
  return {
    native: true,
    nativeFetch: vi.fn<typeof fetch>(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    ...overrides,
  };
}

describe("GitHub device login settings", () => {
  it("waits for sign-in before sending the public configuration to a personal proxy", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: "access_denied" }));
    vi.stubGlobal("fetch", transport);
    render(<GitHubDeviceLogin tr={tr} locale="en" actions={actions({ native: false })} connectedLogin={null} credential="" />);
    expect((start() as HTMLButtonElement).disabled).toBe(true);
    expect(transport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Advanced OAuth settings"));
    fireEvent.change(screen.getByLabelText("OAuth Client ID", { exact: true }), { target: { value: "publicOverride" } });
    const proxy = screen.getByLabelText("Personal Worker HTTPS origin");
    fireEvent.change(proxy, { target: { value: "https://example.invalid/path" } });
    expect((start() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(proxy, { target: { value: "https://proxy.example" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(start());
    expect(await screen.findByText("GitHub authorization was denied. You can start again.")).toBeTruthy();
    expect(transport).toHaveBeenCalledExactlyOnceWith("https://proxy.example/github/login/device/code",
      expect.objectContaining({ body: "client_id=publicOverride&scope=read%3Auser", credentials: "omit" }));
  });

  it("cancels the request in flight without surfacing its secret or calling connect", async () => {
    const nativeFetch = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const handlers = actions({ nativeFetch });
    render(<GitHubDeviceLogin tr={tr} locale="en" actions={handlers} connectedLogin={null} credential="" />);
    fireEvent.click(start());
    fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
    expect(await screen.findByText("Sign-in cancelled.")).toBeTruthy();
    expect(nativeFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(handlers.connect).not.toHaveBeenCalled();
  });

  describe("once GitHub has said yes", () => {
    const working = tr("settings.github.oauth.working");
    const account = tr("settings.github.oauth.connected", { login: "mock-octocat" });
    const statuses = () => screen.queryAllByRole("status").map((el) => el.textContent);
    const settle = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const undo: Array<() => void> = [];
    afterEach(() => undo.splice(0).forEach((step) => step()));

    /** The app takes a new credential over whenever `commit` says so. */
    function setup(login: string | null = null, credential = "") {
      vi.useFakeTimers();
      const nativeFetch = vi.fn<typeof fetch>(async (input) => Response.json(String(input).endsWith("/device/code")
        ? {
            device_code: "device", user_code: "ABCD-1234", expires_in: 900, interval: 1,
            verification_uri: "https://github.com/login/device",
          }
        : { access_token: "new-fixture", token_type: "bearer", scope: "read:user,gist" }));
      let finish = (_login: string) => {};
      const connect = vi.fn((_token: string, _signal: AbortSignal) =>
        new Promise<string>((resolve) => (finish = resolve)));
      const handlers = actions({ nativeFetch, connect });
      const open = vi.fn();
      undo.push(registerGistStudioOpener(open));
      const view = (nextLogin: string | null, nextCredential: string) => (
        <GitHubDeviceLogin tr={tr} locale="en" actions={handlers} linkedGistId="abc"
          connectedLogin={nextLogin} credential={nextCredential} />
      );
      const { rerender, unmount } = render(view(login, credential));
      return {
        open, connect, nativeFetch, unmount,
        commit: (nextLogin: string | null, next: string) => rerender(view(nextLogin, next)),
        finish: () => act(async () => finish("mock-octocat")),
        signIn: async () => {
          act(() => signInForGist());
          await settle(10_000);
          expect(connect).toHaveBeenCalledOnce();
        },
      };
    }

    it("shows one message at a time while the app takes the account over", async () => {
      const app = setup();
      await app.signIn();
      expect(statuses()).toEqual([working]);
      app.commit("mock-octocat", "new-fixture");
      expect(statuses()).toEqual([account]);
      await app.finish();
      expect(statuses()).toEqual([account]);
    });

    it("shows one message at a time when an expired sign-in is renewed", async () => {
      const app = setup("mock-octocat", "old-fixture");
      expect(statuses()).toEqual([account]);
      await app.signIn();
      expect(statuses()).toEqual([working]);
      await app.finish();
      expect(statuses()).toEqual([working]);
      app.commit("mock-octocat", "new-fixture");
      expect(statuses()).toEqual([account]);
    });

    it("goes on with the sync once, however long the app takes", async () => {
      const app = setup("mock-octocat", "old-fixture");
      await app.signIn();
      await app.finish();
      await settle(5_000);
      expect(app.open).not.toHaveBeenCalled();
      app.commit("mock-octocat", "new-fixture");
      expect(app.open).toHaveBeenCalledOnce();
      app.commit("mock-octocat", "other-fixture");
      app.commit("mock-octocat", "new-fixture");
      await settle(5_000);
      expect(app.open).toHaveBeenCalledOnce();
    });

    it("shows the next step on the card after a sign-in that started there", async () => {
      const app = setup();
      fireEvent.click(start());
      await settle(10_000);
      await app.finish();
      await settle(5_000);
      expect(screen.queryByTestId("gist-next-step")).toBeNull();
      expect((start() as HTMLButtonElement).disabled).toBe(true);
      app.commit("mock-octocat", "new-fixture");
      expect(screen.getByTestId("gist-next-step")).toBeTruthy();
      expect(app.open).not.toHaveBeenCalled();
    });

    it("does not go on after signing out, as another account, or once the page is gone", async () => {
      const signedOut = setup("mock-octocat", "old-fixture");
      await signedOut.signIn();
      await signedOut.finish();
      fireEvent.click(screen.getByRole("button", { name: tr("settings.github.oauth.disconnect") }));
      await settle(0);
      signedOut.commit("mock-octocat", "new-fixture");
      expect(signedOut.open).not.toHaveBeenCalled();
      cleanup();

      const replaced = setup("mock-octocat", "old-fixture");
      await replaced.signIn();
      await replaced.finish();
      replaced.commit("someone-else", "other-fixture");
      replaced.commit("mock-octocat", "new-fixture");
      expect(replaced.open).not.toHaveBeenCalled();
      cleanup();

      const left = setup("mock-octocat", "old-fixture");
      await left.signIn();
      left.unmount();
      expect(left.connect.mock.calls[0][1].aborted).toBe(true);
      await left.finish();
      expect(left.open).not.toHaveBeenCalled();
    });

    it("ignores the answer of GitHub that comes after cancelling", async () => {
      const app = setup();
      let answer = (_: Response) => {};
      app.nativeFetch.mockImplementation((input) => String(input).endsWith("/device/code")
        ? Promise.resolve(Response.json({
            device_code: "device", user_code: "ABCD-1234", expires_in: 900, interval: 1,
            verification_uri: "https://github.com/login/device",
          }))
        : new Promise((resolve) => (answer = resolve)));
      act(() => signInForGist());
      await settle(10_000);
      expect(app.nativeFetch).toHaveBeenCalledTimes(2);
      fireEvent.click(screen.getByRole("button", { name: tr("settings.github.oauth.cancel") }));
      await act(async () => answer(Response.json({ access_token: "new-fixture", token_type: "bearer" })));
      await settle(5_000);
      expect(app.connect).not.toHaveBeenCalled();
      expect(app.open).not.toHaveBeenCalled();
      expect(statuses()).toEqual([tr("settings.github.oauth.cancelled")]);
    });
  });
});
