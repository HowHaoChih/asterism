# Asterism Architecture (v0.1.x)

Asterism is a **local-first** application with one platform-independent TypeScript core and one React interface. The same code runs in a browser, behind a localhost-only development server, and inside a **Tauri v2** desktop shell. This document describes the layers, the security boundaries between them, and the rules for storage, sync and localization. For a product overview, see the [README](../README.md).

## 1. Layered Cross-Platform Architecture

```text
apps/web (React 19 + Vite 8 + Tailwind CSS 4)
   ├── server/local-bridge.ts   Localhost-only Vite dev/preview middleware (/api/local/bootstrap, /api/local/proxy)
   ├── src/adapters/index.ts    Runtime selection: Tauri desktop adapter when window.__TAURI_INTERNALS__ exists
   ├── src/adapters/bridge.ts   BridgeHttpPort (proxy + static fetch fallback) + file-based local credentials
   ├── src/adapters/browser.ts  IndexedDB StoragePort (sliced state, CAS, recovery slots) + localStorage SecretPort
   ├── src/adapters/tauri.ts    TauriHttpPort / TauriStoragePort / TauriSecretPort + desktop bootstrap
   ├── src/i18n/                Lazy locale loader, 5-locale dictionaries, core error-code translation
   ├── src/build/               phosphorWeights and fontScale Vite plugins
   ├── src/components/         Sidebar, TriageDrawer, MarkdownReader, CommandPalette (Cmd/Ctrl+K), QuickCaptureModal,
   │                           ShareCardDialog, TastePassportDialog, WeeklyDigestModal, SafetyConfirmDialog,
   │                           plus the lazy-loaded studios and drawer sections (§4.4)
   ├── src/store/              useAsterism + star manager modules (useStarManager, starManager,
   │                           starCollections, githubStarSync, digestExport), githubFollowSync,
   │                           offlineSyncQueue / syncQueueStore, starHistory, sync/starter-pack state
   └── src/                     Observatory UI & store (useAsterism)
   │
   ▼
packages/core (Zero-DOM, platform-agnostic TypeScript)
   ├── signals.ts           Tier-0 deterministic rules (consensus, gems, taste diff, trending, health, fingerprint, event index)
   ├── github.ts            CORS-compatible GitHub REST client + ETag caching + rate-limit guard + bounded sync
   ├── graphql.ts           GraphQL batch hydration (avatars, repo freshness, breakout detection) + library metadata hydration
   ├── embeddings.ts        Local semantic vectors: sparse/dense similarity, similar repos, tool clustering, Ollama embeddings
   ├── smartLists.ts        Dynamic smart-list rules, usage stages (inbox / want-to-try / using / reference), list counting
   ├── autoTagger.ts        Rule-based and LLM batch auto-tagging with per-tag evidence
   ├── releaseRadar.ts      Release version radar: semver parsing, impact classification, batched release scan
   ├── signalWatchlistEngine.ts  Watch rules over new signals: prioritized, deduplicated, sanitized alerts in 5 locales
   ├── notesJournalSearch.ts  Full-text search over personal notes and reading goals: safe highlight segments, open checklist items
   ├── librarySearch.ts     Structured library query parser (lang:, #tag, list:, stars:, is:, has:, status:, @curator) + ranked full-text search
   │                        + optional local hybrid semantic search, similar starred repos
   ├── gistSync.ts          Private Gist sync payload build/merge/validate, secret scanning and redaction
   ├── gistSyncPreview.ts   Row-by-row comparison of two Gist sync payloads, before anything is written
   ├── githubListsSync.ts   Two-way, merge-only sync with native GitHub Star Lists (GraphQL)
   ├── syncQueue.ts         Offline outbox: coalescing, backoff, dead letters
   ├── weeklyBrief.ts       Deterministic weekly brief in 5 locales, validated AI edit, Markdown
   ├── starHistory.ts       Daily star snapshots, growth rates, sparkline geometry
   ├── savedViews.ts        Saved Smart Views: named live queries and view suggestions
   ├── awesomeExport.ts     Public Awesome List and profile README generator
   ├── feedExport.ts        Obsidian / Logseq note, Atom 1.0 feed and OPML 2.0 exports
   ├── curationRules.ts     Declarative auto-curation rules: match, suggest, batch preview, templates
   ├── collectionBundle.ts  Portable Collection Bundle export and import preview
   ├── curatorInsights.ts   Curator early-scout score, keep rate, overlap pairs, portfolio summary
   ├── (more engines)       Evaluation, reading, review, import, export and transparency engines (§4.4)
   ├── http.ts              Shared header helpers, Retry-After parsing, auth-header detection
   ├── errorCodes.ts        Stable locale-independent error / progress / storage codes + params
   ├── llm.ts               Multi-protocol native LLM client (5 protocols) + verified presets + error classification
   ├── i18n.ts              Supported locales, labels, normalization
   ├── agent/
   │   ├── runtime.ts       Bounded ReAct tool-use loop (maxSteps, maxToolCalls, timeout, fallback)
   │   ├── tools.ts         Grounded repo inspection tools (README, manifest, commits, user library)
   │   ├── triage.ts        Tier-2 Deep Repo Triage Agent (grounded brief + evidence citations)
   │   ├── reflection.ts    Taste Reflection Agent (editable human-in-the-loop TasteMemory)
   │   └── messages.ts      Localized heuristic brief / trace prose (5 locales)
   ├── demo/                Lazy snapshot loader, snapshot JSON, curated seed, fingerprint helpers
   └── ports.ts             Boundary interfaces: StoragePort, HttpPort (+ HttpAuthHint), SecretPort
   ▲
   │
apps/desktop (Tauri v2 shell, Rust backend in src-tauri/)
   ├── src-tauri/src/http.rs           desktop_http_request: reqwest + per-hop SSRF guard + cancel support + write allowlist
   ├── src-tauri/src/security.rs       URL/IP/redirect validation + credential scope rules + env allowlist
   ├── src-tauri/src/storage.rs        storage_*: atomic state.json + LRU-bounded cache JSON in app data dir, revision CAS
   ├── src-tauri/src/secrets.rs        secret_*: OS Keychain via keyring
   ├── src-tauri/src/follow_config.rs  follow.json discovery + profile/env metadata
   ├── src-tauri/src/tray.rs           System tray: unread summary tooltip, navigation/sync menu, click to show, close-to-tray
   ├── src-tauri/src/notifications.rs  Native signal notifications with sanitized text
   ├── src-tauri/src/badge.rs          Unread count in the native window title
   ├── src-tauri/src/opener.rs         System browser link opening, public http/https hosts only
   ├── src-tauri/src/theme.rs          Native title bar theme (dark / light / system)
   ├── src-tauri/src/shortcut.rs       Optional global show/hide shortcut
   ├── src-tauri/src/diagnostics.rs    Open the app data folder, read-only runtime info with the home path redacted
   ├── src-tauri/src/window_state.rs   Saved window geometry
   └── src-tauri/src/lib.rs            desktop_bootstrap, desktop_ollama_models, single instance, command registration
```

### Swapping Static Web → Local Bridge → Desktop Native (Tauri v2)

All platform I/O crosses three minimal interfaces in [`packages/core/src/ports.ts`](../packages/core/src/ports.ts):

| Port | Static Web Mode (GitHub Pages / any static host) | Local Web Mode (`pnpm dev` / `pnpm start`) | Desktop Native (`apps/desktop`, Tauri v2) |
| --- | --- | --- | --- |
| `StoragePort` | `BrowserStoragePort`: IndexedDB `asterism_v2` (sliced `state/primary` + `section:*`, revision CAS, recovery slots) + `localStorage` fallback | Same `BrowserStoragePort` | `TauriStoragePort`: atomic JSON `state.json` + `cache/<fnv1a64>.json` via `storage_*`, with the webview IndexedDB kept as a mirror/fallback |
| `HttpPort` | `FetchHttpPort` (CORS-friendly APIs) | `BridgeHttpPort` → `/api/local/proxy` when proxying is allowed; falls back to `FetchHttpPort` (zero CORS limits only while proxying, server-side env auth) | Rust `reqwest` via `desktop_http_request` (`TauriHttpPort`, no CORS, SSRF guard, native env credential injection) |
| `SecretPort` | Browser `localStorage` under `asterism_secret_*` (never exported) | Local env vars (server-side only) + optional manual override in `localStorage` | OS Keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service) via `keyring` (`secret_*`), with webview `localStorage` fallback if the keychain command fails |

