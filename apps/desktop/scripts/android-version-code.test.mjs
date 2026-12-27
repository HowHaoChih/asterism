import assert from 'node:assert/strict';
import test from 'node:test';
import { androidVersionCode } from './android-version-code.mjs';

test('release versions map to increasing install codes', () => {
  const versions = [
    '0.3.0-beta.1',
    '0.3.0-beta.2',
    '0.3.0-beta.3',
    '0.3.0-rc.1',
    '0.3.0',
    '0.3.1',
  ];
  const codes = versions.map(androidVersionCode);

  assert.deepEqual(codes, [30031, 30032, 30033, 30071, 30099, 30199]);
  assert.ok(codes.every((code) => code > 2999 && code < 2_100_000_000));
  assert.ok(codes.every((code, index) => index === 0 || code > codes[index - 1]));
});

test('supported channel boundaries preserve release ordering', () => {
  assert.ok(androidVersionCode('0.3.0-alpha.29') < androidVersionCode('0.3.0-beta.1'));
  assert.ok(androidVersionCode('0.3.0-beta.39') < androidVersionCode('0.3.0-rc.1'));
  assert.ok(androidVersionCode('0.3.0-rc.28') < androidVersionCode('0.3.0'));
  assert.equal(androidVersionCode('2099.99.99'), 2_099_999_999);
});

test('unsupported SemVer ranges fail instead of wrapping or colliding', () => {
  for (const version of ['0.3.0-beta.40', '0.3.0-rc.29', '2100.0.0', '0.100.0', '0.3.100', '0.3.0-preview.1']) {
    assert.throws(() => androidVersionCode(version), /Unsupported|outside|invalid/);
  }
});
