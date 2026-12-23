// @vitest-environment happy-dom
/** A failed deep analysis names its cause in the toast and the drawer, and the cause survives a backup. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { AsterismState, HttpRequest, HttpResponse, TriageBrief } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";

const env = vi.hoisted(() => ({
  state: null as unknown,
  llm: (_req: HttpRequest): Promise<HttpResponse> => Promise.reject(new Error("unset")),
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async () => {},
      getHttpCache: async () => null,
      setHttpCache: async () => {},
    },
    secrets: { getSecret: async (key: string) => (/llm/i.test(key) ? "test-key" : ""), setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: (req: HttpRequest) => env.llm(req) },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { TriageDrawer } = await import("../src/components/TriageDrawer");
const { migrateAndNormalizeState, validateAndNormalizeImportedState } = await import("../src/store/stateMigrations");
const { ensureLocaleLoaded } = await import("../src/i18n");

afterEach(cleanup);

const REASONS = [
  "output_truncated",
  "budget_exhausted",
  "model_unavailable",
  "llm_output_unparsable",
  "network_error",
  "agent_error",
] as const;

const repo = Object.values(createDemoState().repos)[0];
const failedBrief = (patch: Partial<TriageBrief> = {}): TriageBrief => ({
  repo: repo.fullName,
  oneLiner: "x",
  verdict: "worth_checking",
  highlights: [],
  libraryComparison: null,
  healthSignal: "",
  evidence: [],
  mode: "heuristic",
  generatedAt: "2026-12-01T00:00:00Z",
  ...patch,
});

function stateWith(brief?: TriageBrief): AsterismState {
  const state = createDemoState();
  state.config = {
    ...state.config,
    uiLanguage: "zh-TW",
    language: "zh-TW",
    agentBudget: { ...state.config.agentBudget, timeoutMs: 25_000 },
  };
  state.briefsByLang = brief ? { "zh-TW": { [repo.fullName]: brief } } : {};
  return state;
}

describe("useAsterism.runTriage", () => {
  it("raises the saved 25 s budget and tells the user that the model is gone", async () => {
    env.state = stateWith();
    const requests: HttpRequest[] = [];
    env.llm = async (req) => {
      requests.push(req);
      return { status: 404, headers: {}, text: '{"error":{"message":"The model M2 is no longer available."}}' };
    };
    const hook = renderHook(() => useAsterism());
    await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
    await waitFor(() => expect(hook.result.current.llmClient.enabled).toBe(true));
    let brief: TriageBrief | null = null;
    await act(async () => {
      brief = await hook.result.current.runTriage(repo.fullName, true);
    });
    expect(brief).toMatchObject({ mode: "heuristic", fallbackReason: "model_unavailable" });
    expect(requests).toHaveLength(1);
    // 90 s less the 18 s kept for the synthesis.
    expect(requests[0].timeoutMs).toBeGreaterThan(60_000);
    const toast = JSON.stringify(hook.result.current.toast);
    expect(toast).toContain("目前的模型無法使用");
    expect(toast).toContain("HTTP 404: The model M2 is no longer available.");
  });
});

describe("TriageDrawer", () => {
  const show = (brief: TriageBrief, locale: "en" | "ja" = "en") =>
    render(
      <TriageDrawer
        repo={repo}
        brief={brief}
        starredBy={[]}
        loading={false}
        llmEnabled
        locale={locale}
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={() => {}}
        onUndo={() => {}}
      />,
    );

  it("replaces the generic note with the cause and the provider's message", () => {
    show(failedBrief({ fallbackReason: "model_unavailable", fallbackDetail: "HTTP 404: gone" }));
    const note = screen.getByTestId("brief-fallback").textContent;
    expect(note).toContain("This model cannot be used.");
    expect(note).toContain("(HTTP 404: gone)");
  });

  it("follows the interface language", async () => {
    await ensureLocaleLoaded("ja");
    show(failedBrief({ fallbackReason: "output_truncated" }), "ja");
    expect(screen.getByTestId("brief-fallback").textContent).toContain("上限に達して途切れた");
  });

  it("keeps the generic note when no model was asked", () => {
    show(failedBrief());
    expect(screen.getByTestId("brief-fallback").textContent).toBe(
      "Generated from local rules; no agent tool loop was used.",
    );
  });
});

describe("persistence", () => {
  it.each(REASONS)("keeps %s across a reload and a backup import", (fallbackReason) => {
    const state = stateWith(failedBrief({ fallbackReason }));
    const reloaded = migrateAndNormalizeState(state);
    expect(reloaded.briefsByLang!["zh-TW"][repo.fullName].fallbackReason).toBe(fallbackReason);
    const imported = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(state)));
    expect(JSON.stringify(imported)).toContain(`"fallbackReason":"${fallbackReason}"`);
  });

  it("drops an unknown reason in a backup and keeps the brief", () => {
    const state = stateWith(failedBrief({ fallbackReason: "bogus" as never }));
    const imported = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(state)));
    expect(imported.ok).toBe(true);
    expect(JSON.stringify(imported)).toContain('"oneLiner"');
    expect(JSON.stringify(imported)).not.toContain('"fallbackReason"');
  });
});
