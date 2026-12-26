// @vitest-environment happy-dom
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useShareIngress } from "./useShareIngress";
function Harness({ onShare }: { onShare: (text: string) => void }) { useShareIngress(onShare); return null; }
afterEach(() => { cleanup(); history.replaceState(null, "", "/"); });
it("opens a shared URL and removes share parameters only", () => {
  history.replaceState(null, "", "/?asterism_share=1&share_title=Example&share_url=https%3A%2F%2Fgithub.com%2Fa%2Fb&keep=1#x");
  const onShare = vi.fn();
  render(<Harness onShare={onShare} />);
  expect(onShare).toHaveBeenCalledWith("Example\nhttps://github.com/a/b");
  expect(location.search).toBe("?keep=1");
  expect(location.hash).toBe("#x");
});
it("does nothing for an empty share", () => {
  history.replaceState(null, "", "/?asterism_share=1&share_text=");
  const onShare = vi.fn();
  render(<Harness onShare={onShare} />);
  expect(onShare).not.toHaveBeenCalled();
  expect(location.search).toBe("");
});
