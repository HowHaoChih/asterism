# Desktop Release Guide

Asterism's desktop app is a Tauri v2 shell around the same `apps/web` UI. This document
covers how installers are built, how to trigger a manual build on GitHub Actions, and what
is intentionally **not** included in the current v0.1.x line.

## What `pnpm desktop:build` produces

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm desktop:build
```

`pnpm desktop:build` runs the web/core build first (`beforeBuildCommand` in
`apps/desktop/src-tauri/tauri.conf.json`), then `tauri build`. On Windows the output is
under `apps/desktop/src-tauri/target/release/bundle/`:

- `msi/*.msi` — Windows Installer (WiX) package
- `nsis/*.exe` — NSIS setup executable

Other platforms can be built from source with the prerequisites listed in
[`apps/desktop/README.md`](../apps/desktop/README.md); the repository currently does not
ship pre-built packages for them.

## Manual GitHub Actions build

`.github/workflows/desktop-release-build.yml` is triggered manually from
**Actions → Desktop release build → Run workflow**. It:

1. checks out the selected branch with `contents: read` permissions;
2. installs Node.js 22, pnpm, and the Rust toolchain;
3. runs `pnpm install --frozen-lockfile` and `pnpm desktop:build`;
4. writes the SHA-256 of each installer to `SHA256SUMS.txt`;
5. uploads the MSI and NSIS installers and `SHA256SUMS.txt` as a workflow artifact.

It does **not** create a tag, GitHub Release, or publish anything. Download the artifact
from the workflow run summary and distribute it yourself after review.

To check the installers, extract the artifact and compare each hash with its line in
`SHA256SUMS.txt`. In PowerShell, from the extracted folder:

```powershell
Get-FileHash -Algorithm SHA256 msi/*.msi, nsis/*.exe | Format-List
Get-Content SHA256SUMS.txt
```

In Git Bash or on Linux, `sha256sum -c SHA256SUMS.txt` does the comparison for you.

## Current limitations (v0.1.0)

- **Unsigned builds.** No Authenticode certificate or macOS notarization is configured.
  Windows SmartScreen will warn about an unknown publisher. Do not treat an unsigned build
  as a trusted binary; verify its SHA-256 against the
  `SHA256SUMS.txt` in the artifact produced by the workflow.
- **No auto-update.** `tauri.conf.json` keeps `createUpdaterArtifacts: false`, and no
  updater plugin, endpoint, or signing key is configured. Users update by installing a
  newer build manually.
- **No release automation.** CI runs typecheck, tests, eval, build and the Rust check, clippy and
  tests on Ubuntu, macOS and Windows, plus the Playwright suite on Ubuntu. It does not
  package the app; only the manual workflow or a local build does. Publishing a GitHub
  Release is a human decision.
- **Windows is the packaged target.** The Tauri bundle config uses `targets: "all"`, but
  only the Windows MSI/NSIS path has been verified and uploaded by the workflow.
- **Secrets.** Never pass signing certificates or tokens through committed files. If signing
  is added later, provide credentials via GitHub Actions secrets and document the trust
  model here first.

## Release checklist

1. Update the version consistently in root `package.json`, `packages/core/package.json`,
   `apps/web/package.json`, `apps/desktop/package.json`,
   `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/Cargo.lock`, and
   `apps/desktop/src-tauri/tauri.conf.json`.
2. Add the release notes to `CHANGELOG.md`.
3. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
   `pnpm e2e` (install Chromium once with
   `pnpm --filter @asterism/web exec playwright install chromium`; port 5199 by default, override with `ASTERISM_E2E_PORT`), and where Rust is installed
   `pnpm desktop:check` (`cargo` must be on `PATH`).
4. Trigger the manual desktop release build workflow and download the artifacts.
5. Verify the installers against `SHA256SUMS.txt`, publish that file with them, and
   distribute manually; creating a GitHub Release is optional and
   manual.
