import {
  isSkipReasonCode,
  type Decision,
  type SkipReasonCode,
  type SupportedLocale,
} from "@asterism/core";
import { t, type MessageKey } from "../i18n";

/**
 * Message keys used to render a persisted skip reason code.
 *
 * The stored data only holds the code; the label is resolved per locale at
 * display time, so a decision made in one language stays readable in another.
 */
export const SKIP_REASON_MESSAGE_KEYS: Record<SkipReasonCode, MessageKey> = {
  duplicate: "skipReason.duplicate",
  stack: "skipReason.stack",
  heavy: "skipReason.heavy",
  notNeeded: "skipReason.notNeeded",
};

/**
 * Display strings that older builds persisted verbatim (the label of the
 * active locale at decision time). They are mapped back to a code during
 * migration; anything that does not match stays a free-text reason.
 */
export const LEGACY_SKIP_REASON_TEXT: Record<SkipReasonCode, string[]> = {
  duplicate: ["已有同類工具", "已有同类工具", "Already have similar", "類似ツールあり", "비슷한 도구 보유"],
  stack: ["技術棧不合", "技术栈不合", "Wrong stack", "技術スタック不一致", "기술 스택 불일치"],
  heavy: ["專案過重", "项目过重", "Too heavy", "構成が重すぎる", "구성이 너무 무거움"],
  notNeeded: ["暫不需要", "暂不需要", "Not needed now", "今は不要", "지금은 불필요"],
};

const LEGACY_LOOKUP: Map<string, SkipReasonCode> = (() => {
  const map = new Map<string, SkipReasonCode>();
  for (const [code, texts] of Object.entries(LEGACY_SKIP_REASON_TEXT) as Array<
    [SkipReasonCode, string[]]
  >) {
    for (const text of texts) {
      map.set(text.trim().toLowerCase(), code);
    }
  }
  return map;
})();

/** Resolves a legacy localized display string back to its reason code. */
export function legacySkipReasonCode(text: string | undefined): SkipReasonCode | undefined {
  if (!text) return undefined;
  return LEGACY_LOOKUP.get(text.trim().toLowerCase());
}

/** Localized label for a skip reason code. */
export function skipReasonLabel(locale: SupportedLocale, code: SkipReasonCode): string {
  return t(locale, SKIP_REASON_MESSAGE_KEYS[code]);
}

/**
 * Human readable reason for a decision.
 *
 * Code-based reasons are translated for the active locale; free-text reasons
 * are shown verbatim.
 */
export function formatDecisionReason(
  locale: SupportedLocale,
  decision: Pick<Decision, "reasonCode" | "reason"> | undefined | null,
): string {
  if (!decision) return "";
  if (decision.reasonCode && isSkipReasonCode(decision.reasonCode)) {
    return skipReasonLabel(locale, decision.reasonCode);
  }
  return decision.reason?.trim() ?? "";
}
