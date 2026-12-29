# Asterism Desktop (Tauri v2)

`apps/desktop` wraps the `apps/web` UI in a Tauri v2 shell. The ports declared in
`packages/core/src/ports.ts` are bound to native Rust code, so the desktop app does not need the
Vite `local-bridge` dev server.

| Port | Native binding | Rust module |
| --- | --- | --- |
| `HttpPort` | `desktop_http_request`: reqwest, no CORS limits, request and response headers (ETag) passed through; `desktop_http_cancel` aborts an in-flight request by id | `src-tauri/src/http.rs`, `security.rs`, `lib.rs` |
| `StoragePort` | `storage_load_state` / `storage_save_state` / `storage_get_cache` / `storage_set_cache`: JSON documents in the OS app data dir (`state.json` with a revision envelope, `cache/<fnv1a64>.json`), written atomically (temp file, fsync, rename) under a write lock; `storage_save_state` takes `expected_revision` for compare-and-swap | `src-tauri/src/storage.rs` |
| State backups | `list_state_backups`, `read_state_backup`, `create_state_backup`, `restore_state_backup`, `open_backups_folder`: rotating snapshots of `state.json` in `backups/`, addressed by id and never by path, with sensitive credential field refusal and safe folder opening | `src-tauri/src/backup.rs`, `storage.rs` |
| Storage compaction | `compact_storage`: removes expired cache files, orphaned temp files and surplus snapshots on request | `src-tauri/src/compaction.rs`, `storage.rs` |
| Notes vault export | `export_markdown_vault`: writes a notes vault as a folder of Markdown files in `exports/` | `src-tauri/src/vault_export.rs` |
| `SecretPort` | `secret_get` / `secret_set` / `secret_clear` use the desktop OS keychain with a desktop-only `localStorage` fallback, Android Keystore-backed encryption, or iOS process memory | `src-tauri/src/secrets.rs`, `src-tauri/src/android_secrets.rs` |
| Window | `desktop_set_window_badge`: shows the unread signal count in the window title (`Asterism (5 new)`); window geometry is saved to `window-state.json` in the app data dir | `src-tauri/src/badge.rs`, `window_state.rs` |
| Window theme | `desktop_set_window_theme`: `"dark"`, `"light"` or `"system"` for the native title bar and window frame | `src-tauri/src/theme.rs` |
| System tray | Native tooltip, quick navigation, Quick Capture, star sync, quit, and close-to-tray. The macOS template icon opens a translated menu on left-click. Windows retains left-click and double-click to restore the window. | `src-tauri/src/tray.rs` |
| Single instance | a second launch exits and brings the running window back to the foreground, through `tauri-plugin-single-instance` | `src-tauri/src/lib.rs` |
| Notifications | `desktop_notify_signals`: native OS notifications for new signals; the title and body are sanitized (control characters and bidi overrides stripped, length capped) before the OS sees them | `src-tauri/src/notifications.rs` |
| Links | `desktop_open_external_url`: opens `http`/`https` links in the default browser through `tauri-plugin-opener`; a click handler and `window.open` wrapper in `adapters/tauri.ts` route links there | `src-tauri/src/opener.rs` |
| Global shortcut | `shortcut::init` registers the best-effort default Quick Capture shortcut `CommandOrControl+Alt+Shift+A` (silently skipped when unavailable); `desktop_set_global_shortcut` adds an optional system-wide shortcut that toggles the main window, off by default | `src-tauri/src/shortcut.rs` |
| Diagnostics | `desktop_open_data_dir`: opens the app data dir in the system file manager; `desktop_runtime_info`: read-only version, platform, and tray facts; `get_storage_health`: read-only counts and sizes of the stored files; `export_diagnostics_report`: redacted JSON report for bug reports | `src-tauri/src/diagnostics.rs`, `storage.rs` |
| Bootstrap | `desktop_bootstrap`, `desktop_ollama_models`: env var names/booleans, `follow.json`, local Ollama models, `dataDir`, version/runtime metadata | `src-tauri/src/lib.rs`, `follow_config.rs` |

The web app picks the adapter in `apps/web/src/adapters/index.ts`. When
`window.__TAURI_INTERNALS__` is present it uses `apps/web/src/adapters/tauri.ts`. Otherwise it
keeps the browser and local-bridge adapters, so web builds behave exactly as before.
`@tauri-apps/api/core` is dynamic-imported only inside `tauri.ts`, so the plain web bundle never
calls native code.

## Security model

The desktop shell uses the same rules as `apps/web/server/local-bridge.ts`:

