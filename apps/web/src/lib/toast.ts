/**
 * Toast helpers kept out of `App.tsx` so the behaviour is unit-testable.
 */

export const ERROR_TOAST_PATTERN =
  /失敗|失败|錯誤|错误|無法|无法|不正確|不正确|failed|failure|error|invalid|unable|cannot|エラー|できません|失敗しました|実行できません|실패|오류|올바르지/i;

export function isErrorToast(text: string): boolean {
  return ERROR_TOAST_PATTERN.test(text);
}

export type ToastLiveRegionRole = "alert" | "status";
export type ToastLiveRegionPoliteness = "assertive" | "polite";

export interface ToastLiveRegionProps {
  role: ToastLiveRegionRole;
  ariaLive: ToastLiveRegionPoliteness;
}

/**
 * Errors must interrupt the screen reader (`alert` / assertive); ordinary messages
 * are announced politely (`status` / polite).
 */
export function toastLiveRegionProps(text: string, explicitError = false): ToastLiveRegionProps {
  return explicitError || isErrorToast(text)
    ? { role: "alert", ariaLive: "assertive" }
    : { role: "status", ariaLive: "polite" };
}

/** Hover and focus are tracked separately: only when both are released does the timer resume. */
export interface ToastPauseState {
  hovered: boolean;
  focused: boolean;
}

export type ToastPauseAction =
  | { type: "hover"; value: boolean }
  | { type: "focus"; value: boolean };

export function reduceToastPause(
  state: ToastPauseState,
  action: ToastPauseAction,
): ToastPauseState {
  if (action.type === "hover") {
    if (state.hovered === action.value) return state;
    return { ...state, hovered: action.value };
  }
  if (state.focused === action.value) return state;
  return { ...state, focused: action.value };
}

/** The toast timer only runs while neither hover nor focus is active. */
export function isToastPaused(state: ToastPauseState): boolean {
  return state.hovered || state.focused;
}
