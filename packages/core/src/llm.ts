import { trimEmptyLead } from "./agent/editorial.ts";
import { stripReasoning } from "./agent/llmJson.ts";
import type { HttpAuthHint, HttpPort } from "./ports.ts";
import { parseRetryAfterMs } from "./http.ts";
import type { LlmConfig, LlmProtocol, LlmProviderPresetId } from "./types.ts";

/** Output cap when none is configured: room for reasoning tokens plus a complete JSON answer. */
export const DEFAULT_LLM_MAX_TOKENS = 4096;
/** Cap for the single retry after an answer was cut off by the output limit. */
export const RETRY_LLM_MAX_TOKENS = 8192;

export interface ProviderPreset {
  id: LlmProviderPresetId;
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  defaultModel: string;
  recommendedModels: string[];
  defaultEnvVar: string;
  alternateEnvVars?: string[];
  defaultMaxTokens?: number;
  defaultTokenParam?: "max_tokens" | "max_completion_tokens";
  defaultExtraJson?: string;
  corsFriendly: boolean;
}

export const LLM_PROTOCOL_META: Record<
  LlmProtocol,
  { label: string; shortLabel: string; endpointHint: string; authHeader: "bearer" | "x-api-key" | "x-goog-api-key" }
> = {
  "openai-responses": {
    label: "OpenAI Responses API",
    shortLabel: "Responses",
    endpointHint: "/responses",
    authHeader: "bearer",
  },
  "openai-chat": {
    label: "OpenAI Chat Completions",
    shortLabel: "Chat Completions",
    endpointHint: "/chat/completions",
    authHeader: "bearer",
  },
  anthropic: {
    label: "Anthropic Messages API",
    shortLabel: "Anthropic",
    endpointHint: "/v1/messages",
    authHeader: "x-api-key",
  },
  gemini: {
    label: "Google Gemini Native",
    shortLabel: "Gemini Native",
    endpointHint: "/models/{model}:generateContent",
    authHeader: "x-goog-api-key",
  },
  ollama: {
    label: "Ollama Native",
    shortLabel: "Ollama",
    endpointHint: "/api/chat",
    authHeader: "bearer",
  },
};

export const LLM_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    protocol: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6-luna",
    recommendedModels: ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.3-astra", "gpt-4.1-mini"],
    defaultEnvVar: "OPENAI_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: false,
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-haiku-5-5",
    recommendedModels: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-fable-5-2"],
    defaultEnvVar: "ANTHROPIC_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: true,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-3.8-flash",
    recommendedModels: [
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "gemini-4-carbon",
    ],
    defaultEnvVar: "GEMINI_API_KEY",
    alternateEnvVars: ["GOOGLE_API_KEY"],
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: false,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    protocol: "openai-chat",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-flash",
    recommendedModels: ["deepseek-flash", "deepseek-v4-pro"],
    defaultEnvVar: "DEEPSEEK_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    defaultExtraJson: '{"thinking":{"type":"disabled"}}',
    corsFriendly: false,
  },
  {
    id: "minimax",
    label: "MiniMax",
    protocol: "openai-chat",
    baseUrl: "https://api.minimaxi.com/v1",
    defaultModel: "MiniMax-M3.1-Flash",
    recommendedModels: ["MiniMax-M3.1-Flash", "MiniMax-M4", "MiniMax-M4-Highspeed"],
    defaultEnvVar: "MINIMAX_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_completion_tokens",
    defaultExtraJson: '{"reasoning_effort":"low"}',
    corsFriendly: false,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    protocol: "openai-chat",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    recommendedModels: [
      "openrouter/auto",
      "deepseek/deepseek-v4.1-flash",
      "openai/gpt-6-luna",
      "anthropic/claude-sonnet-5.5",
      "google/gemini-4-neon",
    ],
    defaultEnvVar: "OPENROUTER_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: true,
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    protocol: "openai-chat",
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4.3",
    recommendedModels: ["grok-4.3", "grok-4.6", "grok-4.7"],
    defaultEnvVar: "XAI_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: false,
  },
  {
    id: "ollama",
    label: "Ollama (本機模型)",
    protocol: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    defaultModel: "qwen3:8b",
    recommendedModels: ["qwen3:8b", "gemma4:latest", "qwen3:14b"],
    defaultEnvVar: "",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: true,
  },
  {
    id: "custom",
    label: "自訂供應商／協議",
    protocol: "openai-chat",
    baseUrl: "",
    defaultModel: "",
    recommendedModels: [],
    defaultEnvVar: "ASTERISM_LLM_API_KEY",
    defaultMaxTokens: DEFAULT_LLM_MAX_TOKENS,
    defaultTokenParam: "max_tokens",
    corsFriendly: false,
  },
];

export function getProviderPreset(id: LlmProviderPresetId): ProviderPreset | undefined {
  return LLM_PROVIDER_PRESETS.find((p) => p.id === id);
}

