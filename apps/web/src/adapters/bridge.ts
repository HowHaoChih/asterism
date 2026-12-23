import {
  FetchHttpPort,
  hasAuthHeader,
  type HttpAuthHint,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type LlmProtocol,
  type LlmProviderPresetId,
} from "@asterism/core";

export interface LocalLlmProfile {
  name: string;
  protocol: LlmProtocol;
  providerPreset: LlmProviderPresetId;
  baseUrl: string;
  model: string;
  apiKeyEnv?: string;
  maxTokens?: number;
  tokenParam?: "max_tokens" | "max_completion_tokens";
  extra?: Record<string, unknown>;
  hasEnvKey: boolean;
}

export interface LocalFollowConfig {
  me: string;
  language?: string;
  tastemakers: Array<{ login: string; note: string; weight: number }>;
  excluded: Record<string, string>;
  gems?: {
    minStars?: number;
    maxStars?: number;
    excludeOwnOrgs?: boolean;
    excludePersonal?: boolean;
    excludeCuratedLists?: boolean;
    excludeImpractical?: boolean;
    excludeOwners?: string[];
  };
  llmProfiles: Record<string, LocalLlmProfile>;
  defaultLlmProfile: string | null;
}

export interface LocalBridgeState {
  checked: boolean;
  available: boolean;
  detectedEnvVars: string[];
  hasGithubToken: boolean;
  followConfig: LocalFollowConfig | null;
  ollamaModels: string[];
}


export const INITIAL_LOCAL_BRIDGE_STATE: LocalBridgeState = {
  checked: false,
  available: false,
  detectedEnvVars: [],
  hasGithubToken: false,
  followConfig: null,
  ollamaModels: [],
};

const UNAVAILABLE_BRIDGE_STATE: LocalBridgeState = {
  checked: true,
  available: false,
  detectedEnvVars: [],
  hasGithubToken: false,
  followConfig: null,
  ollamaModels: [],
};

export async function fetchLocalBootstrap(): Promise<LocalBridgeState> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch("/api/local/bootstrap", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return UNAVAILABLE_BRIDGE_STATE;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.toLowerCase().includes("application/json")) {
      return UNAVAILABLE_BRIDGE_STATE;
    }
    const data = (await res.json()) as Partial<LocalBridgeState>;
    if (data?.available !== true) {
      return UNAVAILABLE_BRIDGE_STATE;
    }
    return {
      checked: true,
      available: true,
      detectedEnvVars: Array.isArray(data.detectedEnvVars) ? data.detectedEnvVars.map(String) : [],
      hasGithubToken: Boolean(data.hasGithubToken),
      followConfig: data.followConfig ?? null,
      ollamaModels: Array.isArray(data.ollamaModels) ? data.ollamaModels.map(String) : [],
    };
  } catch {
    return UNAVAILABLE_BRIDGE_STATE;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Bridge-aware HttpPort.
 *
 * - When running locally (Vite dev / preview), routes LLM calls (and unauthenticated GitHub calls
 *   when GITHUB_TOKEN exists locally) through POST /api/local/proxy so secrets stay server-side
 *   and browser CORS restrictions are bypassed cleanly.
 * - On static deployments (GitHub Pages), transparently falls back to direct FetchHttpPort.
 */
export class BridgeHttpPort implements HttpPort {
  private fallback = new FetchHttpPort();
  private state: LocalBridgeState = INITIAL_LOCAL_BRIDGE_STATE;

  setBridgeState(next: LocalBridgeState): void {
    this.state = next;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    if (!this.state.available) {
      return this.fallback.request(req);
    }

    let proxyAuth: HttpAuthHint | undefined;
    let shouldProxy = false;

    if (req.auth?.kind === "llm") {
      const callerAuth = hasAuthHeader(req.headers);
      shouldProxy = true;
      // Only request server-side env injection if no manual client key header was provided
      proxyAuth = callerAuth ? undefined : req.auth;
    } else if (req.url.startsWith("https://api.github.com/")) {
      if (!hasAuthHeader(req.headers) && this.state.hasGithubToken) {
        shouldProxy = true;
        proxyAuth = { kind: "github" };
      }
    }

    if (!shouldProxy) {
      return this.fallback.request(req);
    }

    const controller = new AbortController();
    const timeoutMs = req.timeoutMs ?? 45_000;
    const timer = window.setTimeout(() => controller.abort(), timeoutMs + 2_000);
    const externalSignal = req.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    try {
      const res = await fetch("/api/local/proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: req.url,
          method: req.method ?? "GET",
          headers: req.headers,
          body: req.body,
          timeoutMs,
          auth: proxyAuth,
        }),
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        // handled below
      }

      if (!res.ok) {
        const errMsg =
          typeof parsed.error === "string" ? parsed.error : `Local Bridge HTTP ${res.status}`;
        throw new Error(errMsg);
      }

      return {
        status: typeof parsed.status === "number" ? parsed.status : 502,
        headers:
          parsed.headers && typeof parsed.headers === "object"
            ? (parsed.headers as Record<string, string>)
            : {},
        text: typeof parsed.text === "string" ? parsed.text : "",
      };
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
}