- **SSRF guard.** Only `http:` and `https:` targets are allowed, and URLs with embedded
  credentials are refused. The guard blocks RFC1918, loopback, link-local and cloud metadata
  (`169.254.*`, `metadata.google.internal`), CGNAT, IPv6 ULA and link-local, IPv4-mapped IPv6,
  and `.local`, `.localhost` and `.internal` hosts. The one exception is local Ollama on port
  `11434` or the loopback `OLLAMA_HOST`. Every redirect hop is checked again.
- **GitHub token scope.** `GITHUB_TOKEN` and `GH_TOKEN` are injected only for
  `https://api.github.com`.
- **LLM key scope.** Keys come only from an allowlist of env vars: the known provider vars plus
  the `api_key_env` names in `follow.json`. `GITHUB_TOKEN` can never be used as an LLM key. A key
  is injected only for an origin that a built-in preset or a `follow.json` profile binds to that
  variable.
- **No raw env secrets in the webview.** Bootstrap returns env var names and booleans only. A
  caller-supplied key (Settings, manual mode) always takes precedence, and nothing is injected
  alongside it.
- **Least-privilege IPC.** `build.rs` declares an app manifest, so each custom command is opt-in.
  The 21 shared commands work on desktop and mobile. The 12 desktop-only commands add Ollama
  discovery, folder integration and window controls.
  - Shared on both platforms — `desktop_bootstrap`, `desktop_runtime_info`, `desktop_http_request`, `desktop_http_cancel`,
  `storage_load_state`, `storage_save_state`, `storage_get_cache`, `storage_set_cache`,
  `list_state_backups`, `read_state_backup`, `create_state_backup`, `restore_state_backup`,
  `compact_storage`, `get_storage_health`, `export_markdown_vault`, `export_diagnostics_report`,
  `secret_get`, `secret_set`, `secret_clear`, `desktop_open_external_url`, `desktop_notify_signals`.
  - Desktop only — `desktop_ollama_models`, `open_backups_folder`, `open_export_folder`, `get_sync_folder_status`,
  `configure_sync_folder`, `read_sync_folder`, `write_sync_folder`, `desktop_set_window_badge`,
  `desktop_set_window_theme`, `desktop_set_tray_summary`, `desktop_open_data_dir`,
  `desktop_set_global_shortcut`.
  - macOS only — `pick_sync_folder` selects and validates a candidate directory for the Sync Folder path field.
  - Android only — `take_pending_share_intent` consumes the latest pending text share.

  `capabilities/desktop.json` grants the 33 native commands and `core:event:allow-listen` /
  `core:event:allow-unlisten` for tray actions. `capabilities/mobile.json` grants the shared commands
  to Android and iOS. `capabilities/android-share.json` adds the share command and event
  subscriptions on Android. The `main` window has no Tauri filesystem, shell or window grants.
- **TLS.** Desktop uses the operating system's certificate verification. Android and iOS
  use rustls with ring and bundled WebPKI public roots, with the same per-hop SSRF checks,
  DNS pinning, request timeout and cancellation. Mobile bootstrap skips local Ollama discovery
  and reports `mobile-native`, the target platform, no tray and a null global shortcut.
- **External links.** `desktop_open_external_url` refuses every scheme except `http` and `https`,
  URLs without a host, embedded credentials, percent-encoded hosts, backslashes, whitespace, control
  characters, invisible and bidi characters, and URLs over 4 KB (4096 bytes). It also refuses
  loopback, private-network, link-local and cloud metadata hosts, single-label names such as
  `router`, and suffixes such as `.lan` and `.corp`; only debug builds may open the Vite dev server.
  Hosts are checked as written, without a DNS lookup. The Rust command calls the opener
  plugin for the system browser or a mobile intent. The plugin's click-interception script
  is disabled, and the webview receives no `opener:*` grants.
- **Data folder.** `desktop_open_data_dir` takes no arguments. It can only open the app's own data
  dir, so the webview cannot pass it a path.
- **State backups.** The webview passes a snapshot id, never a path. Only names the app generates
  are accepted, symbolic links and junctions are refused, and errors contain no paths or file
  content. See "State backups" below.
- **Notes vault export.** The webview passes a title and relative paths, never a folder. Every path is
  checked before anything is written, and links inside the data dir are refused. See "Notes vault
  export" below.
- **Export folder.** `open_export_folder` takes the name of one folder in `exports/`, never a path.
  Files, links and unusual names are refused, and no shell is involved. See "Opening an export"
  below.
