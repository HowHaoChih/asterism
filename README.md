# Asterism

**A local-first GitHub tastemaker signal observatory, AI curation reader and Star Manager, for the web and the desktop (Tauri v2).**

[![Version 0.1.0](https://img.shields.io/badge/version-0.1.0-f59e0b)](CHANGELOG.md) [![MIT License](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

**English** · [繁體中文](README.zh-TW.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism Explore view with repositories starred by the developers you follow](docs/screenshots/hero-explore-dark.png)

Follow the developers whose taste you trust. Asterism watches what they star, shows where their picks converge, helps you read each repository in depth, and files what you keep in a library that stays in sync with your GitHub Stars.

There is no Asterism account, hosted backend or telemetry. Your data stays on your device, and AI is optional.

## Features

### Signal Observatory & Zen Triage

Explore sorts the stars of the people you follow into four streams:

- **Consensus**: repositories that several of them starred within the same window, 14 days by default.
- **Hidden Gems**: low-star projects that only one of them has found.
- **For You**: recommendations based on overlapping stars, topics and a Taste Memory you can edit.
- **Trending**: fast-growing repositories, ranked globally or by your interests.

Press `F` for **Focus triage**, a full-screen queue that shows one repository at a time. Keep it with `S`, skip it with `X`, undo with `Z`, and continue until the inbox is empty. When time is short, the **Weekly brief** puts the week's consensus, gems, rising topics and notable releases on one page.

The **Signal watchlist** looks out for what matters to you. Set rules such as a language, a topic or a minimum number of curators, and matching signals appear as unread alerts. The desktop app can also notify you about high priority ones; this is off until you turn it on.

New here? Start with one of ten Starter Packs covering 205 open-source curators, or import the people you already follow. **Discover** then looks two hops out, at the people your curators follow, to suggest new ones.

![Constellation graph placing you and the curators you follow on one map](docs/screenshots/constellation-dark.png)

The constellation graph maps your circle: the closer a curator sits to you, the more your taste overlaps. Click a line to see the stars you share.

**Taste Twin** compares your library with one other person's public stars. It shows what you share, what only they have, and which projects and people to look at next.

### AI Deep Triage & Reader

Press `Enter` on any repository to open the deep-reading drawer. An agent with a fixed tool budget checks the README, manifest, recent commits and your own library, then writes a brief with a verdict, highlights, maintenance status and cited evidence. Without a model, you get a rule-based brief instead.

- **Bring your own key**: five native protocols cover OpenAI Responses, OpenAI-compatible Chat, Anthropic, Gemini and local Ollama.
- **README reader**: read a project's README without leaving the app. It is rendered as plain React elements, so HTML in the source never runs.
- **Your language**: one setting switches both the interface and the AI output between English, Traditional Chinese, Simplified Chinese, Japanese and Korean.

![Deep-reading drawer with a verdict, highlights and community discussion](docs/screenshots/triage-drawer-dark.png)

### Evaluate & Contribute

Stars alone do not tell you whether a project is safe to build on. Below the brief, the drawer adds checks that run on your device without a model and give the reasons behind every score.

- **Vitality and supply chain**: a health grade from A+ to F, plus a checklist for maintenance, license, security and documentation. What Asterism cannot verify is marked for you to check.
- **Decision scorecard**: weigh a project against similar ones in your library and export the result as an architecture decision record (ADR). For projects you keep, you can choose when to revisit the decision.
- **Manifest match and SBOM**: load a `package.json`, `Cargo.toml`, `pyproject.toml` or `go.mod` to see which dependencies are already in your library, then export the direct ones as CycloneDX or SPDX.
- **First contributions**: Contribution Radar in Explore finds beginner-friendly open issues. The Contribution Blueprint in the drawer lays out the steps to your first pull request.

The scores are a starting point, not a security audit or legal advice.

### Read & Review

The **Reading queue** holds the projects you want to study, not just save.

- **Focus sessions**: say how much time you have, from 15 minutes to 2 hours, and get a reading plan that fits. A timer runs it in focus blocks with breaks, and the reading log keeps track of your time and streaks.
- **Spaced review**: queued projects come back after 1, 3 and 7 days, then at longer intervals, so you remember why you saved them.
- **Weekly review wizard**: a guided checklist of due reviews, missing notes, stale projects and risky releases.
- **Since your last visit**: a recap of what changed in your library, such as new releases, archived projects and new licenses.
- **Learning paths**: turn a topic from your library into a reading order in four stages, from foundations to emerging projects.

### Local-First Star Manager

The Library combines all your GitHub Stars with the repositories you keep in Asterism.

- **Search by meaning**: exact matches come first, followed by related repositories, all computed on your device. Filters such as `lang:rust #cli stars:>500` narrow the list.
- **Clean up**: click the language spectrum to filter, then let the cleanup wizard walk you through archived, stale and overlapping repositories.
- **Auto rules**: describe which repositories should get which tags and lists. You preview every change before applying it, and can undo it afterwards.
- **Quick Capture**: paste up to ten GitHub links or `owner/repo` names at once.
- **Import**: bring in GitHub Star Lists, Awesome Lists, browser bookmarks, CSV, OPML or an Astral export. You see a preview first, and the names of lists and sections can become tags.
- **Release Radar**: see new versions of the projects you track, grouped by impact.
- **Sync**: keep Stars, Following and, if you turn it on, Star Lists in step with GitHub. A private Gist carries your library between devices, including removals, and never includes API keys or tokens.

![Star Manager with smart lists, a health score and structured search](docs/screenshots/star-manager-dark.png)

Not sure which of several similar tools to keep? Compare them side by side.

![Comparison of similar tools by stars, freshness, license and topics](docs/screenshots/compare-matrix-dark.png)

### Share & Showcase

- **Visual share cards**: turn a repository into a card in one of three themes, saved as SVG or 2× PNG.
- **Taste Passport**: summarize your open-source taste on a single card, with the option to hide your account name.
- **Curation momentum**: see 12 weeks of activity as a heatmap.
- **Publish**: turn your library into an Awesome List README, a static web page, an RSS, Atom or JSON feed, or a Collection Bundle that others can preview before importing.
- **Export**: get CSV or JSON for spreadsheets and scripts, a vault for Obsidian or Logseq, an OPML list of the people you follow, or a draft of third-party license notices.

### Desktop & Security by Design

The Tauri v2 app shares its interface with the web version and adds OS keychain storage, local snapshots, a system tray, native notifications and an optional global shortcut.

The desktop app and the local web server enforce the same network rules:

- **SSRF protection and DNS pinning**: private addresses are blocked, and each connection goes only to the address that was checked.
- **Scoped credentials**: a GitHub token from your environment is sent only to `api.github.com`, and each official AI key only to its own provider by default.
- **Write allowlist**: only stars, follows, Gists and Star Lists can be changed. Every GraphQL operation is parsed before it is sent.

## Quick Start

### Prerequisites

- Node.js 22.12 or later
- pnpm 12.10 or later
- For the desktop app, Rust stable and the [platform prerequisites](apps/desktop/README.md#prerequisites)

### Run Asterism

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # web, at http://127.0.0.1:5173
```

For the desktop app, replace the last line with `pnpm desktop:dev`.

### First Steps

Asterism opens with a demo snapshot, so you can look around without a token. To use your own data:

1. In **Settings**, enter your GitHub username and, ideally, a token.
2. In **People**, choose a Starter Pack or import the people you follow.
3. Select **Sync Stars**, then open **Explore** and press `F`.

Coming from another tool? Select **Import stars** in the **Library**.

## Everyday Use

### A Simple Routine

- **To keep up**: press `F` in **Explore** and clear the inbox. The sidebar shows when the **Signal watchlist** has new alerts.
- **When you have time to read**: open the **Reading queue**, select **Focus session** and pick your minutes.
- **Once a week**: press `Cmd`/`Ctrl` + `K` and open the **Weekly review wizard**.
- **After time away**: open **Since your last visit** from the same palette.

### Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `J` / `K` | Move down / up |
| `Enter` | Open the deep-reading drawer |
| `F` | Start Focus triage in Explore |
| `S` / `X` / `Z` | Keep / skip / undo in Explore |
| `V` | Select for a batch action |
| `Cmd`/`Ctrl` + `K` | Open the command palette |
| `Alt` + `1`–`4` | Switch between Explore, Library, People and Settings |
| `?` | Show all shortcuts |

### Light and Dark Themes

Switch themes from the sidebar at any time.

![Explore in the warm light theme](docs/screenshots/explore-light.png)

## Configuration

### GitHub Token

A token raises the GitHub limit from 60 to 5,000 requests per hour. For reading, a fine-grained token with read-only access to public repositories is enough. To sync changes back, grant read and write access to **Starring**, **Followers** and **Gists**. Star Lists need a classic token with the `user` scope.

**GitHub sync budget** in **Settings** shows how much of your quota is left, when it resets and whether the next sync fits.

### AI Providers

Choose a provider in **Settings**, then enter a key or use one from your environment:

| Provider | Protocol | Environment variable |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY` |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Groq | `openai-chat` | `GROQ_API_KEY` |
| Ollama | `ollama` | None |
| Custom endpoint | Your choice | `ASTERISM_LLM_API_KEY` |

### Environment Variables

Set variables in the shell or operating system before starting Asterism; `.env` files are not loaded. [`.env.example`](.env.example) lists every supported name. To keep your curators and AI profiles in a file, copy [`config/follow.example.json`](config/follow.example.json) to `config/follow.json`, which Git ignores.

### Data and Backup

**Settings** can export and restore a JSON backup, or reset the app to the demo. Backups contain your library, notes and decisions, but never API keys or tokens.

- **What stays behind**: the reading queue, review progress and watchlist are kept on the device only. Neither the JSON backup nor Gist sync includes them.
- **Backup Doctor**: checks a backup before you import it, repairs damaged or duplicate entries, and masks anything that looks like a key.
- **Local snapshots**: the desktop app keeps recent copies of its data and shows what would change before you restore one.
- **Library data export**: CSV and JSON files are for use in other programs and do not replace a backup. They leave out personal notes unless you include them.

If two tabs edit the same data, the older one stops saving and keeps a recovery copy instead of overwriting newer work.

## Runtime Modes

| | Static web | Local web | Desktop |
| --- | --- | --- | --- |
| **Start** | Host `apps/web/dist` after `pnpm build` | `pnpm dev` or `pnpm start` | `pnpm desktop:dev` or an installed build |
| **Data** | IndexedDB | IndexedDB | Files in the app data folder |
| **Keys you enter** | Browser storage, unencrypted | Browser storage, unencrypted | OS keychain |
| **Keys from the environment** | Not available | Added by the local server | Added by the native layer |
| **Network** | Direct from the browser, subject to CORS | Through the local proxy | Through the native proxy |

The local server has no login. Keep it on localhost and never expose it to a network.

## Privacy

Asterism contacts GitHub for repository data, public stars and issue searches and, during an AI deep read, Hacker News for public discussion. AI features send repository details, README excerpts and your taste preferences to the provider you choose. With Ollama, that step stays on your machine.

**Local data and privacy** in **Settings** lists what is stored on your device and how much space it takes. It also points out what deserves attention, such as an unencrypted key in browser storage. It only reads, and sends nothing.

A private Gist is unlisted, not encrypted: anyone with the link can read it. See the [security policy](SECURITY.md) for the full trust model and for how to report a vulnerability.

## Development

### Commands

| Command | Purpose |
| --- | --- |
| `pnpm build` | Build the web app |
| `pnpm start` | Preview the production build at `http://127.0.0.1:4173` |
| `pnpm typecheck` | Check types in the core and web packages |
| `pnpm test` | Run the offline unit and integration tests |
| `pnpm e2e` | Run the browser tests in Chromium |
| `pnpm desktop:check` | Run the Rust checks, lints and tests |
| `pnpm desktop:build` | Build the desktop installers |

Windows installers are not code-signed yet, and the app does not update itself. The [release guide](docs/releasing.md) explains how to build and verify them.

### Project Layout

```text
apps/web         React 19 and Vite app, with the local server
apps/desktop     Tauri v2 shell in Rust
packages/core    Platform-independent TypeScript: signals, sync, search, AI
shared           Security test cases used by both proxies
docs             Architecture, design system and release guides
```

## Documentation

- [Architecture](docs/architecture.md): layers, storage, sync and security boundaries
- [Design system](docs/design-system.md): tokens, typography and layout
- [Desktop app](apps/desktop/README.md): prerequisites and native integration
- [Contributing](CONTRIBUTING.md): setup, tests and pull requests
- [Changelog](CHANGELOG.md): what is in each release

## License

[MIT](LICENSE) © 2026 HowHaoChih
