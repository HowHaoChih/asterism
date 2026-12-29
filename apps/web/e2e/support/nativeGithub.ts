import type { Page } from "@playwright/test";

/**
 * A native shell and a GitHub that live in the test: device sign-in, the account and its gists.
 * Requests never leave the machine, and a token only sees the gists of its own account.
 */

export const SYNC_FILE = "asterism-sync-v1.json";
const T1 = "2026-01-01T00:00:00.000Z";

interface NativeRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}
interface NativeResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}
export interface FakeGist {
  id: string;
  owner: string;
  ownerId?: number;
  updatedAt: string;
  content: string;
  /** False for a gist that has nothing to do with Asterism. */
  sync?: boolean;
  isPublic?: boolean;
}

export const syncContent = (over: object = {}): string =>
  JSON.stringify({
    schemaVersion: 1,
    updatedAt: T1,
    tastemakers: [],
    removedTastemakers: [],
    excludedTastemakers: [],
    decisions: [],
    decisionAnnotations: [],
    tasteMemory: { summary: "", preferences: [], updatedAt: T1 },
    collections: [],
    usageStatus: [],
    ...over,
  });

const answer = (status: number, body: unknown, headers: Record<string, string> = {}): NativeResponse => ({
  status,
  headers,
  text: JSON.stringify(body),
});

export class NativeGithub {
  /** Token to login. A token that is not listed is refused with 401. */
  accounts: Record<string, string> = {};
  accountIds: Record<string, number> = {};
  accountChecks = 0;
  gists: FakeGist[] = [];
  /** What the next device sign-in hands out. */
  nextToken = "";
  /** The reader has not entered the code yet. */
  codePending = false;
  /** Answers instead of the gist API; "offline" fails like a missing connection. */
  refuse: ((request: NativeRequest) => NativeResponse | "offline" | null) | null = null;
  /** Answers instead of the account check only. */
  refuseAccount: ((token: string) => NativeResponse | "offline" | Promise<NativeResponse> | null) | null = null;
  /** Creates the gist but loses the answer. */
  loseCreateAnswer = false;
  /** Holds every gist answer until it resolves. */
  gate: Promise<void> | null = null;
  calls: string[] = [];
  /** The pages of the list that were asked for. */
  pages: number[] = [];
  uploads: string[] = [];
  unexpected: string[] = [];

  private accountId(login: string): number {
    return [...new Set(Object.values(this.accounts))].indexOf(login) + 1;
  }

  private describe({ id, owner, ownerId = this.accountId(owner), updatedAt, content, sync = true, isPublic = false }: FakeGist) {
    const name = sync ? SYNC_FILE : "notes.md";
    return {
      id,
      owner: { id: ownerId },
      public: isPublic,
      description: sync ? "Asterism sync" : "Notes",
      created_at: T1,
      updated_at: updatedAt,
      html_url: `https://gist.github.com/${owner}/${id}`,
      files: { [name]: { filename: name, content } },
    };
  }

