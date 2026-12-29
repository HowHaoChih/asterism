# Changelog

All notable changes to Asterism are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Setting up Gist sync is one guided flow. Signing in or opening Gist sync looks for the sync Gist of the account: a single one leads to the preview, several to a choice, and only an account without one is offered a new private Gist. Nothing is linked, downloaded into this device or uploaded before a confirmation, and entering a Gist ID moved under Advanced.
- On phones the sync dialog is a full page with one main action.
- On phones the top bar is gone and the page starts at the top edge. The tab bar has five places with search in the middle; sync and the light / dark switch are in Settings and in the search, language is in Settings, and a running sync shows above the tabs with a cancel button.
- On phones short dialogs open from the bottom edge, search and drawers take the whole screen, and decisions that cannot be undone wait in the middle for a button. Touch screens show no keycaps and keep an undo for eight seconds.

### Fixed

- A failed search for sync Gists is no longer mistaken for an account without one. Expired sign-ins, missing Gist permission, rate limits and connection problems each offer their own way on, also when a classic token lacks the `gist` scope, and signing in again returns to the sync.
- Creating a sync Gist searches again first, so a lost answer or a second device does not lead to a duplicate. After a creation without a clear answer, also across a reload or a new sign-in, another one is created only when the same GitHub account finds nothing in a complete search and you confirm again. Another account on the same device is not held up by it and creates its own after its own search. An upload that 0.3.0-beta.2 left in its queue without a linked Gist no longer blocks every account: after a complete search finds nothing, each account can create one Gist once you confirm that the earlier result is unknown. The old upload is never sent again. Importing a backup with such an upload is treated like a start with one: a linked Gist stays linked, but automatic sync stops and nothing is written until you confirm a new comparison. No backup turns on automatic sync or uploads by itself: they go on only if they are allowed on this device at that moment for the same account and Gist, and otherwise wait for a new comparison. Undoing an import brings back the data, but not what was withdrawn in the meantime. After a new sign-in, a refusal by GitHub or a change of the linked Gist, a new comparison is needed; after a sign-out or an account change, the link and the changes waiting for the earlier account are not restored. Restoring a snapshot in the desktop app follows the same rule before anything is written: automatic sync, the permission to upload and waiting uploads stay out of the restored data, the linked Gist waits for a new comparison, and the snapshot itself is not changed. The same applies when the desktop app has lost its data file and starts from its second copy. Nothing is created while GitHub does not say which account is signed in. A linked Gist that is not in the signed-in account is not compared. When the account changes during an upload, the app says that the Gist may already be updated.
- A key pressed right after the list, a drawer or a dialog appears is no longer lost.
- macOS: choosing Allow Notifications in the menu bar after notifications were refused, already allowed or could not be checked now says so and names the next step, instead of doing nothing.
- macOS: the app in the DMG is now fully ad-hoc signed as `dev.asterism.desktop` with its resources sealed, instead of carrying only the linker's signature. It is still not notarized, so Gatekeeper blocks a downloaded copy until you allow it.
- macOS: `CFBundleVersion` now tells pre-releases apart (`3.0.32` for 0.3.0-beta.2).

## [0.3.0-beta.2] - 2026-12-27

### Added

- GitHub OAuth Device Flow sign-in with the built-in public OAuth Client ID, requiring no client secret or custom backend. On Windows, macOS, Linux and Android, sign in using a displayed eight-character code and the system browser; the token is stored in the desktop system keychain or Android Keystore and used to connect the GitHub account. Optionally request the `gist` scope for private Gist sync.
- The optional Cloudflare Worker proxy allows the OAuth endpoints for PWA sign-in. Personal access tokens and the `GITHUB_TOKEN` environment variable remain available as advanced alternatives; existing credentials are never sent to OAuth endpoints.

## [0.3.0-beta.1] - 2026-12-27

### Added

