# Security Policy

## Supported Versions

Security fixes are applied to the latest `v0.2.x` release and the `main` branch.

| Version | Supported |
| --- | --- |
| `0.2.x` / `main` | Yes |
| Older pre-release commits | No |

## Security Architecture & Trust Boundaries

Asterism is a **local-first** open-source curation reader designed to run on a single user's machine or as a static browser application.

### 1. Static Browser Mode
- Application state is stored locally in browser IndexedDB (with a `localStorage` fallback).
- Optional manually entered API keys or GitHub tokens are stored separately in `localStorage` under `asterism_secret_*` keys and are excluded from JSON backup exports.
- Because browser storage is not encrypted, prefer local environment variables via the local bridge on shared machines and clear manual keys when not needed.

### 2. Local Bridge Mode (`apps/web/server/local-bridge.ts`)
When running `pnpm dev` or `pnpm start`, Vite mounts a localhost-only middleware exposing `GET /api/local/bootstrap` and `POST /api/local/proxy`.

- **Localhost-only by design**: The local bridge has no multi-user authentication. Never bind the dev/preview server to `0.0.0.0` or expose it on untrusted networks.
- **Request origin hardening**: Every `/api/local/*` request must present a localhost `Host` header (`localhost`, `127.0.0.1`, or `[::1]`) and must not carry a cross-origin `Origin` or cross-site `Sec-Fetch-Site` header.
- **SSRF & DNS protections**:
  - Target URLs are limited to `http:` / `https:` with no embedded credentials.
  - Hostnames are normalized (lowercased, trailing dots stripped) and resolved via DNS before connecting; all resolved A/AAAA records are checked against loopback (`127.0.0.0/8`, `::1`), private RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), ULA (`fc00::/7`), unspecified (`0.0.0.0/8`, `::`), and IPv4-mapped IPv6 (`::ffff:...`) ranges. Documentation and benchmarking ranges, and private addresses embedded in NAT64, 6to4 or similar IPv6 formats, are refused as well. One exception supports local proxy tools: `198.18.0.0/15` is refused in a URL but accepted as a DNS answer. Only explicit loopback Ollama endpoints are exempted for direct requests.
  - **DNS pinning**: the connection goes only to the addresses that passed the check. The hostname is not resolved a second time, which prevents DNS rebinding. If Node.js is configured to use a proxy from the environment, that proxy resolves the hostname instead.
  - Upstream fetches use `redirect: "manual"` with a maximum of 3 hops. Every redirect target is re-validated (URL + DNS), external targets cannot redirect to local Ollama, and all authorization / API key headers are stripped on cross-origin redirects.
  - Request bodies are capped at 2 MB and streamed upstream response bodies are capped at 8 MB. Only the two allowlisted Gist backup writes, `POST /gists` and `PATCH /gists/{id}`, may be up to 8 MB. The local bridge and the desktop proxy use the same limits.
- **Scoped credential injection**:
  - `/api/local/bootstrap` returns metadata and environment variable names only — raw secret values are never sent to the browser.
  - Detected local environment credentials (and a local Ollama) are used by default, within the boundaries below.
  - GitHub tokens (`GITHUB_TOKEN` / `GH_TOKEN`) are injected exclusively for `https://api.github.com`.
  - Official LLM provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, etc.) are bound by default to their official provider origins and will not be injected into custom third-party `base_url` origins unless explicitly opted in. Custom endpoints default to generic `ASTERISM_*` environment variables (such as `ASTERISM_LLM_API_KEY`) or explicitly configured non-official `api_key_env` names matching `/^[A-Z][A-Z0-9_]*$/`.

### 3. GitHub Write Allowlist (Local Bridge and Desktop)

The local bridge (`apps/web/server/local-bridge.ts`) and the native Rust proxy (`apps/desktop/src-tauri/src/http.rs`) enforce the same list. Apart from plain `GET` reads, only these four kinds of GitHub request are accepted:

| Request | Used for | When |
| --- | --- | --- |
| `PUT` / `DELETE` `/user/starred/{owner}/{repo}` | Star or unstar one repository | Starring when you keep a repository (on by default in live mode with a token). Unstarring when you undo that keep, or after an explicit confirmation |
| `PUT` / `DELETE` `/user/following/{username}` | Follow or unfollow one person | When you add or remove a tracked person (on by default in live mode with a token) |
| `POST /gists`, `PATCH /gists/{id}` | Create or update the private sync Gist | When you confirm a manual upload or enable Auto-sync and edit synced data. Auto-sync is off by default. The payload is scanned for secrets before upload, see section 5 |
| `POST /graphql` | Batched avatar and repository freshness, release radar, and two-way sync with native GitHub Star Lists. The operation itself is checked, see below | Reads during sync and enrichment. Star Lists sync is off by default |

