# Changelog

All notable changes to Asterism are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
