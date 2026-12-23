// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SafetyConfirmDialog } from "./SafetyConfirmDialog";
import {
  getPendingSafetyConfirm,
  requestSafetyConfirm,
  resolveSafetyConfirm,
} from "../store/safetyDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  document.body.innerHTML = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<SafetyConfirmDialog locale="zh-TW" />));
});

afterEach(() => {
  act(() => root.unmount());
  if (getPendingSafetyConfirm()) resolveSafetyConfirm(false);
  document.body.innerHTML = "";
});

function clickByTestId(testId: string): void {
  const el = document.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`missing ${testId}`);
  act(() => el.click());
}

describe("SafetyConfirmDialog", () => {
  it("renders the requested copy/details and resolves true only on confirm", async () => {
    let answer: Promise<boolean>;
    act(() => {
      answer = requestSafetyConfirm({
        title: "還原範例快照？",
        body: "將移除真實資料",
        details: ["星標事件：1 筆", "專案：1 個"],
        confirmLabel: "確認",
        cancelLabel: "取消",
        tone: "danger",
      });
    });
    const dialog = document.querySelector('[data-testid="safety-confirm-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("還原範例快照？");
    expect(dialog?.textContent).toContain("星標事件：1 筆");

    clickByTestId("safety-confirm-ok");
    await expect(answer!).resolves.toBe(true);
  });

  it("resolves false on cancel and Escape", async () => {
    let answer: Promise<boolean>;
    act(() => {
      answer = requestSafetyConfirm({
        title: "t",
        body: "b",
        confirmLabel: "ok",
        cancelLabel: "cancel",
      });
    });
    clickByTestId("safety-confirm-cancel");
    await expect(answer!).resolves.toBe(false);

    let second: Promise<boolean>;
    act(() => {
      second = requestSafetyConfirm({
        title: "t2",
        body: "b",
        confirmLabel: "ok",
        cancelLabel: "cancel",
      });
    });
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await expect(second!).resolves.toBe(false);
  });
});
