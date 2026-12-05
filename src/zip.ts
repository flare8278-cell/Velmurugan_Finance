/**
 * Minimal stored-mode ZIP and XML helpers shared across DOCX archive and XLSX workbook exports.
 */

export interface ZipFile {
  name: string;
  data: Uint8Array;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

export function crc32(buf: Uint8Array): number {
  let crc = 0 ^ -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

export function createZip(files: ZipFile[]): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const cdEntries: Uint8Array[] = [];
  let offset = 0;
  const encoder = new TextEncoder();

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const hasNonAsciiName = /[^\x00-\x7f]/.test(file.name);
    const flags = hasNonAsciiName ? 0x0800 : 0;
    const fileCrc = crc32(file.data);
    const size = file.data.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const dvLh = new DataView(lh.buffer);
    dvLh.setUint32(0, 0x04034b50, true);
    dvLh.setUint16(4, 20, true);
    dvLh.setUint16(6, flags, true);
    dvLh.setUint16(8, 0, true);
    dvLh.setUint16(10, 0, true);
    dvLh.setUint16(12, 0, true);
    dvLh.setUint32(14, fileCrc, true);
    dvLh.setUint32(18, size, true);
    dvLh.setUint32(22, size, true);
    dvLh.setUint16(26, nameBytes.length, true);
    dvLh.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localChunks.push(lh);
    localChunks.push(file.data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const dvCdh = new DataView(cdh.buffer);
    dvCdh.setUint32(0, 0x02014b50, true);
    dvCdh.setUint16(4, 20, true);
    dvCdh.setUint16(6, 20, true);
    dvCdh.setUint16(8, flags, true);
    dvCdh.setUint16(10, 0, true);
    dvCdh.setUint16(12, 0, true);
    dvCdh.setUint16(14, 0, true);
    dvCdh.setUint32(16, fileCrc, true);
    dvCdh.setUint32(20, size, true);
    dvCdh.setUint32(24, size, true);
    dvCdh.setUint16(28, nameBytes.length, true);
    dvCdh.setUint16(30, 0, true);
    dvCdh.setUint16(32, 0, true);
    dvCdh.setUint16(34, 0, true);
    dvCdh.setUint16(36, 0, true);
    dvCdh.setUint32(38, 0, true);
    dvCdh.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    cdEntries.push(cdh);
    offset += lh.length + file.data.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const cdh of cdEntries) {
    cdSize += cdh.length;
  }

  const eocd = new Uint8Array(22);
  const dvEocd = new DataView(eocd.buffer);
  dvEocd.setUint32(0, 0x06054b50, true);
  dvEocd.setUint16(4, 0, true);
  dvEocd.setUint16(6, 0, true);
  dvEocd.setUint16(8, files.length, true);
  dvEocd.setUint16(10, files.length, true);
  dvEocd.setUint32(12, cdSize, true);
  dvEocd.setUint32(16, cdOffset, true);
  dvEocd.setUint16(20, 0, true);

  const result = new Uint8Array(cdOffset + cdSize + 22);
  let pos = 0;
  for (const chunk of localChunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  for (const cdh of cdEntries) {
    result.set(cdh, pos);
    pos += cdh.length;
  }
  result.set(eocd, pos);

  return result;
}

export function escapeXmlText(unsafe: string): string {
  return unsafe
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function downloadBytes(filename: string, bytes: BlobPart, mimeType: string): void {
  const blob = new Blob([bytes], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