- A native Tauri v2 Android app (`dev.asterism.app`) and signed arm64 APK builds alongside the Windows, macOS and Linux installers. GitHub Actions verifies the APK signature and stages the assets with SHA-256 checksums.
- Android Keystore-backed AES-GCM storage for GitHub and LLM credentials, a phone notification setting with Android 13+ permission handling, and hardware Back routed through the app's back stack.
- Quick Capture opens from Android system shares (`ACTION_SEND`) on cold and warm starts and from the installed PWA's Web Share Target. Explore also supports touch-only swipe triage and pull to sync, and exports can use the system share sheet through the Web Share API.
- Four app-wide font sizes from Compact (92.5%) to Large (125%). Settings, the command palette and `Alt+=`, `Alt+-` and `Alt+0` control the size. The preference applies before first paint and travels with Preferences Packs and private Gist sync.
- A focus reading mode in the triage drawer with an `F` shortcut, a reading progress hairline and more room for the article on 2K displays.
- Full note previews in search, with two columns on 2K displays for scanning results alongside the original text.

### Changed

- Wider layouts at 1680px and 2200px, with static star-chart arcs, contrast-checked dark surfaces, CSS `linear()` spring motion, observatory-themed empty states and shimmer on loading skeletons.
- Explore highlights consensus in starlight amber and draws orbital arcs in the resonance ledger. People gives the interactive taste constellation more space and puts ungrouped cards in horizontal rows. Library widens on 2K displays and uses a quieter language spectrum.
- The triage drawer has more legible reading typography, and `Ctrl+K` opens the command palette immediately. Selecting a person jumps to their row in Following, and Shortcut Studio groups are available as palette navigation targets.
- Watchlist rules matching the same event are grouped into one alert. The comparison matrix uses more screen width and keeps both axes visible while scrolling.

- Library remembers its filters while switching pages.

### Fixed

- Curator navigation clears stale Explore filters so the selected curator's results appear.
- Weekly curation goals synchronize across tabs immediately and show an error when a save fails.
- Font scaling now reaches inline text and rendered README headings.
- The standard reading drawer clears the Explore ledger on canvases 2560px and wider.
- The People section index and timeline stay in place when the taste profile first opens.

## [0.2.7] - 2026-12-26

### Changed

- Decoupled the Tauri v2 Rust cross-platform core from desktop-only tray, global shortcuts, window state, local keyring, backup, export, and sync-folder modules and commands with `#[cfg(desktop)]`. Split least-privilege capabilities into `desktop.json` (33 commands) and `mobile.json` (21 shared commands).
- Kept native OS certificate trust on desktop while switching mobile `reqwest` to `rustls-no-provider` with `ring` and built-in WebPKI roots, avoiding Android JNI verifier and AWS-LC NDK dependencies. Per-hop SSRF checks, DNS pinning, timeouts, cancellation, gzip, and Brotli remain supported.
- Routed external links through the cross-platform `OpenerExt` and verified Android `aarch64-linux-android` compilation and Clippy.

## [0.2.6] - 2026-12-26

### Added

- Installable offline PWA with a web manifest, desktop and mobile icons, and a web-only, zero-credential service worker that caches static assets for offline use while strictly excluding API, GitHub, cross-origin, and authorization-header requests.
- An optional personal Cloudflare Worker CORS proxy template in `examples/cloudflare-worker-proxy/` and a mobile deployment guide in `docs/pwa-and-mobile.md`.

### Fixed

- A race between lazy-loaded language dictionaries and immediate reload in the data-safety end-to-end test.

## [0.2.5] - 2026-12-26

### Added

- Mobile safe-area support using `viewport-fit=cover`, `env(safe-area-inset-*)`, and
  `100dvh` across the shell, tab bar, overlays, triage drawer, and toasts.
- On-screen keyboard awareness via `visualViewport` folds away the bottom tab bar and
  fits dialogs above the keyboard so inputs and actions remain reachable.
- A unified back-navigation stack using `dispatchBackNavigation` and browser `popstate`
  closes dialogs first, then the triage drawer, then returns to Explore, while preserving
  desktop backup restore reloads.
