import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_VERSION_CODE = 2_100_000_000;

/** Map the supported SemVer release sequence to Android's positive versionCode range. */
export function androidVersionCode(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version);
  if (!match) throw new Error(`Unsupported app version: ${version}`);

  const [, majorText, minorText, patchText, channel, sequenceText] = match;
  const major = Number(majorText);
  const minor = Number(minorText);
  const patch = Number(patchText);
  if (major > 2099 || minor > 99 || patch > 99) {
    throw new Error(`Version is outside the Android versionCode range: ${version}`);
  }

  let stage = 99;
  if (channel) {
    const sequence = Number(sequenceText);
    const limits = { alpha: 29, beta: 39, rc: 28 };
    const offsets = { alpha: 0, beta: 30, rc: 70 };
    if (sequence < 1 || sequence > limits[channel]) {
      throw new Error(`Unsupported ${channel} sequence in app version: ${version}`);
    }
    stage = offsets[channel] + sequence;
  }

  const code = major * 1_000_000 + minor * 10_000 + patch * 100 + stage;
  if (code < 1 || code >= MAX_VERSION_CODE) {
    throw new Error(`Version produces an invalid Android versionCode: ${version}`);
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${androidVersionCode(process.argv[2])}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