  async handle(request: NativeRequest): Promise<NativeResponse | "offline"> {
    const { url, method = "GET", body } = request;
    if (url === "https://github.com/login/device/code") {
      return answer(200, {
        device_code: "device",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        interval: 1,
        expires_in: 90,
      });
    }
    if (url === "https://github.com/login/oauth/access_token") {
      if (this.codePending) return answer(200, { error: "authorization_pending" });
      return answer(200, { access_token: this.nextToken, token_type: "bearer", scope: "read:user,gist" });
    }
    const header = Object.entries(request.headers ?? {}).find(([name]) => name.toLowerCase() === "authorization");
    const token = (header?.[1] ?? "").replace(/^Bearer /, "");
    const login = this.accounts[token];
    const ownerId = this.accountIds[token] ?? this.accountId(login);
    if (url === "https://api.github.com/user") {
      this.accountChecks++;
      const refused = this.refuseAccount?.(token);
      if (refused) return refused;
      // Every sign-in of an account has its number.
      return login ? answer(200, { login, id: ownerId }) : answer(401, {});
    }
    const { origin, pathname, searchParams } = new URL(url);
    if (origin !== "https://api.github.com" || !/^\/gists(\/|$)/.test(pathname)) {
      this.unexpected.push(`${method} ${url}`);
      return answer(404, {});
    }
    this.calls.push(`${method} ${pathname}`);
    await this.gate;
    const refused = this.refuse?.(request);
    if (refused) return refused;
    if (!login) return answer(401, { message: "Bad credentials" });
    if (pathname === "/gists" && method === "GET") {
      const page = Number(searchParams.get("page") ?? 1);
      this.pages.push(page);
      const own = this.gists.filter((gist) => (gist.ownerId ?? this.accountId(gist.owner)) === ownerId);
      return answer(
        200,
        own.slice((page - 1) * 100, page * 100).map((gist) => this.describe(gist)),
        own.length > page * 100 ? { Link: '<https://api.github.com/gists?per_page=100>; rel="next"' } : {},
      );
    }
    if (method === "POST") {
      const content = JSON.parse(body!).files[SYNC_FILE].content as string;
      this.uploads.push(body!);
      const gist = { id: "c".repeat(32), owner: login, ownerId, updatedAt: T1, content };
      this.gists.push(gist);
      return this.loseCreateAnswer ? "offline" : answer(201, this.describe(gist));
    }
    // Whoever knows the address of a secret gist can read it, as on GitHub.
    const gist = this.gists.find(({ id }) => pathname === `/gists/${id}`);
    if (!gist || (method === "PATCH" && (gist.ownerId ?? this.accountId(gist.owner)) !== ownerId)) return answer(404, {});
    if (method === "PATCH") {
      this.uploads.push(body!);
      gist.content = JSON.parse(body!).files[SYNC_FILE].content;
    }
    return answer(200, this.describe(gist));
  }

  /** Call before the first `goto`. */
  async install(
    page: Page,
    seed: { token?: string; theme?: string; locale?: string; state?: object; envToken?: boolean },
  ): Promise<void> {
    await page.route("**/*", (route) => {
      const { hostname, protocol } = new URL(route.request().url());
      return ["127.0.0.1", "localhost"].includes(hostname) || !protocol.startsWith("http")
        ? route.continue()
        : route.abort();
    });
    await page.exposeFunction("nativeGithubRequest", (request: NativeRequest) => this.handle(request));
    await page.addInitScript(
      ({ token, theme, locale, state, envToken }) => {
        localStorage.setItem("asterism_theme", theme);
        localStorage.setItem("asterism_ui_language", locale);
        if (state && !localStorage.getItem("asterism_v2_state_fallback")) {
          localStorage.setItem("asterism_v2_state_fallback", JSON.stringify(state));
        }
        // The shell's state.json. Without it the app would take each start for one after a data loss.
        const stateFile = "test:native-state";
        if (state && !localStorage.getItem(stateFile)) localStorage.setItem(stateFile, JSON.stringify(state));
        const key = "test:github-token";
        if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, token);
        Object.assign(window, {
          __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
          __TAURI_INTERNALS__: {
            transformCallback: () => 0,
            invoke: async (command: string, args: Record<string, unknown> = {}) => {
              if (command === "desktop_bootstrap") return { available: true, hasGithubToken: envToken };
              if (command === "storage_load_state") return JSON.parse(localStorage.getItem(stateFile) ?? "null");
              if (command === "storage_save_state") {
                localStorage.setItem(stateFile, JSON.stringify(args.value));
                return null;
              }
              if (command === "secret_get") return args.key === "github_token" ? sessionStorage.getItem(key) : "";
              if (command === "secret_set" && args.key === "github_token") {
                sessionStorage.setItem(key, String(args.value));
              }
              if (command === "desktop_http_request") {
                const send = Reflect.get(window, "nativeGithubRequest") as (request: unknown) => Promise<unknown>;
                const response = await send(args.req);
                if (response === "offline") throw new Error("network unreachable");
                return response;
              }
              return null;
            },
          },
        });
      },
      { token: "", theme: "light", locale: "zh-TW", state: null, envToken: false, ...seed },
    );
  }
}
