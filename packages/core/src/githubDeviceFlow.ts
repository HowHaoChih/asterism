export const GITHUB_DEVICE_CODE_URL = "https://github.com/login/device/code";
export const GITHUB_DEVICE_TOKEN_URL = "https://github.com/login/oauth/access_token";

const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
const MAX_TIMER_MS = 2_147_483_647;
const TERMINAL_ERRORS = [
  "expired_token",
  "access_denied",
  "incorrect_device_code",
  "unsupported_grant_type",
  "incorrect_client_credentials",
  "device_flow_disabled",
] as const;

export type GitHubDeviceFlowErrorCode =
  | (typeof TERMINAL_ERRORS)[number]
  | "network"
  | "invalid_response"
  | "cancelled";

export class GitHubDeviceFlowError extends Error {
  constructor(public readonly code: GitHubDeviceFlowErrorCode) {
    super(code);
    this.name = "GitHubDeviceFlowError";
  }
}

export function githubDeviceScopes(includeGist = true): readonly string[] {
  return includeGist ? ["read:user", "gist"] : ["read:user"];
}

interface RequestOptions {
  clientId: string;
  fetchImpl: typeof fetch;
  endpoint?: string;
  signal?: AbortSignal;
}

type PollStatus = "authorization_pending" | "slow_down";

function fail(code: GitHubDeviceFlowErrorCode): never {
  throw new GitHubDeviceFlowError(code);
}

function whenAborted(signal: AbortSignal): never {
  fail(signal.reason === "expired_token" ? "expired_token" : "cancelled");
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new GitHubDeviceFlowError(
      signal.reason === "expired_token" ? "expired_token" : "cancelled",
    ));
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function post(
  endpoint: string,
  fields: Record<string, string>,
  { fetchImpl, signal }: RequestOptions,
): Promise<Record<string, unknown>> {
  if (signal?.aborted) whenAborted(signal);
  let response: Response;
  try {
    response = await abortable(fetchImpl(endpoint, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal,
    }), signal);
  } catch {
    if (signal?.aborted) whenAborted(signal);
    fail("network");
  }
  let data: unknown;
  try {
    data = await abortable(response.json(), signal);
  } catch {
    if (signal?.aborted) whenAborted(signal);
    fail(response.ok ? "invalid_response" : "network");
  }
  if (signal?.aborted) whenAborted(signal);
  if (!data || typeof data !== "object" || Array.isArray(data)) fail("invalid_response");
  const result = data as Record<string, unknown>;
  for (const code of TERMINAL_ERRORS) {
    if (result.error === code) fail(code);
  }
  if (!response.ok && result.error !== "authorization_pending" && result.error !== "slow_down") {
    fail("network");
  }
  return result;
}

function positiveSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 &&
    value * 1_000 <= MAX_TIMER_MS;
}

function verificationUrl(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("https://github.com/")) {
    fail("invalid_response");
  }
  const url = new URL(value);
  if (url.origin !== "https://github.com" || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/login/device") fail("invalid_response");
  return url.href;
}

export async function requestGitHubDeviceCode(options: RequestOptions & { scopes?: readonly string[] }) {
  const { clientId, endpoint = GITHUB_DEVICE_CODE_URL, scopes = githubDeviceScopes() } = options;
  const data = await post(endpoint, { client_id: clientId, scope: scopes.join(" ") }, options);
  const { device_code, user_code, verification_uri, expires_in, interval } = data;
  if (data.error || typeof device_code !== "string" || !device_code.trim() ||
      typeof user_code !== "string" || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(user_code) ||
      !positiveSeconds(expires_in) || !positiveSeconds(interval)) fail("invalid_response");
  return {
    deviceCode: device_code,
    userCode: user_code,
    verificationUri: verificationUrl(verification_uri),
    expiresAtMs: Date.now() + expires_in * 1_000,
    intervalSeconds: interval,
  };
}

export async function pollGitHubDeviceToken(options: RequestOptions & {
  deviceCode: string;
  intervalSeconds: number;
  expiresAtMs: number;
  onStatus?: (status: PollStatus) => void;
}): Promise<{ accessToken: string; tokenType: string; scope: string }> {
  const { clientId, deviceCode, expiresAtMs, endpoint = GITHUB_DEVICE_TOKEN_URL, signal, onStatus } = options;
  if (signal?.aborted) fail("cancelled");
  const remaining = expiresAtMs - Date.now();
  if (remaining <= 0) fail("expired_token");
  if (!Number.isFinite(remaining) || remaining > MAX_TIMER_MS ||
      !positiveSeconds(options.intervalSeconds)) fail("invalid_response");

  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(() => controller.abort("expired_token"), remaining);
  let interval = options.intervalSeconds;
  let pause: ReturnType<typeof setTimeout> | undefined;
  try {
    while (true) {
      await abortable(new Promise<void>((resolve) => {
        pause = setTimeout(resolve, Math.min(interval * 1_000, MAX_TIMER_MS));
      }), controller.signal);
      if (Date.now() >= expiresAtMs) fail("expired_token");
      const data = await post(endpoint, {
        client_id: clientId,
        device_code: deviceCode,
        grant_type: DEVICE_GRANT_TYPE,
      }, { ...options, signal: controller.signal });
      if (Date.now() >= expiresAtMs) fail("expired_token");
      if (data.error === "authorization_pending" || data.error === "slow_down") {
        if (data.error === "slow_down") {
          interval = Math.max(interval + 5, positiveSeconds(data.interval) ? data.interval : 0);
        }
        onStatus?.(data.error);
        continue;
      }
      if (data.error || typeof data.access_token !== "string" || !data.access_token.trim() ||
          typeof data.token_type !== "string" || data.token_type.toLowerCase() !== "bearer" ||
          typeof data.scope !== "string") fail("invalid_response");
      return { accessToken: data.access_token, tokenType: data.token_type, scope: data.scope };
    }
  } finally {
    clearTimeout(pause);
    clearTimeout(deadline);
    signal?.removeEventListener("abort", cancel);
  }
}