- **CSP.** `connect-src` is limited to `'self'` and IPC, so all network traffic goes through the
  native port. `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and
  `frame-ancestors 'none'` are also set.
- **CSP `img-src` allowlist.** GitHub avatars are loaded from
  `https://github.com/<login>.png?size=80`, which answers with a `302` redirect to
  `https://avatars.githubusercontent.com/u/<id>`. Both hosts are therefore listed explicitly in
  `img-src` (`'self' data: blob: https://github.com https://avatars.githubusercontent.com`); without
  the CDN host the redirect target is blocked and the avatar stays blank. No wildcard (`*`) and no
  plaintext `http:` source is allowed. `apps/desktop/src-tauri/src/security.rs` parses
  `tauri.conf.json` at test time and asserts this allowlist (and that `connect-src` stays local
  only), so a future CSP edit cannot silently break avatars or widen the network boundary.
- **Release hardening.** `devtools` is disabled in the window config and the `tauri` crate's
  `devtools` feature is not enabled, so release installers do not expose the web inspector.
  The window opens centred (`center: true`) with a `backgroundColor` of `#0E1016`, matching the
  obsidian icon base, so the native frame never flashes white while the webview boots. Saved
  geometry still takes precedence over the centred default once `window-state.json` exists.
  Window size, position, and maximized state are saved natively to `window-state.json` in the
  app data dir (atomic write, debounced on move/resize, flushed on close and on exit) and clamped
  to the available monitors before the window is first shown, so a window last used on an
  unplugged monitor comes back centred on the primary one. No webview API or extra permission is
  involved.

`follow.json` is looked up in this order:

1. `$ASTERISM_FOLLOW_CONFIG`
2. `<app config dir>/follow.json`
3. `config/follow.json` in the working directory or up to four parent directories (a repo checkout)

## System tray, notifications, and close-to-tray

- **Native system tray.** macOS uses a monochrome template icon. Left-click opens the menu,
  whose labels follow the app language. Choose **Show Asterism** to restore the main window.
  Windows retains click-to-restore, and Linux uses its tray menu when available.
- **Quick Capture from the tray and shortcut.** The tray menu's `Quick Capture` entry and the
  default global shortcut both call `open_quick_capture` in `tray.rs`: the main window is restored,
  shown, and focused, then `asterism://open-quick-capture` (`tray::QUICK_CAPTURE_EVENT`) is emitted.
  The webview's `useDesktopQuickCapture` hook (`apps/web/src/hooks/useDesktopQuickCapture.ts`)
  listens for it and opens the Quick Capture dialog; outside Tauri the hook is a no-op.
- **Close-to-tray.** Clicking the window's title bar X button does not quit the app. The close
  request is intercepted (`api.prevent_close()`), the current window geometry is flushed to
  `window-state.json`, and the window is hidden, so Asterism keeps running in the system tray
  like Linear, Raycast, or Discord. A `AtomicBool`-backed `AppQuittingState` distinguishes this
  from a real quit: it is set by the tray's `Quit Asterism` entry and by an OS-level quit
  (`RunEvent::ExitRequested`), and once set it is never cleared, so a window close that arrives
  during a quit is not absorbed by the tray.
- **No tray, no close-to-tray.** The tray icon is only created when the platform supports it
  (on Linux, `libappindicator`/`libayatana-appindicator` must be present; a missing library is
  detected before the tray is asked for, because `libappindicator` panics when it is absent).
  When the tray could not be created, `should_hide_to_tray` returns `false` and the window
  closes for real, so the app never becomes unreachable.
- **Tray summary.** `desktop_set_tray_summary(unread_count, status_text, locale)` sets the tooltip:
  `Asterism · 12 unread signals`, `Asterism · 12 unread signals — <status>`,
  `Asterism — <status>`, or `Asterism — All caught up` when nothing is unread and no status is
  given. Control characters and bidi overrides are stripped from the status, which is capped at
  120 characters; the whole tooltip is cut to 120 UTF-16 units, which fits the Windows buffer. Without a tray
  the command succeeds and does nothing. `desktop_set_window_badge` also updates the tooltip, but
  only when the count changed, so it does not wipe a status sent with the same count. On
  macOS the unread count and empty state follow the app language, even if the menu update fails.
- **Single instance.** `tauri-plugin-single-instance` is registered first and Rust-side only.
  Starting Asterism again exits the new process before it opens a window or touches the stored
  state, and the running instance calls `unminimize()`, `show()`, and `set_focus()` on its main
  window. The lock is keyed by the app identifier, so `pnpm desktop:dev` also hands over to an
  installed Asterism that is already running; quit that one from the tray first.
