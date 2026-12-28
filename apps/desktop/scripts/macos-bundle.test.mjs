import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { macosBundleVersion } from './macos-bundle-version.mjs';
import { appSignatureProblems, checksumProblem, parseCodesignDisplay } from './verify-macos-bundle.mjs';

const read = (path) => readFileSync(new URL(`../src-tauri/${path}`, import.meta.url), 'utf8');
const config = JSON.parse(read('tauri.conf.json'));

test('pre-releases get numeric, increasing macOS build versions', () => {
  const versions = ['0.3.0-beta.1', '0.3.0-beta.2', '0.3.0-rc.1', '0.3.0', '0.3.1', '1.0.0'];
  const builds = versions.map((version) => macosBundleVersion(version).buildVersion);

  assert.deepEqual(builds, ['3.0.31', '3.0.32', '3.0.71', '3.0.99', '3.1.99', '100.0.99']);
  assert.equal(macosBundleVersion('0.3.0-beta.2').shortVersion, '0.3.0');
  assert.throws(() => macosBundleVersion('0.0.1'), /outside the macOS range/);
});

test('Info.plist carries the build version of the configured app version', () => {
  const value = (key) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(read('Info.plist'))?.[1];
  const { shortVersion, buildVersion } = macosBundleVersion(config.version);

  assert.equal(value('CFBundleShortVersionString'), shortVersion);
  assert.equal(value('CFBundleVersion'), buildVersion);
});

test('macOS builds ad-hoc sign the whole bundle unless an identity is given', () => {
  assert.equal(JSON.parse(read('tauri.macos.conf.json')).bundle.macOS.signingIdentity, '-');
});

// The shape reported by an M1 for v0.3.0-beta.2.
const linkerSigned = `Identifier=asterism_desktop
CodeDirectory v=20400 size=1 flags=0x20002(adhoc,linker-signed) hashes=1+0 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
`;
const sealed = `Identifier=dev.asterism.desktop
CodeDirectory v=20500 size=1 flags=0x10002(adhoc,runtime) hashes=1+3 location=embedded
Signature=adhoc
Info.plist entries=14
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=1
`;

test('a linker-only signature is rejected', () => {
  const problems = appSignatureProblems(parseCodesignDisplay(linkerSigned), config.identifier);
  assert.equal(problems.length, 4);
});

test('a sealed ad-hoc bundle passes and stays marked ad-hoc', () => {
  const signature = parseCodesignDisplay(sealed);
  assert.deepEqual(appSignatureProblems(signature, config.identifier), []);
  assert.equal(signature.adhoc, true);
  assert.deepEqual(signature.authorities, []);
});

test('a Developer ID signature is not reported as ad-hoc', () => {
  const signature = parseCodesignDisplay(
    'Authority=Developer ID Application: Example (ABCDE12345)\nAuthority=Apple Root CA\n',
  );
  assert.equal(signature.adhoc, false);
  assert.equal(signature.authorities[0], 'Developer ID Application: Example (ABCDE12345)');
});

test('checksums must match by file name', () => {
  const digest = 'a'.repeat(64);
  const list = `${digest}  Asterism.dmg\n`;
  assert.equal(checksumProblem(list, 'Asterism.dmg', digest), null);
  assert.match(checksumProblem(list, 'Asterism.dmg', 'b'.repeat(64)), /does not match/);
  assert.match(checksumProblem(list, 'Other.dmg', digest), /not in the checksum list/);
});