[`apps/web/src/adapters/index.ts`](../apps/web/src/adapters/index.ts) selects the runtime once at startup: when `window.__TAURI_INTERNALS__` is present it binds the ports to [`apps/web/src/adapters/tauri.ts`](../apps/web/src/adapters/tauri.ts) and marks the document with `document.documentElement.dataset.runtime = "desktop-native"`. The `tauri.ts` adapter module is part of the normal web bundle, but `@tauri-apps/api/core` is imported lazily in `loadTauriInvoke()`, so a plain browser never loads or calls the Tauri API. Static web and local-bridge builds otherwise keep their existing adapters.

## 2. Multi-Protocol Native LLM Engine

[`packages/core/src/llm.ts`](../packages/core/src/llm.ts) exposes a single unified `LlmClient.complete({ messages, tools, temperature, maxTokens, responseFormatJson, timeoutMs, signal })` interface backed by five native protocol adapters, all with full multi-turn tool-calling support:

| Protocol (`LlmProtocol`) | Endpoint | Auth Header | Tool-Calling Format |
| --- | --- | --- | --- |
| `openai-responses` | `POST {baseUrl}/responses` | `Authorization: Bearer` | Flattened `tools`, `function_call` / `function_call_output`, `instructions` + `input`, `max_output_tokens` |
| `openai-chat` | `POST {baseUrl}/chat/completions` | `Authorization: Bearer` | OpenAI `tools` / `tool_calls` / `role: "tool"` (DeepSeek, MiniMax, OpenRouter, xAI, Groq, custom) |
| `anthropic` | `POST {baseUrl}/v1/messages` (or `/messages`) | `x-api-key` + `anthropic-version: 2023-06-01` | Top-level `system`, `input_schema`, `tool_use` / merged `tool_result` user turns |
| `gemini` | `POST {baseUrl}/models/{model}:generateContent` | `x-goog-api-key` | `systemInstruction`, `functionDeclarations` (`parametersJsonSchema`), `functionCall` / `functionResponse`, verbatim `thoughtSignature` echo |
| `ollama` | `POST {baseUrl}/api/chat` (+ `/api/tags` discovery) | *(none required)* | Native object `function.arguments` and `tool_name` responses |