- **Native notifications.** `desktop_notify_signals` submits new signals with a sanitized title
  and body. The watchlist switch opts into one summary per scan for high-priority alerts.
  macOS checks UserNotifications authorization. Choose **Allow Notifications** in the Asterism
  menu bar to request permission. After a denial, use **System Settings → Notifications →
  Asterism**. Every later choice of the entry reads the current permission again and answers with
  a short system dialog, one at a time. It never prompts twice or changes a setting. The watchlist
  rechecks on window focus and after a menu-bar authorization request.
  There is no startup prompt. The webview can check permission through the existing command.
  It has no grant to request authorization.
- **macOS results.** `scheduled` means the OS accepted a request. macOS controls when and how it
  appears. The other submission results are `permission-not-determined`, `permission-denied`,
  `permission-unavailable`, and `outcome-unknown`. A read-only check can return
  `permission-granted`. On permission recovery the watchlist can include up to 20 still-unread
  matches from the watchlist's existing source window in one summary, with at most one retry
  per rejected submission. New matches can trigger a permission recheck after a temporary
  failure. Other matches stay in the watchlist. An unconfirmed submission is kept separately from
  scheduled alerts and is skipped on later scans to avoid a duplicate if the OS responds late.
- **TLS.** Desktop uses the operating system's certificate verification. Android and iOS
  use rustls with ring and bundled WebPKI public roots, with the same per-hop SSRF checks,
  DNS pinning, request timeout and cancellation. Mobile bootstrap skips local Ollama discovery
  and reports `mobile-native`, the target platform, no tray and a null global shortcut.
- **External links.** `desktop_open_external_url` opens `http`/`https` links in the default
  browser through the validated Rust opener command (see the security model above).

### Tray menu and the `asterism:tray-action` event

A separator divides the groups: show and Quick Capture, navigation, sync, quit.

| Menu id | Label | Action | Event payload |
| --- | --- | --- | --- |
| `show` | `Show Asterism` | shows and focuses the main window | none |
| `quick_capture` | `Quick Capture` | shows the window, then emits `asterism://open-quick-capture` | none |
| `nav_explore` | `Explore Signals` | shows the window, then emits | `{ "kind": "navigate", "view": "explore" }` |
| `nav_library` | `My Library` | shows the window, then emits | `{ "kind": "navigate", "view": "library" }` |
| `nav_people` | `People & Constellation` | shows the window, then emits | `{ "kind": "navigate", "view": "people" }` |
| `sync_now` | `Sync Stars Now` | shows the window, then emits | `{ "kind": "sync" }` |
| `quit` | `Quit Asterism` | sets `AppQuittingState`, saves the window geometry, exits | none |

As a TypeScript type, the payload of `asterism:tray-action` is:

```ts
type DesktopTrayAction =
  | { kind: "navigate"; view: "explore" | "library" | "people" }
  | { kind: "sync" };
```

- Rust only shows the window and emits the event. `listenDesktopTrayActions` in
  `apps/web/src/adapters/tauri.ts` validates the payload, ignoring a `kind` or `view` it does not
  know, and `App.tsx` changes the view or runs the sync.
- `Quick Capture` (`quick_capture`) sends no `asterism:tray-action` payload. It emits the separate
  `asterism://open-quick-capture` event described above, which `useDesktopQuickCapture` handles.
- Events are not queued: one emitted before the webview has registered its listener is lost.
- Subscribing needs `core:event:allow-listen` and `core:event:allow-unlisten`, the only event
  permissions in `src-tauri/capabilities/desktop.json`.

## Global shortcut

`shortcut::init` registers the default Quick Capture shortcut `CommandOrControl+Alt+Shift+A`
(`DEFAULT_QUICK_CAPTURE_SHORTCUT` in `shortcut.rs`) at startup on a best-effort basis. Pressing it
restores, shows, and focuses the main window and emits `asterism://open-quick-capture`, the same
event as the tray's Quick Capture entry. If another app already owns the combination, or the system
or plugin refuses it, startup logs a warning (`quick_capture_shortcut_unavailable`,
`shortcut_init_failed`, or `shortcut_unsupported`) and continues silently without the shortcut; the
tray entry still works. The plugin is added in `shortcut::init` rather than on the app builder, so
an unavailable global shortcut backend cannot abort launch.

