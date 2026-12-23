# New Public Repository Checklist

This checklist describes how to publish Asterism v0.1.x into a **brand-new** public GitHub
repository. Start the public repository from a single clean initial commit instead of
pushing an existing private working history, so old commits and any personal metadata in
them are never published.

## 1. Decide before creating the repository

- **License copyright holder**: `HowHaoChih`, as in `LICENSE`
  (`Copyright (c) 2026 HowHaoChih`). `apps/desktop/src-tauri/tauri.conf.json` uses the same
  name as publisher and copyright holder of the installers.
- **Public contact / security reporting**: confirm GitHub Private Vulnerability Reporting
  is available for the new repository (referenced by `SECURITY.md`).
- **Repository name and visibility**: create an empty public repository (no README, no
  license, no `.gitignore` template) so the initial push is the entire tree.

## 2. What to carry over

Copy only the tracked source tree, excluding generated/personal files:

- `apps/` (`apps/web`, `apps/desktop`; do not copy `node_modules/`, `dist/`,
  `apps/desktop/src-tauri/target/`, `apps/desktop/src-tauri/gen/`, Playwright reports)
- `packages/` (`packages/core`, including tests)
- `shared/` (`shared/security-vectors.json`, shared security-limit vectors used by tests)
- `config/follow.example.json` (never `config/follow.json` or `follow.json.bak`)
- `docs/` (including `architecture.md`, `design-system.md`, `related-work.md`,
  `releasing.md`, `new-repo-checklist.md`)
- `.github/` (workflows and issue/PR templates)
- Root files: `README.md`, `README.zh-TW.md`, `README.zh-CN.md`, `README.ja.md`,
  `README.ko.md`, `CONTRIBUTING.md`, `CONTRIBUTING.zh-TW.md`, `CODE_OF_CONDUCT.md`,
  `SECURITY.md`, `CHANGELOG.md`, `LICENSE`, `.env.example`, `.gitignore`, `package.json`,
  `pnpm-workspace.yaml`, `pnpm-lock.yaml`
- `apps/desktop/README.md` is part of the `apps/desktop` tree copied above

Do **not** copy: `.git/`, `.env`, `.env.local`, `.env.*.local`, `config/follow.json`,
`config/follow.json.bak`, `data/`, `node_modules/`, `dist/`, `target/`, `.vite/`,
`test-results/`, `playwright-report/`, `blob-report/`, `.playwright/`, backup archives, or
any local build output.

## 3. Start with one clean initial commit

A commit permanently records the author and committer email, so set a GitHub `noreply`
address **before** you commit. Copy yours from GitHub under **Settings -> Emails**. On the same
page, turn on **Keep my email addresses private** and **Block command line pushes that expose
my email**.

Finish the search in section 4 before you run `git commit`.

Choose one of these approaches on a fresh clone/worktree (do **not** run these in the old
repository if you want to keep its history intact):

```sh
# Option A: initialize a new repository in a clean export directory
mkdir asterism-public && cd asterism-public
git init -b main
git config user.name "<public name>"
git config user.email "<id>+<username>@users.noreply.github.com"
# copy the tracked files listed above into this directory
git add .
git commit -m "Initial public release v0.1.0"

# Option B: orphan branch in an existing clone, then strip history on export
git config user.name "<public name>"
git config user.email "<id>+<username>@users.noreply.github.com"
git checkout --orphan public-v0.1.0
git rm -r --cached .
# re-add only the files listed above, then commit
```

Verify the result has exactly one commit and no old refs:

```sh
git log --oneline
git rev-list --count HEAD        # expect 1
git log -1 --format="%an <%ae> | %cn <%ce>"   # expect the noreply address twice
git remote -v                    # expect empty until you add the new origin
git status --short --ignored     # confirm no secret/env/target files are tracked
```

If the email is wrong, fix `user.email` and run `git commit --amend --reset-author --no-edit`
before you push.

Add the new empty repository as `origin` and push `main` once you are satisfied. Do not
force-push any old branch or mirror the old repository.

## 4. Personal information and secrets to scrub

Before the first commit, search the exported tree:

```sh
git grep -n -I -E "(sk-[A-Za-z0-9]|ghp_|gho_|github_pat_|AIza|npm_|glpat-|xox[baprs]-|AKIA[0-9A-Z]{16}|-----BEGIN)" || true
git grep -n -I -E "([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})" || true
git grep -n -I -E "([A-Za-z]:\\\\Users\\\\|/Users/|/home/)" || true
```

Also check:

- `.env.example` contains only empty placeholders and names, no real values.
- `config/follow.example.json` uses neutral public example accounts, not personal handles.
- The demo snapshot (`packages/core/src/demo/snapshot.json`) contains only neutral,
  example-level descriptions and a clearly synthetic dismissed-account example.
- `git config user.email` prints your GitHub `noreply` address, not a personal one
  (see section 3).
- No screenshots, logs, or downloaded artifacts with personal paths are staged.

## 5. Repository settings after creation

- Set `main` as the default branch and protect it (require PR review and every check from the
  `verify`, `e2e` and `desktop` CI jobs).
- Enable GitHub Actions, then wait for `.github/workflows/ci.yml` to finish on the first push.
  All three jobs must be green on every platform they cover: `verify` (typecheck, tests, eval
  and build) on Ubuntu, macOS and Windows, `e2e` (Playwright in Chromium) on Ubuntu, and
  `desktop` (Rust check, clippy and tests) on Ubuntu, macOS and Windows. **Do not announce or share the repository until they are.** If a job
  fails, fix it first.
- Enable Private Vulnerability Reporting for `SECURITY.md`. The issue chooser
  (`.github/ISSUE_TEMPLATE/config.yml`) links to it, so the link fails until you do. If the
  repository is not `HowHaoChih/asterism`, update both URLs in that file.
- The manual desktop release workflow (`.github/workflows/desktop-release-build.yml`) only
  runs on `workflow_dispatch` with `contents: read`; it uploads the installers
  with a `SHA256SUMS.txt` file and never publishes a Release. Code signing and auto-update are intentionally out of scope
  for v0.1.0 (see `docs/releasing.md`).
- `.github/dependabot.yml` opens weekly update pull requests for npm, Cargo and GitHub
  Actions. Optional: also enable Dependabot alerts and secret scanning.

## 6. Verify the exported copy locally

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm e2e            # Chromium; set ASTERISM_E2E_PORT if 5199 is busy
pnpm desktop:check  # requires Rust/cargo on PATH
```
