// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const listen = vi.fn();
vi.mock("../adapters/tauri", () => ({ isTauriRuntime: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
const { useShareIngress } = await import("./useShareIngress");
function Harness({ onShare }: { onShare: (text: string) => void }) { useShareIngress(onShare); return null; }
afterEach(cleanup);
it("handles native payloads and unsubscribes", async () => {
  const stop = vi.fn();
  listen.mockResolvedValue(stop);
  const onShare = vi.fn();
  const view = render(<Harness onShare={onShare} />);
  await act(async () => { await vi.waitFor(() => expect(listen).toHaveBeenCalled()); });
  const handler = listen.mock.calls[0][1];
  act(() => handler({ payload: { text: "note javascript:evil", url: "https://github.com/a/b" } }));
  expect(onShare).toHaveBeenCalledWith("note\nhttps://github.com/a/b");
  view.unmount();
  expect(stop).toHaveBeenCalledOnce();
});