export function resolveLlmProtocol(cfg: Pick<LlmConfig, "providerPreset" | "protocol" | "baseUrl">): LlmProtocol {
  if (cfg.protocol) return cfg.protocol;
  const lowUrl = cfg.baseUrl.toLowerCase();
  if (lowUrl.includes("api.anthropic.com")) return "anthropic";
  if (lowUrl.includes("generativelanguage.googleapis.com")) {
    return lowUrl.includes("/openai") ? "openai-chat" : "gemini";
  }
  if (lowUrl.includes(":11434")) {
    return lowUrl.includes("/v1") ? "openai-chat" : "ollama";
  }
  const preset = getProviderPreset(cfg.providerPreset);
  if (preset) return preset.protocol;
  return "openai-chat";
}

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  thoughtSignature?: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ChatToolCall[];
}

export interface ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatCompletionResult {
  content: string;
  toolCalls: Array<{
    id: string;
    name: string;
    argumentsJson: string;
    thoughtSignature?: string;
  }>;
  finishReason: string;
  /** The output limit was reached, so `content` is incomplete or empty. */
  truncated?: boolean;
}

export type LlmErrorKind =
  | "config"
  | "auth"
  | "quota"
  | "rate"
  | "network"
  | "aborted"
  /** The configured model does not exist, was retired, or is not served by this endpoint. */
  | "model_unavailable"
  | "other";

export class LlmClientError extends Error {
  readonly kind: LlmErrorKind;
  /** HTTP status, when the provider answered. */
  readonly status?: number;
  /** The provider's own short error text, without credentials. */
  readonly detail?: string;
  constructor(message: string, kind: LlmErrorKind, info: { status?: number; detail?: string } = {}) {
    super(message);
    this.name = "LlmClientError";
    this.kind = kind;
    this.status = info.status;
    this.detail = info.detail;
  }
}

const TRUNCATED_FINISH = /^(?:length|max_tokens|max_output_tokens|model_length)$/i;

/** Some gateways report "stop" even when reasoning used up the whole output limit. */
function wasTruncated(
  finishReason: unknown,
  content: string,
  opts: { usedTokens?: unknown; limit: number; reasoning?: unknown; hasToolCalls: boolean },
): boolean {
  if (typeof finishReason === "string" && TRUNCATED_FINISH.test(finishReason)) return true;
  if (opts.hasToolCalls || stripReasoning(content).trim()) return false;
  return (
    // Nothing but a <think> block: the reasoning field of models that have none.
    content.trim().length > 0 ||
    (typeof opts.usedTokens === "number" && opts.usedTokens >= opts.limit) ||
    (typeof opts.reasoning === "string" && opts.reasoning.trim().length > 0)
  );
}

export function cleanLlmText(text: string): string {
  return stripReasoning(text)
    .replace(/\s+/g, " ")
    .trim()
    // Only quotes that wrap the whole text are decoration; a quoted title at either end stays intact.
    .replace(/^(?:"([^"]*)"|“([^“”]*)”|「([^「」]*)」|『([^『』]*)』)$/, "$1$2$3$4")
    .trim();
}

// Retryable transport/server failures: 429 rate limit plus the 5xx family
// (including gateway/proxy variants commonly returned by LLM gateways).
function createAbortError(): LlmClientError {
  return new LlmClientError("LLM 請求已取消（AbortSignal 觸發）。", "aborted");
}

function isAbortError(err: unknown): boolean {
  if (err instanceof LlmClientError) return err.kind === "aborted";
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name?: unknown }).name ?? "");
    if (name === "AbortError") return true;
  }
  return false;
}

const RETRYABLE_HTTP_STATUSES = new Set([
  408, // Request Timeout
  429, // Too Many Requests
  500, // Internal Server Error
  502, // Bad Gateway
  503, // Service Unavailable
  504, // Gateway Timeout
  507, // Insufficient Storage
  522, // Cloudflare connection timed out
  524, // Cloudflare timeout
  529, // Anthropic overloaded
]);

function hasThinkingOrReasoningConfig(extra: Record<string, unknown>): boolean {
  const isEnabledSetting = (val: unknown): boolean => {
    if (val === undefined || val === null || val === false) return false;
    if (typeof val === "object" && !Array.isArray(val)) {
      const obj = val as Record<string, unknown>;
      if (typeof obj.type === "string" && obj.type.toLowerCase() === "disabled") return false;
      if (typeof obj.effort === "string" && ["none", "disabled"].includes(obj.effort.toLowerCase())) {
        return false;
      }
      return true;
    }
    if (typeof val === "string") {
      const low = val.trim().toLowerCase();
      return low.length > 0 && low !== "disabled" && low !== "none";
    }
    return Boolean(val);
  };
  return isEnabledSetting(extra.thinking) || isEnabledSetting(extra.reasoning);
}

