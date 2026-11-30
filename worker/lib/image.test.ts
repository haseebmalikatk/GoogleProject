import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeAndInspectImage,
  detectImageMimeType,
  encodeBytesToBase64,
} from './image';
import { AppError } from './errors';

function makeMinimalPng(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  // PNG signature
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  // IHDR length = 13
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  // "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  // width BE
  bytes[16] = (width >>> 24) & 0xff;
  bytes[17] = (width >>> 16) & 0xff;
  bytes[18] = (width >>> 8) & 0xff;
  bytes[19] = width & 0xff;
  // height BE
  bytes[20] = (height >>> 24) & 0xff;
  bytes[21] = (height >>> 16) & 0xff;
  bytes[22] = (height >>> 8) & 0xff;
  bytes[23] = height & 0xff;
  return bytes;
}

function makeMinimalJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 length 16
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, // SOF0 length 11
    0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x22, 0x00,
    0xff, 0xd9, // EOI
  ]);
}

function makeMinimalWebpVp8x(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  // "RIFF"
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  // "WEBP"
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  // "VP8X"
  bytes.set([0x56, 0x50, 0x38, 0x58], 12);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  bytes[24] = wMinus1 & 0xff;
  bytes[25] = (wMinus1 >>> 8) & 0xff;
  bytes[26] = (wMinus1 >>> 16) & 0xff;
  bytes[27] = hMinus1 & 0xff;
  bytes[28] = (hMinus1 >>> 8) & 0xff;
  bytes[29] = (hMinus1 >>> 16) & 0xff;
  return bytes;
}

test('parses valid PNG dimensions and mime type', () => {
  const png = makeMinimalPng(1280, 720);
  const b64 = encodeBytesToBase64(png);
  const res = decodeAndInspectImage(b64, 'image/png');
  assert.equal(res.detectedMimeType, 'image/png');
  assert.equal(res.width, 1280);
  assert.equal(res.height, 720);
});

test('parses valid JPEG SOF0 dimensions', () => {
  const jpg = makeMinimalJpeg(1600, 1024);
  const b64 = encodeBytesToBase64(jpg);
  const res = decodeAndInspectImage(b64, 'image/jpeg');
  assert.equal(res.detectedMimeType, 'image/jpeg');
  assert.equal(res.width, 1600);
  assert.equal(res.height, 1024);
});

test('parses valid WebP VP8X dimensions', () => {
  const webp = makeMinimalWebpVp8x(800, 600);
  const b64 = encodeBytesToBase64(webp);
  const res = decodeAndInspectImage(b64, 'image/webp');
  assert.equal(res.detectedMimeType, 'image/webp');
  assert.equal(res.width, 800);
  assert.equal(res.height, 600);
});

test('detects HEIC ftyp magic bytes', () => {
  const heic = new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70, // ftyp
    0x68, 0x65, 0x69, 0x63, // heic
    0x00, 0x00, 0x00, 0x00,
  ]);
  assert.equal(detectImageMimeType(heic), 'image/heic');
});

test('rejects corrupt non-image bytes with CORRUPT_IMAGE', () => {
  const garbage = encodeBytesToBase64(new Uint8Array(64).fill(0x41));
  assert.throws(
    () => decodeAndInspectImage(garbage, 'image/png'),
    (err: unknown) => err instanceof AppError && err.code === 'CORRUPT_IMAGE' && err.status === 400,
  );
});

test('rejects malformed base64 with CORRUPT_IMAGE', () => {
  assert.throws(
    () => decodeAndInspectImage('not-valid-base64!!!', 'image/jpeg'),
    (err: unknown) => err instanceof AppError && err.code === 'CORRUPT_IMAGE',
  );
});
