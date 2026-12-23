// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getFocusable,
  isTopmostDialog,
  useDialogFocus,
  type UseDialogFocusOptions,
} from "./useDialogFocus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface PanelProps {
  open: boolean;
  label?: string;
  onClose?: () => void;
  getReturnFocus?: UseDialogFocusOptions["getReturnFocus"];
  children?: ReactNode;
}

function DialogPanel({ open, label = "dialog", onClose, getReturnFocus, children }: PanelProps) {
  const ref = useDialogFocus<HTMLDivElement>(open, { onClose, getReturnFocus });
  return (
    <div ref={ref} data-testid={label} aria-label={label}>
      {children}
    </div>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

function render(node: ReactNode): void {
  act(() => {
    root.render(node);
  });
}

function keydown(key: string, opts: KeyboardEventInit = {}): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
  document.dispatchEvent(ev);
  return ev;
}

describe("getFocusable", () => {
  it("lists enabled, visible focusable descendants and skips disabled, aria-hidden and inert ones", () => {
    const panel = document.createElement("div");
    panel.innerHTML = `
      <a id="link" href="#x">link</a>
      <button id="btn">btn</button>
      <button id="disabled" disabled>disabled</button>
      <input id="text" />
      <input id="hidden" type="hidden" />
      <select id="select"><option>a</option></select>
      <textarea id="textarea"></textarea>
      <details><summary id="summary">summary</summary></details>
      <div id="neg" tabindex="-1">no</div>
      <button id="aria-hidden" aria-hidden="true">no</button>
      <div inert><button id="inert-btn">no</button></div>
    `;
    document.body.appendChild(panel);

    const ids = getFocusable(panel).map((el) => el.id);
    expect(ids).toEqual(["link", "btn", "text", "select", "textarea", "summary"]);
  });
  it("skips focusable elements inside aria-hidden or inert ancestors", () => {
    const panel = document.createElement("div");
    panel.innerHTML = `
      <button id="visible">ok</button>
      <div aria-hidden="true">
        <button id="aria-hidden-child">no</button>
        <a id="aria-hidden-link" href="#x">no</a>
      </div>
      <div inert>
        <button id="inert-child">no</button>
      </div>
    `;
    document.body.appendChild(panel);

    expect(getFocusable(panel).map((el) => el.id)).toEqual(["visible"]);
  });
});

describe("useDialogFocus", () => {
  it("moves focus into the panel, sets tabindex=-1 and makes app chrome inert while open", () => {
    const chrome = document.createElement("div");
    chrome.setAttribute("data-app-chrome", "");
    document.body.appendChild(chrome);

    render(<DialogPanel open label="panel" />);
    const panel = document.querySelector<HTMLElement>('[aria-label="panel"]')!;

    expect(panel.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(panel);
    expect(chrome.inert).toBe(true);
    expect(isTopmostDialog(panel)).toBe(true);

    render(<DialogPanel open={false} label="panel" />);
    expect(chrome.inert).toBe(false);
    expect(isTopmostDialog(panel)).toBe(false);
  });

  it("keeps an existing tabindex on the panel instead of overwriting it", () => {
    function CustomTabindexPanel({ open }: { open: boolean }) {
      const ref = useDialogFocus<HTMLDivElement>(open);
      return <div ref={ref} aria-label="custom" tabIndex={-1} />;
    }
    render(<CustomTabindexPanel open />);
    expect(document.querySelector('[aria-label="custom"]')?.getAttribute("tabindex")).toBe("-1");
  });

  it("traps Tab and Shift+Tab inside the panel and cycles first/last", () => {
    render(
      <DialogPanel open label="panel">
        <button id="first">first</button>
        <button id="last">last</button>
      </DialogPanel>,
    );
    const panel = document.querySelector<HTMLElement>('[aria-label="panel"]')!;
    const first = document.getElementById("first") as HTMLButtonElement;
    const last = document.getElementById("last") as HTMLButtonElement;

    panel.focus();
    let ev = keydown("Tab");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    panel.focus();
    ev = keydown("Tab", { shiftKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    last.focus();
    ev = keydown("Tab");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    ev = keydown("Tab", { shiftKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("keeps focus on the panel when there is nothing focusable inside", () => {
    render(
      <DialogPanel open label="empty">
        <p>no controls</p>
      </DialogPanel>,
    );
    const panel = document.querySelector<HTMLElement>('[aria-label="empty"]')!;
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();

    const ev = keydown("Tab");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(panel);
  });

  it("calls onClose on Escape unless the event was already prevented", () => {
    const onClose = vi.fn();
    render(<DialogPanel open label="panel" onClose={onClose} />);
    const panel = document.querySelector<HTMLElement>('[aria-label="panel"]')!;

    const ev = keydown("Escape");
    expect(ev.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    const prevented = vi.fn((e: KeyboardEvent) => e.preventDefault());
    document.addEventListener("keydown", prevented, { capture: true, once: true });
    keydown("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(panel.getAttribute("tabindex")).toBe("-1");

    keydown("Enter");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("restores focus to the previously focused element on close", () => {
    const trigger = document.createElement("button");
    trigger.textContent = "open";
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    render(<DialogPanel open label="panel" />);
    const panel = document.querySelector<HTMLElement>('[aria-label="panel"]')!;
    expect(document.activeElement).toBe(panel);

    render(<DialogPanel open={false} label="panel" />);
    expect(document.activeElement).toBe(trigger);
  });

  it("falls back to [data-dialog-return-fallback] when the previous element is gone", () => {
    const trigger = document.createElement("button");
    const fallback = document.createElement("button");
    fallback.setAttribute("data-dialog-return-fallback", "");
    document.body.append(trigger, fallback);
    trigger.focus();

    render(<DialogPanel open label="panel" />);
    trigger.remove();
    render(<DialogPanel open={false} label="panel" />);
    expect(document.activeElement).toBe(fallback);
  });

  it("prefers getReturnFocus over the previously focused element and the fallback", () => {
    const trigger = document.createElement("button");
    const preferred = document.createElement("button");
    const fallback = document.createElement("button");
    fallback.setAttribute("data-dialog-return-fallback", "");
    document.body.append(trigger, preferred, fallback);
    trigger.focus();

    const resolver = vi.fn(({ previouslyFocused }: { previouslyFocused: HTMLElement | null }) => {
      expect(previouslyFocused).toBe(trigger);
      return preferred;
    });
    render(<DialogPanel open label="panel" getReturnFocus={resolver} />);
    render(<DialogPanel open={false} label="panel" getReturnFocus={resolver} />);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(preferred);
  });

  it("falls back to the previous element and then the fallback when getReturnFocus returns nothing usable", () => {
    const trigger = document.createElement("button");
    const fallback = document.createElement("button");
    fallback.setAttribute("data-dialog-return-fallback", "");
    document.body.append(trigger, fallback);
    trigger.focus();

    // A detached node cannot take focus: the default restore must still run.
    const detached = document.createElement("button");
    const nullResolver = () => detached;
    render(<DialogPanel open label="panel" getReturnFocus={nullResolver} />);
    render(<DialogPanel open={false} label="panel" getReturnFocus={nullResolver} />);
    expect(document.activeElement).toBe(trigger);

    // Returning body is never acceptable; with the trigger gone we use the fallback.
    trigger.focus();
    render(<DialogPanel open label="panel" getReturnFocus={() => document.body} />);
    trigger.remove();
    render(<DialogPanel open={false} label="panel" getReturnFocus={() => document.body} />);
    expect(document.activeElement).toBe(fallback);
  });

  it("skips getReturnFocus while another dialog is still open below", () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const resolver = vi.fn(() => trigger);
    function Stacked({ upper }: { upper: boolean }) {
      return (
        <>
          <DialogPanel open label="lower">
            <button id="lower-btn">lower</button>
          </DialogPanel>
          <DialogPanel open={upper} label="upper" getReturnFocus={resolver} />
        </>
      );
    }
    render(<Stacked upper />);
    const lower = document.querySelector<HTMLElement>('[aria-label="lower"]')!;
    render(<Stacked upper={false} />);
    expect(resolver).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(lower);
  });

  it("does not restore focus to an element that became inert", () => {
    const trigger = document.createElement("button");
    const fallback = document.createElement("button");
    fallback.setAttribute("data-dialog-return-fallback", "");
    document.body.append(trigger, fallback);
    trigger.focus();

    render(<DialogPanel open label="panel" />);
    trigger.setAttribute("inert", "");
    render(<DialogPanel open={false} label="panel" />);
    // happy-dom does not mirror the inert attribute into the property; the
    // hook checks closest("[inert]"), so focus should still go to the fallback.
    expect(document.activeElement).toBe(fallback);
  });

  it("pulls focus back when focus moves outside the panel, unless allowed", () => {
    render(<DialogPanel open label="panel" />);
    const panel = document.querySelector<HTMLElement>('[aria-label="panel"]')!;
    const outside = document.createElement("button");
    const allowed = document.createElement("button");
    allowed.setAttribute("data-dialog-allow", "");
    document.body.append(outside, allowed);

    act(() => outside.focus());
    expect(document.activeElement).toBe(panel);

    // Elements marked data-dialog-allow may receive focus (e.g. a portal/toast).
    act(() => allowed.focus());
    expect(document.activeElement).toBe(allowed);
  });

  it("stacks dialogs: only the topmost reacts to keys and lower dialogs stay inert", () => {
    const onCloseLower = vi.fn();
    const onCloseUpper = vi.fn();
    function TwoDialogs({ lower, upper }: { lower: boolean; upper: boolean }) {
      return (
        <>
          <DialogPanel open={lower} label="lower" onClose={onCloseLower}>
            <button id="lower-btn">lower</button>
          </DialogPanel>
          <DialogPanel open={upper} label="upper" onClose={onCloseUpper}>
            <button id="upper-btn">upper</button>
          </DialogPanel>
        </>
      );
    }
    render(<TwoDialogs lower upper={false} />);
    const lower = document.querySelector<HTMLElement>('[aria-label="lower"]')!;
    expect(isTopmostDialog(lower)).toBe(true);

    render(<TwoDialogs lower upper />);
    const upper = document.querySelector<HTMLElement>('[aria-label="upper"]')!;
    expect(isTopmostDialog(upper)).toBe(true);
    expect(isTopmostDialog(lower)).toBe(false);
    expect(lower.inert).toBe(true);

    keydown("Escape");
    expect(onCloseUpper).toHaveBeenCalledTimes(1);
    expect(onCloseLower).not.toHaveBeenCalled();

    // Tab is only trapped by the topmost dialog.
    const ev = keydown("Tab");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("upper-btn");

    render(<TwoDialogs lower upper={false} />);
    // The lower dialog regains the top spot and is no longer inert.
    expect(lower.inert).toBe(false);
    expect(isTopmostDialog(lower)).toBe(true);
  });

  it("ignores no-op dialogs that render without a panel", () => {
    function NoPanel({ open }: { open: boolean }) {
      const ref = useDialogFocus<HTMLDivElement>(open);
      return open ? null : <div ref={ref} />;
    }
    // Must not throw when open is true but the ref is not attached yet.
    expect(() => render(<NoPanel open />)).not.toThrow();
    expect(() => render(<NoPanel open={false} />)).not.toThrow();
  });
});