- Larger touch targets for coarse pointers and phone layouts that hide desktop-only controls.

## [0.2.4] - 2026-12-26

### Added

- Desktop custom sync folders (Tauri v2) synchronize the credential-free curation file
  `asterism-sync-v1.json` through iCloud Drive, OneDrive, Dropbox, or Syncthing using four
  least-privilege native commands: `get_sync_folder_status`, `configure_sync_folder`,
  `read_sync_folder`, and `write_sync_folder`.
- Desktop-only Settings controls in five languages offer optional startup, focus, and
  edit-debounced automatic sync; the controls are hidden on web.
- Security and durability safeguards include a fixed filename, path traversal and
  symlink/junction rejection, sensitive credential refusal before writing, pre-write re-read
  verification, atomic `fsync` and rename replacement, and non-destructive three-way merging
  of cloud-drive conflict copies.

## [0.2.3] - 2026-12-26

### Added

- Persisted offline sync queue with bounded exponential backoff retry (30 seconds to 15 minutes,
  up to six retries for network and 5xx errors; no retries for 401/403 or public Gist errors),
  and automatic catch-up after reconnect or reload.
- Per-item conflict resolution in the Gist sync studio: keep both, keep local, or keep remote,
  with batch apply-all.
- A bounded local sync history of 20 entries and a Settings sync health summary; no tokens or
  secrets are stored in the history.

## [0.2.2] - 2026-12-26

### Added

- Private GitHub Gist sync automatically checks for remote changes on startup and foreground
  using ETags and 304 responses, merges concurrent changes, pushes edits after an eight-second
  debounce, and retries after offline periods. Sync status and controls remain available in the app.

### Fixed

- Desktop saves are serialized so concurrent writes do not stop autosave; hot reload and page
  reload retain fresh changes, and pending writes are flushed during teardown.

- Discover People samples more curator networks, replaces missing accounts and empty lists,
  and uses smaller projects from your star library and curator activity to find co-starrers.
  When GitHub restricts a project's stargazer list, discovery checks shortlisted candidates'
  public stars for overlap. GitHub following is used to exclude people you already follow.

## [0.2.1] - 2026-12-26

### Added

- People page and command palette: **Browse Starter Packs** at any time, preview what each pack
  would add to your list, and apply it on top without changing the people you already track.
- Desktop: an **Open backups folder** button beside the snapshot controls in Settings → Local
  snapshots, shown only in the desktop app.
- Desktop documentation: the tray **Quick Capture** entry, the default
  `CommandOrControl+Alt+Shift+A` global shortcut, the `asterism://open-quick-capture` event and
  its silent fallback when the shortcut is unavailable.

### Changed

- Backup and Gist sync errors in all five languages now say what happened and what to do next for
  credential fields stopped during backup, unreadable or linked backup folders, oversized or
  unsupported snapshots, missing Gist permissions (403/404), public Gists, offline or rate-limited
  requests, and credential-like content refused during sync.
- Split CI into a fast Ubuntu gate and a full three-platform release and nightly gate.

### Fixed

- Changes made just before a hot reload, page reload or window teardown are no longer lost: the
  store no longer reads an older saved state over the screen, unsaved changes are kept
  synchronously for the next load, and your own actions are saved at once.
- Desktop: two saves close together no longer look like a write from another window, which used
  to turn autosave off until a reload.

## [0.2.0] - 2026-12-25

### Added

#### Evaluate & Contribute

- Vitality grade from A+ to F and a supply-chain check in the deep-reading drawer, each with the
  reasons behind it. The supply-chain check reads whether GitHub reports a security policy, and sync
  keeps that answer fresh for the repositories you follow.
- Decision scorecard with four weight presets and export as an architecture decision record (ADR), in
  the comparison dialog and in the drawer. Kept projects can get a date to review the decision.
