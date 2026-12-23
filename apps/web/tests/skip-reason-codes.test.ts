import { describe, expect, it } from "vitest";
import {
  SKIP_REASON_CODES,
  type AsterismState,
  type SkipReasonCode,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { t } from "../src/i18n";
import { MESSAGES } from "../src/i18n/messages";
import {
  formatDecisionReason,
  legacySkipReasonCode,
  skipReasonLabel,
} from "../src/lib/skipReasons";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import { applyDecision } from "../src/store/stateTransitions";
import { formatLibraryMarkdownDigest } from "../src/store/libraryExport";

function stateWithDecisions(decisions: Record<string, unknown>): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, mode: "live" },
    decisions: decisions as AsterismState["decisions"],
  };
}

describe("skip-reason — skip reason codes", () => {
  it("exposes the four preset skip reason codes", () => {
    expect([...SKIP_REASON_CODES]).toEqual([
      "duplicate",
      "stack",
      "heavy",
      "notNeeded",
    ]);
  });

  it("migrates a legacy localized skip reason back to its code", () => {
    const migrated = migrateAndNormalizeState(
      stateWithDecisions({
        "acme/tool": {
          repo: "acme/tool",
          decision: "skip",
          decidedAt: "2026-03-01T10:00:00Z",
          reason: "已有同類工具",
        },
      }),
    );
    const decision = migrated.decisions["acme/tool"];
    expect(decision.reasonCode).toBe("duplicate");
    expect(decision.reason).toBeUndefined();
  });

  it("maps every locale's legacy display string to the same code", () => {
    const legacyTexts: Array<[SkipReasonCode, string]> = [
      ["duplicate", "已有同類工具"],
      ["duplicate", "已有同类工具"],
      ["duplicate", "Already have similar"],
      ["duplicate", "類似ツールあり"],
      ["duplicate", "비슷한 도구 보유"],
      ["stack", "技術棧不合"],
      ["stack", "Wrong stack"],
      ["heavy", "專案過重"],
      ["heavy", "Too heavy"],
      ["notNeeded", "暫不需要"],
      ["notNeeded", "Not needed now"],
    ];
    for (const [code, text] of legacyTexts) {
      expect(legacySkipReasonCode(text)).toBe(code);
    }
  });

  it("keeps an unmatched free-text reason as-is", () => {
    const migrated = migrateAndNormalizeState(
      stateWithDecisions({
        "acme/tool": {
          repo: "acme/tool",
          decision: "skip",
          decidedAt: "2026-03-01T10:00:00Z",
          reason: "團隊已經有內部版本",
        },
      }),
    );
    const decision = migrated.decisions["acme/tool"];
    expect(decision.reasonCode).toBeUndefined();
    expect(decision.reason).toBe("團隊已經有內部版本");
  });

  it("does not touch a keep decision's free-text reason", () => {
    const migrated = migrateAndNormalizeState(
      stateWithDecisions({
        "acme/tool": {
          repo: "acme/tool",
          decision: "keep",
          decidedAt: "2026-03-01T10:00:00Z",
          reason: "Too heavy",
        },
      }),
    );
    expect(migrated.decisions["acme/tool"].reason).toBe("Too heavy");
    expect(migrated.decisions["acme/tool"].reasonCode).toBeUndefined();
  });

  it("stores a preset reason as a code, not as a localized string", () => {
    const base = stateWithDecisions({});
    const next = applyDecision(base, "acme/tool", "skip", undefined, "2026-03-01T10:00:00Z", "act-1", "heavy");
    expect(next.decisions["acme/tool"].reasonCode).toBe("heavy");
    expect(next.decisions["acme/tool"].reason).toBeUndefined();
  });

  it("renders a stored code in the locale of the reader", () => {
    const decision = { reasonCode: "duplicate" as const };
    expect(formatDecisionReason("zh-TW", decision)).toBe("已有同類工具");
    expect(formatDecisionReason("en", decision)).toBe("Already have similar");
    expect(formatDecisionReason("ja", decision)).toBe("類似ツールあり");
    expect(formatDecisionReason("ko", decision)).toBe("비슷한 도구 보유");
  });

  it("renders a free-text reason verbatim in every locale", () => {
    const decision = { reason: "團隊已經有內部版本" };
    expect(formatDecisionReason("en", decision)).toBe("團隊已經有內部版本");
    expect(formatDecisionReason("ja", decision)).toBe("團隊已經有內部版本");
  });

  it("translates the reason code in the Markdown export", () => {
    const state = stateWithDecisions({
      "acme/other": {
        repo: "acme/other",
        decision: "skip",
        decidedAt: "2026-03-01T10:00:00Z",
        reasonCode: "notNeeded",
      },
    });
    const en = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      locale: "en",
      includeSkippedDetails: true,
    });
    const zh = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      locale: "zh-TW",
      includeSkippedDetails: true,
    });
    expect(en).toContain("- [acme/other](https://github.com/acme/other) — Not needed now");
    expect(zh).toContain("- [acme/other](https://github.com/acme/other) — 暫不需要");
  });

  it("defines the skip reason keys in all 5 locales", () => {
    const keys = [
      "skipReason.duplicate",
      "skipReason.stack",
      "skipReason.heavy",
      "skipReason.notNeeded",
    ] as const;
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
      for (const key of keys) {
        expect(MESSAGES[locale][key], `${locale} is missing ${key}`).toBeTruthy();
        expect(t(locale, key)).not.toBe(key);
      }
    }
    expect(skipReasonLabel("en", "heavy")).toBe("Too heavy");
  });
});