Star, following, Star Lists and Gist sync are each controlled in **Settings**.

Rules that apply to all four:

- **Fixed origin.** The URL must match `https://api.github.com` and one of the paths above exactly. Other hosts, ports, schemes, path traversal, query strings, fragments and embedded credentials are refused.
- **GraphQL operations are parsed.** Both proxies run the same dependency-free parser on every `/graphql` body before forwarding it. Read-only `query` operations are allowed. The only mutation fields allowed are `createUserList` and `updateUserListsForItem`, both for Star Lists, checked after resolving aliases and expanding fragments. The read-only introspection field `__typename` is accepted as well. Every other mutation and every `subscription` is refused with an error, even in an operation that `operationName` does not select. So are malformed or ambiguous documents, unknown or circular fragments, duplicate or unexpected JSON keys, queries over 64 KB, nesting deeper than 32 levels, and any content type other than UTF-8 JSON.
- **No redirects.** A redirect response to any of these requests is refused, not followed.
- **No method overrides.** `X-HTTP-Method-Override`, `X-HTTP-Method` and `X-Method-Override` headers are stripped.
- **Scoped credentials.** `GITHUB_TOKEN` / `GH_TOKEN` are injected for `https://api.github.com` only.

Asterism has no feature that writes to repository contents, pull requests, issues or settings.

Two things this allowlist does not do:

- **GraphQL reads are not restricted by field.** A `query` can read whatever your token can read, just like the plain `GET` requests, so grant only the scopes you use.
- **Static browser GitHub API traffic is direct.** Only your token's scope limits these requests.

### GitHub device authorization

When you select **Sign in with GitHub**, Asterism posts to `https://github.com/login/device/code` and `https://github.com/login/oauth/access_token`. The requests use a public OAuth Client ID and form data, without cookies, a PAT, environment credentials or a client secret. The native port checks and pins DNS and refuses redirects. Verification opens the validated GitHub device page in the system browser. The device code is transient and neither it nor the returned token is written to logs, diagnostics or exports.

The token is verified at `https://api.github.com/user` and saved under the existing GitHub token key in the desktop OS keychain, Android Keystore, or browser credential storage. Browser sign-in needs an explicitly configured personal Worker, which sees the authorization requests and responses. The sample Worker forwards only the two OAuth routes, strips credential headers, refuses redirects, and marks responses `no-store`. Sign-out clears the local token. GitHub authorization can be revoked in GitHub settings.

### 4. Desktop Mode (`apps/desktop`)
- The Rust proxy applies the same SSRF, DNS pinning, redirect and credential rules as the local bridge. Shared test vectors in `shared/security-vectors.json` and more than 500 Rust tests check them.
- **Request size**: the limits match the local bridge. Request bodies are capped at 2 MB. Only the two allowlisted Gist backup writes, `POST /gists` and `PATCH /gists/{id}`, may be up to 8 MB. Responses are capped at 8 MB.
- **External links**: `desktop_open_external_url` opens only `http` / `https` URLs of at most 4 KB (4,096 bytes) in the system browser. It refuses loopback, private-network, link-local and cloud metadata hosts, single-label names such as `router`, private suffixes such as `.lan` and `.corp`, embedded credentials, percent-encoded hosts, backslashes, whitespace, and control, invisible and bidirectional characters. Hosts are checked as written, without a DNS lookup, so a public name that points at a private address is left to the browser's own protections.
- **Tray text**: control and bidirectional override characters are removed from the tray status, which is cut to 120 characters. The whole tooltip is cut to 120 UTF-16 units, always between Unicode characters and never inside a surrogate pair, so it fits the Windows buffer.
- **Diagnostics**: the data folder in `desktop_runtime_info` is shown with the home folder shortened to `~`, and the account name in another user's profile becomes `<user>`, so the result can be pasted into a public issue.
- **Native HTTP cache**: cached responses on disk are bounded to 2,000 entries, 128 MiB in total and 4 MiB per entry. The least recently used entries are evicted first.
- **State backups**: `backups/` holds the five newest snapshots of `state.json`. They are not encrypted and, like the state itself, contain your notes, tags and decisions, but no API keys or tokens.
  - The webview passes a snapshot id, never a path. Only names the app generates are accepted, and symbolic links and junctions are refused. Errors contain no paths or file content.
  - Snapshots and restores are written to a temp file, synced to disk and renamed, so a crash leaves either the old file or the new one. Older snapshots are removed only after the new one is in place.
  - A restore snapshots the current state first. The restored state always gets a higher revision than any state seen in the session, so a window with older data is refused with a conflict instead of saving over it.