- **Linux.** Global shortcuts work in X11 sessions only (`DISPLAY` set and `WAYLAND_DISPLAY`
  unset). Under Wayland the default Quick Capture shortcut is skipped at startup with a warning,
  and `desktop_set_global_shortcut` returns `shortcut_unavailable`.
- **User-configured window toggle (off by default).** `desktop_set_global_shortcut(shortcut)`
  registers one separate system-wide shortcut that toggles the main window and returns it in
  canonical form, such as `CommandOrControl+Shift+A`. Nothing is registered for it at launch, and
  Rust does not save the choice: the UI has to store it and set it again on each start. `null`, an
  empty string, or only spaces clears it; other blank text, such as a line break, is refused and
  leaves the current shortcut in place.

- **Behaviour.** If the main window is visible and focused, the shortcut hides it to the tray, or
  minimizes it when there is no tray. Otherwise it restores, shows, and focuses the window.
- **Accepted.** Modifiers plus one of `A`-`Z`, `0`-`9`, or `Space`, in any order and case. `Ctrl`
  becomes `CommandOrControl` on Windows and Linux; on macOS `Control` and `Command` stay separate.
- **Refused.** Line breaks, tabs, and any other character outside printable ASCII, even around a
  valid shortcut; a repeated modifier; and anything else, including function keys, `Tab`, `Delete`,
  and `Escape` (so `Alt+F4` and `Ctrl+Alt+Delete`); Ctrl or Command as the only modifier (`Ctrl+C`,
  `Ctrl+V`); Shift as the only modifier; the Windows key; `Alt+Space` on Windows and Linux; and
  macOS system shortcuts such as `Command+Shift+4`, `Control+Command+Q` (lock screen), and
  `Command+Option+Space`.
- **Changing it.** The old shortcut is unregistered before the new one is registered. If the new one
  is refused, the old one is put back.
- **AltGr.** On Windows, AltGr is the same as `Ctrl+Alt`, so a `Ctrl+Alt+<letter>` shortcut can take
  over a character typed with AltGr on some keyboard layouts.
- **Linux.** Works in X11 sessions only. Under Wayland the command returns `shortcut_unavailable`.
  The separate default Quick Capture shortcut is skipped at startup under Wayland as well.

Errors are strings of the form `<code>: <message>`:

| Code | Meaning |
| --- | --- |
| `shortcut_invalid` | not a modifier combination with one supported key |
| `shortcut_reserved` | used by the system or by most apps |
| `shortcut_in_use` | another app has already registered it |
| `shortcut_unavailable` | global shortcuts do not work on this system |
| `shortcut_failed` | the system refused the change for another reason |

## Data folder and runtime info

- `desktop_open_data_dir()` creates the app data dir if it is missing, opens it in Explorer, Finder,
  or the Linux file manager, and returns its full path.
- `desktop_runtime_info()` returns the facts below. It contains no environment variables, tokens, or
  keys. The home folder is shortened to `~`, and the account name in any other user's profile
  becomes `<user>`, so it can be pasted into a public issue.

```ts
interface DesktopRuntimeInfo {
  appVersion: string;            // "0.3.0-beta.1"
  runtime: "desktop-native" | "mobile-native";
  platform: "windows" | "macos" | "linux" | "android" | "ios";
  arch: string;                  // "x86_64" | "aarch64" | ...
  dataDirDisplay: string;        // "~\\AppData\\Roaming\\dev.asterism.desktop"
  trayAvailable: boolean;
  globalShortcut: string | null; // the registered window-toggle shortcut, not the default Quick Capture one
}
```

## Storage health

`get_storage_health()` measures the files in the app data dir without changing them. The report
holds only numbers and flags, with no paths, file names or content, so it can be pasted into a
public issue.

```ts
interface DesktopStorageHealth {
  stateExists: boolean;
  stateBytes: number;
  stateRevision: number | null; // null until the state was read or saved in this session
  hasCorruptState: boolean;  // state.corrupt.json exists: an unreadable state was set aside
  backupCount: number;       // snapshots that list_state_backups shows
  backupTotalBytes: number;
  maxBackups: number;        // 5
  cacheEntryCount: number;
  cacheTotalBytes: number;
  cacheMaxEntries: number;   // 2000
  cacheMaxBytes: number;     // 134217728 (128 MiB)
  tempFileCount: number;     // temp files left behind by interrupted writes
}
```

- Missing files and folders count as empty. A folder that cannot be read is an error, because zeros
  would look like an empty store.
- Symbolic links and junctions inside the data dir are skipped, so a linked `backups/` or `cache/`
  counts as empty. Files that Asterism did not name are not counted.