`LlmConfig.apiKeyEnv` allows binding any preset or custom endpoint to an environment variable name (matching `config/follow.json`'s `api_key_env` convention) so keys stay out of browser state and exported backups. Requests are retried on retryable HTTP statuses with `Retry-After`/backoff and a cancellable wait, and failed calls surface `LlmClientError` with a kind (`auth`, `quota`, `network`, `config`, `other`).

### Provider notes and i18n

Core ships only the provider preset id/configuration (`LLM_PROVIDER_PRESETS`); the localized provider notes live in the web catalogue under `provider.note.<presetId>` and are read via `getProviderNote(locale, presetId)`.

## 3. Local Environment & Proxy Bridge

When running locally via Vite dev (`pnpm dev`) or preview (`pnpm start` / `pnpm --filter @asterism/web preview`, port 4173), [`apps/web/server/local-bridge.ts`](../apps/web/server/local-bridge.ts) mounts two localhost-only endpoints:

- **`GET /api/local/bootstrap`**:
  - Scans `process.env` for known LLM env vars (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `DEEPSEEK_API_KEY`, `MINIMAX_API_KEY`, `OPENROUTER_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `ASTERISM_LLM_API_KEY`) plus any `api_key_env` referenced in `config/follow.json`. GitHub presence is reported separately as `hasGithubToken` (`GITHUB_TOKEN` or `GH_TOKEN`).
  - Optionally probes local Ollama (`OLLAMA_HOST` / `OLLAMA_BASE_URL` or `http://127.0.0.1:11434/api/tags`, 800 ms timeout, loopback-only normalization) to list installed models.
  - Returns **only metadata and env var names** (`{ available, detectedEnvVars, hasGithubToken, followConfig, ollamaModels }`) — **zero raw secret values** ever reach the browser.
  - `config/follow.json` parsing is cached and invalidated by `mtimeMs`/size changes. Its `gems` section does not support `exclude_impractical`; that filter is set in the app.
- **Environment loading**: neither the local bridge nor the desktop shell loads `.env` files automatically. Both read the process environment (`process.env` / `std::env::var`) of whatever starts them; `.env.example` is a reference checklist and `.env`, `.env.local`, `.env.*.local` are gitignored as a safety net. `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS=1` is the explicit opt-in for sending official provider keys to custom origins; `ASTERISM_FOLLOW_CONFIG` is desktop-only and sets an explicit `follow.json` path.
- **`POST /api/local/proxy`**: proxies LLM and GitHub API requests from the local browser to upstream APIs, injecting server-side credentials from `process.env` when no manual browser override is supplied, eliminating browser CORS issues.

### Security Boundaries

1. **Strict Host/Origin/Fetch-Site Enforcement**: Rejects any request whose `Host` is not `localhost` / `127.0.0.1` / `[::1]`, or whose `Origin` / `Sec-Fetch-Site` indicates a cross-site request (`HTTP 403`).
2. **SSRF & Metadata IP Protection**: Allows only `http:` / `https:` targets with no embedded credentials, blocks RFC1918 private networks, loopback, link-local / cloud metadata IPs (`169.254.*`, `fe80::/10`, `metadata.google.internal`, etc.), CGNAT, ULA, unspecified, multicast, and IPv4-mapped IPv6. It also blocks documentation and benchmarking ranges, and private addresses embedded in IPv6 transition formats such as NAT64 and 6to4. DNS is resolved first, every returned address is checked, and the connection is **pinned** to those addresses (`fetchPinned`), so a second lookup cannot redirect it (DNS rebinding). Loopback Ollama (`:11434` or the normalized `OLLAMA_HOST` origin) is the sole exception.
3. **Scoped Credential Injection**: `github` auth is restricted strictly to `https://api.github.com`; `llm` auth only reads from the allowlisted LLM env var names (known list + `config/follow.json` `api_key_env`, never `GITHUB_TOKEN`/`GH_TOKEN`), and official provider keys stay bound to their official origins unless `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS=1` or `allow_official_key_on_custom_origin` is set. Generic `ASTERISM_*` keys are only sent to explicitly configured `follow.json` origins.
4. **Redirect & Response Safety**: Redirects are followed manually up to 3 hops, every hop is re-validated (URL + DNS), authenticated requests cannot downgrade to non-https, auth/cookie headers are stripped on cross-origin redirects, sensitive request headers are stripped, the request body is capped at 2 MB (8 MB for the allowlisted `/gists` backup writes, the same as the desktop proxy, see §4), streamed upstream responses at 8 MB, echoed secrets are redacted (`[REDACTED]`), and request timeouts default to 45 s (clamped 1–90 s).
5. **Static Deploy Degradation**: On static hosting, `/api/local/bootstrap` returns 404/non-JSON and `BridgeHttpPort` transparently falls back to `FetchHttpPort`.

## 4. Desktop Native (Tauri v2)

[`apps/desktop`](../apps/desktop/README.md) wraps the same `apps/web` UI in a Tauri v2 shell.
The native adapters invoke Rust directly. `build.rs` selects the app manifest for the Cargo target,
and `capabilities/desktop.json` grants 33 native commands on desktop while
`capabilities/mobile.json` grants the 21 shared commands on Android and iOS.
The table identifies the 12 desktop-only commands.
`capabilities/android-share.json` adds one Android-only command and share event subscriptions.

| Command | Port / purpose | Module |
| --- | --- | --- |
| `desktop_http_request`, `desktop_http_cancel` | `HttpPort`: native `reqwest` client, manual per-hop redirect validation, request cancellation by id | `http.rs`, `security.rs` |
| `storage_load_state`, `storage_save_state`, `storage_get_cache`, `storage_set_cache` | `StoragePort`: `state.json` + `cache/<fnv1a64>.json`, atomic writes, revision CAS via `expected_revision` | `storage.rs` |
| `list_state_backups`, `read_state_backup`, `create_state_backup`, `restore_state_backup` | Rotating snapshots of `state.json`, addressed by id | `backup.rs`, `storage.rs` |
| `open_backups_folder` | Desktop only. Opens `backups/` in the file manager | `backup.rs` |
| `get_storage_health` | Read-only counts and sizes of the state (and its revision), snapshots, HTTP cache and leftover temp files, without paths, file names or content | `diagnostics.rs`, `storage.rs` |
| `compact_storage` | Removes cached responses unused for 30 days (adjustable from 1 to 365), orphaned temp files and surplus snapshots, and returns counts and sizes only | `compaction.rs`, `storage.rs` |
| `export_markdown_vault` | Writes a notes vault as Markdown files to a new folder in `<app_data_dir>/exports/`; relative paths, sizes and counts are checked before anything is written, and only the folder name, file count and size are returned | `vault_export.rs` |
| `get_sync_folder_status`, `configure_sync_folder`, `read_sync_folder`, `write_sync_folder` | Desktop only. Local directory binding, file status, read and compare-before-replace for the Gist-format snapshot; conflict copies are marked locally | `sync_folder.rs` |
| `pick_sync_folder` | macOS only. Native folder selection and validation for the Sync Folder path draft | `sync_folder.rs` |
| `open_export_folder` | Desktop only. Opens one exported vault in the system file manager; takes the folder name inside `<app_data_dir>/exports/`, refuses paths, files and links, and returns nothing | `export_folder.rs` |
| `export_diagnostics_report` | Version, platform, storage health and the last 50 native errors as JSON for a public issue; the errors are redacted and kept in memory only | `diagnostics.rs` |
| `secret_get`, `secret_set`, `secret_clear` | `SecretPort` uses the desktop OS keychain, Android Keystore or iOS process memory | `secrets.rs`, `android_secrets.rs` |
| `desktop_bootstrap` | Local capability metadata, including the runtime, platform, tray, shortcut, available env var names, follow config and detected Ollama models. Mobile reports `mobile-native` and skips Ollama discovery | `lib.rs`, `follow_config.rs` |
| `desktop_ollama_models` | Desktop only. Probes local Ollama models | `lib.rs` |
| `desktop_set_window_badge` | Desktop only. Unread signal count in the native window title | `badge.rs` |
| `desktop_open_external_url` | Opens validated `http`/`https` links to public hosts in the system browser through the Rust opener plugin | `opener.rs` |
| `desktop_notify_signals` | Native OS notification for opted-in watchlist alerts, with sanitized text and an Android permission check | `notifications.rs` |
| `take_pending_share_intent` | Android only. Returns and clears the pending Quick Capture draft received by the Android share activity | `share_intent.rs` |
| `desktop_set_window_theme` | Desktop only. Keeps the native title bar in step with the light/dark theme | `theme.rs` |
| `desktop_set_tray_summary` | Desktop only. Unread count and optional status in the tray tooltip, cleaned and cut to 120 UTF-16 units | `tray.rs` |
| `desktop_open_data_dir` | Desktop only. Opens the app's own data folder in the system file manager; takes no path | `diagnostics.rs` |
| `desktop_set_global_shortcut` | Desktop only. Registers, replaces or clears one validated system-wide shortcut that shows or hides the window; none is registered by default | `shortcut.rs` |
| `desktop_runtime_info` | Read-only version, platform, data folder, tray and shortcut facts, without environment variables, tokens or keys; the home folder is shown as `~` | `diagnostics.rs` |

The desktop shell also owns the **system tray** (`tray.rs`): the tray icon carries a live unread summary in its tooltip, and a left click always shows and focuses the main window. It never hides it: hiding happens by closing the window, which keeps the app alive in the tray (the macOS Dock reopens the main window). If no tray is available, closing the window quits the app. The tray menu shows the window, opens Explore, Library or People, starts a star sync, or quits; navigation and sync reach the webview as the `asterism:tray-action` event. The app is **single-instance**: a second launch exits and brings the running window to the front.

### Desktop storage and multi-window behavior

- **Files**: under `<app_data_dir>/` (`dev.asterism.desktop`): `state.json` holds the revision envelope `{ __asterismEnvelope: 1, revision, savedAt, state }`; `cache/<fnv1a64(key)>.json` holds one `{ key, entry }` document per HTTP cache key. Legacy raw state documents are still accepted on read; new writes use the envelope.
- **Atomic writes**: every write goes to a sibling temp file (`.state.json.<pid>.tmp`), is `fsync`ed, then atomically renamed over the target under a process-wide write mutex; single documents are capped at 64 MB.
- **HTTP cache limits**: the native cache holds at most 2,000 entries, 128 MiB in total and 4 MiB per entry. The least recently used entries are evicted first. The file modification time records the last use, so the order survives a restart without an index file. An entry above the size limit is not cached, which only means a later miss.
- **Revision CAS**: `storage_save_state` accepts `expected_revision` (the revision this window last read or wrote) and checks under the write lock: if the stored revision is newer than expected, it returns an error prefixed `storage_conflict` without touching the file; the stored revision may never go backwards. `TauriStoragePort` maps that prefix to `StorageConflictError` (`code: "storage_conflict"`).
- **State backups**: `backups/` holds the five newest snapshots of `state.json`. A save first snapshots the state it replaces if the newest snapshot is at least a day old, or at least a minute old when the new state is less than half the size of the old one. Each snapshot is written atomically, and older ones are removed only after that.
- **Restore**: a restore runs under the store lock and snapshots the current state first, so it can be undone. The restored state gets a revision one above both the snapshot's and the highest one seen in this session, so a window with older data gets a `storage_conflict` instead of saving over it. The UI previews a restore with `read_state_backup`, and reloads after it.
- **Compaction**: `compact_storage` runs under the store lock, so it never meets a running state, cache or backup write. Temp files younger than an hour stay, because the window geometry is written without that lock. `state.json` is never touched.
- **Notes vault export**: `exports/<title>-<UTC time>/` holds one exported vault. The files are written to a hidden staging folder in `exports/`, which is renamed once all of them are there, so a vault is complete or absent. The app never reads, changes or removes a finished export; `open_export_folder` only shows it in the file manager.
- **Mirror and fallback**: after a successful native save, the port also mirrors the state into the webview's IndexedDB (`BrowserStoragePort`), so a wiped/absent app data directory does not lose data. On load it reads both native `state.json` and the webview copy, keeps the newer one (`savedAt`, then `revision`, then enveloped preference) and writes it back to native if the webview copy won. If a native command fails, state/cache fall back to IndexedDB.
- **Conflict flow**: when another window/instance committed a newer `state.json`, the refused save does not overwrite anything. The webview saves its unsaved snapshot as a recovery backup (in IndexedDB), pauses autosave, keeps a persistent error toast with reload/export actions, and the user can export/discard recovery backups in Settings → Local Data. Recovery backups are never auto-merged.
- **Desktop secrets**: `secret_*` uses the OS keychain. Manually entered secrets can fall back to webview `localStorage` (`asterism_secret_*`) when a keychain command fails. OAuth sign-in requires a successful keychain write. Once a value is stored in the keychain, any stale webview `localStorage` copy is cleared.

Desktop security boundaries mirror and extend the Local Bridge rules:

1. **SSRF guard with per-hop redirect validation**: only `http:` / `https:` targets are allowed and URLs with embedded credentials are refused. Blocks RFC1918, loopback, link-local and cloud metadata (`169.254.*`, `metadata.google.internal`), CGNAT, IPv6 ULA/link-local, IPv4-mapped IPv6, multicast, and `.local` / `.localhost` / `.internal` hosts. Local Ollama on port `11434` (or loopback `OLLAMA_HOST`) is the sole exception, and every redirect hop is re-validated. As in the local bridge, each connection is **pinned** to the addresses that passed the check (`hop_client`). Both runtimes test these rules against [`shared/security-vectors.json`](../shared/security-vectors.json).
2. **Scoped GitHub token**: `GITHUB_TOKEN` / `GH_TOKEN` are injected only for `https://api.github.com`.
3. **Scoped LLM keys**: only allowlisted provider env vars plus `api_key_env` names from `follow.json`; `GITHUB_TOKEN` can never be used as an LLM key, and a key is injected only for an origin bound to that variable by a built-in preset or `follow.json` profile.
4. **No raw env secrets in the webview**: bootstrap exposes names/booleans only; a caller-supplied key (Settings manual mode) takes precedence and is never combined with env injection. Native policy rejections (SSRF, credential scope) surface as errors and never fall back to webview `fetch`.
5. **Least-privilege IPC**. The target app manifest makes each command opt-in. Only the desktop capability grants tray event subscriptions. The opener and notification plugins are called by Rust, and the opener's script injection is disabled.
6. **TLS**. Desktop verifies HTTPS with the OS trust store. Android and iOS configure rustls with ring and bundled WebPKI public roots, bypassing the platform verifier and AWS-LC. The HTTP adapter still validates and pins each redirect hop.
7. **Mobile secrets**. The Android `SecretBackend` calls a Rust-only Tauri plugin that encrypts each allowlisted credential with Android Keystore AES-GCM. Ciphertext is atomically replaced in the private no-backup directory. iOS credentials live in process memory. The mobile adapter propagates storage errors without a webview storage fallback.
6. **Strict API endpoint write allowlist**: besides plain reads, exactly four kinds of request are accepted on `https://api.github.com`:
   - `PUT` / `DELETE` `/user/starred/{owner}/{repo}`: star on keep; unstar on undo or after confirmation.
   - `PUT` / `DELETE` `/user/following/{username}`: follow or unfollow tracked people.
   - `POST /gists` and `PATCH /gists/{id}`: create or update the secret-free private sync Gist.
   - `POST /graphql`: batched avatar and repository freshness, the release radar, and opt-in two-way sync with native Star Lists.

   API writes require an exact HTTPS URL and refuse redirects, traversal, query strings, fragments and method-override headers. GitHub credentials are injected only for `api.github.com`. The local bridge and the native Rust proxy both parse every `/graphql` body without extra dependencies. Read-only `query` operations pass. The only mutations allowed are the Star Lists fields `createUserList` and `updateUserListsForItem` (checked after resolving aliases and expanding fragments), with the read-only introspection field `__typename` accepted alongside them. Every other mutation, every `subscription` and every malformed document is refused. Both suites run the same GraphQL cases.

   GitHub device authorization is a separate user-initiated flow. Core requests a device code and polls GitHub over the exact HTTPS OAuth POST endpoints `github.com/login/device/code` and `github.com/login/oauth/access_token`, without any existing credentials. Core enforces the server interval, backoff, expiry and cancellation. Desktop and Android use the native HTTP port with DNS validation and pinning. The browser can use the optional personal Worker for both POSTs. The app verifies the resulting credential at `api.github.com/user` and uses the existing platform credential store. No OAuth backend or client secret is needed.
7. **CSP**: `connect-src` is limited to `'self'` and IPC, so all network traffic must go through the native port; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and `frame-ancestors 'none'` are also set. Devtools are disabled in the window config and the `tauri` crate's `devtools` feature is not enabled.
8. **Request size**: the limits match the local bridge. Request bodies are capped at 2 MB. Only the allowlisted Gist backup writes (`POST /gists`, `PATCH /gists/{id}`) may be up to 8 MB. Responses are capped at 8 MB.
9. **External links**: `opener.rs` accepts only `http`/`https` URLs of at most 4 KB (4,096 bytes) with a public host. It refuses loopback, private-network, link-local and cloud metadata addresses, single-label names, private suffixes such as `.lan`, embedded credentials, percent-encoded hosts, backslashes, whitespace, and control, invisible and bidirectional characters. Hosts are checked as written, without a DNS lookup.
10. **Text that leaves the app**: `tray.rs` removes control and bidirectional override characters from the status and never cuts inside a character. `diagnostics.rs` replaces the home folder with `~` and the account name in another user's profile with `<user>`.

## 4.1 Star Manager Engines

The Star Manager turns the merged set of *all* GitHub Stars and the Asterism collection into one working shelf. The heavy lifting lives in `packages/core`, so the same rules run on the web and on the desktop.

| Module | Responsibility |
| --- | --- |
| `graphql.ts` | Batches avatar and repository metadata through the GitHub GraphQL API (`GRAPHQL_BATCH_SIZE = 40`, hydration capped at `DEFAULT_HYDRATE_MAX_REPOS = 400`), keeps a freshness patch per repository including `hasSecurityPolicy` (`isSecurityPolicyEnabled`), asks for the policy alone on repositories whose other fields came from REST, and detects repos that broke out of their usual star band. |
| `embeddings.ts` | Computes local semantic vectors (sparse feature vectors with IDF weights, or dense vectors from an Ollama embedding endpoint), ranks similar repositories by cosine similarity, and clusters tools that belong together. No embedding leaves the machine. |
| `smartLists.ts` | Declarative rules for dynamic lists (untagged, recently active, my toolbox, want to try, with notes, stale, archived) plus the per-repository usage stage (`inbox`, `want-to-try`, `using`, `reference`) and list counting. |
| `autoTagger.ts` | Deterministic tag rules first (`topic`, `language`, `description`, `name`, `curated-list` evidence), optional LLM tagging in batches of `AUTO_TAG_LLM_BATCH_SIZE = 10`, tag canonicalization against the existing vocabulary, and cancellable progress. |
| `releaseRadar.ts` | Scans releases for the tracked repositories in batches of `RELEASE_RADAR_BATCH_SIZE = 30` with `RELEASE_RADAR_REST_CONCURRENCY = 3`, parses semver tags, classifies the impact (`major`, `minor`, `patch`, `prerelease`, `initial`) and keeps a release excerpt. With a token, the same GraphQL request also reads the 20 newest releases without their notes, and up to 6 of them are stored per repository so that `releaseCadencePlanner.ts` can work out release intervals. An anonymous scan only reads the latest release. |
| `librarySearch.ts` | Parses the structured library query language — `lang:`/`language:`, `#tag`, `list:`, `stars:` (with `>`/`>=`/`<`/`<=`), `is:`, `has:`, `status:`, `@curator`, `-` negation — and runs a ranked full-text search over name, description, topics, notes, tags, summary and brief. With the `semantic` option it adds repositories related in meaning after the exact matches (at most 50, score 0.45 or higher by default); filters, negated terms and quoted phrases still apply literally. `findSimilarStarredRepos` ranks the library against one repository and names the shared concepts. Both use the local word statistics of `embeddings.ts`, without a model or network request. The command palette uses the hybrid search, and the similar tools of the deep reading drawer come from `findSimilarStarredRepos`. |
| `gistSync.ts` | Builds, validates and merges the private Gist sync payload (tastemakers, decisions, annotations, taste memory, collections, usage stages, smart lists, saved views, curation rules, star history, and from the sync dialog the reading queue, smart collections and interface preferences), redacts credentials and local paths (also when invisible characters split them), refuses the upload if the final scan still finds one, and applies the merged result on pull. The merge works on the local and the remote copy: tags and collection contents are united, notes are never dropped, other fields follow the newest change, and removals travel as timestamped tombstones. Tombstones cover people, collections, saved views, undone decisions, removed tags and collection members, so a stale device cannot bring a removed item back unless it was changed after the removal. Requests can only go to `https://api.github.com/gists`. Writes always send `public: false`, and a Gist is read or updated only if GitHub reports it as private. The web app pulls and merges the Gist before every push. |
| `gistSyncPreview.ts` | Compares two sync payloads by section (only here, only in the Gist, changed, conflict), counts what a merge, push or pull would do to each side, and lists the notes and reading goals that would be replaced. Used by the Gist sync dialog, so it loads with it. |
| `githubListsSync.ts` | Merges custom collections with native GitHub Star Lists over GraphQL. The merge is a union: nothing is removed on either side, and nothing is pushed unless the remote lists were read completely. |
| `savedViews.ts` | Saved Smart Views: stores only a named query in the library search syntax and evaluates it live, and suggests views from the library. |
| `awesomeExport.ts` | Renders a public Awesome List or a profile README block grouped by collection, language, topic or stage. The same library always gives the same bytes; credential-shaped text is redacted, and notes, stars and licenses are opt-in. |
| `feedExport.ts` | Exports the library as one Obsidian / Logseq note or an Atom 1.0 feed (RFC 4287), and the tracked curators as an OPML 2.0 subscription list. Control characters, credentials and local paths are removed from the text before it is shortened and escaped. Personal notes and AI verdicts only go into the Obsidian note, never into Atom or OPML. |
| `curationRules.ts` | Declarative "if a repository looks like this, suggest that" rules over language, stars, topics, keywords, license, curator count, push date and archive state. A match suggests tags, collections, a priority change (-30 to +30) or a cleanup flag; the engine never applies anything itself. A malformed condition discards its whole rule, and an unknown fact never matches. Up to 100 rules, a batch preview, and five built-in templates. The Library's Auto rules dialog previews the tags and lists, writes them only when the user applies, and can undo it; it does not apply priority changes or cleanup flags. |
| `collectionBundle.ts` | Builds and parses the portable `asterism.pack.v1` bundle as JSON or Markdown. Export copies an allowlist of public fields and redacts credentials. Import accepts at most 2 MiB and 500 repositories, never throws, and returns a preview before anything is written. |
| `curatorInsights.ts` | Pure analytics over tracked curators: the early-scout score (0-100, from who starred shared repositories first and by how much), smoothed keep rate, repositories only they starred, activity state (`active`, `cooling`, `dormant`), pairs with largely the same stars (Jaccard index and containment), and a portfolio summary with coverage and diversity. The curator insights panel in People shows the scores, keep rates, exclusive finds and overlapping pairs. |
| `curatorTrustSignals.ts` | Rates the tracked curators from their stars: originality, topic breadth, activity and type, plus the pairs that form an echo chamber and a diversity score for the whole network. |
| `topicGraph.ts` | Builds the topic galaxy: which topics and languages of the library appear together, their groups, the bridge topics and a fixed layout. The order of the input never changes the result. |
| `curationMilestones.ts` | Finds what was starred on this day in earlier years, the 1st, 10th, 100th, ... star, and projects that grew a lot after they entered the library. |

The web layer keeps the state and network side in `apps/web/src/store`: `useStarManager.ts` (actions and progress), `starManager.ts` (pure state transitions), `starCollections.ts` (custom collections and the unified star list), `githubStarSync.ts` (star/unstar on the GitHub account), `githubFollowSync.ts` (follow/unfollow), `offlineSyncQueue.ts` / `syncQueueStore.ts` (the outbox, see §7) and `digestExport.ts` (OPML 2.0, weekly Markdown digest, Obsidian frontmatter bundle, shareable Starter Pack).

## 4.2 Weekly Brief and Star History

- **Weekly brief** (`weeklyBrief.ts`, `components/WeeklyDigestModal.tsx`): `buildWeeklyBriefDeterministic` derives consensus, gems, rising topics, curators, releases and dormant saves from local data, with copy in all five locales. `synthesizeWeeklyBriefWithLlm` may rewrite only the headline and executive summary, and its text is discarded when it contains anything that cannot be traced back to those facts. `renderWeeklyBriefMarkdown` produces the Markdown for copy and download.
- **Star history** (`starHistory.ts`, `components/StarSparkline.tsx`): each sync records at most one `{date, stars}` observation per repository per UTC day, only for repositories GitHub returned in that sync. Up to 30 points are kept for each of up to 500 repositories. Nothing is interpolated or back-filled, and no curve is drawn below three points.
- **Daily brief** (`dailyBrief.ts`, `views/explore/DailyBriefHost.tsx`, `components/DailyBriefCard.tsx`): plans one local day from the library, the reading queue and the spaced reviews. It gives at most three actions, each about another project except the one that groups the due reviews, plus alerts for archived projects, major releases, missing maintenance and missing licenses. What the reader uses comes before what they want to read, and that before what is merely saved. Among equally urgent projects the day decides, so the same records and day always give the same brief. The engine learns whether a note exists, never its text, and the Markdown summary holds counts but no project names. It sends no request, and major releases are only known after a Release Radar check.

## 4.3 Reading and Sharing Surfaces

- **README reader** (`components/MarkdownReader.tsx`): parses Markdown into React elements and never injects HTML. Only `http` and `https` links become anchors; other schemes stay plain text. The source is cut at 40,000 characters.
- **Release notes reader** (`releaseNotesReader.ts`, `components/ReleaseNotesSection.tsx`, `store/githubReleaseNotesReader.ts`): opening the section reads the 20 latest releases of the project through `GitHubClient`, if live mode has a GitHub connection. Otherwise, or after a failure, the reader can paste a changelog or JSON, or open a file of at most 2 MiB. Notes become plain lines with only code and bold; HTML, images and link targets are dropped and credentials masked. Security, breaking, migration and deprecation notes are found by text rules in English, Chinese, Japanese and Korean, which can miss a note or mark one too many.
- **Quick Capture** (`quickCapture.ts`, `components/QuickCaptureModal.tsx`): finds the repositories in any pasted text, from a list of links to a Markdown article, and previews them. The ticked ones go to the library, to Explore or to the reading queue. Only the exact host `github.com` counts, names that may be no repository start unticked, and nothing is requested.
- **Share cards** (`components/shareCardSvg.ts`): builds a 1200×630 SVG as a string in one of three themes. Text is redacted, wrapped and escaped before it is drawn, and PNG export renders at 2×.
- **Taste Passport and curation momentum** (`components/TastePassportDialog.tsx`, `components/CurationMomentumCard.tsx`): a shareable profile card with an option to hide the account name, and a heatmap of the last 84 days. Both are drawn locally as SVG.

## 4.4 Evaluation, Reading and Review Engines

The engines below share one contract. They are pure TypeScript without DOM or I/O, use no model, and give the same result for the same input and reference time. Unknown facts stay unknown instead of counting as good or bad. Exports that contain project text mask anything shaped like a credential, while the summaries of the daily brief, the weekly review, the visit recap, the reading log and the sync budget hold only their own wording, numbers and dates. Each web surface is a lazy chunk that loads on first use.

| Area | Core modules | Where it appears |
| --- | --- | --- |
| Project evaluation | `repoVitalityScore.ts` (grade A+ to F), `supplyChainPosture.ts` (five fixed checks), `decisionScorecard.ts` (weighted comparison, ADR export), `decisionReviewScheduler.ts` (when to revisit a kept project) | Sections of the deep reading drawer; the scorecard is also a tab of the comparison dialog |
| Dependencies | `stackManifestMatcher.ts` (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`; at most 512 KiB), `sbomGenerator.ts` (direct dependencies as CycloneDX 1.5 JSON, SPDX 2.3 tag-value or Markdown) | Drawer and Library |
| Release notes | `releaseNotesReader.ts` (recent releases as a timeline; marks security, breaking, migration and deprecation notes by text rules) | Drawer |
| Contributing | `contributionRadar.ts` (ranks open issues from GitHub search), `contributionBlueprint.ts` (first-contribution plan from stored metadata) | Explore; drawer |
| Daily plan | `dailyBrief.ts` (up to three actions for one local day, §4.2) | Explore, above the list |
| Reading | `focusSessionPlanner.ts`, `focusTimer.ts`, `readingSessionLog.ts`, `spacedReview.ts` (1, 3, 7, 14, 30, 60 and 120 days), `learningPathBuilder.ts` | Reading queue; learning paths also in People |
| Review | `weeklyReviewPlanner.ts` (capped plan per ISO week, follows the spaced review schedule), `sinceLastVisit.ts` (compares two library snapshots), `curationHabitGoals.ts` (weekly targets and streaks), `notesJournalSearch.ts` | Command palette |
| Library upkeep | `libraryHealthReport.ts`, `forkDuplicateAuditor.ts`, `starLibraryChangelog.ts` (compares with a saved baseline), `tagTaxonomyOrganizer.ts`, `libraryGrowthTimeline.ts` | Library: Cleanup Studio, tag studio, growth chart |
| Releases | `releaseCadencePlanner.ts` (weekly upgrade brief), `releaseImpact.ts` | Library → Release Radar |
| Taste | `tasteTwin.ts` (star and topic similarity with one other person) | People |
| Import | `starImporter.ts`, `bookmarkImporter.ts`, `awesomeListImporter.ts`, `githubStarLists.ts` (one-time import with list names as tags and, if switched on, as collections; it only adds, and the two-way sync is `githubListsSync.ts`) | Library → Import stars |
| Export | `libraryDataExport.ts` (CSV, JSON), `awesomeReadmeGenerator.ts`, `licenseNoticeGenerator.ts`, `syndicationFeeds.ts` (RSS 2.0, JSON Feed 1.1), `notesVaultExport.ts`, `collectionShowcaseHtml.ts` | Library → Export |
| Transparency | `privacyFootprint.ts`, `githubSyncBudget.ts`, `backupArchiveDoctor.ts` | Settings |

Most of these engines only read data that is already stored. Four features send requests, all through the existing `GitHubClient` and only to `api.github.com`: Contribution Radar searches issues and repositories, Taste Twin can read the public stars of an account, the Star Lists import can read the reader's own lists, and the release notes section reads the latest releases of one project once it is opened. The sync budget reads `GET /rate_limit` once its section is opened. The token stays inside the store and never reaches a dialog.

Two limits are deliberate. The supply-chain check knows whether GitHub reports a security policy: a missing policy fails that check and an unknown one warns, while open security advisories stay unqueried because GitHub shows their count only to maintainers. The advisory check therefore always warns, and even "Ready to adopt" (no failed check and at most one warning) does not mean the project is free of vulnerabilities. The scores are heuristics over public metadata and replace neither a security audit nor legal advice.

## 5. Hybrid Deterministic + Agentic Design

Rather than routing every repository through expensive LLM loops, Asterism separates work into three cost-aware tiers:

1. **Tier 0 — Deterministic Signals (0 tokens)**: Sliding-window consensus detection, low-star gem filtering (excluding personal repos and tastemaker orgs), cosine taste similarity with `TasteMemory` boosts, and starred library health checks (`archived` / stale > 365 days).
2. **Tier 1 — Lightweight Summaries (1 turn, cached)**: Concise localized one-sentence summaries on demand for visible rows, cached per language in `summariesByLang`.
3. **Tier 2 — Deep Repo Triage Agent (Bounded Tool-Use)**: Triggered only when the reader requests a deep brief. Uses at most `maxToolCalls` (default 5) across `read_readme`, `inspect_manifest`, `check_activity`, and `search_user_library`, synthesizing a reader-first editorial brief with grounded evidence citations. Automatically degrades to a deterministic heuristic brief if the LLM is unconfigured, malformed, or over budget.

## 5.1 Web View Modules

The web app is split into four views that share one page frame (`docs/design-system.md` §5.1):

| View | Modules | Responsibility |
| --- | --- | --- |
| Explore | `views/ExploreView.tsx`, `views/explore/*` | Four signal streams (consensus, gems, for-you, trending), the daily brief, cross-community gems and Contribution Radar above the list, the weekly brief reader, Focus triage (`ZenTriageModal.tsx`, batches of 15), batch selection and the batch action bar, the deep reading drawer with community heat and similar tools from the user's own library (`components/SimilarStarredList.tsx`). |
| Library | `views/LibraryView.tsx`, `views/library/*` | The dual-column star workspace: the dynamic smart-list rail plus the unified list of GitHub Stars and Asterism entries, the structured search bar, collection menus, the release-radar panel, the cluster view, the language spectrum (`LanguageSpectrumBar.tsx`), the cleanup wizard (`CleanupStudioDialog.tsx`), the Auto rules dialog (`CurationRulesDialog.tsx`) and the export studio. |
| People | `views/PeopleView.tsx`, `views/people/*` | Tastemaker roster, people discovery, the taste profile, the interactive constellation graph (distance is taste match, from shared stars, keeps and consensus; lines open shared stars, a double click focuses), the interactive SVG taste timeline (topics or languages over the last six months), the curator insights panel (`CuratorInsightsCard.tsx`) and the export menu. |
| Settings | `views/SettingsView.tsx`, `views/settings/*` | Grouped preference cards, including the Gist sync section that pushes and pulls the private sync gist, and the Gist sync dialog (`GistStudioSection.tsx`, loaded on demand) that compares first and then merges, overwrites or applies it. |

`components/CommandPalette.tsx` is mounted globally and opens with `Cmd`/`Ctrl` + `K`; it searches actions, repositories and tastemakers from one index. With an empty query it lists the repositories opened this session, the most used commands and then all other commands in groups. `lib/paletteHistory.ts` keeps the usage on the device: command names, scores and times, but no search text.

## 6. Persistence & Multi-Tab Behavior

### Web: IndexedDB `asterism_v2` (version 1)

Object stores: `state` and `http_cache`.

- **Sliced state layout**: `state/primary` stores metadata:
  ```json
  { "__asterismEnvelope": 1, "storageFormat": "sliced-v1", "revision": 12,
    "savedAt": 1760000000000, "sections": ["version", "config", "repos", ...], "writerId": "w..." }
  ```
  Each top-level field of `AsterismState` lives under its own `state/section:<field>` key. Saves serialize each field once, diff against the last committed section strings, and rewrite only changed sections. Removed fields get a tombstone record (`{ "__asterismSectionTombstone": true }`) instead of deletion; `section:*` keys not listed in the metadata (orphans) are preserved on read. Legacy full envelopes (`{ __asterismEnvelope, revision, savedAt, state }`) and raw v2 snapshots are still readable and migrated to the sliced layout on the next save.
- **One transaction, revision CAS**: a save opens a single `state` readwrite transaction, reads `state/primary`, and if its stored revision is greater than the revision this port last read or wrote (`baseRevision`), performs no writes and rejects with `StorageConflictError` (`code: "storage_conflict"`). Otherwise it puts changed/tombstoned sections and the new metadata (`revision = baseRevision + 1`) in the same transaction. Overlapping saves in one tab are serialized through an internal promise chain.
- **Recovery slots**: on a refused save (or a native conflict surfaced by the desktop adapter), the unsaved state is written to `state/recovery/<writerId>` with `{ kind: "asterism-recovery", writerId, savedAt, baseRevision, storedRevision, state }`. Only the newest 3 slots (`RECOVERY_BACKUP_LIMIT`) are kept. They never touch `primary` or sections and are never merged automatically; Settings → Local Data lists them for export or discard, and a load shows a toast when any exist. Missing sections on load are filled from the localStorage fallback when available, and defaults are not persisted until the user changes them.
- **localStorage fallback**: key `asterism_v2_state_fallback` holds a full revisioned envelope. It is written only after IndexedDB fails twice (with an attempt to clear `http_cache` in between), and just before writing it re-checks that IndexedDB has no newer revision. On load the higher revision wins (equal revisions fall back to `savedAt`), so a stale fallback with a newer clock cannot beat a newer IndexedDB commit; a redundant fallback copy (`revision <= committed`) is removed after a successful IndexedDB commit.
- **Autosave timing**: the store persists 500 ms after a post-hydration state change and flushes when the document becomes hidden (`visibilitychange`) or `pagehide` fires. A conflict sets a guard that pauses saving until the user reloads, and shows a persistent toast with Reload and Export unsaved data actions.
- **HTTP cache**: `http_cache` store, max 300 entries (`CACHE_MAX_ENTRIES`), LRU eviction using an in-memory index hydrated once per session, access-time persistence throttled to at most once per 60 s per key. Cache writes are best-effort and never fail the caller.
- **Backup and restore**: the JSON export holds the full state without secrets. An imported file may be up to 64 MB (`MAX_IMPORT_BYTES`), enough for the app's own export of a 5,000-star library. It is validated before it replaces anything, and `__proto__`, `constructor` and `prototype` keys are dropped.

### Device-only records in `localStorage`

Progress that belongs to one device is kept outside `AsterismState`, in small validated and bounded `localStorage` entries. They are not part of the JSON backup, and clearing the site data deletes them. The Gist sync studio and Auto-sync carry the reading queue, smart collections and Preferences Pack settings to other devices. The quick push passes through those three sections from the Gist. Other device-only data stays on the device.

| Key | Content |
| --- | --- |
| `asterism:reading-queue` | Reading queue with status and research goals (up to 25 open projects) |
| `asterism:spaced-review` | Review level and dates per project (up to 500) |
| `asterism:reading-sessions` | Finished focus blocks and breaks (up to 2,000) |
| `asterism:weekly-review:<library>` | Plan and check marks of recent weeks |
| `asterism:daily-brief:<library>` | Local days on which the daily brief was marked as done (up to 14 dates) |
| `asterism:last-visit:<library>` | Public facts of the library at the last visit marked as seen |
| `asterism:decision-reviews` | Review interval and dates per kept project |
| `asterism:contribution-blueprints` | Finished contribution steps per project |
| `asterism:signal-watchlist` | Watch rules and read alerts |
| `asterism:library-changelog-baseline` | Public facts of the library that Cleanup Studio compares with, and the number of tags per project |
| `asterism:curation-habit-goals` | Weekly targets of the curation habit studio |
| `asterism:palette-history` | Names of used palette commands with a score and a time (up to 40) |

Interface preferences are kept the same way: `asterism:appearance-preferences`, `asterism:list-density`, `asterism:explore-filter-presets`, `asterism:onboarding-checklist`, `asterism_theme` and `asterism_ui_language`.

The Preferences Pack in Settings carries most of these preferences to another device as a small JSON file (`asterism.preferences.v1`, up to 32 KB): language, theme, accent, reading size, motion, list density, the weekly targets, and whether the getting-started checklist is folded or hidden. `packages/core/src/preferencesPack.ts` holds the closed list of keys and values, so free text, credentials and library content can neither leave nor enter. Filter presets are left out because they can name people, and the sync switches because a file must not turn on writes to GitHub. An import is previewed first and then written through the helper of each feature.

The privacy footprint in Settings measures these entries by category. A new `asterism` key needs a category there; a test fails without one.

### Desktop native

`TauriStoragePort` drives `storage_save_state` with `expected_revision` (the revision it last read/wrote) and the envelope. Rust validates under the write lock; a stale window gets `storage_conflict: stored revision N is newer than expected M` and nothing is written. Every successful save is also mirrored to IndexedDB, and load compares native and mirrored copies (newer wins). See §4 for details. Multi-window or multi-instance launches share the same app data directory, so the same revision check protects `state.json` across them.

### What the user sees

- Two tabs open the same data; tab A saves revision N+1. When tab B saves from its stale base N, nothing is overwritten: tab B pauses autosave, shows a persistent "another tab has updated the data" toast with recovery actions, and keeps its unsaved snapshot as a recovery backup. Reloading tab B picks up tab A's newer state. The recovery backup can be exported or discarded in Settings → Local Data.

## 7. GitHub Sync

[`packages/core/src/github.ts`](../packages/core/src/github.ts) implements the GitHub REST client and `syncAllStars`; `useAsterism.syncStars` wires it to the store.

- **`me` first, alone**: the user's own login is synced before any tastemaker. A fatal error on `me` (401 auth, primary rate limit exhausted, or network) aborts the run before tastemakers are dispatched. Already fetched data is kept.
- **Bounded parallelism**: tastemaker logins run through a worker pool of `DEFAULT_SYNC_CONCURRENCY = 4`; the client caps in-flight HTTP requests at `DEFAULT_GITHUB_MAX_CONCURRENCY = 4`. Fatal errors stop dispatching new logins; in-flight requests settle and their data is kept.
- **Incremental fetch**: each login resumes from its latest existing `starredAt` (`since`); the store passes `maxPagesPerUser` 3 when auth is available (manual token or detected local token), otherwise 1. Tastemaker orgs are fetched for own-org exclusion (non-fatal if missing).
- **ETag cache**: responses with an `ETag` are cached (24 h freshness window, `GITHUB_CACHE_TTL_MS`); stale entries are ignored rather than revalidated. Cached list bodies are slimmed to at most 100 items and 256 KB; a `304` without a usable cached body retries once unconditionally, then fails with `github.notModifiedNoCache`.
- **Rate-limit handling**: a shared queue pause (`pausedUntil`) blocks all requests. Secondary limits (403/429 with remaining quota and `Retry-After`, abuse message, or `retry-after` header) sleep for the `Retry-After` delay (seconds or HTTP-date, capped at 120 s, so the 60 s GitHub commonly asks for is honored in full) or exponential backoff, with up to `DEFAULT_GITHUB_MAX_RETRIES = 2` retries. Primary hourly exhaustion (`x-ratelimit-remaining: 0`) is not retried and fails fast without sleeping: the response that reveals exhaustion throws `github.rateLimited`, and subsequent requests short-circuit with `github.rateLimit.exhausted` / `.noToken` until the client is recreated. A `Retry-After` on any 403/429 also pauses the queue for the next request. Quota (`x-ratelimit-remaining`, `x-ratelimit-reset`) is tracked from response headers.
- **401 handling**: any 401 records a shared `authFailure` (`GitHubApiError`, kind `auth`, code `github.invalidToken`, message telling the user to replace or clear the token). Queued and future requests throw that error immediately; the UI translates `github.invalidToken` and the Settings verification reports quota/connection.
- **Per-login failures**: 403 forbidden, 404 missing, 5xx, invalid JSON, and other non-fatal errors for a single login are collected into `failures` (with `code`/`params`) instead of being swallowed or aborting the whole sync; the store builds a failure summary (up to 3 names listed) and the Explore banner/toast report who failed.
- **Two-way account sync**: in live mode with GitHub credentials, keeping a repository stars it and adding or removing a tracked person follows or unfollows them. Both are on unless switched off. Star Lists sync is off unless switched on.
- Enable **Gist Auto-sync** in **Settings → Data & local → Gist sync** after a successful write to a linked private Gist. Upgrading from automatic backups after star sync requires a fresh opt-in because Auto-sync also uploads local companions. Startup and foreground checks use the saved ETag, with at least 30 seconds between foreground checks. A 304 leaves the saved data untouched. Curation edits wait eight seconds before the scheduler checks, merges and pushes. Pending edits survive an app restart, and a reconnect or foreground check retries temporary connection failures. The background merge pauses when competing changes require review or repeated connection failures require a retry.
- **Offline outbox**: star, follow, Star Lists and Gist changes that fail for a transient reason (network, rate limit) are queued in the saved state by [`packages/core/src/syncQueue.ts`](../packages/core/src/syncQueue.ts) and drained through [`apps/web/src/store/offlineSyncQueue.ts`](../apps/web/src/store/offlineSyncQueue.ts). Opposing operations coalesce, retries back off from 15 s to 15 min in the web app (the core default cap is 30 min), and after 5 failed attempts an operation is set aside for a manual retry in Settings. A change that GitHub rejects for good (404, 410 or 422) is set aside at once, so it does not hold up the others.
- **UI error classification**: [`apps/web/src/store/syncError.ts`](../apps/web/src/store/syncError.ts) classifies errors (by kind, stable code, message, and remaining quota) as rate-limited or generic and derives a retry timestamp from `x-ratelimit-reset`; [`apps/web/src/store/syncFailures.ts`](../apps/web/src/store/syncFailures.ts) formats per-login failures. The Explore banner stays until dismissed or a successful retry.

Error/progress codes are defined in [`packages/core/src/errorCodes.ts`](../packages/core/src/errorCodes.ts): `GITHUB_ERROR_CODES` (`github.*`), `SYNC_PROGRESS_CODES` (`sync.progress.*`), and `STORAGE_ERROR_CODES` (`storage_conflict`).

## 8. Internationalization

Supported locales are `zh-TW`, `zh-CN`, `en`, `ja`, and `ko`.

### Web UI copy (where strings go)

- Locale files: [`apps/web/src/i18n/locales/zh-TW.ts`](../apps/web/src/i18n/locales/zh-TW.ts), `zh-CN.ts`, `en.ts`, `ja.ts`, `ko.ts`. Each exports a flat `Record<MessageKey, string>` dictionary.
- `types.ts` derives `MessageKey` from the canonical `zh-TW` dictionary and types `MessageDict` as `Record<MessageKey, string>`, so adding a key to `zh-TW` immediately makes TypeScript require it in all other four locale files. `apps/web/tests/i18n.test.ts` also asserts the five key sets are identical and non-empty.
- **Lazy loading**: [`apps/web/src/i18n/index.ts`](../apps/web/src/i18n/index.ts) keeps `zh-TW` in the main chunk and dynamically imports `zh-CN`/`en`/`ja`/`ko` on demand through `ensureLocaleLoaded`. Hydration and language changes load the dictionary before first paint. [`messages.ts`](../apps/web/src/i18n/messages.ts) is a complete 5-locale barrel for tests/tooling only — runtime code must not import it or the lazy chunks collapse into the main bundle.
- `t(locale, key, params)` interpolates `{name}` placeholders and falls back to `zh-TW` then the key. `normalizeLocale()` in `packages/core/src/i18n.ts` maps variants (`zh-Hant`, `zh-HK`, `zh-Hans`, `zh`, `en-US`, `ja-JP`, `ko-KR`, ...) to the five locales with default `zh-TW`.
- Adding UI copy: add the key/value in **all five** locale files (start with `zh-TW`), then call `t(locale, key, params)`. Tests for DOM/UI may need `// @vitest-environment happy-dom`; `apps/web/src/i18n/testSetup.ts` preloads all locales for unit tests.

### Core error/progress codes → web translations

- Core does not ship web UI copy for errors or progress. It emits stable codes plus `{ params }` (for example `github.rateLimit.exhausted`, `sync.progress.completed`, `storage_conflict`) alongside an English developer-facing `message` fallback.
- [`apps/web/src/i18n/coreErrors.ts`](../apps/web/src/i18n/coreErrors.ts) maps each code to a message key (`error.github.*`, `error.storage.conflict`, `sync.progress.*`) and exposes `translateError`, `translateCode`, `translateSyncProgress`. New core codes need a mapping entry and five locale strings.
- **Exception — deterministic editorial prose**: the heuristic triage brief, taste-memory reflection, and agent trace/tool trace labels generated entirely inside core (no LLM) are localized in [`packages/core/src/agent/messages.ts`](../packages/core/src/agent/messages.ts) (`TRIAGE_COPY`, `REFLECTION_COPY`, `TOOL_COPY`, `RUNTIME_COPY`) for all five locales. Editing those means editing that file and `packages/core/tests/i18n.test.ts`; LLM-generated content is provider output, not UI copy.

## 9. Performance Design

- **Shared taste-profile cache**: core's `getCachedUserInterestProfile` memoizes the built `UserInterestProfile` per `repos` object (WeakMap) keyed by the signal/kept repo snapshots, taste-memory version, curated-list flag, and optional `version`. The web app adds `resolveSharedTasteProfile` (`apps/web/src/views/explore/derive.ts`) keyed by `buildTasteProfileVersion` (repo/library/taste-memory object identities, preference list, curated flag, kept set) so Explore (For You), People, and Trending reuse one expensive profile instead of rebuilding per tab/render.
- **Shared repo-event index**: `buildRepoEventIndex` in `packages/core/src/signals.ts` groups and sorts star events once per repo (excluding self-stars, invalid timestamps, and the user's own repos). `computeConsensus`/`computeGems` accept the prebuilt index, and the web app shares it via `resolveSharedRepoEventIndex` (cached by `events` and `excludeRepos` identity) across consensus, gems, and hidden-tab counts. Parity with the non-indexed paths is covered by `packages/core/tests/signals-index-parity.test.ts` / `signals-profile-parity.test.ts`; web cache reuse is covered by `apps/web/tests/explore-profile-cache.test.ts` and `explore-signal-index.test.ts`.
- **Only the active tab computes full rows**: in [`apps/web/src/App.tsx`](../apps/web/src/App.tsx) / `views/explore/derive.ts`, the visible Explore sub-tab (or People when active) materialises full `ConsensusItem`/`GemItem`/`TasteItem`/`TrendingItem` rows; hidden tabs only compute lightweight eligible-repo sets or candidate name lists for accurate badge counts. Changing decisions overlays cheaply instead of re-running the whole pipeline. Explore also renders progressively (page size `ROW_PAGE_SIZE = 80`, defined in `views/explore/helpers.ts`) and defers search filtering via `useDeferredValue`.
- **The Library keeps only nearby rows in the page**: the list still loads 40 rows at a time (`useProgressiveWindow`), and `lib/useRowWindow.ts` then takes the rows far from the visible area out again and leaves empty space of their measured height. A list of up to 80 rows stays complete. The current row, its neighbours, the row with the focus, and a row with an open menu, note editor or confirmation always stay. `aria-posinset` and `aria-setsize` give each row its place in the whole list. Rows are memoized (`LibraryRow.tsx`), and `reuseEntries` keeps the entry objects of unchanged repositories, so their search index and their rows survive an edit. `apps/web/tests/library-large-list.test.tsx` checks this with 5,000 repositories by counting rows and renders, not by timing.
- **Phosphor icon weight pruning**: `@phosphor-icons/react` ships six weights per icon in a single `new Map([...])`. [`apps/web/src/build/phosphorWeights.ts`](../apps/web/src/build/phosphorWeights.ts) is a Vite plugin (`enforce: "pre"`) that rewrites `node_modules/@phosphor-icons/react/dist/defs/<Icon>.es.js` to keep only `PHOSPHOR_ICON_WEIGHTS = ["regular", "bold", "fill"]`; rendered markup is otherwise byte-identical. Vite also splits `@phosphor-icons` into `vendor-icons`, React into `vendor-react`.
  - **When upgrading `@phosphor-icons/react`**: run `pnpm --filter @asterism/web test -- src/build/phosphorWeights.test.ts`. Its tests parse the upstream `new Map([...])` shape, verify real icon path data is untouched, and scan `apps/web/src` for every `weight="..."` / `weight={"..."}` literal to fail if the UI starts using a weight outside `PHOSPHOR_ICON_WEIGHTS`. If upstream changes the defs module format, `parseWeightMap` returns `null` and the tests fail, signalling the plugin regex/parser needs updating. If you add a new weight to the UI, add it to `PHOSPHOR_ICON_WEIGHTS` too.
- **Lazy chunks & cache**: demo snapshot is loaded lazily via `packages/core/src/demo/loader.ts` (`loadDemoState`, `loadDemoTrendingSeed`); non-default locale dictionaries are lazy chunks; the GitHub HTTP cache is LRU-bounded (300 entries on the web, 2,000 entries / 128 MiB on the desktop) with throttled access touches and slim list payloads.
- **Chunk groups and budgets**: `apps/web/vite.config.ts` groups the code the app loads at startup (`core-github`, `vendor-core`, `app-store`, `app-shell`, `explore-tools`); code that only lazy views use stays with those views. After `pnpm build`, `scripts/check-bundle-budgets.mjs` fails the build if the entry chunk reaches 150 kB, any other chunk 450 kB, or if chunks import each other in a circle.
- **Fast paths for text and dates**: `textScan.ts` and `isoTime.ts` are internal helpers of core. They skip the credential rules for text that cannot contain a credential, and read and write common UTC dates without a regular expression. Tests check that both give the results of the full rules. A new token format in `SECRET_PATTERNS` also needs its marker in `textScan.ts`.

## 10. Offline Verification & Eval Harness

The automated suites never call GitHub or a model provider. They use fixtures, fake storage and mocked HTTP.

| Suite | Command | Scope |
| --- | --- | --- |
| Core and web | `pnpm test` | Vitest suites for signals, sync, storage, localization, UI behavior and the local bridge |
| Agent evaluation | `pnpm eval` | Grounded briefs, tool-call budget, malformed output and preserved manual preferences |
| Browser | `pnpm e2e` | Playwright in Chromium against a local Vite server (in CI, one that serves the production build), with every non-localhost request blocked |
| Desktop | `pnpm desktop:check` | `cargo check`, Clippy with warnings as errors, and more than 500 Rust tests |

- **Location**: larger suites live in `packages/core/tests/` and `apps/web/tests/`; focused unit tests sit next to their module as `src/**/*.test.ts(x)`. Vitest collects both.
- **DOM tests**: the web suite runs in Node by default. A file that renders React starts with `// @vitest-environment happy-dom`. `src/i18n/testSetup.ts` preloads all five locales.
- **Shared security cases**: `shared/security-vectors.json` drives both the TypeScript bridge tests and the Rust tests, and both GraphQL parsers run the same cases.
- **Browser tests**: install Chromium once with `pnpm --filter @asterism/web exec playwright install chromium`. The server uses port `5199`; set `ASTERISM_E2E_PORT` to change it.

CI (`.github/workflows/ci.yml`) runs on pull requests, on pushes to `main` and on manual dispatch. Type checks, tests, the agent evaluation and the build run on Ubuntu, macOS and Windows, as do the Rust checks. The browser suite runs on Ubuntu.

Desktop packaging is manual and is documented in [`docs/releasing.md`](./releasing.md).
