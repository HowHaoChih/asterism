import { describe, expect, it } from "vitest";
import { createTriageTools, getRuntimeCopy, resolveAgentLocale, runBoundedAgent } from "../src/agent/index.ts";
import { buildHeuristicTasteMemory } from "../src/agent/reflection.ts";
import { buildHeuristicBrief } from "../src/agent/triage.ts";
import { createDemoState } from "../src/demo/snapshot.ts";
import {
  LOCALE_OPTIONS,
  normalizeLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "../src/i18n.ts";
import type { ChatCompletionResult, LlmClient } from "../src/llm.ts";
import type { EvidenceCitation, Repo } from "../src/types.ts";

const SAMPLE_REPO: Repo = {
  fullName: "acme/local-db",
  description: "Fast embedded SQLite toolkit",
  language: "Rust",
  stars: 420,
  topics: ["sqlite", "cli", "local-first"],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-12-10T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/local-db",
};

const LIB_REPO: Repo = {
  fullName: "user/sqlite-cli",
  description: "SQLite inspector CLI",
  language: "Rust",
  stars: 900,
  topics: ["sqlite", "cli"],
  createdAt: "2025-01-01T00:00:00Z",
  pushedAt: "2026-11-01T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/user/sqlite-cli",
};

describe("5-Locale i18n & Localized Heuristics", () => {
  it("normalizes locale strings across all 5 supported locales and variants", () => {
    expect(SUPPORTED_LOCALES).toEqual(["zh-TW", "zh-CN", "en", "ja", "ko"]);
    expect(LOCALE_OPTIONS.map((o) => o.code)).toEqual(["zh-TW", "zh-CN", "en", "ja", "ko"]);

    expect(normalizeLocale("zh-TW")).toBe("zh-TW");
    expect(normalizeLocale("zh_Hant_TW")).toBe("zh-TW");
    expect(normalizeLocale("zh-HK")).toBe("zh-TW");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("zh")).toBe("zh-CN");
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("ja")).toBe("ja");
    expect(normalizeLocale("ja-JP")).toBe("ja");
    expect(normalizeLocale("ko")).toBe("ko");
    expect(normalizeLocale("ko-KR")).toBe("ko");
    expect(normalizeLocale("fr-FR")).toBe("zh-TW");
    expect(normalizeLocale(undefined, "en")).toBe("en");
  });

  it("localizes buildHeuristicBrief prose and evidence for all 5 locales", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const expectedMarkers: Record<SupportedLocale, { health: string; stars: string; lib: string }> = {
      "zh-TW": { health: "維護狀態健康", stars: "位追蹤人物星標", lib: "與你收藏過的" },
      "zh-CN": { health: "维护状态健康", stars: "位追踪人物星标", lib: "与你收藏过的" },
      en: { health: "maintenance looks healthy", stars: "Starred by 2 tastemakers", lib: "Overlaps with" },
      ja: { health: "メンテナンス状態は良好です", stars: "注目開発者 2 人がスター", lib: "保存済みの" },
      ko: { health: "유지보수 상태가 양호합니다", stars: "주목 개발자 2명이 스타", lib: "보관함의" },
    };

    for (const locale of SUPPORTED_LOCALES) {
      const brief = buildHeuristicBrief({
        repo: SAMPLE_REPO,
        starredBy: [
          { login: "antfu", starredAt: "2026-12-15T00:00:00Z" },
          { login: "wong2", starredAt: "2026-12-16T00:00:00Z" },
        ],
        userLibraryRepos: [LIB_REPO],
        language: locale,
        now,
      });

      expect(brief.verdict).toBe("strong_fit");
      expect(brief.healthSignal).toContain(expectedMarkers[locale].health);
      expect(brief.evidence[0].label).toContain(expectedMarkers[locale].stars);
      expect(brief.libraryComparison).toContain(expectedMarkers[locale].lib);
      expect(brief.highlights.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("localizes archived and stale warnings in buildHeuristicBrief", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const archivedBrief = buildHeuristicBrief({
      repo: { ...SAMPLE_REPO, archived: true },
      starredBy: [],
      userLibraryRepos: [],
      language: "en",
      now,
    });
    expect(archivedBrief.verdict).toBe("caution");
    expect(archivedBrief.healthSignal).toContain("archived");

    const staleBrief = buildHeuristicBrief({
      repo: { ...SAMPLE_REPO, pushedAt: "2025-01-01T00:00:00Z" },
      starredBy: [],
      userLibraryRepos: [],
      language: "ja",
      now,
    });
    expect(staleBrief.verdict).toBe("caution");
    expect(staleBrief.healthSignal).toContain("新しいコミットがありません");
  });

  it("localizes buildHeuristicTasteMemory summaries and labels for all 5 locales", () => {
    const expectedMarkers: Record<SupportedLocale, { summary: string; topic: string }> = {
      "zh-TW": { summary: "收藏與收錄紀錄", topic: "關注主題" },
      "zh-CN": { summary: "收藏与收录记录", topic: "关注主题" },
      en: { summary: "starred and saved repositories", topic: "Focused topic" },
      ja: { summary: "スターおよび保存履歴から", topic: "注目トピック" },
      ko: { summary: "스타 및 보관 기록", topic: "관심 주제" },
    };

    for (const locale of SUPPORTED_LOCALES) {
      const memory = buildHeuristicTasteMemory({
        myRepoNames: [SAMPLE_REPO.fullName, LIB_REPO.fullName],
        repos: {
          [SAMPLE_REPO.fullName]: SAMPLE_REPO,
          [LIB_REPO.fullName]: LIB_REPO,
        },
        decisions: {},
        language: locale,
      });

      expect(memory.summary).toContain(expectedMarkers[locale].summary);
      expect(memory.preferences.some((p) => p.label.includes(expectedMarkers[locale].topic))).toBe(true);
    }
  });

  it("initializes demo state with uiLanguage, summariesByLang, and zh-TW + en briefsByLang", () => {
    const state = createDemoState();
    expect(state.config.uiLanguage).toBe("zh-TW");
    expect(state.config.language).toBe("zh-TW");
    expect(Object.keys(state.summariesByLang?.["zh-TW"] ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(state.briefsByLang?.["zh-TW"] ?? {})).toContain("pithings/unkernel");
    expect(Object.keys(state.briefsByLang?.en ?? {})).toContain("pithings/unkernel");
    expect(state.briefsByLang?.en?.["pithings/unkernel"]?.oneLiner).toContain("WebAssembly");
  });

  it("defaults unknown agent locales to English instead of Chinese", () => {
    expect(resolveAgentLocale(undefined)).toBe("en");
    expect(resolveAgentLocale("fr-FR")).toBe("en");
    expect(resolveAgentLocale("zh-TW")).toBe("zh-TW");
    expect(resolveAgentLocale("ja-JP")).toBe("ja");
  });

  it("localizes triage tool summaries and evidence for all 5 locales", async () => {
    const expectedMarkers: Record<SupportedLocale, { offline: string; manifest: string; library: string }> = {
      "zh-TW": { offline: "離線模式未讀取遠端 README", manifest: "離線模式僅使用已知語言與主題", library: "收藏庫找到" },
      "zh-CN": { offline: "离线模式未读取远端 README", manifest: "离线模式仅使用已知语言与主题", library: "收藏库找到" },
      en: { offline: "Offline mode: remote README was not fetched", manifest: "Offline mode: using known language and topics only", library: "Found 1 related item" },
      ja: { offline: "オフラインのためリモート README は取得していません", manifest: "オフラインモードでは既知の言語とトピックのみを使用します", library: "関連項目が 1 件" },
      ko: { offline: "오프라인 모드라 원격 README를 읽지 않았습니다", manifest: "오프라인 모드에서는 알려진 언어와 주제만 사용합니다", library: "관련 항목 1개" },
    };

    for (const locale of SUPPORTED_LOCALES) {
      const evidence: EvidenceCitation[] = [];
      const tools = createTriageTools({
        repo: SAMPLE_REPO,
        userLibraryRepos: [LIB_REPO],
        collectedEvidence: evidence,
        locale,
      });
      const byName = new Map(tools.map((tool) => [tool.name, tool]));

      const readmeResult = await byName.get("read_readme")!.execute({});
      expect(readmeResult.summary).toBe(expectedMarkers[locale].offline);

      const manifestResult = await byName.get("inspect_manifest")!.execute({});
      expect(manifestResult.summary).toBe(expectedMarkers[locale].manifest);

      const libraryResult = await byName.get("search_user_library")!.execute({ keywords: ["sqlite"] });
      expect(libraryResult.summary).toContain(expectedMarkers[locale].library);
      expect(evidence.some((ev) => ev.source === "library" && ev.label.length > 0)).toBe(true);
    }
  });

  it("localizes bounded agent trace summaries for skipped, unknown, and failed tool calls", async () => {
    const expectedMarkers: Record<SupportedLocale, { unknown: string; failed: string; skipped: string }> = {
      "zh-TW": { unknown: "未知工具", failed: "工具執行失敗", skipped: "已達工具呼叫預算上限" },
      "zh-CN": { unknown: "未知工具", failed: "工具执行失败", skipped: "已达工具调用预算上限" },
      en: { unknown: "Unknown tool", failed: "Tool execution failed", skipped: "Tool call budget exhausted" },
      ja: { unknown: "不明なツール", failed: "ツールの実行に失敗しました", skipped: "予算上限に達したため" },
      ko: { unknown: "알 수 없는 도구", failed: "도구 실행 실패", skipped: "예산 한도에 도달하여" },
    };

    for (const locale of SUPPORTED_LOCALES) {
      const copy = getRuntimeCopy(locale);
      expect(copy.unknownTool("ghost")).toContain(expectedMarkers[locale].unknown);
      expect(copy.toolFailed("boom")).toContain(expectedMarkers[locale].failed);
      expect(copy.toolBudgetExhausted).toContain(expectedMarkers[locale].skipped);

      let turn = 0;
      const responses: ChatCompletionResult[] = [
        {
          content: "",
          finishReason: "tool_calls",
          toolCalls: [
            { id: "u1", name: "unknown_tool", argumentsJson: "{}" },
            { id: "e1", name: "explode", argumentsJson: "{}" },
            { id: "s1", name: "echo", argumentsJson: "{}" },
          ],
        },
        { content: '{"ok":true}', finishReason: "stop", toolCalls: [] },
      ];
      const fakeLlm = {
        complete: async () => responses[Math.min(turn++, responses.length - 1)],
      } as unknown as LlmClient;

      const run = await runBoundedAgent({
        llm: fakeLlm,
        systemPrompt: "test",
        userPrompt: "test",
        locale,
        budget: { maxSteps: 4, maxToolCalls: 2, timeoutMs: 10_000 },
        tools: [
          {
            name: "explode",
            description: "always fails",
            parameters: { type: "object", properties: {} },
            async execute() {
              throw new Error("boom");
            },
          },
          {
            name: "echo",
            description: "never reached under budget",
            parameters: { type: "object", properties: {} },
            async execute() {
              return { summary: "ok", data: { ok: true } };
            },
          },
        ],
      });

      const summaries = run.trace.map((step) => step.summary);
      expect(summaries.some((s) => s.includes(expectedMarkers[locale].unknown))).toBe(true);
      expect(summaries.some((s) => s.includes(expectedMarkers[locale].failed))).toBe(true);
      expect(summaries.some((s) => s.includes(expectedMarkers[locale].skipped))).toBe(true);
    }
  });
});
