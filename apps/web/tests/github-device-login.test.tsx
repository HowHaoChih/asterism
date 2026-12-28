// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitHubDeviceLoginActions } from "../src/adapters/githubDeviceLogin";
import { createTranslator } from "../src/i18n";
import { GitHubDeviceLogin } from "../src/views/settings/GitHubDeviceLogin";

const tr = createTranslator("en");
const start = () => screen.getByRole("button", { name: "Sign in with GitHub" });

afterEach(() => {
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
    render(<GitHubDeviceLogin tr={tr} locale="en" actions={actions({ native: false })} connectedLogin={null} />);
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
    render(<GitHubDeviceLogin tr={tr} locale="en" actions={handlers} connectedLogin={null} />);
    fireEvent.click(start());
    fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));
    expect(await screen.findByText("Sign-in cancelled.")).toBeTruthy();
    expect(nativeFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(handlers.connect).not.toHaveBeenCalled();
  });
});