- `getDesktopStorageHealth` in `apps/web/src/adapters/tauri.ts` wraps the command. Settings →
  Local Snapshots shows the report.

## Storage compaction

`compact_storage(max_age_days)` frees disk space without touching the saved state. The age is
optional: 30 days by default, and any other value is limited to 1 to 365.

```ts
interface StorageCompactionReport {
  maxAgeDays: number;           // the age limit in use
  removedCacheFiles: number;
  removedTempFiles: number;
  prunedBackupFiles: number;
  freedBytes: number;           // size of all removed files
  remainingCacheBytes: number;
  remainingBackupCount: number; // snapshots that list_state_backups shows
}
```

- **Cache.** Responses unused for longer than the limit are removed.
- **Temp files.** Leftovers of interrupted writes are removed once they are an hour old. Younger ones
  may still be in use.
- **Snapshots.** Those beyond the newest five are removed. The newest one that can be restored always
  stays, and if none can be restored, nothing is removed.
- Links and junctions inside the data dir, files Asterism did not name, and files dated in the future
  are left alone. Missing folders count as empty.
- A file that another program holds open stays and does not stop the rest. It is recorded in the
  diagnostics report as `storage_compaction_incomplete`.
- `compactStorage` in `apps/web/src/adapters/tauri.ts` wraps the command. Settings calls it with 30
  days and shows what was freed.

## Notes vault export

`export_markdown_vault(vault_name, files)` writes a notes vault for Obsidian or Logseq to
`<app data dir>/exports/<title>-<UTC time>/`. Each file is `{ relativePath, content }`.

```ts
interface VaultExportResult {
  folderName: string; // "Asterism-vault-20261224-103000Z", never a full path
  fileCount: number;
  totalBytes: number;
}
```

- **Title.** Reduced to ASCII letters, digits, `-` and `_`, and cut to 48 characters. Without any of
  them it becomes `asterism-vault`. If the folder already exists, `-2`, `-3` and so on is added.
- **Limits.** 4,000 files, 2 MiB per file, 32 MiB in total, and 180 characters and three levels per
  path.
- **All or nothing.** Every file is checked first. The files then go to a hidden staging folder that
  is renamed at the end. A failure removes it, and one left by a crash is removed by the next export
  once it is an hour old.
- `exportMarkdownVault` in `apps/web/src/adapters/tauri.ts` wraps the command. The notes vault dialog
  in the Library shows a button for it in the desktop app only.

An error starts with one of these codes:

| Code | Meaning |
| --- | --- |
| `vault_empty` | there are no files |
| `vault_too_many_files` | more than 4,000 files |
| `vault_file_too_large` | a file is over 2 MiB |
| `vault_too_large` | all files together are over 32 MiB |
| `vault_invalid_path` | a path is absolute, leaves the folder, does not end in `.md`, or does not work on every platform |
| `vault_duplicate_path` | two paths are the same when case is ignored |
| `vault_link_refused` | `exports/` or a folder in it is a symbolic link or junction |
| `vault_io` | the system could not write the files |

### Opening an export

`open_export_folder(folder_name)` shows one exported vault in Explorer, Finder or the Linux file
manager. It takes the `folderName` that `export_markdown_vault` returned and returns nothing.

- **Name.** 1 to 128 ASCII letters, digits, `.`, `_` and `-`. Names that start or end with a dot,
  contain `..`, or are Windows device names such as `CON` and `COM1` are refused.
- **Folder.** `exports/` and the folder must both exist and be real folders, not files, symbolic
  links or junctions. The final path must lie directly inside `exports/`.
- **No shell.** The path is the only argument of `explorer.exe`, `open` or `xdg-open`.
- The command succeeds once the file manager has been started. It does not wait for a window.
- `openExportFolder` in `apps/web/src/adapters/tauri.ts` wraps the command. The notes vault dialog
  shows an "Open folder" button after a successful export, in the desktop app only.

An error starts with one of these codes and never contains a path or the name:

| Code | Meaning |
| --- | --- |
| `export_folder_invalid_name` | the name is not a plain folder name |
| `export_folder_missing` | the folder or `exports/` does not exist |
| `export_folder_not_a_folder` | there is a file with that name |
| `export_folder_link_refused` | the folder or `exports/` is a symbolic link or junction |
| `export_folder_outside` | the final path is not directly inside `exports/` |
| `export_folder_io` | the system could not read the folder |
| `export_folder_launch_failed` | the file manager could not be started |

## Diagnostics report

`export_diagnostics_report()` collects what a bug report needs. It takes no arguments, writes
nothing and sends nothing.

