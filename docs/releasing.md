# Desktop Release Guide

Asterism uses a Tauri v2 shell for the desktop and Android versions of `apps/web`.
GitHub Actions builds installers for Windows, macOS, Linux and Android.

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
4. writes the SHA-256 of each installer to `SHA256SUMS.txt`, and on macOS checks the app inside
   the DMG (see [macOS signing](#macos-signing-and-gatekeeper));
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

## macOS signing and Gatekeeper

`tauri.macos.conf.json` sets the signing identity to `-` (ad-hoc). Tauri signs the main binary, then
the `.app` around it, and only then builds the DMG; the checksum is taken last. This seals
`Info.plist` and the resources under `dev.asterism.desktop`. Up to v0.3.0-beta.2 the app carried only
the linker's signature, so `codesign --verify` failed.

| Build | What it shows | Gatekeeper on a downloaded copy |
| --- | --- | --- |
| Ad-hoc (the default and the release workflow) | the bundle was not changed after signing; no publisher | **blocked** until the user allows it |
| Developer ID and notarized (not configured) | the publisher, and Apple's malware check | accepted |

For an ad-hoc build, check the SHA-256 first. Apple's way to allow one app is **System Settings →
Privacy & Security → Open Anyway** after the first blocked start
([Apple's instructions](https://support.apple.com/102445)). Do not tell users to turn Gatekeeper off
or to remove the quarantine attribute. An ad-hoc signature changes with every build, so macOS can ask
again for Keychain access after an update.

To check a DMG on a Mac, with its `SHA256SUMS.txt` in the same folder:

```sh
node apps/desktop/scripts/verify-macos-bundle.mjs path/to/Asterism_<version>_aarch64.dmg
```

It mounts the DMG read-only and checks the identifier, both versions, the signature of every nested
binary and of the app, and the resource seal. It says whether the app is only ad-hoc signed; for a
Developer ID build it also requires a stapled ticket and `spctl` acceptance. The
`macOS bundle check` workflow builds a DMG without secrets and runs the same check on pull requests
that change the macOS packaging files.

A maintainer who has a Developer ID certificate in their keychain can set `APPLE_SIGNING_IDENTITY`,
which replaces `-`, plus `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` for notarization, before
`pnpm desktop:build`. Tauri notarizes the app, not the DMG: submit the DMG with `xcrun notarytool`,
staple it, and write its checksum after that. This path has not been run for Asterism, and the
release workflow passes no Apple credentials.

## macOS versions

Apple allows only numbers, so `CFBundleShortVersionString` is the release number (`0.3.0`) and
`CFBundleVersion` tells builds apart: `<major * 100 + minor>.<patch>.<stage>`, with the Android
`stage` below. `0.3.0-beta.2` is `3.0.32` and `0.3.0` is `3.0.99`. Both are written in
`src-tauri/Info.plist`; `node apps/desktop/scripts/macos-bundle-version.mjs <version>` prints them,
and a test fails when the file is out of date.

## Android APK

The `Build Android APK (arm64)` job of the same workflow builds the phone app from the project in
`apps/desktop/src-tauri/gen/android` and adds the APK and its SHA-256 to the draft release. A tag
with a `-` in it, such as `v0.3.0-beta.1`, makes a new release a pre-release.

The installed Android package is `dev.asterism.app`. The Android Tauri override in
`tauri.android.conf.json` matches Gradle's namespace, application ID and Kotlin package. Tauri
passes the configured SemVer `versionName` to Gradle through `tauri.properties`; Gradle computes
`versionCode` by calling `apps/desktop/scripts/android-version-code.mjs`. Do not set
`bundle.android.versionCode` manually. The release workflow uses the same mapping when it checks
the built APK metadata.
Desktop installers use the base identifier `dev.asterism.desktop`. Earlier development APKs
with that package ID install separately and have separate data.

| Signing secrets | Output |
| --- | --- |
| all four set | `Asterism_<version>_arm64-v8a.apk`, a signed release build |
| any missing, manual run | `Asterism_<version>_arm64-v8a-debug.apk`, a test build signed with a throwaway key |
| any missing, tag push | The Android release job fails |

A manual debug build uses a different key each run, so installing a later build requires
uninstalling the app, which deletes its data.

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

## Android version codes and pre-release versions

Android requires each installed update to have a greater `versionCode`. The app derives it from
the SemVer version in `tauri.conf.json`, while retaining the full version as `versionName`:

```text
major * 1,000,000 + minor * 10,000 + patch * 100 + stage
```

The stage is `alpha.N = N` for 1–29, `beta.N = 30 + N` for 1–39,
`rc.N = 70 + N` for 1–28, and `99` for a stable release. Thus alpha precedes beta, beta precedes
rc, rc precedes stable, and each supported channel increments in order. The mapped sequence is:

| SemVer | Android `versionCode` |
| --- | ---: |
| `0.3.0-beta.1` | 30031 |
| `0.3.0-beta.2` | 30032 |
| `0.3.0-beta.3` | 30033 |
| `0.3.0-rc.1` | 30071 |
| `0.3.0` | 30099 |
| `0.3.1` | 30199 |

The mapping accepts major versions through 2099 and minor and patch versions through 99; channel
sequence limits are listed above. These bounds keep every accepted code positive and below
Android's `2,100,000,000` limit. Unsupported versions fail the Android build rather than silently
reusing or overflowing a code. Run `node --test apps/desktop/scripts/android-version-code.test.mjs`
to check the ordering and boundaries.

- The WiX MSI uses a numeric product version, `0.3.0.1` for beta.1. macOS uses numeric
  bundle versions from `Info.plist` (see [macOS versions](#macos-versions)). Both installer filenames
  retain `0.3.0-beta.1`.
- Android keeps the SemVer version as `versionName`; its derived `versionCode` is greater than
  the previous hardcoded `2999`, so beta.2 and subsequent builds can update previously installed
  beta APKs. Keep the Android mapping in place for stable releases. Remove the MSI product-version
  override when preparing the stable release. Keep the macOS plist values: dropping them would give
  the stable build a lower `CFBundleVersion` than its betas.
- Tauri normalizes RPM package metadata to `0.3.0~beta.1`. The Debian package uses
  `0.3.0-beta.1` as its version, which dpkg sorts after `0.3.0`. When the stable
  package ships, Debian users who installed the beta can select the stable version explicitly.

## Current limitations

- **No publisher signature.** No Authenticode certificate, Apple Developer ID or notarization is
  configured; macOS builds are only [ad-hoc signed](#macos-signing-and-gatekeeper).
  Windows SmartScreen will warn about an unknown publisher and Gatekeeper blocks a downloaded app. Do not treat an unsigned build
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
   `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/src-tauri/android-keystore/Cargo.toml`,
   and `apps/desktop/src-tauri/tauri.conf.json`. Refresh `Cargo.lock` with `cargo check`, and set
   the macOS values in `apps/desktop/src-tauri/Info.plist` (see [macOS versions](#macos-versions)).
2. Add the release notes to `CHANGELOG.md`.
3. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
   `pnpm e2e` (install Chromium once with
   `pnpm --filter @asterism/web exec playwright install chromium`; port 5199 by default, override with `ASTERISM_E2E_PORT`), and where Rust is installed
   `pnpm desktop:check` (`cargo` must be on `PATH`).
4. Run the desktop release workflow manually as a dry run and check its artifacts.
5. Push the `v<version>` tag, verify the installers on the draft release against `SHA256SUMS.txt`,
   and publish the draft.