/** Permanent model problems only: "temporarily unavailable" or "overloaded" stays retryable. */
const MODEL_UNAVAILABLE =
  /\bmodels?\b[^\n]{0,120}?\b(?:no longer (?:available|supported)|not (?:found|exist)|(?:does not|doesn't) exist|deprecated|decommissioned|retired|discontinued)\b|\b(?:unknown|invalid|no such) model\b|not a valid model|model_not_found|invalid_model|模型[^\n]{0,40}(?:不存在|已下架|已停用)/i;

const KEY_FORMATS: Array<[RegExp, string]> = [
  [/\bBearer\s+[^\s"',]+/gi, "Bearer [redacted]"],
  [/\b(?:sk|pk|rk|gsk|xai|ak)[-_][\w*.-]{6,}/gi, "[redacted]"],
  [/\b(?:nvapi|hf|pplx|gh[opusr]|github_pat)[-_][\w*-]{16,}/gi, "[redacted]"],
  [/\bAIza[\w*-]{10,}/g, "[redacted]"],
  [/\bAQ\.[\w*-]{10,}/g, "[redacted]"],
  // JSON Web Tokens, which MiniMax uses as keys.
  [/\beyJ[\w*-]{10,}(?:\.[\w*-]+){0,2}/g, "[redacted]"],
  // Any other long value with a digit, when the text itself calls it a key.
  [
    /\b(api[-_ ]?key|goog-api-key|authorization|access[-_ ]?token)(["']?\s?[:=]\s?["']?)(?=[^\s"',]*\d)[\w*.+/=~-]{12,}/gi,
    "$1$2[redacted]",
  ],
];

/** Removes the key in use and anything that looks like one: providers echo keys in error texts. */
function redactKeys(text: string, apiKey: string): string {
  let clean = text;
  if (apiKey.length >= 6) {
    const quoted = JSON.stringify(apiKey).slice(1, -1);
    // The same key as plain text, inside JSON (with or without escaped slashes) and in a URL.
    for (const form of [apiKey, quoted, quoted.replace(/\//g, "\\/"), encodeUriSafely(apiKey)]) {
      clean = clean.split(form).join("[redacted]");
    }
  }
  // The cut comes after the key in use is gone, or half of it could survive.
  clean = clean.slice(0, 4000);
  for (const [format, replacement] of KEY_FORMATS) clean = clean.replace(format, replacement);
  return clean;
}

function encodeUriSafely(text: string): string {
  try {
    return encodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The error text of a response body, whichever of the common shapes it has. */
function errorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const { error, message, base_resp: base } = body as Record<string, unknown>;
  if (typeof error === "string") return error;
  for (const holder of [error, base] as Array<Record<string, unknown> | undefined>) {
    const text = holder?.message ?? holder?.status_msg;
    if (typeof text === "string") return text;
  }
  return typeof message === "string" ? message : "";
}

function classifyHttpError(status: number, bodyText: string, apiKey: string): LlmClientError {
  let detail = "";
  try {
    detail = errorDetail(JSON.parse(bodyText));
  } catch {
    // Not JSON: the raw text has to do.
  }
  // Redact before cutting, or half a key could survive the cut.
  const clean = (text: string, max: number) => redactKeys(text, apiKey).slice(0, max);
  detail = clean(detail || bodyText, 160);
  const low = `${detail} ${clean(bodyText, 300)}`.toLowerCase();
  const info = { status, detail };
  if (status !== 401 && (status === 404 || MODEL_UNAVAILABLE.test(low))) {
    return new LlmClientError(`LLM 模型無法使用（HTTP ${status}：${detail}）`, "model_unavailable", info);
  }
  const quotaHit = ["quota", "insufficient", "balance", "billing", "credit", "arrearage"].some((w) =>
    low.includes(w),
  );
  if (status === 402 || ((status === 403 || status === 429) && quotaHit)) {
    return new LlmClientError(`LLM 額度不足或餘額用完（HTTP ${status}：${detail}）`, "quota", info);
  }
  if (status === 401 || status === 403) {
    return new LlmClientError(`LLM API Key 無效或無權限（HTTP ${status}：${detail}）`, "auth", info);
  }
  if (status === 429) {
    return new LlmClientError(`LLM 請求過於頻繁，請稍後再試（HTTP 429）`, "rate", info);
  }
  return new LlmClientError(`LLM 回應錯誤（HTTP ${status}：${detail}）`, "other", info);
}

/** Some gateways answer HTTP 200 with nothing but an error object. */
function errorInSuccessBody(data: Record<string, unknown>, text: string, apiKey: string): LlmClientError | null {
  const hasAnswer = ["choices", "content", "output", "candidates"].some(
    (key) => Array.isArray(data[key]) && (data[key] as unknown[]).length > 0,
  );
  if (hasAnswer || (data.message && typeof data.message === "object")) return null;
  const base = data.base_resp as { status_code?: unknown } | undefined;
  if (!data.error && !(typeof base?.status_code === "number" && base.status_code !== 0)) return null;
  const code = Number((data.error as { code?: unknown } | undefined)?.code);
  return classifyHttpError(Number.isInteger(code) && code >= 400 && code < 600 ? code : 200, text, apiKey);
}

/** Text of a message whose content is a string or a list of parts; reasoning parts are left out. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      const { type, text } = (part ?? {}) as { type?: unknown; text?: unknown };
      return typeof text === "string" && (type === undefined || type === "text" || type === "output_text") ? text : "";
    })
    .join("");
}

/** Tool arguments as JSON text; "{}" when they are missing or nested too deep to serialize. */
function argumentsText(args: unknown): string {
  if (typeof args === "string") return args;
  try {
    return JSON.stringify(args ?? {});
  } catch {
    return "{}";
  }
}

/** The `tool_calls` list shared by Chat Completions and Ollama. */
function readToolCalls(raw: unknown, idPrefix: string): ChatCompletionResult["toolCalls"] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry: unknown, idx) => {
    const { id, function: fn } = (entry ?? {}) as { id?: unknown; function?: unknown };
    const { name, arguments: args } = (fn ?? {}) as { name?: unknown; arguments?: unknown };
    return {
      id: typeof id === "string" && id ? id : `${idPrefix}${idx}`,
      name: typeof name === "string" ? name : "",
      argumentsJson: argumentsText(args),
    };
  });
}

/** Request body. Half an emoji, left by cutting a text, would make providers reject the request. */
function serializePayload(payload: Record<string, unknown>): string {
  return JSON.stringify(payload, (_key, value: unknown) =>
    typeof value === "string" ? value.replace(/\p{Surrogate}/gu, "\uFFFD") : value,
  );
}

function parseExtraJson(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore invalid extra json
  }
  return {};
}

function parseJsonObjectLoose(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { result: raw };
  }
}

function parseToolArgsObject(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed tool args
  }
  return {};
}

function buildToolNameLookup(messages: ChatMessage[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc.id && tc.function?.name) {
          map.set(tc.id, tc.function.name);
        }
      }
    }
  }
  return map;
}

