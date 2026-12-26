# Asterism

**Stop letting GitHub Stars turn into a graveyard. Follow developers whose taste you trust, see what they converge on, and manage your library locally on web and desktop (Tauri v2).**

[![MIT License](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[Download stable v0.2.7](https://github.com/HowHaoChih/asterism/releases/tag/v0.2.7) · [v0.3.0-beta.1 pre-release notes](CHANGELOG.md#030-beta1---2026-12-27)

**English** · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism Explore view showing repositories starred by followed curators](docs/screenshots/hero-explore-dark.png)

GitHub Trending is loud, and most starred repos are never opened again. Asterism gives you a calmer loop: pick the developers whose judgment you admire, watch where their stars overlap, read the promising ones properly, and keep what matters in a library that syncs back to GitHub.

No Asterism account. No hosted backend. No telemetry. Your data stays on your device, and AI is completely optional.

## What Makes It Worth Trying

### 1. Signal Over Noise

Explore turns the stars of the developers you follow into four calm streams:

- **Consensus**: repos several curators starred in the same window (14 days by default).
- **Hidden Gems**: low-star projects only one curator has spotted so far.
- **For You**: picks driven by overlapping stars, topics, and an editable Taste Memory.
- **Trending**: fast-rising repos, globally or tuned to your interests.

Press `F` for **Focus triage** — one repo at a time, `S` to keep, `X` to skip, `Z` to undo. Short on time? The **Daily Curator Brief** picks up to three actions worth doing today, the **Weekly brief** wraps the week onto one page, and the **Signal watchlist** watches for languages, topics, or curator thresholds (with optional desktop alerts, off by default).

Don't have a list yet? Start with **10 Starter Packs covering 205 open-source curators**, import the people you already follow on GitHub, or let **Discover** look two hops out.

![Constellation graph mapping overlap between you and the curators you follow](docs/screenshots/constellation-dark.png)

The Constellation graph pulls people with similar taste closer to you — click a line to see the stars you share. **Taste Twin** goes one step further and compares your library against any public GitHub profile.

### 2. Read, Decide, and Actually Remember

Hit `Enter` on any repo to open the deep-reading drawer. If you bring an API key (or run Ollama locally), an agent with a fixed tool budget checks the README, manifest, recent commits, and your library to write a cited brief. Without a model, a rule-based brief steps in.

- **Five native AI protocols**: OpenAI Responses, OpenAI-compatible Chat, Anthropic, Gemini, and local Ollama.
- **Safe README reader**: renders Markdown as plain React elements, so HTML inside a README never runs.
- **Personal note templates**: drop in any of five structured Markdown templates (why you starred it, trial plan, production risk, security/license, first contribution) without overwriting what you already wrote.
- **Local-only evaluation**: vitality grades (A+ to F), a supply-chain checklist (explicitly flagging what can't be verified), a decision scorecard with ADR export, manifest matching (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`) with CycloneDX/SPDX SBOM export, a release notes reader, plus Contribution Radar and Blueprint for finding a first PR.
- **Reading queue that sticks**: plan **Focus sessions** (15 min to 2 hr) with a timer and reading log, revisit queued repos with **spaced review**, walk through the **Weekly review wizard**, or check **Since your last visit**.

> Health and supply-chain scores are a starting point — not a security audit or legal advice.

![Deep-reading drawer with verdict, highlights, and community context](docs/screenshots/triage-drawer-dark.png)

### 3. A Star Manager Built for Thousands of Stars

Your Library merges GitHub Stars with everything you keep in Asterism — and stays snappy even at **5,000+ stars** thanks to windowed list rendering and optimized overlap checks.

- **Rule-based Smart Collections**: build dynamic collections from topics, languages, license groups, star counts, push recency, notes, tags, or lists. They stay current automatically and never touch the collections you curate by hand.
- **Quick capture**: paste Markdown, lists, tables, chat logs, or terminal output. It extracts up to **500 GitHub repos** per paste (full URLs, SSH remotes, issue/PR/discussion links, or `owner/repo`), flags uncertain plain names in prose, masks credential-like text, and sends your picks to the Library, Explore, or Reading queue.
- **Search and cleanup**: ranked local semantic + structured search (`lang:rust #cli stars:>500`), language spectrum filtering, a cleanup studio for archived/stale/overlapping tools, and auto rules with preview and undo.
- **Import, releases, and sync**: bring in GitHub Star Lists (optionally creating or filling collections), Awesome Lists, browser bookmarks, CSV, OPML, or Astral exports with a preview first. Track updates in **Release Radar**, and sync Stars, Following, optional Star Lists, or a private Gist (with removal tombstones and zero API keys). The Gist sync dialog previews the differences first and also carries the reading queue, smart collections, and interface preferences.

![Star Manager with smart collections, health score, and structured search](docs/screenshots/star-manager-dark.png)

Torn between similar tools? Compare them side by side on stars, freshness, license, and topics.

![Side-by-side comparison matrix for similar repositories](docs/screenshots/compare-matrix-dark.png)

### 4. Share, Move Devices, and Stay in Control

- **Share and export**: visual share cards and a Taste Passport (SVG or 2× PNG), a 12-week activity heatmap, Awesome List READMEs, static showcase pages, RSS/Atom/JSON feeds, Collection Bundles, CSV/JSON data exports, Obsidian/Logseq vaults, OPML, and draft third-party license notices.
- **Preferences Pack**: carry UI preferences (language, theme, accent, reading size, motion, list density, weekly goals, checklist state) between devices as a tiny JSON file (`asterism.preferences.v1`). Previewed before applying, with no free text, no credentials, and no sync switches.
- **Privacy footprint**: **Settings → Local data and privacy** shows what's stored on your device, how much space it uses, and flags anything worth checking — read-only, sending nothing.
- **Desktop perks (Tauri v2)**: same UI plus OS keychain storage, rotating local snapshots with restore preview, storage health and cleanup, redacted diagnostics reports, direct vault folder export, system tray, native notifications, and an optional global shortcut (off by default).
- **Five languages in one switch**: English, 繁體中文, 简体中文, 日本語, and 한국어 — for both the interface and AI output.

## Quick Start

Requires **Node.js 22.12+**, **pnpm 12.10+**, and (for desktop) Rust stable plus the [platform prerequisites](apps/desktop/README.md#prerequisites).

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # web at http://127.0.0.1:5173
```

Run `pnpm desktop:dev` instead for the desktop app.

Asterism opens with a demo snapshot so you can explore right away without a token. When you're ready for your own data:

1. In **Settings**, enter your GitHub username (and optionally a token).
2. In **People**, pick a Starter Pack or import who you follow.
3. Click **Sync Stars**, open **Explore**, and press `F`.

Migrating from another tool? Use **Import stars** in the **Library**.

## Everyday Shortcuts & Themes

| Key | Action |
| --- | --- |
| `J` / `K` | Move down / up |
| `Enter` | Open deep-reading drawer |
| `F` | Start Focus triage in Explore |
| `S` / `X` / `Z` | Keep / skip / undo in Explore |
| `V` | Select for batch actions |
| `Cmd`/`Ctrl` + `K` | Open command palette (Weekly review, Since your last visit, tools) |
| `Alt` + `1`–`4` | Switch between Explore, Library, People, and Settings |
| `?` | Search all shortcuts |

Switch between dark and light themes from the sidebar anytime.

![Asterism Explore view in the warm light theme](docs/screenshots/explore-light.png)

## Configuration

### GitHub Token

A token lifts GitHub's rate limit from 60 to 5,000 requests/hour. For reading, a fine-grained token with read-only access to public repositories is enough. To write changes back, grant read/write access to **Starring**, **Followers**, and **Gists**. Star Lists require a classic token with the `user` scope. Check quota and reset timing under **Settings → GitHub sync budget**.

### AI Providers & Environment Variables

Pick a provider in **Settings** and enter a key manually, or expose one in your shell/OS environment before launching Asterism (`.env` files are **not** loaded automatically):

| Provider | Protocol | Environment variable |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Ollama | `ollama` | None (`OLLAMA_HOST` optional) |
| Custom endpoint | Your choice | `ASTERISM_LLM_API_KEY` |

`GROQ_API_KEY` is also scoped to `https://api.groq.com` when configured as an OpenAI-compatible custom endpoint. See [`.env.example`](.env.example) for the complete list (including `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS` and desktop-only `ASTERISM_FOLLOW_CONFIG`). To keep curators and AI profiles in a file, copy [`config/follow.example.json`](config/follow.example.json) to `config/follow.json` (gitignored).

### Runtime Modes

| | Static web | Local web | Desktop |
| --- | --- | --- | --- |
| **Launch** | Host `apps/web/dist` after `pnpm build` | `pnpm dev` or `pnpm start` | `pnpm desktop:dev` or installed app |
| **Data** | IndexedDB | IndexedDB | App data directory files |
| **Manual keys** | Browser storage (unencrypted) | Browser storage (unencrypted) | OS keychain |
| **Env keys** | Not available | Injected by local server | Injected by native layer |
| **Network** | Direct from browser (CORS applies) | Via local proxy | Via native proxy |

The local server has no authentication — keep it on `localhost` and never expose it to a network.

## Backups, Privacy & Security

- **Backups without secrets**: JSON backups carry your library, notes, and decisions — never API keys or tokens. **Backup Doctor** validates, repairs, and masks credential-like text before importing. JSON backups leave out device-only records such as the reading queue, review progress, and watchlist. The Gist sync dialog can carry the reading queue, smart collections, and interface preferences; review progress, the watchlist, and other records stay on the machine. If two tabs/windows edit at once, the stale one pauses saving and keeps a recovery copy instead of overwriting newer work.
- **What leaves your device**: GitHub API calls for repos, public stars, and issue searches, plus Hacker News during an AI deep read. AI requests go only to the provider you pick (or stay local with Ollama).
- **Private Gist caveat**: a private Gist is *unlisted, not encrypted* — anyone with the link can read it.
- **Shared proxy guardrails** (local web server and desktop): SSRF blocking with DNS pinning, scoped credentials (`GITHUB_TOKEN` only to `api.github.com`; official AI keys only to their own provider by default), and a strict write allowlist limited to stars, follows, Gists, and Star Lists — every GraphQL operation is parsed before it is sent.

See the [Security Policy](SECURITY.md) for the full trust model and vulnerability reporting.

## Development

| Command | Purpose |
| --- | --- |
| `pnpm build` | Build core and web bundles (with budget checks) |
| `pnpm start` | Preview production build at `http://127.0.0.1:4173` |
| `pnpm typecheck` | Typecheck core and web packages |
| `pnpm test` | Run offline unit and integration tests |
| `pnpm eval` | Run agent evaluation suite |
| `pnpm e2e` | Run Playwright tests in Chromium |
| `pnpm desktop:check` | Run Rust check, clippy, and tests |
| `pnpm desktop:build` | Build desktop installers |

Windows installers are not code-signed yet, and the app does not auto-update — see the [Release Guide](docs/releasing.md).

```text
apps/web         React 19 + Vite 8 web app & localhost server
apps/desktop     Tauri v2 shell (Rust)
packages/core    Platform-independent TypeScript (signals, sync, search, AI)
shared           Security test vectors shared by both proxies
docs             Architecture, design system, and release guides
```

## Documentation

- [Architecture](docs/architecture.md) · [Design system](docs/design-system.md) · [Desktop app](apps/desktop/README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE) © 2026 HowHaoChih