- **Storage health**: `get_storage_health` only reads. It returns counts, sizes and flags, never paths, file names or content, and does not follow links inside the data folder.
- **Storage compaction**: `compact_storage` takes only an age in days, limited to 1 to 365, and never a path. It removes cached responses unused for longer than that, temp files older than an hour and snapshots beyond the newest five.
  - Only regular files with names the app generates are removed. Links and junctions inside the data folder are neither followed nor removed, and `state.json` is never touched.
  - The newest snapshot that can be restored always stays, even if newer ones are damaged.
  - The result holds only counts and sizes. Errors contain no paths or file names.
- **Notes vault export**: `export_markdown_vault` writes Markdown files to a new folder inside `exports/` in the app data folder. The webview chooses a title and relative paths, never where the folder is.
  - The title is reduced to ASCII letters, digits, `-` and `_`, and the UTC time is added. An existing folder is never replaced; a second export in the same second gets a numeric suffix.
  - Paths may have at most 180 characters and three levels, and must end in `.md`. Absolute paths, drive letters, backslashes, `.` and `..`, hidden names, control and invisible characters, Windows device names such as `CON` or `COM1`, and paths that differ only in case are refused.
  - A vault may hold at most 4,000 files, 2 MiB per file and 32 MiB in total. Every file is checked before the first one is written.
  - `exports/` and every folder in it must be a real folder: symbolic links and junctions are refused. The data folder itself may be a link, because you or the system chose where it is.
  - Files go to a temporary folder that is renamed at the end and removed after a failure. The result holds only the new folder's name, the file count and the size, and errors contain no paths or content.
  - The files are not encrypted. They contain your private notes only if you ticked that option in the export dialog.
- **Opening an export**: `open_export_folder` shows one exported vault in the system file manager. The webview passes the folder name that the export returned, never a path.
  - The name may hold only ASCII letters, digits, `.`, `_` and `-`, up to 128 characters. Names that start or end with a dot, contain `..` or are Windows device names are refused.
  - Only a real folder directly inside `exports/` is opened. Files, symbolic links and junctions are refused, and the final path is checked again.
  - The path goes to Explorer, `open` or `xdg-open` as a single argument, without a shell. The command returns no path, and its errors contain no path or name.
- **Diagnostics report**: `export_diagnostics_report` returns the app version, platform, storage health and the last 50 native errors as JSON for a public issue. It takes no arguments and sends nothing.
  - The errors live in memory only. They are never written to disk and are gone when the app closes.
  - Each message is cleaned before it is stored: URLs, account names in home folder paths, known credential formats and long opaque values are replaced, control and invisible characters are removed, and the text is cut to 240 characters.
  - Failed HTTP requests, links and notifications are recorded with a fixed text only, because their errors can name a host, a repository or a person. Read a report before you post it: pattern matching cannot recognize every possible secret.
- The `main` window has 21 shared commands and 12 desktop-only commands.
  - Shared on desktop and mobile — `desktop_bootstrap`, `desktop_runtime_info`, `desktop_http_request`, `desktop_http_cancel`,
  `storage_load_state`, `storage_save_state`, `storage_get_cache`, `storage_set_cache`,
  `list_state_backups`, `read_state_backup`, `create_state_backup`, `restore_state_backup`,
  `compact_storage`, `get_storage_health`, `export_markdown_vault`, `export_diagnostics_report`,
  `secret_get`, `secret_set`, `secret_clear`, `desktop_open_external_url`, `desktop_notify_signals`.
  - Desktop only — `desktop_ollama_models`, `open_backups_folder`, `open_export_folder`, `get_sync_folder_status`,
  `configure_sync_folder`, `read_sync_folder`, `write_sync_folder`, `desktop_set_window_badge`,
  `desktop_set_window_theme`, `desktop_set_tray_summary`, `desktop_open_data_dir`,
  `desktop_set_global_shortcut`.
  - Android only — `take_pending_share_intent` returns and clears the latest pending text share.

  `capabilities/desktop.json` grants the 33 native commands and tray event subscriptions on
  Windows, macOS and Linux. `capabilities/mobile.json` grants the shared commands on Android
  and iOS. `capabilities/android-share.json` grants the share command and event subscriptions
  to the Android main webview. `capabilities/macos-sync-folder.json` grants `pick_sync_folder`
  to the macOS main webview. The picker uses the existing Sync Folder directory checks and returns
  a candidate path without changing the binding or granting a filesystem or asset scope.
  The capabilities grant no Tauri filesystem, shell or window IPC.
