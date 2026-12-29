// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const listen = vi.fn();
const invoke = vi.fn();
vi.mock("../adapters/tauri", () => ({
  isTauriRuntime: () => true,
  loadTauriInvoke: async () => invoke,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
const { useShareIngress } = await import("./useShareIngress");
function Harness({ onShare }: { onShare: (text: string) => void }) { useShareIngress(onShare); return null; }
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.resetAllMocks();
});
it("handles native payloads and unsubscribes", async () => {
  const stop = vi.fn();
  listen.mockResolvedValue(stop);
  const onShare = vi.fn();
  const view = render(<Harness onShare={onShare} />);
  await act(async () => { await vi.waitFor(() => expect(listen).toHaveBeenCalled()); });
  const handler = listen.mock.calls[0][1];
  act(() => handler({ payload: { text: "note javascript:evil", url: "https://github.com/a/b" } }));
  expect(onShare).toHaveBeenCalledWith("note\nhttps://github.com/a/b");
  expect(invoke).not.toHaveBeenCalled();
  view.unmount();
  expect(stop).toHaveBeenCalledOnce();
});

it("picks up a cold Android share once after subscribing and takes later shares on events", async () => {
  document.documentElement.dataset.platform = "android";
  let pending: { title?: string; text: string } | null = {
    title: "Example",
    text: "https://github.com/a/b",
  };
  let wake!: (event: { payload: null }) => void;
  listen.mockImplementation(async (_event, handler) => {
    wake = handler;
    return vi.fn();
  });
  invoke.mockImplementation(async () => {
    expect(wake).toBeTypeOf("function");
    const share = pending;
    pending = null;
    return share;
  });

  const onShare = vi.fn();
  const view = render(<Harness onShare={onShare} />);
  await vi.waitFor(() => expect(onShare).toHaveBeenCalledWith("Example\nhttps://github.com/a/b"));
  expect(invoke).toHaveBeenCalledWith("take_pending_share_intent");

  pending = { text: "https://github.com/a/c" };
  await act(async () => {
    wake({ payload: null });
    wake({ payload: null });
  });
  expect(onShare.mock.calls).toEqual([["Example\nhttps://github.com/a/b"], ["https://github.com/a/c"]]);
  view.unmount();
  render(<Harness onShare={onShare} />);
  await act(async () => { await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(4)); });
  expect(onShare).toHaveBeenCalledTimes(2);
});

it("gives a share to whoever was there when it came in, not to a later account", async () => {
  document.documentElement.dataset.platform = "android";
  listen.mockResolvedValue(vi.fn());
  let answer!: (share: { text: string }) => void;
  invoke.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  const [before, after] = [vi.fn(), vi.fn()];
  const view = render(<Harness onShare={before} />);
  await act(async () => { await vi.waitFor(() => expect(invoke).toHaveBeenCalled()); });
  view.rerender(<Harness onShare={after} />);
  await act(async () => answer({ text: "https://github.com/a/b" }));
  expect(before).toHaveBeenCalledWith("https://github.com/a/b");
  expect(after).not.toHaveBeenCalled();
});
