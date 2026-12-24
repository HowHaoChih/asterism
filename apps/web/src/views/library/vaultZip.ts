/** A minimal ZIP writer for text files: stored, not compressed, with UTF-8 names. */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Bit 11: the file name is UTF-8. */
const UTF8_FLAG = 0x0800;
const VERSION = 20;

export interface ZipTextFile {
  relativePath: string;
  content: string;
}

/** Packs the files into one archive. `modified` is written in local time, as ZIP expects. */
export function zipTextFiles(
  files: readonly ZipTextFile[],
  modified: Date,
): Uint8Array<ArrayBuffer> {
  // The entry count of the plain format has 16 bits.
  if (files.length > 0xffff) throw new RangeError("Too many files for one archive");
  const encoder = new TextEncoder();
  const time =
    (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
  const date =
    ((modified.getFullYear() - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate();
  const entries = files.map(({ relativePath, content }) => {
    const data = encoder.encode(content);
    return { name: encoder.encode(relativePath), data, crc: crc32(data), offset: 0 };
  });
  const directorySize = entries.reduce((sum, { name }) => sum + 46 + name.length, 0);
  const size =
    entries.reduce((sum, { name, data }) => sum + 30 + name.length + data.length, 0) +
    directorySize +
    22;

  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const u16 = (value: number) => {
    view.setUint16(at, value, true);
    at += 2;
  };
  const u32 = (value: number) => {
    view.setUint32(at, value, true);
    at += 4;
  };
  const put = (data: Uint8Array) => {
    bytes.set(data, at);
    at += data.length;
  };
  /** The part that the local header and the directory entry have in common. */
  const common = ({ name, data, crc }: (typeof entries)[number]) => {
    u16(VERSION);
    u16(UTF8_FLAG);
    u16(0); // stored
    u16(time);
    u16(date);
    u32(crc);
    u32(data.length);
    u32(data.length);
    u16(name.length);
    u16(0); // extra field
  };

  for (const entry of entries) {
    entry.offset = at;
    u32(0x04034b50);
    common(entry);
    put(entry.name);
    put(entry.data);
  }
  const directoryOffset = at;
  for (const entry of entries) {
    u32(0x02014b50);
    u16(VERSION);
    common(entry);
    u16(0); // comment
    u16(0); // disk
    u16(0); // internal attributes
    u32(0); // external attributes
    u32(entry.offset);
    put(entry.name);
  }
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(entries.length);
  u16(entries.length);
  u32(directorySize);
  u32(directoryOffset);
  u16(0);
  return bytes;
}