- Matching of `package.json`, `Cargo.toml`, `pyproject.toml` and `go.mod` with your library, and export
  of the direct dependencies as a CycloneDX 1.5 or SPDX 2.3 bill of materials.
- Release notes reader in the drawer and an impact report in Release Radar. Both point out security
  fixes, breaking changes, deprecations and migration notes.
- Contribution Radar, which finds beginner-friendly open issues, and a Contribution Blueprint with the
  steps to a first pull request.
- Five note templates in the triage drawer — why a project was starred, a trial plan, a production risk
  review, a security and license review, and a first contribution plan — available in all five
  languages. A template is placed before or after the existing note without overwriting it.

#### Read & Review

- Reading queue with goals and stages, learning paths in four stages, and a study plan as an `.ics`
  calendar.
- Focus sessions planned for the time you have, with a timer, breaks and a reading log.
- Spaced review of queued projects after 1, 3, 7, 14, 30, 60 and 120 days.
- Weekly review wizard, a recap of what changed since your last visit, weekly curation goals, and an
  observatory recap of your keep and skip decisions.

#### Explore & People

- Daily Curator Brief in Explore, which turns today's signals into up to three clear actions.
- Signal watchlist with your own rules and, in the desktop app, optional notifications.
- Cross-community gems, saved filter presets, curator preview cards and a getting-started checklist.
- Taste Twin, which compares your library with the public stars of one other person.
- Topic trends, topic galaxy, curator signal quality and star milestones in the taste profile.
- Follow Packs to share the people you follow, and a scout that finds repositories and curators in a
  pasted article.

#### Library

- Smart Collections that follow your rules — topics, languages, license group, stars, activity, notes,
  tags or lists — and refill themselves from the Library whenever your stars change. Preview the
  matches and keep smart collections beside saved views.
- One Quick Capture for lists of links, SSH remotes, posts, articles and Markdown: it finds GitHub
  repositories, shows what is already in the Library or reading queue, and lets you add the ones you
  choose to the Library, Explore or the reading queue with tags and a note. It replaces the earlier
  dialog that took links only.
- Search completion, new filters such as `topic:` and `license:`, and a search across your notes.
- Cleanup Studio tabs for a health check, forks and duplicates, and changes since a saved baseline.
- Tag studio, library growth chart, saved view templates, and twelve rule packs with a rule check.
- Weekly upgrade brief in Release Radar with real release intervals.
- Import of browser bookmarks, sectioned Awesome Lists and GitHub Star Lists, with a preview first.
  Folder, section and list names can become tags. Star Lists can also become new collections or fill
  existing ones, with tags, collections and new repositories saved together.
- New exports: Awesome List README, static web page, RSS 2.0, Atom 1.0, JSON Feed 1.1, CSV,
  JSON, Obsidian or Logseq vault, third-party license notices, comparison tables, and weekly or
  monthly digests.

#### Interface, Settings & Desktop

- Preferences Pack: export interface preferences — language, theme, accent, reading size, motion, list
  density, weekly goals and getting-started state — as a small JSON file, preview what changes, and
  import it on another device. The imported theme, density and other preferences take effect at once,
  without a reload. The pack never carries credentials, notes, stars, collections or people.
- Accent color, reading size and reduced motion in Settings.
- Searchable list of all keyboard shortcuts.
- Panels for the local data footprint and the GitHub sync budget, loaded only when opened.
- Backup Doctor, which checks and repairs a JSON backup before you import it.
- Desktop: rotating local snapshots with a preview before restoring, storage health and cleanup, a
  redacted diagnostics report, and notes vaults saved straight to a folder.
- Desktop: Quick Capture opens from the system tray menu or with `Ctrl`/`Cmd` + `Alt` + `Shift` +
  `A`, registered at startup where the system allows it. A native command opens the backups folder.
- Desktop packaging: the release workflow builds installers for Windows, macOS and Linux with
  SHA-256 checksums. A manual run is a dry run that only uploads artifacts; a `v*` tag also creates a
  draft GitHub Release.

