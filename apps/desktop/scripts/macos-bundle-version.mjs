import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { androidVersionCode } from './android-version-code.mjs';

/**
 * Map an app version to the numeric versions macOS accepts. `shortVersion` is the release number;
 * `buildVersion` is `<major * 100 + minor>.<patch>.<stage>`, with the same pre-release stage as
 * Android's versionCode, so 0.3.0-beta.2 (3.0.32) sorts before 0.3.0 (3.0.99).
 */
export function macosBundleVersion(version) {
  const code = androidVersionCode(version);
  const major = Math.floor(code / 1_000_000);
  const minor = Math.floor(code / 10_000) % 100;
  const patch = Math.floor(code / 100) % 100;
  // The first part of CFBundleVersion has at most four digits and must not be zero.
  const train = major * 100 + minor;
  if (train < 1 || train > 9999) throw new Error(`Version is outside the macOS range: ${version}`);
  return {
    shortVersion: `${major}.${minor}.${patch}`,
    buildVersion: `${train}.${patch}.${code % 100}`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { shortVersion, buildVersion } = macosBundleVersion(process.argv[2]);
    process.stdout.write(`${shortVersion} ${buildVersion}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
