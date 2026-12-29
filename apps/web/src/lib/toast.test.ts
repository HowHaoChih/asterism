import { describe, expect, it } from "vitest";
import {
  isErrorToast,
  isToastPaused,
  reduceToastPause,
  toastLiveRegionProps,
  type ToastPauseState,
} from "./toast";

const IDLE: ToastPauseState = { hovered: false, focused: false };

describe("toast live region", () => {
  it("uses alert/assertive for error messages", () => {
    expect(toastLiveRegionProps("同步失敗")).toEqual({
      role: "alert",
      ariaLive: "assertive",
    });
    expect(toastLiveRegionProps("Sync failed")).toEqual({
      role: "alert",
      ariaLive: "assertive",
    });
  });

  it("uses status/polite for ordinary messages", () => {
    expect(toastLiveRegionProps("已儲存 3 個 repo")).toEqual({
      role: "status",
      ariaLive: "polite",
    });
  });

  it("announces an explicitly marked error without depending on translated words", () => {
    expect(toastLiveRegionProps("GitHub への書き込みを停止しました。", true)).toEqual({ role: "alert", ariaLive: "assertive" });
  });

  it("never pairs alert with polite", () => {
    for (const text of ["失敗", "已更新", "error", "ok"]) {
      const props = toastLiveRegionProps(text);
      if (props.role === "alert") expect(props.ariaLive).toBe("assertive");
      else expect(props.ariaLive).toBe("polite");
    }
    expect(isErrorToast("ok")).toBe(false);
  });
});

describe("toast pause state", () => {
  it("stays paused while either hover or focus is active", () => {
    let state = reduceToastPause(IDLE, { type: "hover", value: true });
    expect(isToastPaused(state)).toBe(true);
    state = reduceToastPause(state, { type: "focus", value: true });
    expect(isToastPaused(state)).toBe(true);
    // Hover ends but focus remains: the timer must stay paused.
    state = reduceToastPause(state, { type: "hover", value: false });
    expect(isToastPaused(state)).toBe(true);
    // Focus ends last: now the timer may resume.
    state = reduceToastPause(state, { type: "focus", value: false });
    expect(isToastPaused(state)).toBe(false);
  });

  it("returns the same object when nothing changes", () => {
    const state = reduceToastPause(IDLE, { type: "focus", value: true });
    expect(reduceToastPause(state, { type: "focus", value: true })).toBe(state);
    expect(reduceToastPause(state, { type: "hover", value: false })).toBe(state);
  });
});
