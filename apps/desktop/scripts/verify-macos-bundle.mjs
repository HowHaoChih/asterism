// Checks the app inside a finished macOS DMG: checksum, identifier, versions and code signature.
// Usage (macOS): node apps/desktop/scripts/verify-macos-bundle.mjs <file.dmg>
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { macosBundleVersion } from './macos-bundle-version.mjs';

/** Read the fields this check needs from `codesign --display --verbose=4` output. */
export function parseCodesignDisplay(output) {
  const field = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(output)?.[1] ?? '';
  return {
    identifier: field('Identifier'),
    adhoc: field('Signature') === 'adhoc',
    authorities: [...output.matchAll(/^Authority=(.*)$/gm)].map((match) => match[1]),
    linkerSigned: /^CodeDirectory .*flags=0x[0-9a-f]+\([^)]*linker-signed/m.test(output),
    infoPlistBound: /^Info\.plist entries=\d+/m.test(output),
    sealedResources: /^Sealed Resources version=\d+/m.test(output),
  };
}

/** Return what is wrong with the signature of the app bundle itself. */
export function appSignatureProblems(signature, identifier) {
  const problems = [];
  if (signature.identifier !== identifier) {
    problems.push(`signing identifier is "${signature.identifier}", expected "${identifier}"`);
  }
  if (signature.linkerSigned) problems.push('only the linker signed it');
  if (!signature.infoPlistBound) problems.push('Info.plist is not bound to the signature');
  if (!signature.sealedResources) problems.push('resources are not sealed');
  return problems;
}

/** Compare a file's SHA-256 with its line in a `shasum -a 256` list. */
export function checksumProblem(list, name, digest) {
  for (const line of list.split('\n')) {
    const match = /^([0-9a-f]{64}) [ *](.+?)\r?$/i.exec(line);
    if (match?.[2] !== name) continue;
    return match[1].toLowerCase() === digest ? null : `SHA-256 of ${name} does not match the list`;
  }
  return `${name} is not in the checksum list`;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}

function must(command, args, options) {
  const result = run(command, args, options);
  if (!result.ok) throw new Error(`${command} ${args.join(' ')} failed:\n${result.output}`);
  return result.output;
}

const MACH_O_MAGIC = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca']);

function isMachO(path) {
  const header = Buffer.alloc(4);
  const file = openSync(path, 'r');
  try {
    return readSync(file, header, 0, 4, 0) === 4 && MACH_O_MAGIC.has(header.toString('hex'));
  } finally {
    closeSync(file);
  }
}

/** Every nested bundle and Mach-O file, deepest first (the order they have to be signed in). */
function nestedCode(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const inner = nestedCode(path);
      return /\.(app|appex|bundle|framework|xpc)$/.test(entry.name) ? [...inner, path] : inner;
    }
    return entry.isFile() && isMachO(path) ? [path] : [];
  });
}

function verifyApp(app, expected) {
  const plist = join(app, 'Contents', 'Info.plist');
  for (const [key, value] of Object.entries(expected.plist)) {
    const actual = must('plutil', ['-extract', key, 'raw', '-o', '-', plist]).trim();
    if (actual !== value) throw new Error(`${key} is "${actual}", expected "${value}"`);
    console.log(`${key} = ${actual}`);
  }

  for (const path of nestedCode(join(app, 'Contents'))) {
    must('codesign', ['--verify', '--strict', '--verbose=2', path]);
    const nested = parseCodesignDisplay(must('codesign', ['--display', '--verbose=4', path]));
    if (nested.linkerSigned) throw new Error(`Only the linker signed ${path}`);
    console.log(`nested code verified: ${path.slice(app.length + 1)}`);
  }

  // --deep --strict fails if nested code changed after the outer bundle was sealed.
  must('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
  const display = must('codesign', ['--display', '--verbose=4', app]);
  console.log(display.trim());
  const signature = parseCodesignDisplay(display);
  const problems = appSignatureProblems(signature, expected.plist.CFBundleIdentifier);
  if (!existsSync(join(app, 'Contents', '_CodeSignature', 'CodeResources'))) {
    problems.push('Contents/_CodeSignature/CodeResources is missing');
  }
  if (problems.length > 0) throw new Error(`Bad app signature: ${problems.join('; ')}`);
  return signature;
}

function reportTrust(app, signature) {
  const assessment = () => run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app]);
  if (signature.adhoc) {
    console.log(`spctl: ${assessment().output.trim()}`);
    console.log(
      'RESULT: the bundle is intact and ad-hoc signed. It is NOT notarized and Gatekeeper does ' +
        'NOT trust it: a downloaded copy is blocked until the user allows it.',
    );
    return;
  }
  if (!signature.authorities[0]?.startsWith('Developer ID Application:')) {
    throw new Error('Signed, but not ad-hoc and not with a Developer ID Application certificate');
  }
  must('xcrun', ['stapler', 'validate', app]);
  const result = assessment();
  if (!result.ok || !result.output.includes('source=Notarized Developer ID')) {
    throw new Error(`Gatekeeper does not accept the app as notarized:\n${result.output}`);
  }
  console.log('RESULT: Developer ID signed and notarized; this Mac accepts it.');
}

function expectedMetadata() {
  const config = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src-tauri/tauri.conf.json'), 'utf8'),
  );
  const { shortVersion, buildVersion } = macosBundleVersion(config.version);
  return {
    plist: {
      CFBundleIdentifier: config.identifier,
      CFBundleShortVersionString: shortVersion,
      CFBundleVersion: buildVersion,
    },
  };
}

function verifyDmg(dmg) {
  const list = join(dirname(dmg), 'SHA256SUMS.txt');
  if (existsSync(list)) {
    const digest = createHash('sha256').update(readFileSync(dmg)).digest('hex');
    const problem = checksumProblem(readFileSync(list, 'utf8'), basename(dmg), digest);
    if (problem) throw new Error(problem);
    console.log(`SHA-256 matches SHA256SUMS.txt: ${digest}`);
  } else {
    console.log('No SHA256SUMS.txt next to the DMG; checksum not checked.');
  }

  const mount = mkdtempSync(join(tmpdir(), 'asterism-dmg-'));
  let attached = false;
  try {
    // The DMG shows the MIT license before mounting; answer its prompt.
    must('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, dmg], {
      input: 'Y\n',
      env: { ...process.env, PAGER: 'cat' },
    });
    attached = true;
    const apps = readdirSync(mount).filter((name) => name.endsWith('.app'));
    if (apps.length !== 1) throw new Error(`Expected one app in the DMG, found ${apps.length}`);
    const app = join(mount, apps[0]);
    reportTrust(app, verifyApp(app, expectedMetadata()));
  } finally {
    if (attached) run('hdiutil', ['detach', mount, '-force']);
    // Only removes the empty mount point; a still-mounted volume makes this fail.
    if (readdirSync(mount).length === 0) rmSync(mount, { recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.platform !== 'darwin') throw new Error('This check needs macOS.');
    if (!process.argv[2]) throw new Error('Usage: verify-macos-bundle.mjs <file.dmg>');
    verifyDmg(resolve(process.argv[2]));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
