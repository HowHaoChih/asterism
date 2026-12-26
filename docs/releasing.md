# Desktop Release Guide

Asterism's desktop app is a Tauri v2 shell around the same `apps/web` UI. This document
covers how installers are built, how to trigger a manual build on GitHub Actions, and what
is intentionally **not** included in the current v0.2.x line.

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

macOS and Linux builds need the prerequisites listed in
[`apps/desktop/README.md`](../apps/desktop/README.md).

## GitHub Actions build

`.github/workflows/desktop-release-build.yml` runs on a `v*` tag push, or manually from
**Actions → Desktop release build → Run workflow**. On Windows, macOS and Linux it:

1. checks out the ref with `contents: read` permissions;
2. installs Node.js 22, pnpm, and the Rust toolchain;
3. runs `pnpm install --frozen-lockfile` and `pnpm desktop:build`;
4. writes the SHA-256 of each installer to `SHA256SUMS.txt`;
5. uploads the installers (MSI and NSIS, DMG, AppImage, deb and rpm) and `SHA256SUMS.txt` as one
   workflow artifact per platform.

A manual run is a dry run: it never creates a tag or a GitHub Release. A tag push also runs a second
job, with `contents: write`, that combines the checksums and uploads everything to a **draft**
GitHub Release. A maintainer publishes the draft after review.

To check the installers, extract the artifact and compare each hash with its line in
`SHA256SUMS.txt`. In PowerShell, from the extracted folder:

```powershell
Get-FileHash -Algorithm SHA256 *.msi, *.exe | Format-List
Get-Content SHA256SUMS.txt
```

In Git Bash or on Linux, `sha256sum -c SHA256SUMS.txt` does the comparison for you.

## Android APK

The `Build Android APK (arm64)` job of the same workflow builds the phone app from the project in
`apps/desktop/src-tauri/gen/android` and adds the APK and its SHA-256 to the draft release. A tag
with a `-` in it, such as `v0.3.0-beta.1`, makes a new release a pre-release.

The installed Android package is `dev.asterism.app`. The Android Tauri override in
`tauri.android.conf.json` matches Gradle's namespace, application ID and Kotlin package.
Desktop installers use the base identifier `dev.asterism.desktop`. Earlier development APKs
with that package ID install separately and have separate data.

| Signing secrets | Output |
| --- | --- |
| all four set | `Asterism_<version>_arm64-v8a.apk`, a signed release build |
| any missing | `Asterism_<version>_arm64-v8a-debug.apk`, a test build signed with a throwaway key |

Delete a `-debug.apk` from a draft release before you publish it. Every run signs it with a new key,
so a later build cannot install over it without an uninstall, which deletes the app's data.

### Create the signing key (once)

A self-signed key is free and is all that sideloading needs. `keytool` ships with the JDK. It asks
for the passwords; in a PKCS12 keystore the key password is the keystore password.

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore asterism-release.jks \
  -alias asterism -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Asterism"
```

Add these repository secrets under **Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | the keystore file in Base64 |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | `asterism` |
| `ANDROID_KEY_PASSWORD` | the key password |

`base64 -w0 asterism-release.jks` prints the value in Git Bash or on Linux
(`base64 -i asterism-release.jks` on macOS).

**Never commit the `.jks` file, and keep your own backup of it and its passwords.** Android installs
an update only if the same key signed it. If the key is lost, users must uninstall the app, and
lose its data, before they can install a newer one.

### Build locally

Install JDK 17, the Android SDK and NDK 27, set `ANDROID_HOME` and `NDK_HOME`, and add the Rust
target with `rustup target add aarch64-linux-android`. On Windows, turn on Developer Mode, which the
Tauri CLI needs to link the native library. Then:

```sh
pnpm --filter @asterism/desktop android:build:apk --debug
```

Without `--debug`, set `ANDROID_KEYSTORE_PATH` (absolute), `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`; without them the release APK is unsigned and cannot
be installed. The APK is written under `gen/android/app/build/outputs/apk/arm64/`.

The Android project is committed, so do not run `android:init` for a normal build. After a Tauri CLI
upgrade it can regenerate the template. Review the diff and preserve the changes to `MainActivity.kt`,
`AndroidManifest.xml`, `app/build.gradle.kts` and `app/proguard-rules.pro`.

### Android limitations

- The release APK asks for `INTERNET` and `POST_NOTIFICATIONS` only; the workflow checks this.
  A debug APK also has `ACCESS_LOCAL_NETWORK`, which Tauri adds for its dev server.
- Only `arm64-v8a` is built.

## Current limitations (v0.2.0)

- **Unsigned builds.** No Authenticode certificate or macOS notarization is configured.
  Windows SmartScreen will warn about an unknown publisher. Do not treat an unsigned build
  as a trusted binary; verify its SHA-256 against the
  `SHA256SUMS.txt` in the artifact produced by the workflow.
- **No auto-update.** `tauri.conf.json` keeps `createUpdaterArtifacts: false`, and no
  updater plugin, endpoint, or signing key is configured. Users update by installing a
  newer build manually.
- **Publishing is manual.** CI runs typecheck, tests, eval, build and the Rust check, clippy and
  tests on Ubuntu, macOS and Windows, plus the Playwright suite on Ubuntu for the full gate.
  Normal PRs run Ubuntu verification and smoke E2E; desktop changes also run Ubuntu Rust checks.
  Release PRs (label `release` or `full-ci`, title starting `release:`, or branch containing
  `release`), the nightly schedule, and manual CI dispatch run the full gate. It does not package the
  app; the release workflow or a local build does, and the release it creates stays a draft.
- **macOS builds are Apple silicon only** and Linux builds are x64 only.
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
4. Run the desktop release workflow manually as a dry run and check its artifacts.
5. Push the `v<version>` tag, verify the installers on the draft release against `SHA256SUMS.txt`,
   and publish the draft.