export class LlmClient {
  private http: HttpPort;
  private cfg: LlmConfig;
  private apiKey: string;
  private useLocalBridgeAuth: boolean;
  private sleep?: (ms: number) => Promise<void>;
  private maxRetries: number;
  private defaultTimeoutMs: number;

  constructor(opts: {
    http: HttpPort;
    config: LlmConfig;
    apiKey: string;
    useLocalBridgeAuth?: boolean;
    sleep?: (ms: number) => Promise<void>;
    maxRetries?: number;
    defaultTimeoutMs?: number;
  }) {
    this.http = opts.http;
    this.cfg = opts.config;
    this.apiKey = opts.apiKey.trim();
    this.useLocalBridgeAuth = Boolean(opts.useLocalBridgeAuth);
    this.sleep = opts.sleep;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 45_000;
  }

  get protocol(): LlmProtocol {
    return resolveLlmProtocol(this.cfg);
  }

  get effectiveEnvVar(): string | undefined {
    const explicit = this.cfg.apiKeyEnv?.trim();
    if (explicit) return explicit;
    const preset = getProviderPreset(this.cfg.providerPreset);
    return preset?.defaultEnvVar || "ASTERISM_LLM_API_KEY";
  }

  get enabled(): boolean {
    const isOllama =
      this.protocol === "ollama" ||
      this.cfg.providerPreset === "ollama" ||
      this.cfg.baseUrl.includes("127.0.0.1:11434") ||
      this.cfg.baseUrl.includes("localhost:11434");
    const hasAuth = Boolean(this.apiKey || this.useLocalBridgeAuth || isOllama);
    return Boolean(this.cfg.baseUrl.trim() && this.cfg.model.trim() && hasAuth);
  }

  get model(): string {
    return this.cfg.model;
  }

  /** Configured output cap. */
  get maxTokens(): number {
    return this.cfg.maxTokens || DEFAULT_LLM_MAX_TOKENS;
  }

  /**
   * Output cap for a request. JSON answers and tool turns never get less than the default: saved
   * settings may still hold the old 1024, which reasoning models use up before answering.
   */
  private outputLimit(opts: { maxTokens?: number; responseFormatJson?: boolean; tools?: ToolSpec[] }): number {
    if (opts.maxTokens) return opts.maxTokens;
    const structured = opts.responseFormatJson || (opts.tools?.length ?? 0) > 0;
    return structured ? Math.max(DEFAULT_LLM_MAX_TOKENS, this.maxTokens) : this.maxTokens;
  }

  private async sendPost(
    url: string,
    headers: Record<string, string>,
    payload: Record<string, unknown>,
    headerStyle: HttpAuthHint["headerStyle"],
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const effectiveTimeoutMs = timeoutMs ?? this.defaultTimeoutMs;
    const body = serializePayload(payload);

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (signal?.aborted) throw createAbortError();

      let res;
      try {
        res = await this.http.request({
          url,
          method: "POST",
          headers,
          body,
          timeoutMs: effectiveTimeoutMs,
          signal,
          auth: {
            kind: "llm",
            envVar: this.effectiveEnvVar,
            headerStyle,
          },
        });
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw createAbortError();
        if (attempt < this.maxRetries) {
          const backoffMs = Math.min(10_000, 500 * Math.pow(2, attempt));
          await this.wait(backoffMs, signal);
          continue;
        }
        // Transports quote a rejected header value, key included.
        const reason = err instanceof Error ? redactKeys(err.message, this.apiKey).slice(0, 300) : "網路或 CORS 限制";
        throw new LlmClientError(
          `無法連線至 LLM 供應商（${reason}）。本機開發可由 Local Bridge 自動代理，或改用支援瀏覽器 CORS 的供應商（OpenRouter / Anthropic / Ollama）。`,
          "network",
        );
      }

      if (signal?.aborted) throw createAbortError();

      if (res.status >= 400) {
        const classified = classifyHttpError(res.status, res.text, this.apiKey);
        const canRetry =
          attempt < this.maxRetries &&
          RETRYABLE_HTTP_STATUSES.has(res.status) &&
          classified.kind !== "quota" &&
          classified.kind !== "model_unavailable";
        if (canRetry) {
          const retryAfterMs = parseRetryAfterMs(res.headers);
          const backoffMs = Math.min(10_000, 500 * Math.pow(2, attempt));
          await this.wait(retryAfterMs ?? backoffMs, signal);
          continue;
        }
        throw classified;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        // Reported below, like JSON that is not an object.
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new LlmClientError("LLM 回傳格式非有效 JSON。", "other");
      }
      const data = parsed as Record<string, unknown>;
      const failure = errorInSuccessBody(data, res.text, this.apiKey);
      if (failure) throw failure;
      return data;
    }

