import {
  ACCEPTED_MIME_TYPES,
  MAX_BODY_BYTES,
  type AcceptedMimeType,
} from '../../shared/contracts';
import { AppError } from './errors';

export interface DecodedImage {
  bytes: Uint8Array;
  detectedMimeType: AcceptedMimeType;
  width: number;
  height: number;
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export function decodeBase64ToBytes(rawBase64: string): Uint8Array {
  const cleaned = rawBase64.replace(/\s+/g, '');
  if (cleaned.length < 16 || cleaned.length % 4 !== 0 || !BASE64_PATTERN.test(cleaned)) {
    throw new AppError(
      'CORRUPT_IMAGE',
      'Image payload is not valid base64 data.',
      400,
    );
  }

  // Approximate decoded byte length before allocating
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes > MAX_BODY_BYTES) {
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      'Image exceeds the 10 MB maximum upload size.',
      413,
    );
  }

  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new AppError(
      'CORRUPT_IMAGE',
      'Image payload could not be decoded from base64.',
      400,
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    let str = '';
    for (let j = 0; j < sub.length; j += 1) {
      str += String.fromCharCode(sub[j] ?? 0);
    }
    chunks.push(str);
  }
  return btoa(chunks.join(''));
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

export function detectImageMimeType(bytes: Uint8Array): AcceptedMimeType | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF....WEBP
  if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }

  // HEIC / HEIF: ISO BMFF 'ftyp' box at byte 4
  if (readAscii(bytes, 4, 4) === 'ftyp') {
    const brand = readAscii(bytes, 8, 4);
    const heicBrands = new Set([
      'heic',
      'heix',
      'hevc',
      'hevx',
      'mif1',
      'msf1',
      'heif',
      'heim',
      'heis',
    ]);
    if (heicBrands.has(brand)) {
      return brand === 'heif' || brand === 'mif1' || brand === 'msf1'
        ? 'image/heif'
        : 'image/heic';
    }
  }

  return null;
}

function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  if (readAscii(bytes, 12, 4) !== 'IHDR') return null;
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width === 0 || height === 0 || width > 32768 || height > 32768) return null;
  return { width, height };
}

function parseJpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;
    const marker = bytes[offset] ?? 0;
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;
    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && segmentLength >= 7) {
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      if (width > 0 && height > 0 && width <= 32768 && height <= 32768) {
        return { width, height };
      }
      return null;
    }

    offset += segmentLength;
  }
  return null;
}

function parseWebpDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const chunkHeader = readAscii(bytes, 12, 4);
  if (chunkHeader === 'VP8X') {
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    if (width > 0 && height > 0) return { width, height };
  } else if (chunkHeader === 'VP8 ') {
    if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = readUint16LE(bytes, 26) & 0x3fff;
      const height = readUint16LE(bytes, 28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
  } else if (chunkHeader === 'VP8L') {
    if (bytes[20] === 0x2f) {
      const bits =
        (bytes[21] ?? 0) |
        ((bytes[22] ?? 0) << 8) |
        ((bytes[23] ?? 0) << 16) |
        ((bytes[24] ?? 0) << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height };
    }
  }
  return null;
}

function parseHeicDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // Scan ISO BMFF boxes for 'ispe' (image spatial extents) fullbox
  const limit = Math.min(bytes.length - 16, 262144);
  for (let i = 0; i < limit; i += 1) {
    if (
      bytes[i] === 0x69 && // i
      bytes[i + 1] === 0x73 && // s
      bytes[i + 2] === 0x70 && // p
      bytes[i + 3] === 0x65 // e
    ) {
      // FullBox: 4 bytes version/flags, then 4 bytes width, 4 bytes height
      const width = readUint32BE(bytes, i + 8);
      const height = readUint32BE(bytes, i + 12);
      if (width > 0 && height > 0 && width <= 32768 && height <= 32768) {
        return { width, height };
      }
    }
  }
  return null;
}

export function decodeAndInspectImage(
  rawBase64: string,
  claimedMimeType: AcceptedMimeType,
): DecodedImage {
  if (!ACCEPTED_MIME_TYPES.includes(claimedMimeType)) {
    throw new AppError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Accepted image formats are JPEG, PNG, WebP, and HEIC.',
      415,
    );
  }

  const bytes = decodeBase64ToBytes(rawBase64);
  const detectedMimeType = detectImageMimeType(bytes);
  if (!detectedMimeType) {
    throw new AppError(
      'CORRUPT_IMAGE',
      'The uploaded file is corrupted or not a valid JPEG, PNG, WebP, or HEIC image.',
      400,
    );
  }

  let dims: { width: number; height: number } | null = null;
  if (detectedMimeType === 'image/png') {
    dims = parsePngDimensions(bytes);
  } else if (detectedMimeType === 'image/jpeg') {
    dims = parseJpegDimensions(bytes);
  } else if (detectedMimeType === 'image/webp') {
    dims = parseWebpDimensions(bytes);
  } else {
    dims = parseHeicDimensions(bytes) ?? { width: 1024, height: 1024 };
  }

  if (!dims) {
    throw new AppError(
      'CORRUPT_IMAGE',
      'Image header is truncated or unreadable. Try exporting the image again.',
      400,
    );
  }

  return {
    bytes,
    detectedMimeType,
    width: dims.width,
    height: dims.height,
  };
}
