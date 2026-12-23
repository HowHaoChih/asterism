# Contributing to Asterism

**English** | [繁體中文](CONTRIBUTING.zh-TW.md)

Thanks for helping improve Asterism. This guide covers the local setup, the checks to run before you open a pull request, and the privacy and security rules every change must respect.

- [Before you start](#before-you-start)
- [Set up your environment](#set-up-your-environment)
- [Commands](#commands)
- [Privacy and security rules](#privacy-and-security-rules)
- [Tests](#tests)
- [UI text and translations](#ui-text-and-translations)
- [Pull requests](#pull-requests)
- [Conduct](#conduct)
- [Reporting a vulnerability](#reporting-a-vulnerability)

## Before you start

- For bugs and feature ideas, open an issue with the matching template. For larger changes, please open an issue first so the approach can be agreed before you write code.
- Report security problems privately, never in a public issue. See [Reporting a vulnerability](#reporting-a-vulnerability).
- [docs/architecture.md](docs/architecture.md) explains how the code is organized. [docs/design-system.md](docs/design-system.md) covers visual conventions.

## Set up your environment

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | 22 or later | Everything |
| pnpm | 12 (12.10.0 or later; the repository pins `pnpm@12.30.1`) | Everything |
| Rust | Stable, with `cargo` on your `PATH` | Desktop app only |

The desktop app is built with Tauri v2 and also needs platform tools, such as Visual Studio Build Tools on Windows. See the prerequisites in [apps/desktop/README.md](apps/desktop/README.md#prerequisites).

```bash
pnpm install
pnpm dev
```

`pnpm dev` serves the web app at `http://127.0.0.1:5173`. Demo mode needs no token or API key.

To work with live data, set the variables you need in the shell that starts the app. [`.env.example`](.env.example) lists the supported names. Asterism does not load `.env` files.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies. CI uses `pnpm install --frozen-lockfile` |
| `pnpm dev` | Start the web app with the local bridge |
| `pnpm desktop:dev` | Start the desktop app in development (requires Rust) |
| `pnpm typecheck` | Type-check `@asterism/core` and `@asterism/web` |
| `pnpm test` | Run the offline Vitest suites for both packages |
| `pnpm eval` | Run only the agent evaluation suite. `pnpm test` includes it too |
| `pnpm e2e` | Run the Playwright end-to-end tests in Chromium |
| `pnpm desktop:check` | Run `cargo check`, `cargo clippy` and `cargo test` for the desktop app (requires Rust) |
| `pnpm build` | Type-check both packages and build the web app into `apps/web/dist` |

Before your first `pnpm e2e` run, install the browser:

```bash
pnpm --filter @asterism/web exec playwright install chromium
```

The end-to-end tests start their own server on port 5199. Set `ASTERISM_E2E_PORT` to use another port.

CI runs `pnpm typecheck`, `pnpm test`, `pnpm eval` and `pnpm build` on Ubuntu, macOS and Windows, and `pnpm e2e` on Ubuntu. It also runs `cargo check`, `cargo clippy` and `cargo test` for the desktop app on all three systems, and any Rust warning fails the build. `pnpm desktop:check` runs the same three checks locally, so run it when you change Rust code.

## Privacy and security rules

Asterism is local-first: user data stays on the user's machine unless they turn on a feature that sends it elsewhere. [SECURITY.md](SECURITY.md) describes the full model. Every change must keep these rules:

- **No new destinations for user data.** Do not add telemetry, analytics or a hosted backend. The app talks to GitHub and to the LLM provider the user configures.
- **No secrets in the repository or in output.** Pass tokens and API keys through environment variables. Never put them in source, fixtures, logs, screenshots, error messages or exported backups. The local bridge reports only which variables exist, never their values.
- **Credentials stay bound to their origin.** GitHub tokens go only to `https://api.github.com`. Official LLM keys go only to their provider's official origin, unless the user explicitly opts in to a custom one.
- **GitHub writes stay on the allowlist.** Apart from plain `GET` reads, the local bridge and the desktop proxy accept only these four kinds of GitHub request:

  | Request | Purpose |
  | --- | --- |
  | `PUT` / `DELETE` `/user/starred/{owner}/{repo}` | Star or unstar a repository |
  | `PUT` / `DELETE` `/user/following/{username}` | Follow or unfollow a person |
  | `POST /gists`, `PATCH /gists/{id}` | Create or update the private sync Gist |
  | `POST /graphql` | Batched reads, and optional two-way Star Lists sync |

  Asterism must not write to repository contents, pull requests, issues or settings. If you think the allowlist needs to change, open an issue first.
- **The bridge and the desktop proxy stay in step.** The same rules live in `apps/web/server/local-bridge.ts` and `apps/desktop/src-tauri/src/http.rs`. If you change the allowlist, SSRF, redirect or credential rules in one, change the other and add tests to both.

## Tests

Add or update tests for every behavior change. Unit and integration tests must run offline, with fixtures and mocks instead of real GitHub or LLM calls.

- `packages/core` and `apps/web` each keep tests in two places: larger, integration-style suites in `tests/`, and unit tests next to the module in `src/`. `pnpm test` runs both. Follow the convention of the nearest folder.
- Web tests run in Node by default. If a test needs the DOM, make `// @vitest-environment happy-dom` its first line.
- End-to-end specs live in `apps/web/e2e/`.

To run one file while you work:

```bash
pnpm --filter @asterism/web exec vitest run tests/i18n.test.ts
```

## UI text and translations

The interface supports five languages: `zh-TW`, `zh-CN`, `en`, `ja` and `ko`. Any new or changed text needs all five.

- **Web UI text** goes in `apps/web/src/i18n/locales/`. Start with `zh-TW.ts`, which defines the message keys, then add the same key to the other four files. Type checking and tests fail if a key is missing. Do not import `apps/web/src/i18n/messages.ts` in runtime code; it is for tests and tooling, and would pull every language into the main bundle.
- **Core errors and progress** are stable codes in `packages/core/src/errorCodes.ts`, not UI text. When you add a code, map it in `apps/web/src/i18n/coreErrors.ts` and add the five translations.
- **Text generated by core without an LLM**, such as heuristic briefs and agent trace labels, lives in `packages/core/src/agent/messages.ts`. Update `packages/core/tests/i18n.test.ts` with it.

If you cannot write one of the languages, add your best attempt and say so in the pull request. See the Internationalization section of [docs/architecture.md](docs/architecture.md#8-internationalization) for details.

In briefs and reports, keep facts separate from inference, and treat star counts as a weak signal.

## Pull requests

- Keep each pull request small and focused on one change. Leave unrelated refactoring and formatting for another one.
- Explain what changed and why, and link the related issue. Include screenshots for visible UI changes.
- Fill in the pull request template, and make sure `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
- Also run `pnpm e2e` for UI or flow changes, and `pnpm desktop:check` for changes under `apps/desktop`.
- Add all five translations for new or changed UI text.
- Update the documentation when behavior, commands or security rules change.
- Do not commit personal keys or tokens, `.env`, `config/follow.json`, anything in `data/`, local database files or exported backups. `.gitignore` covers the usual paths, but check your diff before you push.

Contributions are released under the project's [MIT License](LICENSE).

## Conduct

Be respectful and assume good faith. Discuss the code and the idea, not the person. Harassment, personal attacks and publishing someone's private information are not acceptable, and maintainers may remove such content or block the people responsible.

## Reporting a vulnerability

Do not open a public issue. Follow the private reporting steps in [SECURITY.md](SECURITY.md#reporting-a-vulnerability).