#### Sync

- Gist sync dialog in Settings: create a private Gist or link one by ID or URL, preview the
  differences, then merge, overwrite the Gist or apply it after you confirm. A three-way merge joins
  notes that both devices changed, and replacing notes that the other side has never held needs an
  explicit confirmation.
- The sync file also carries the reading queue, smart collections and interface preferences. Gists
  made by earlier versions keep working.

### Changed

- Phones have a tab bar for the four views, and the first `Tab` offers a link past the navigation.
- The deep-reading drawer has a section index, and its evaluation sections fold in one common way. The
  README preview moved to **Sources** at the end. A curator's name opens a preview card, which holds
  the GitHub link.
- The Explore tools share one row above the list, and the checklist, Daily Curator Brief and gems use
  one calmer card layout whose panels fade in only when motion is allowed.
- The People view has a pinned section index for the taste profile, and its header tools share one row.
  Discover shows a fixed-height scan status so a scan no longer pushes the list, and empty states and
  taste cards share one layout across screen sizes.
- The command palette, the Library's Organize menu and the People export menu gather related tools
  that had separate buttons or entries.
- The command palette lists frequently used commands first, groups the rest, and jumps between groups
  with `Page Up` and `Page Down`.
- The Library toolbar and filters stay on screen, and turning on a filter no longer moves the list.
- Settings shares one title level and grouped cards, and its index is a sticky column on wide screens
  and a scrolling row above the sections on narrow screens. A search field (`/`) finds any setting by
  name, hint or section and opens the fold around it; folded reports use one disclosure.
- Navigation, drawer, command palette, Library, People and Settings controls have touch targets of at
  least 44 px.
- Sync also stores a repository's website, forks, open issues, fork parent and whether GitHub reports
  a security policy. Existing libraries receive these with the next syncs that use a GitHub token,
  up to 400 repositories at a time.
- Timed core tests now repeat their measurements under load and keep process priority, so they fail
  only on real regressions instead of occasionally on a busy machine.

### Performance

- The Library keeps large lists responsive: with 5,000 or more stars, rows far off screen leave the
  page and return as you scroll, rows and unchanged entries are memoized, and sorting and searching use
  cached keys, so scrolling, selecting and editing stay smooth.
- Finding overlapping tools among 5,000 stars is more than ten times faster in synthetic tests, and
  the result no longer depends on the order of the library.
- Reports and exports of large libraries do less repeated work, with the same output.
- Code that only one view needs loads with that view instead of at startup.

### Fixed

- A change that GitHub rejects for good, for example because a repository is gone, no longer holds up
  the offline queue.
- A light system theme no longer shows a dark frame first.
- The command palette keeps the focus in its field after a click on a group heading, and stays open
  when a text selection ends outside of it.
- The notice about an unavailable shortcut no longer disappears when the list refreshes.
- Deep triage no longer starts another round of tools when its time is up.
- The getting-started progress bar no longer animates when reduced motion is on.
- A Settings switch that scrolls under the pinned index no longer covers its links.
- The short note field of a Library row keeps the line breaks of a longer note.

### Security

- New features send requests only to `api.github.com` and add no kind of GitHub write.
- Gist sync requests go only to `https://api.github.com/gists`, and the address can no longer be
  configured. New Gists are private, and a public Gist is neither read into the app nor updated.
  Keys, tokens and local paths are redacted or dropped before upload.
- Desktop: state snapshots that contain credential fields are rejected.
- New exports mask text that looks like a credential, and leave personal notes out unless you include
  them.
- Preferences Pack accepts only a closed list of keys and values, previews every change before import,
  and cannot carry tokens, notes, stars, collections or people.

### Documentation

- READMEs in five languages cover the new tools, and the contribution guide and templates are more
  detailed. The READMEs were also tightened and reworded.
- New source-level tests check the five-language tables in the web app and core for missing
  translations, placeholder drift and terminology.
