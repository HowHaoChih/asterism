# Contributing to Asterism

**English** | [繁體中文](CONTRIBUTING.zh-TW.md)

Thanks for helping improve Asterism. This guide covers how to report an issue, set up the project, and prepare a pull request that is easy to review and merge.

- [Before you start](#before-you-start)
- [Issues](#issues)
- [Set up your environment](#set-up-your-environment)
- [Commands](#commands)
- [Branches and commits](#branches-and-commits)
- [Privacy and security rules](#privacy-and-security-rules)
- [Tests](#tests)
- [UI text and translations](#ui-text-and-translations)
- [UI and accessibility](#ui-and-accessibility)
- [Pull requests](#pull-requests)
- [Versioning](#versioning)
- [Conduct](#conduct)
- [Reporting a vulnerability](#reporting-a-vulnerability)

## Before you start

- **Small fix?** Go straight to a pull request. Typos, broken links and obvious bugs do not need an issue first.
- **Larger change?** Open an issue first, so the approach can be agreed before you write code. This covers new features, new dependencies, changes to stored data and changes to the security rules.
- **Security problem?** Report it privately, never in a public issue. See [Reporting a vulnerability](#reporting-a-vulnerability).
- **New to the code?** [docs/architecture.md](docs/architecture.md) explains how it is organized, and [docs/design-system.md](docs/design-system.md) covers visual conventions.

## Issues

Search the [existing issues](https://github.com/HowHaoChih/asterism/issues) first. Keep each issue to one bug or one idea. English and Chinese are both welcome.

### Choose the right channel

| You have | Where it goes | What to include |
| --- | --- | --- |
| A bug | [Bug report](https://github.com/HowHaoChih/asterism/issues/new?template=bug_report.yml) | Web or desktop, operating system, version, steps to reproduce, and expected and actual behavior |
| A feature idea | [Feature request](https://github.com/HowHaoChih/asterism/issues/new?template=feature_request.yml) | The problem and when it occurs, the value of solving it, and how the idea fits a local-first app |
| A vulnerability | [Private report](https://github.com/HowHaoChih/asterism/security/advisories/new) | See [Reporting a vulnerability](#reporting-a-vulnerability). **Never open a public issue** |

If you can, reproduce a bug in demo mode. It needs no token, so anyone can follow your steps.

### Remove private data first

Issues are public, and edits keep their history. Before you post a screenshot or log, remove:

- GitHub tokens (`GITHUB_TOKEN`, `GH_TOKEN`) and LLM API keys
- private Gist IDs and links, because anyone with the link can read the Gist
- local paths that contain your account name, such as `C:\Users\<name>` or `/home/<name>`
- personal notes, and the contents of `.env` or `config/follow.json`

If you have already posted a token or key, revoke it right away. Editing the issue is not enough.

### Labels

Maintainers add and adjust labels. You do not need to set them yourself.

| Label | Meaning |
| --- | --- |
| `bug` | Something does not work as intended |
| `enhancement` | A new feature or an improvement |
| `documentation` | Guides, reference pages or templates |
| `security` | Public hardening work. Never used for undisclosed vulnerabilities |
| `a11y` | Keyboard, screen reader, contrast or other accessibility work |
| `desktop` | Specific to the Tauri desktop app |
| `i18n` | Translations and locale behavior |
| `performance` | Speed, memory or bundle size |
| `good first issue` | Small and well described, suitable for a first contribution |

## Set up your environment

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | 22.12 or later | Everything |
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

The end-to-end tests start their own server on port 5199. Set `ASTERISM_E2E_PORT` to use another port. By default they run against the Vite dev server. To test the production build as CI does, which is also much faster, run `pnpm build` first and set `ASTERISM_E2E_SERVER=build`.

CI runs `pnpm typecheck`, `pnpm test`, `pnpm eval` and `pnpm build` on Ubuntu, macOS and Windows, and `pnpm e2e` on Ubuntu. It also runs `cargo check`, `cargo clippy` and `cargo test` for the desktop app on all three systems, and any Rust warning fails the build. `pnpm desktop:check` runs the same three checks locally, so run it when you change Rust code.

## Branches and commits

### Branch names

Create a branch from the latest `main`. Use a type and a short description in lowercase, with hyphens between words.

| Branch | Use for | Example |
| --- | --- | --- |
| `feat/<slug>` | A new feature | `feat/star-export` |
| `fix/<slug>` | A bug fix | `fix/tray-tooltip-length` |
| `docs/<slug>` | Documentation only | `docs/desktop-setup` |
| `perf/<slug>` | A performance improvement | `perf/lazy-share-card` |
| `refactor/<slug>` | Restructuring with no change in behavior | `refactor/sync-queue` |
| `chore/<slug>` | Tooling, dependencies and maintenance | `chore/update-vite` |

### Commit messages

Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): summary`. Use the same types as for branches, plus `test` for test-only changes. The scope is optional and is usually `web`, `desktop` or `core`.

```text
feat(web): add keyboard shortcut for saved views
fix(desktop): keep the tray tooltip within the Windows limit
docs: explain how to run a single test file
perf(core): reuse the repository event index
```

- Make one logical change per commit, and keep the summary short and specific.
- Use the body to explain why, when the reason is not obvious.
- Mark a breaking change with `!`, as in `feat(core)!: ...`, and describe the impact in a `BREAKING CHANGE:` footer.
- Do not credit AI tools as authors or co-authors, including in `Co-Authored-By` lines. See [AI-assisted contributions](#ai-assisted-contributions).

## Privacy and security rules

Asterism is local-first: user data stays on the user's machine unless they turn on a feature that sends it elsewhere. [SECURITY.md](SECURITY.md) describes the full model. Every change must keep these rules:

- **No new destinations for user data.** Do not add telemetry, analytics or a hosted backend. The app talks to GitHub and to the LLM provider the user configures.
- **No secrets in the repository or in output.** Pass tokens and API keys through environment variables. Never put them in source, fixtures, logs, screenshots, error messages or exported backups. The local bridge reports only which variables exist, never their values.
- **Credentials stay out of saved data.** Never write a token or API key to the app state, a cache, a JSON backup, the sync Gist or anything the user can export or share.
- **Outbound requests use the existing boundary.** Send new requests through the current adapters, local bridge and desktop proxy, so that the SSRF checks, DNS pinning, redirect rules and GraphQL allowlist still apply. Do not add a second network path around them.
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

The interface supports five languages: `zh-TW`, `zh-CN`, `en`, `ja` and `ko`. Any new or changed text needs all five, with exactly the same set of keys in each.

- **Web UI text** goes in `apps/web/src/i18n/locales/`. Start with `zh-TW.ts`, which defines the message keys, then add the same key to the other four files. Type checking and tests fail if a key is missing. Do not import `apps/web/src/i18n/messages.ts` in runtime code; it is for tests and tooling, and would pull every language into the main bundle.
- **Core errors and progress** are stable codes in `packages/core/src/errorCodes.ts`, not UI text. When you add a code, map it in `apps/web/src/i18n/coreErrors.ts` and add the five translations.
- **Text generated by core without an LLM**, such as heuristic briefs and agent trace labels, lives in `packages/core/src/agent/messages.ts`. Update `packages/core/tests/i18n.test.ts` with it.

If you cannot write one of the languages, add your best attempt and say so in the pull request. See the Internationalization section of [docs/architecture.md](docs/architecture.md#8-internationalization) for details.

In briefs and reports, keep facts separate from inference, and treat star counts as a weak signal.

## UI and accessibility

Follow [docs/design-system.md](docs/design-system.md), and check every UI change against this list:

- **Contrast**: text meets WCAG AA, 4.5:1 for normal text, in both light and dark themes. Use the existing color tokens.
- **Names**: the accessible name of a control contains its visible label ([WCAG 2.5.3, Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)). Icon-only buttons need an `aria-label`.
- **Keyboard**: every action can be reached and used without a mouse, focus is visible, and dialogs return focus when they close.
- **Small screens**: nothing scrolls sideways at 390px wide, in any of the five languages.
- **Safe rendering**: never use `dangerouslySetInnerHTML`. Render untrusted text as React nodes.

## Pull requests

### Keep it small and focused

- Give each pull request one clear goal. Leave unrelated refactoring and formatting for another one.
- Discuss large features in an issue before you start, then split the work into steps that can be reviewed separately.
- Open a draft if you want early feedback.

### Describe the change

Fill in the [pull request template](.github/pull_request_template.md). Reviewers need to know:

- **What and why**: what changed, the reason, and a link to the related issue.
- **How you tested it**: the commands you ran and their results, plus any manual checks.
- **What it looks like**: for visible UI changes, screenshots in light mode, dark mode and at 390px wide.
- **What it affects**: breaking changes, and any migration of stored data. Say "none" if there are none.

Update the documentation when behavior, commands or security rules change.

### Required checks

Every check below must pass before a pull request can be merged.

| Check | Run locally | In CI |
| --- | --- | --- |
| Types, tests, agent evaluation and build | `pnpm typecheck`, `pnpm test`, `pnpm eval`, `pnpm build` | `verify` on Ubuntu, macOS and Windows |
| End-to-end tests | `pnpm e2e`, for UI or flow changes | `e2e` in Chromium on Ubuntu |
| Rust check, clippy and tests | `pnpm desktop:check`, for changes under `apps/desktop` | `desktop` on Ubuntu, macOS and Windows |
| No known vulnerabilities in production dependencies | `pnpm audit --prod`, for dependency changes | Not in CI; checked in review |
| Main bundle does not grow | Compare the `pnpm build` output with `main`, for web changes. The build fails if the entry chunk reaches 150 kB or any other chunk 450 kB; `pnpm check:bundle` repeats that check | `verify` checks the limits; smaller growth is checked in review |

Load heavy or rarely used code with a dynamic `import()` so it stays out of the main chunk. If the main chunk has to grow, explain why in the pull request.

Do not commit personal keys or tokens, `.env`, `config/follow.json`, anything in `data/`, local database files or exported backups. `.gitignore` covers the usual paths, but check your diff before you push.

### AI-assisted contributions

You may use AI tools for research and coding. You are responsible for the result, whatever produced it:

- Understand, review and test every line you submit, and be ready to explain it in review.
- Do not submit large amounts of generated code or text that you have not reviewed. Maintainers may close such pull requests without a detailed review.
- Do not list AI tools as authors or co-authors in commits.

### Review and merge

A maintainer reviews every pull request; [CODEOWNERS](.github/CODEOWNERS) requests the review automatically. Reply to each comment with a change or a reason, and add new commits during review so the changes are easy to follow.

Contributions are released under the project's [MIT License](LICENSE).

## Versioning

Asterism has followed [Semantic Versioning](https://semver.org/spec/v2.0.0.html) since `0.1.0`.

| Release | Used for |
| --- | --- |
| Patch, `0.1.x` | Fixes and small refinements |
| Minor, `0.x.0` | New features |
| Major, `x.0.0` | Major changes, decided by the project maintainer |

Before `1.0.0`, a minor release may include a breaking change, and the [changelog](CHANGELOG.md) must say so.

Do not change version numbers in a pull request. A maintainer updates them, along with the changelog, by following the [release checklist](docs/releasing.md#release-checklist).

## Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). Be respectful and assume good faith. Discuss the code and the idea, not the person. Harassment, personal attacks and publishing someone's private information are not acceptable, and maintainers may remove such content or block the people responsible.

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion.** Use GitHub Private Vulnerability Reporting: open the [private report form](https://github.com/HowHaoChih/asterism/security/advisories/new), or go to **Security → Advisories → Report a vulnerability** in this repository.

[SECURITY.md](SECURITY.md#reporting-a-vulnerability) lists what to include and what to expect after you report. Use test credentials in your proof of concept, never real ones.