- Android treats the subject and text from `ACTION_SEND` as untrusted. Rust caps and sanitizes
  the payload before keeping it in memory. Quick Capture presents it as a draft for review.
- `desktop_open_data_dir` takes no path and can open only the app's own data folder. `desktop_set_global_shortcut` registers nothing until a shortcut is chosen and refuses reserved combinations. `desktop_runtime_info` returns no environment variables, tokens or keys.
- Desktop stores manually entered secrets in the OS keychain and falls back to webview
  `localStorage` if a keychain command fails. iOS keeps entered credentials in process memory.
- Android accepts only `github_token` and `llm_api_key`. An app-scoped, non-exportable AES
  key in Android Keystore protects both values with AES-GCM, randomized IVs and authentication
  bound to the credential identifier. The app stores ciphertext in its private no-backup
  directory. Android reports storage failures with fixed messages and has no webview storage
  fallback. Keystore hardware backing depends on the device.
- Android checks OS notification availability before posting. When disabled, the app can request
  `POST_NOTIFICATIONS` once per process on Android 13 and later. Refusal or a permission API
  failure returns a structured status and skips the notification.
- Desktop HTTPS uses the operating system's certificate verification. Mobile uses ring with
  bundled WebPKI public roots and explicit rustls configuration, which avoids the Android JNI
  verifier and the AWS-LC build dependency. Both paths apply the same redirect and DNS checks.

### 5. Private Gist Backup

The backup in `packages/core/src/gistSync.ts` is built to contain no secrets:

- **Field allowlist**: the payload is assembled from named fields only. API keys, tokens, LLM settings and caches are never read.
- **Redaction**: text that looks like a credential, and local file paths, are replaced before upload. Matching ignores invisible characters and folds full-width and styled letters, so a token split by a zero-width character is still found.
- **Final scan**: the finished payload is scanned again. The upload is refused if anything credential-like remains, or if it contains the GitHub token in use.
- **One address**: sync requests go to `https://api.github.com/gists` and nowhere else; the address cannot be configured. Files too large for the API response are read from `gist.githubusercontent.com` without the token.
- **Private only**: every write sends `public: false`. GitHub ignores that when an existing Gist is updated, so the Gist is read first, and it is neither read into the app nor updated unless GitHub reports `public: false`.
- The manual Gist sync dialog compares both sides and asks for confirmation before replacing notes the other side has never held. With Auto-sync, a three-way check verifies that the planned results preserve edits from both sides. A conflict that cannot be merged safely pauses Auto-sync and opens a path to manual review.
- Manual and background operations share a per-app lock. Auto-sync rechecks the remote version and visibility immediately before a PATCH. When GitHub's response shows an intervening revision, Auto-sync pauses and links to the revision history. GitHub's Gist API has no documented atomic conditional update, so another device can still write between the preflight check and the PATCH. [GitHub REST API guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate)
- **Removals**: deleted people, collections, saved views, decisions, tags and collection members are synced as timestamped tombstones, so an outdated device does not restore them. A tombstone holds the name or identifier of the removed item and the time.
- **Strict download**: payloads over 4 MB, malformed structures and keys such as `__proto__` are rejected or dropped before merging.

Pattern matching cannot recognize every possible secret, so do not keep passwords in notes. A private Gist is unlisted, not encrypted or access-controlled: anyone who has its link can read it.

### 6. Local Backup Files
- JSON backups never contain API keys or tokens, but they do contain your notes, tags and decisions.
- A restored file may be up to 64 MB. It is validated before it replaces anything, and keys that could pollute a prototype (`__proto__`, `constructor`, `prototype`) are dropped.

### 7. Secrets & Repository Hygiene
- Never commit `.env`, `config/follow.json`, personal tokens, or API keys to version control.
- Copy `.env.example` and `config/follow.example.json` locally; real personal files are ignored via `.gitignore`.

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, report vulnerabilities privately through GitHub's **Private Vulnerability Reporting** (the **Security -> Advisories -> Report a vulnerability** tab on this repository).

Please include:
1. A clear description of the vulnerability and affected file(s) or endpoint(s).
2. Minimal reproduction steps or proof of concept.
3. Potential security impact and any suggested mitigation.

We aim to acknowledge reports within 72 hours, validate the issue promptly, and coordinate a fix and disclosure timeline with the reporter.