- The architecture guide maps the new engines and device-only records, and the design system describes
  the new interface patterns.

### Known Limitations

- Review progress, the reading log, the watchlist and other device-only records stay on the device.
  The JSON backup also leaves out the reading queue, smart collections and interface preferences,
  which only the Gist sync dialog carries to other devices.
- The supply-chain check cannot read open security advisories, because GitHub shows their count only
  to maintainers, so that check always warns. A missing security policy fails its check, and a policy
  not yet answered by the sync only warns. Scores are a starting point, not a security audit or legal
  advice.
- Release intervals need a GitHub token. Without one, Release Radar only knows the latest release.

## [0.1.0] - 2026-12-24

First public release, for the web and the desktop (Tauri v2).

### Added

#### Signal Observatory & Zen Triage

- Four Explore streams: Consensus, Hidden Gems, For You and Trending.
- Focus triage (`F`), a full-screen, keyboard-driven queue with undo.
- Weekly brief, compiled from local data and exportable as Markdown.
- Ten Starter Packs covering 205 open-source curators, import of the people you follow on GitHub, and
  two-hop curator discovery.
- Constellation graph, taste timeline and curator insights.

#### AI Deep Triage & Reader

- Deep-reading drawer with cited evidence, community discussion and similar tools from your library.
  A rule-based brief takes over when no model is available.
- Bring-your-own-key support for OpenAI Responses, OpenAI-compatible Chat, Anthropic, Gemini and
  Ollama.
- README reader that renders Markdown as React elements without injecting HTML.

#### Local-First Star Manager

- One library for all GitHub Stars and saved repositories, with smart lists, collections, reading
  stages and saved views.
- Structured filters and semantic search, computed on the device.
- Language spectrum, cleanup wizard, side-by-side comparison and Release Radar.
- Auto rules with preview and undo, plus rule-based or AI tagging.
- Quick Capture for GitHub links, and import from Astral, Awesome Lists, bookmarks, CSV and OPML.
- Two-way sync for Stars, Following and optional Star Lists, with an offline queue.
- Private Gist sync that carries removals between devices and excludes API keys and tokens.

#### Share & Showcase

- Visual share cards in three themes and a Taste Passport, both as SVG or 2× PNG.
- Curation momentum heatmap covering 12 weeks.
- Exports for Obsidian, Atom, OPML, Awesome Lists, profile READMEs and Collection Bundles.

#### Desktop & Localization

- Tauri v2 app with OS keychain storage, a system tray, native notifications and an optional global
  shortcut.
- Interface and AI output in English, Traditional Chinese, Simplified Chinese, Japanese and Korean.
- Light and dark themes.

### Security

- The local web server and the desktop app block private network addresses, pin each connection to the
  checked DNS result and validate every redirect.
- GitHub tokens from the environment are sent only to `api.github.com`. Official AI keys are sent only
  to their own provider by default.
- GitHub writes are limited to stars, follows, Gists and Star Lists, and every GraphQL operation is
  parsed before it is sent.

### Known Limitations

- Windows installers are not code-signed, and the desktop app does not update itself.
- The static web version is subject to browser CORS rules and stores manually entered keys
  unencrypted in the browser.

[Unreleased]: https://github.com/HowHaoChih/asterism/compare/v0.3.0-beta.2...HEAD
[0.3.0-beta.2]: https://github.com/HowHaoChih/asterism/compare/v0.3.0-beta.1...v0.3.0-beta.2
[0.3.0-beta.1]: https://github.com/HowHaoChih/asterism/compare/v0.2.7...v0.3.0-beta.1
[0.2.7]: https://github.com/HowHaoChih/asterism/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/HowHaoChih/asterism/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/HowHaoChih/asterism/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/HowHaoChih/asterism/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/HowHaoChih/asterism/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/HowHaoChih/asterism/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/HowHaoChih/asterism/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/HowHaoChih/asterism/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/HowHaoChih/asterism/releases/tag/v0.1.0