```ts
interface DesktopDiagnosticsReport {
  generatedUnixMs: number;
  appVersion: string;                         // "0.3.0-beta.1"
  os: string;                                 // "windows" | "macos" | "linux"
  arch: string;                               // "x86_64" | "aarch64" | ...
  storageHealth: DesktopStorageHealth | null; // null when the files could not be measured
  recentErrors: {                             // oldest first, at most 50
    timestampUnixMs: number;
    subsystem: string;                        // "storage", "backup", "http", ...
    code: string;                             // "state_save_failed", ...
    message: string;                          // at most 240 characters
  }[];
}
```

- `recentErrors` holds failed commands and the warnings that also go to stderr. The list lives in
  memory only: it is never written to disk and is empty after a restart. The 51st error replaces the
  oldest one.
- Messages are cleaned before they are stored. A URL becomes `<url>`, the home folder `~`, any other
  account name `<user>`, and known credential formats, `Bearer` values and unbroken runs of 32 or
  more letters and digits `[REDACTED]`. Control and invisible characters are removed.
- Failed HTTP requests, links and notifications are recorded with a fixed text, because their errors
  can name a host, a repository or a person. Cancelled requests are not recorded.
- In Rust, add a failure with `log_warning`, `track` or `record_error`. Never pass text the user
  wrote or chose: the redaction cannot recognize it.
- `exportDesktopDiagnosticsReport` in `apps/web/src/adapters/tauri.ts` wraps the command. Settings
  copies the report to the clipboard.

## Window theme

The main window starts with the dark native theme, matching its `#0E1016` background, so a cold
start shows no light title bar. The webview then calls `desktop_set_window_theme` with the theme
in use. Any value other than `"dark"`, `"light"`, or `"system"` is an error.

The native theme also sets `prefers-color-scheme` inside the webview. When the user has not picked
a theme, the UI must send `"system"` rather than the value it read from `matchMedia`: until it
does, the media query reports the dark startup theme, not the OS setting.

## Storage format and multiple windows

- `<app data dir>/state.json` stores the revision envelope
  `{ "__asterismEnvelope": 1, "revision": N, "savedAt": ms, "state": {...} }`; legacy raw state
  documents are still readable and are rewritten as an envelope on the next save.
- `<app data dir>/cache/<fnv1a64(key)>.json` stores one `{ key, entry }` HTTP cache document per
  key.
- Writes go to a sibling temp file, are `fsync`ed, and are renamed over the target while holding
  a process-wide write mutex. `storage_save_state` accepts `expected_revision` (the revision the
  window last read or wrote) and refuses inside the lock with a `storage_conflict: stored
  revision N is newer than expected M` error when a newer state is on disk; it also refuses to
  lower the stored revision.
- `TauriStoragePort` mirrors every successful save into the webview IndexedDB
  (`asterism_v2`). On load it reads both native state and the mirrored copy, keeps the newer one
  (`savedAt`, then `revision`, then envelope preference), and writes it back to native storage if
  the mirror won. If a native command fails, state/cache fall back to IndexedDB.
- If another window/instance commits a newer `state.json` first, the stale window gets a
  `storage_conflict` error, nothing is overwritten, autosave pauses, the unsaved snapshot is kept
  as a recovery backup (in IndexedDB, listed under Settings → Local Data, never merged
  automatically), and the UI asks the user to reload or export the unsaved data.

## State backups

`<app data dir>/backups/` holds the five newest snapshots of `state.json`, named
`state-backup-<unix ms>.json`.

- **When.** A save first snapshots the state it replaces if the newest snapshot is at least a day
  old, or at least a minute old when the new state is less than half the size of the old one. A
  failed automatic snapshot is logged and does not block the save. `create_state_backup` makes one
  on demand.
- **Atomic rotation.** A snapshot is written to a temp file, `fsync`ed and renamed. The oldest ones
  are removed only after that, and only files with names the app generates.
- **Preview.** `read_state_backup(id)` returns one snapshot without changing anything. Settings
  compares it with the current data and shows what a restore would change.
- **Restore.** `restore_state_backup(id)` holds the store lock from start to finish. It checks the
  snapshot, snapshots the current state so the restore can be undone, then replaces `state.json`
  atomically. If it fails, a readable state stays as it was.
- **No Gist permission.** The restored state has no automatic Gist sync, permission to upload or
  waiting upload, since these may have been withdrawn after the snapshot. The linked Gist stays, to
  be compared and confirmed again. The snapshot file is not changed.
