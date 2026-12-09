import zlib from 'node:zlib';
import { clampRect, type RectPx } from '@point2ai/protocol';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type SupportedPngColorType = 0 | 2 | 4 | 6;

export interface PngHeaderInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  compression: number;
  filter: number;
  interlace: number;
}

export interface DecodedPng {
  width: number;
  height: number;
  channels: number;
  colorType: SupportedPngColorType;
  pixels: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const out = Buffer.allocUnsafe(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBuf.copy(out, 4);
  data.copy(out, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  out.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return out;
}

export function isPngBuffer(buf: Buffer): boolean {
  return buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE);
}

export function parsePngHeader(buf: Buffer): PngHeaderInfo {
  if (!isPngBuffer(buf)) {
    throw new Error('Invalid PNG signature');
  }
  if (buf.length < 33) {
    throw new Error('PNG buffer too small for IHDR');
  }
  const ihdrLength = buf.readUInt32BE(8);
  const ihdrType = buf.toString('ascii', 12, 16);
  if (ihdrType !== 'IHDR' || ihdrLength < 13) {
    throw new Error('Missing or invalid PNG IHDR chunk');
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24]!;
  const colorType = buf[25]!;
  const compression = buf[26]!;
  const filter = buf[27]!;
  const interlace = buf[28]!;

  if (width === 0 || height === 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }

  return { width, height, bitDepth, colorType, compression, filter, interlace };
}

function getChannelCount(colorType: number): number | null {
  switch (colorType) {
    case 0:
      return 1; // Grayscale
    case 2:
      return 3; // RGB
    case 4:
      return 2; // Grayscale + Alpha
    case 6:
      return 4; // RGBA
    default:
      return null;
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngPixels(buf: Buffer): DecodedPng {
  const header = parsePngHeader(buf);
  const channels = getChannelCount(header.colorType);
  if (channels === null || header.bitDepth !== 8) {
    throw new Error(
      `Unsupported PNG format for pure-TS decoder (bitDepth=${header.bitDepth}, colorType=${header.colorType})`,
    );
  }
  if (header.compression !== 0 || header.filter !== 0 || header.interlace !== 0) {
    throw new Error(
      `Unsupported PNG encoding (compression=${header.compression}, filter=${header.filter}, interlace=${header.interlace})`,
    );
  }

  const idatChunks: Buffer[] = [];
  let offset = 8;
  let foundIend = false;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) {
      throw new Error(`Truncated PNG chunk "${type}"`);
    }
    if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      foundIend = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!foundIend || idatChunks.length === 0) {
    throw new Error('Malformed PNG: missing IDAT or IEND chunk');
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const rowBytes = header.width * channels;
  const expectedLen = header.height * (1 + rowBytes);
  if (raw.length !== expectedLen) {
    throw new Error(`Unexpected inflated PNG size: got ${raw.length}, expected ${expectedLen}`);
  }

  const pixels = new Uint8Array(header.width * header.height * channels);
  let prevRow = new Uint8Array(rowBytes);
  let currRow = new Uint8Array(rowBytes);

  for (let y = 0; y < header.height; y += 1) {
    const srcRowStart = y * (1 + rowBytes);
    const filterType = raw[srcRowStart]!;
    const dstRowStart = y * rowBytes;

    for (let x = 0; x < rowBytes; x += 1) {
      const rawByte = raw[srcRowStart + 1 + x]!;
      const a = x >= channels ? currRow[x - channels]! : 0;
      const b = prevRow[x]!;
      const c = x >= channels ? prevRow[x - channels]! : 0;

      let recon: number;
      switch (filterType) {
        case 0:
          recon = rawByte;
          break;
        case 1:
          recon = (rawByte + a) & 0xff;
          break;
        case 2:
          recon = (rawByte + b) & 0xff;
          break;
        case 3:
          recon = (rawByte + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          recon = (rawByte + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          throw new Error(`Invalid PNG scanline filter type: ${filterType}`);
      }
      currRow[x] = recon;
    }

    pixels.set(currRow, dstRowStart);
    const swap = prevRow;
    prevRow = currRow;
    currRow = swap;
  }

  return {
    width: header.width,
    height: header.height,
    channels,
    colorType: header.colorType as SupportedPngColorType,
    pixels,
  };
}

export function encodePng(
  width: number,
  height: number,
  colorType: SupportedPngColorType,
  pixels: Uint8Array,
): Buffer {
  const channels = getChannelCount(colorType);
  if (channels === null) {
    throw new Error(`Unsupported PNG colorType: ${colorType}`);
  }
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const rowBytes = width * channels;
  if (pixels.length !== height * rowBytes) {
    throw new Error(`Pixel buffer length mismatch: got ${pixels.length}, expected ${height * rowBytes}`);
  }

  // Re-filter using Sub (filter type 1) for lossless compression
  const filtered = Buffer.allocUnsafe(height * (1 + rowBytes));
  for (let y = 0; y < height; y += 1) {
    const srcOffset = y * rowBytes;
    const dstOffset = y * (1 + rowBytes);
    filtered[dstOffset] = 1;
    for (let x = 0; x < rowBytes; x += 1) {
      const curr = pixels[srcOffset + x]!;
      const left = x >= channels ? pixels[srcOffset + x - channels]! : 0;
      filtered[dstOffset + 1 + x] = (curr - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(filtered);
  const ihdrData = Buffer.allocUnsafe(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = colorType;
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdrData),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function cropPngBuffer(
  buf: Buffer,
  rect: RectPx,
): { buffer: Buffer; width: number; height: number } {
  const decoded = decodePngPixels(buf);
  const clamped = clampRect(rect, decoded.width, decoded.height, 1);

  const cropped = new Uint8Array(clamped.w * clamped.h * decoded.channels);
  const srcStride = decoded.width * decoded.channels;
  const dstStride = clamped.w * decoded.channels;
  const srcXOffset = clamped.x * decoded.channels;

  for (let row = 0; row < clamped.h; row += 1) {
    const srcStart = (clamped.y + row) * srcStride + srcXOffset;
    const srcEnd = srcStart + dstStride;
    cropped.set(decoded.pixels.subarray(srcStart, srcEnd), row * dstStride);
  }

  return {
    buffer: encodePng(clamped.w, clamped.h, decoded.colorType, cropped),
    width: clamped.w,
    height: clamped.h,
  };
}
