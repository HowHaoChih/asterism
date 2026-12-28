import type { HttpPort } from "@asterism/core";
import type { DiscoveredPrivateSyncGist } from "@asterism/core";

export interface GitHubDeviceLoginActions {
  native: boolean;
  nativeFetch: typeof fetch;
  connect: (token: string, signal: AbortSignal) => Promise<string>;
  disconnect: () => Promise<void>;
  discoverSyncGists?: (token: string) => Promise<DiscoveredPrivateSyncGist[]>;
  canSelectSyncGist?: () => boolean;
  selectSyncGist?: (id: string) => boolean | void;
}

export function deviceFetch(http: HttpPort): typeof fetch {
  return async (input, init) => {
    const response = await http.request({
      url: String(input),
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: typeof init?.body === "string" ? init.body : undefined,
      signal: init?.signal ?? undefined,
      timeoutMs: 15_000,
    });
    return new Response(response.text || null, { status: response.status, headers: response.headers });
  };
}

/** GitHub's OAuth App and GitHub App user token prefixes. */
export function isGitHubOAuthToken(token: string): boolean {
  return /^(gho|ghu)_/.test(token.trim());
}