    throw new LlmClientError("LLM 請求重試次數已用盡。", "network");
  }

  /**
   * Waits out the backoff delay while staying cancellable: an aborted signal rejects
   * immediately instead of burning through the remaining retry budget.
   */
  private async wait(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw createAbortError();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        this.sleep ? this.sleep(ms) : new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))),
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(createAbortError());
          signal?.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  async complete(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    if (!this.enabled) {
      throw new LlmClientError("LLM 設定不完整，請至設定頁填寫供應商、模型與 API Key（或設定本機環境變數）。", "config");
    }

    const protocol = this.protocol;
    switch (protocol) {
      case "openai-responses":
        return this.completeOpenAiResponses(opts);
      case "anthropic":
        return this.completeAnthropic(opts);
      case "gemini":
        return this.completeGemini(opts);
      case "ollama":
        return this.completeOllama(opts);
      case "openai-chat":
      default:
        return this.completeOpenAiChat(opts);
    }
  }

  private async completeOpenAiResponses(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const baseUrl = this.cfg.baseUrl.replace(/\/+$/, "");
    const systemParts: string[] = [];
    const inputItems: Array<Record<string, unknown>> = [];

    for (const msg of opts.messages) {
      if (msg.role === "system") {
        if (msg.content?.trim()) systemParts.push(msg.content.trim());
        continue;
      }
      if (msg.role === "user") {
        inputItems.push({ role: "user", content: msg.content ?? "" });
        continue;
      }
      if (msg.role === "assistant") {
        if (msg.content && msg.content.trim()) {
          inputItems.push({ role: "assistant", content: msg.content });
        }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            inputItems.push({
              type: "function_call",
              call_id: tc.id,
              name: tc.function.name,
              arguments: tc.function.arguments || "{}",
            });
          }
        }
        continue;
      }
      if (msg.role === "tool") {
        inputItems.push({
          type: "function_call_output",
          call_id: msg.tool_call_id ?? "",
          output: msg.content ?? "",
        });
      }
    }

    const extra = parseExtraJson(this.cfg.extraJson);
    const payload: Record<string, unknown> = {
      model: this.cfg.model,
      input: inputItems,
      max_output_tokens: this.outputLimit(opts),
    };
    if (!hasThinkingOrReasoningConfig(extra)) {
      payload.temperature = opts.temperature ?? 0.2;
    }

    if (systemParts.length > 0) {
      payload.instructions = systemParts.join("\n\n");
    }
    if (opts.tools && opts.tools.length > 0) {
      payload.tools = opts.tools.map((t) => ({
        type: "function",
        name: t.function.name,
        description: t.function.description,
        parameters: t.function.parameters,
      }));
      payload.tool_choice = "auto";
    }
    if (opts.responseFormatJson && (!opts.tools || opts.tools.length === 0)) {
      payload.text = { format: { type: "json_object" } };
    }
    Object.assign(payload, extra);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const endpoint = baseUrl.endsWith("/responses") ? baseUrl : `${baseUrl}/responses`;
    const data = await this.sendPost(endpoint, headers, payload, "bearer", opts.timeoutMs, opts.signal);

    const textChunks: string[] = [];
    const toolCalls: ChatCompletionResult["toolCalls"] = [];
    const output = Array.isArray(data.output) ? data.output : [];

    for (let idx = 0; idx < output.length; idx++) {
      const item = output[idx] as Record<string, unknown>;
      if (!item || typeof item !== "object") continue;
      if (item.type === "message") {
        const text = textOf(item.content);
        if (text) textChunks.push(text);
      } else if (item.type === "function_call") {
        toolCalls.push({
          id:
            typeof item.call_id === "string" && item.call_id
              ? item.call_id
              : typeof item.id === "string" && item.id
                ? item.id
                : `call_${idx}`,
          name: typeof item.name === "string" ? item.name : "",
          argumentsJson: argumentsText(item.arguments),
        });
      }
    }

    const content =
      textChunks.length > 0
        ? textChunks.join("")
        : typeof data.output_text === "string"
          ? data.output_text
          : "";

    const incomplete = (data.incomplete_details as { reason?: unknown } | null | undefined)?.reason;
    return {
      content,
      toolCalls,
      finishReason:
        toolCalls.length > 0 ? "tool_calls" : typeof data.status === "string" ? data.status : "completed",
      truncated: wasTruncated(incomplete, content, {
        usedTokens: (data.usage as { output_tokens?: unknown } | null | undefined)?.output_tokens,
        limit: this.outputLimit(opts),
        hasToolCalls: toolCalls.length > 0,
      }),
    };
  }

  private async completeOpenAiChat(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const baseUrl = this.cfg.baseUrl.replace(/\/+$/, "");
    const cleanMessages = opts.messages.map((m) => {
      const copy: Record<string, unknown> = { role: m.role, content: m.content };
      if (m.tool_call_id) copy.tool_call_id = m.tool_call_id;
      if (m.name && m.role === "tool") copy.name = m.name;
      if (m.tool_calls && m.tool_calls.length > 0) {
        copy.tool_calls = m.tool_calls.map((tc) => ({
          id: tc.id,
          type: tc.type,
          function: tc.function,
        }));
      }
      return copy;
    });

    const payload: Record<string, unknown> = {
      model: this.cfg.model,
      temperature: opts.temperature ?? 0.2,
      [this.cfg.tokenParam || "max_tokens"]: this.outputLimit(opts),
      messages: cleanMessages,
    };

    if (opts.tools && opts.tools.length > 0) {
      payload.tools = opts.tools;
      payload.tool_choice = "auto";
    }
    if (opts.responseFormatJson && (!opts.tools || opts.tools.length === 0)) {
      payload.response_format = { type: "json_object" };
    }
    Object.assign(payload, parseExtraJson(this.cfg.extraJson));

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    if (baseUrl.toLowerCase().includes("openrouter.ai")) {
      headers["X-Title"] = "Asterism";
    }

    const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
    const data = await this.sendPost(endpoint, headers, payload, "bearer", opts.timeoutMs, opts.signal);

    const choices = Array.isArray(data.choices) ? data.choices : [];
    const choice = (choices[0] ?? {}) as Record<string, unknown>;
    const msg = (choice.message ?? {}) as Record<string, unknown>;
    const toolCalls = readToolCalls(msg.tool_calls, "call_");

    const content = textOf(msg.content);
    return {
      content,
      truncated: wasTruncated(choice.finish_reason, content, {
        usedTokens: (data.usage as { completion_tokens?: unknown } | null | undefined)?.completion_tokens,
        limit: this.outputLimit(opts),
        reasoning: msg.reasoning_content ?? msg.reasoning,
        hasToolCalls: toolCalls.length > 0,
      }),
      toolCalls,
      finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : "stop",
    };
  }

  private async completeAnthropic(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const baseUrl = this.cfg.baseUrl.replace(/\/+$/, "");
    const systemParts: string[] = [];
    const anthropicMessages: Array<{ role: "user" | "assistant"; content: string | Array<Record<string, unknown>> }> = [];

    const pushMessage = (role: "user" | "assistant", block: Record<string, unknown>) => {
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === role) {
        if (typeof prev.content === "string") {
          prev.content = [{ type: "text", text: prev.content }, block];
        } else {
          prev.content.push(block);
        }
      } else {
        anthropicMessages.push({ role, content: [block] });
      }
    };

    for (const msg of opts.messages) {
      if (msg.role === "system") {
        if (msg.content?.trim()) systemParts.push(msg.content.trim());
        continue;
      }
      if (msg.role === "user") {
        const text = msg.content ?? "";
        const prev = anthropicMessages[anthropicMessages.length - 1];
        if (prev && prev.role === "user") {
          pushMessage("user", { type: "text", text });
        } else {
          anthropicMessages.push({ role: "user", content: text });
        }
        continue;
      }
      if (msg.role === "assistant") {
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          const blocks: Array<Record<string, unknown>> = [];
          if (msg.content && msg.content.trim()) {
            blocks.push({ type: "text", text: msg.content });
          }
          for (const tc of msg.tool_calls) {
            blocks.push({
              type: "tool_use",
              id: tc.id,
              name: tc.function.name,
              input: parseToolArgsObject(tc.function.arguments),
            });
          }
          anthropicMessages.push({ role: "assistant", content: blocks });
        } else {
          anthropicMessages.push({ role: "assistant", content: msg.content ?? "" });
        }
        continue;
      }
      if (msg.role === "tool") {
        // Merge consecutive tool results into one user turn per Anthropic alternating-role rules
        pushMessage("user", {
          type: "tool_result",
          tool_use_id: msg.tool_call_id ?? "",
          content: msg.content ?? "",
        });
      }
    }

    const extra = parseExtraJson(this.cfg.extraJson);
    const payload: Record<string, unknown> = {
      model: this.cfg.model,
      max_tokens: this.outputLimit(opts),
      messages: anthropicMessages,
    };
    if (!hasThinkingOrReasoningConfig(extra)) {
      payload.temperature = opts.temperature ?? 0.2;
    }

    if (systemParts.length > 0) {
      payload.system = systemParts.join("\n\n");
    }
    if (opts.tools && opts.tools.length > 0) {
      payload.tools = opts.tools.map((t) => ({
        name: t.function.name,
        description: t.function.description,
        input_schema: t.function.parameters,
      }));
    }
    Object.assign(payload, extra);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (this.apiKey) {
      headers["x-api-key"] = this.apiKey;
      // Needed only for direct browser requests on static deploy; Local Bridge strips it server-side.
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    }

    let endpoint: string;
    if (baseUrl.endsWith("/messages")) {
      endpoint = baseUrl;
    } else if (baseUrl.endsWith("/v1")) {
      endpoint = `${baseUrl}/messages`;
    } else {
      endpoint = `${baseUrl}/v1/messages`;
    }

    const data = await this.sendPost(endpoint, headers, payload, "x-api-key", opts.timeoutMs, opts.signal);

    const blocks = Array.isArray(data.content) ? data.content : [];
    const content = textOf(data.content);
    const toolCalls: ChatCompletionResult["toolCalls"] = [];

    for (let idx = 0; idx < blocks.length; idx++) {
      const b = blocks[idx] as Record<string, unknown>;
      if (!b || typeof b !== "object") continue;
      if (b.type === "tool_use") {
        toolCalls.push({
          id: typeof b.id === "string" && b.id ? b.id : `toolu_${idx}`,
          name: typeof b.name === "string" ? b.name : "",
          argumentsJson: argumentsText(b.input),
        });
      }
    }

    return {
      content,
      toolCalls,
      truncated: wasTruncated(data.stop_reason, content, {
        usedTokens: (data.usage as { output_tokens?: unknown } | null | undefined)?.output_tokens,
        limit: this.outputLimit(opts),
        hasToolCalls: toolCalls.length > 0,
      }),
      finishReason:
        typeof data.stop_reason === "string"
          ? data.stop_reason
          : toolCalls.length > 0
            ? "tool_use"
            : "end_turn",
    };
  }

  private async completeGemini(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const baseUrl = this.cfg.baseUrl.replace(/\/openai\/?$/i, "").replace(/\/+$/, "");
    const callIdToName = buildToolNameLookup(opts.messages);
    const systemParts: string[] = [];
    const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

    const pushTurn = (role: "user" | "model", parts: Array<Record<string, unknown>>) => {
      if (parts.length === 0) return;
      const prev = contents[contents.length - 1];
      if (prev && prev.role === role) {
        prev.parts.push(...parts);
      } else {
        contents.push({ role, parts: [...parts] });
      }
    };

    for (const msg of opts.messages) {
      if (msg.role === "system") {
        if (msg.content?.trim()) systemParts.push(msg.content.trim());
        continue;
      }
      if (msg.role === "user") {
        pushTurn("user", [{ text: msg.content ?? "" }]);
        continue;
      }
      if (msg.role === "assistant") {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content && msg.content.trim()) {
          parts.push({ text: msg.content });
        }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            const fcPart: Record<string, unknown> = {
              functionCall: {
                name: tc.function.name,
                args: parseToolArgsObject(tc.function.arguments),
              },
            };
            if (tc.thoughtSignature) {
              fcPart.thoughtSignature = tc.thoughtSignature;
            }
            parts.push(fcPart);
          }
        }
        pushTurn("model", parts);
        continue;
      }
      if (msg.role === "tool") {
        const toolName = msg.name || callIdToName.get(msg.tool_call_id ?? "") || "tool";
        pushTurn("user", [
          {
            functionResponse: {
              name: toolName,
              response: parseJsonObjectLoose(msg.content),
            },
          },
        ]);
      }
    }

    const generationConfig: Record<string, unknown> = {
      temperature: opts.temperature ?? 0.2,
      maxOutputTokens: this.outputLimit(opts),
    };
    if (opts.responseFormatJson && (!opts.tools || opts.tools.length === 0)) {
      generationConfig.responseMimeType = "application/json";
    }

    const payload: Record<string, unknown> = {
      contents,
      generationConfig,
    };

    if (systemParts.length > 0) {
      payload.systemInstruction = {
        parts: [{ text: systemParts.join("\n\n") }],
      };
    }
    if (opts.tools && opts.tools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: opts.tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parametersJsonSchema: t.function.parameters,
          })),
        },
      ];
    }

    const extra = parseExtraJson(this.cfg.extraJson);
    if (extra.generationConfig && typeof extra.generationConfig === "object" && !Array.isArray(extra.generationConfig)) {
      Object.assign(generationConfig, extra.generationConfig as Record<string, unknown>);
      const rest = { ...extra };
      delete rest.generationConfig;
      Object.assign(payload, rest);
    } else {
      Object.assign(payload, extra);
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers["x-goog-api-key"] = this.apiKey;
    }

    const modelPath = this.cfg.model.startsWith("models/")
      ? this.cfg.model
      : `models/${encodeURIComponent(this.cfg.model)}`;
    const endpoint = `${baseUrl}/${modelPath}:generateContent`;

    const data = await this.sendPost(endpoint, headers, payload, "x-goog-api-key", opts.timeoutMs, opts.signal);

    const candidates = Array.isArray(data.candidates) ? data.candidates : [];
    const cand = (candidates[0] ?? {}) as Record<string, unknown>;
    const candContent = (cand.content ?? {}) as Record<string, unknown>;
    const parts = Array.isArray(candContent.parts) ? candContent.parts : [];

    const textChunks: string[] = [];
    const toolCalls: ChatCompletionResult["toolCalls"] = [];

    for (let idx = 0; idx < parts.length; idx++) {
      const part = parts[idx] as Record<string, unknown>;
      if (!part || typeof part !== "object") continue;
      if (typeof part.text === "string" && part.thought !== true) {
        textChunks.push(part.text);
      }
      if (part.functionCall && typeof part.functionCall === "object") {
        const fc = part.functionCall as Record<string, unknown>;
        const entry: ChatCompletionResult["toolCalls"][number] = {
          id: typeof fc.id === "string" && fc.id ? fc.id : `gemini_call_${idx}`,
          name: typeof fc.name === "string" ? fc.name : "",
          argumentsJson: argumentsText(fc.args),
        };
        if (typeof part.thoughtSignature === "string" && part.thoughtSignature) {
          entry.thoughtSignature = part.thoughtSignature;
        }
        toolCalls.push(entry);
      }
    }

    return {
      content: textChunks.join(""),
      toolCalls,
      truncated: wasTruncated(cand.finishReason, textChunks.join(""), {
        limit: this.outputLimit(opts),
        hasToolCalls: toolCalls.length > 0,
      }),
      finishReason:
        toolCalls.length > 0
          ? "tool_calls"
          : typeof cand.finishReason === "string"
            ? cand.finishReason
            : "STOP",
    };
  }

  private async completeOllama(opts: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    temperature?: number;
    maxTokens?: number;
    responseFormatJson?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const baseUrl = this.cfg.baseUrl.replace(/\/v1\/?$/i, "").replace(/\/+$/, "");
    const callIdToName = buildToolNameLookup(opts.messages);

    const ollamaMessages = opts.messages.map((m) => {
      if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        return {
          role: "assistant",
          content: m.content ?? "",
          tool_calls: m.tool_calls.map((tc) => ({
            function: {
              name: tc.function.name,
              arguments: parseToolArgsObject(tc.function.arguments),
            },
          })),
        };
      }
      if (m.role === "tool") {
        return {
          role: "tool",
          tool_name: m.name || callIdToName.get(m.tool_call_id ?? "") || "tool",
          content: m.content ?? "",
        };
      }
      return { role: m.role, content: m.content ?? "" };
    });

    const payload: Record<string, unknown> = {
      model: this.cfg.model,
      messages: ollamaMessages,
      stream: false,
      options: {
        temperature: opts.temperature ?? 0.2,
        num_predict: this.outputLimit(opts),
      },
    };
    if (opts.tools && opts.tools.length > 0) {
      payload.tools = opts.tools;
    }
    if (opts.responseFormatJson && (!opts.tools || opts.tools.length === 0)) {
      payload.format = "json";
    }
    Object.assign(payload, parseExtraJson(this.cfg.extraJson));

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const endpoint = baseUrl.endsWith("/api/chat") ? baseUrl : `${baseUrl}/api/chat`;
    const data = await this.sendPost(endpoint, headers, payload, "bearer", opts.timeoutMs, opts.signal);

    const msg = (data.message ?? {}) as Record<string, unknown>;
    const toolCalls = readToolCalls(msg.tool_calls, "ollama_call_");
    const content = textOf(msg.content);
    return {
      content,
      toolCalls,
      truncated: wasTruncated(data.done_reason, content, {
        usedTokens: data.eval_count,
        limit: this.outputLimit(opts),
        reasoning: msg.thinking,
        hasToolCalls: toolCalls.length > 0,
      }),
      finishReason:
        toolCalls.length > 0
          ? "tool_calls"
          : typeof data.done_reason === "string"
            ? data.done_reason
            : data.done
              ? "stop"
              : "unknown",
    };
  }

  async summarizeRepo(repoFullName: string, description: string, topics: string[], language: string): Promise<string> {
    const maxTokens = Math.max(DEFAULT_LLM_MAX_TOKENS, this.maxTokens);
    const request: Parameters<LlmClient["complete"]>[0] = {
      temperature: 0.2,
      maxTokens,
      messages: [
        {
          role: "user",
          content:
            `Write a single clear sentence summarizing this GitHub repository in ${language}. ` +
            `Max 38 characters (for CJK) or 20 words. Lead with its core selling point, the pain it solves, ` +
            `or why it is notable; do not translate the description word for word. ` +
            `Never open with "This is a ..." or use phrases that fit any repository, such as ` +
            `"open-source project", "worth watching" or "rich features", in any language. ` +
            `No quotes, no prefix, no line breaks. Use only given facts.\n` +
            `Project: ${repoFullName}\nDescription: ${description || "(none)"}\nTopics: ${topics.join(", ") || "(none)"}`,
        },
      ],
    };
    let res = await this.complete(request);
    if (res.truncated && !cleanLlmText(res.content) && maxTokens < RETRY_LLM_MAX_TOKENS) {
      res = await this.complete({ ...request, maxTokens: RETRY_LLM_MAX_TOKENS });
    }
    const cleaned = cleanLlmText(res.content);
    if (!cleaned) {
      throw new LlmClientError("模型回傳空內容，請調高 max_tokens 或更換模型。", "other");
    }
    return trimEmptyLead(cleaned);
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const res = await this.complete({
        temperature: 0,
        // Reasoning models think before they answer even this.
        maxTokens: DEFAULT_LLM_MAX_TOKENS,
        messages: [{ role: "user", content: "Reply with exactly: OK" }],
      });
      const reply = cleanLlmText(res.content);
      // A cut-off answer still proves the model runs; none at all may come from any JSON endpoint.
      if (!reply && !res.truncated) return { ok: false, message: "模型回傳空內容，請確認端點、協議與模型名稱。" };
      const protoLabel = LLM_PROTOCOL_META[this.protocol].shortLabel;
      return {
        ok: true,
        message: `連線成功（${this.cfg.model} · ${protoLabel} 回應：${reply.slice(0, 24) || "OK"}）`,
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }
}