- **Revisions only go up.** The restored state gets a revision one above both the snapshot's and the
  highest one seen in this session. A window that still holds older data gets a `storage_conflict`
  instead of saving over the restored state, so the UI has to reload after a restore.

Errors are strings of the form `backup_<code>: <message>`.

## Prerequisites

- Node.js and pnpm (repo root `packageManager`)
- Rust stable: `winget install Rustlang.Rustup`, or https://rustup.rs (`rustup default stable`)
- Windows: Visual Studio Build Tools with the "Desktop development with C++" workload, plus
  WebView2 (preinstalled on Windows 10 and 11)
- macOS: `xcode-select --install`
- Linux: a Secret Service provider (GNOME Keyring or KWallet) and these system libraries
  (Debian/Ubuntu package names; CI installs the same set on Ubuntu 24.04):

  ```sh
  sudo apt-get update
  sudo apt-get install -y build-essential pkg-config libwebkit2gtk-4.1-dev \
    libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev libssl-dev
  ```

## Commands

Run these from the repo root:

```sh
pnpm install
pnpm desktop:dev     # builds @asterism/core, starts Vite on 127.0.0.1:5173, opens the window
pnpm desktop:build   # builds core and web, then bundles installers into src-tauri/target/release/bundle
pnpm desktop:check   # cargo check + cargo clippy + cargo test for src-tauri (requires cargo/Rust in PATH)
```

The root `pnpm typecheck`, `pnpm test` and `pnpm build` scripts do not touch Rust. CI runs
the same three Rust checks, all with `--locked`, in a separate `desktop` job on
Ubuntu, macOS and Windows, and treats warnings as errors. The JS `verify` job stays Rust-free.

## Packaging and version

- The source tree builds [v0.3.0-beta.2](../../CHANGELOG.md#030-beta2---2026-12-27).
  [v0.2.7](https://github.com/HowHaoChih/asterism/releases/tag/v0.2.7) is the latest stable download.
- `pnpm desktop:build` runs the web build, then `tauri build`. On Windows it produces an MSI and
  an NSIS installer under `apps/desktop/src-tauri/target/release/bundle/` (`msi/` and `nsis/`).
- Icons in `src-tauri/icons/` come from the hand-drawn Asterism constellation mark
  (`src-tauri/icons/asterism-icon.svg`): an obsidian rounded base with a faint inner rim glow, an
  amber-gold primary star, four moonlight-white secondary stars, and hairline star trails. The SVG
  is the source of truth; every raster size is rendered from it at 1024px and downsampled.
  `icon.ico` ships 16/24/32/48/64/128/256 frames, and the 16/24/32 frames use a
  small-size-optimised redraw (bolder trails, no field dust) so the taskbar icon stays legible.
  The set also includes macOS `icon.icns`, PNG sizes, and Windows Store logos.
- Windows installers have no publisher signature. macOS builds are ad-hoc signed and not notarized,
  so Gatekeeper blocks a downloaded copy; see [the release guide](../../docs/releasing.md#macos-signing-and-gatekeeper).
  The Android release job signs the arm64 APK with the project's release key. Updates install
  manually. See the [release guide](../../docs/releasing.md).

## Android Keystore and notifications

The Android-only Cargo dependency in `src-tauri/android-keystore/` publishes its native
Gradle library path through Tauri. A standard Tauri Android scaffold applies the generated
`tauri.settings.gradle` and `app/tauri.build.gradle.kts` to include the library.
Rust registers `dev.asterism.keystore.KeystorePlugin` through Tauri during app setup.
The plugin is independent of `MainActivity.kt` and exposes no webview permissions.

GitHub PAT and LLM API key values use the `github_token` and `llm_api_key` slots. Android
Keystore retains the non-exportable AES key and the app's private no-backup directory
retains authenticated ciphertext. Credentials survive restarts and must be entered again
after uninstalling the app or clearing its data.

`desktop_notify_signals` checks notification availability on Android and uses the notification
plugin's merged `POST_NOTIFICATIONS` manifest declaration and Android 13+ permission request.
On Android it returns a `status` of `sent`, `permission-denied`, or `permission-unavailable`.
Windows and Linux use the Rust-side notification plugin and return `true` on successful submission.
Enable system notifications in the Signal watchlist dialog. Android checks permission the next
time a scan produces a new high-priority alert.

Android's system share sheet can send `text/plain` to Asterism. Quick Capture opens with the
shared subject and text, including when the share starts the app. The latest valid share is held
in memory until Quick Capture's frontend claims it.
