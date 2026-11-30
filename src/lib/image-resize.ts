import {
  ACCEPTED_MIME_TYPES,
  MAX_BODY_BYTES,
  MAX_LONG_EDGE_PX,
  type AcceptedMimeType,
  type ApiErrorCode,
} from '../../shared/contracts';

export interface PreparedImage {
  base64: string;
  mimeType: AcceptedMimeType;
  previewDataUrl: string;
  width: number;
  height: number;
  originalName: string;
  wasResized: boolean;
}

export class ClientImageError extends Error {
  public readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ClientImageError';
    this.code = code;
  }
}

const EXTENSION_TO_MIME: Record<string, AcceptedMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};

export function resolveAcceptedMimeType(file: File): AcceptedMimeType | null {
  const normalizedType = file.type.toLowerCase().trim();
  if ((ACCEPTED_MIME_TYPES as readonly string[]).includes(normalizedType)) {
    return normalizedType as AcceptedMimeType;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TO_MIME[ext] ?? null;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new ClientImageError('CORRUPT_IMAGE', 'Could not read image file.'));
      }
    };
    reader.onerror = () => {
      reject(new ClientImageError('CORRUPT_IMAGE', 'Could not read image file.'));
    };
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new ClientImageError(
          'CORRUPT_IMAGE',
          'The selected image could not be decoded. It may be corrupted.',
        ),
      );
    img.src = src;
  });
}

export function stripDataUrlPrefix(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx === -1 ? dataUrl : dataUrl.slice(commaIdx + 1);
}

export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  const mimeType = resolveAcceptedMimeType(file);
  if (!mimeType) {
    throw new ClientImageError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Unsupported file format. Please choose a JPEG, PNG, WebP, or HEIC image.',
    );
  }

  if (file.size === 0) {
    throw new ClientImageError('CORRUPT_IMAGE', 'The selected file is empty.');
  }

  // Raw files dramatically above limit before resize (e.g. > 40 MB) should fail immediately
  if (file.size > 40 * 1024 * 1024) {
    throw new ClientImageError(
      'PAYLOAD_TOO_LARGE',
      'File exceeds the maximum supported size (10 MB upload limit).',
    );
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const isHeic = mimeType === 'image/heic' || mimeType === 'image/heif';

  let img: HTMLImageElement | null = null;
  try {
    img = await loadImageElement(rawDataUrl);
  } catch (err) {
    // Some desktop browsers cannot decode HEIC in <img>; pass raw HEIC to server if within 10 MB
    if (!isHeic) {
      throw err;
    }
  }

  if (!img) {
    const rawBase64 = stripDataUrlPrefix(rawDataUrl);
    if (rawBase64.length > MAX_BODY_BYTES) {
      throw new ClientImageError(
        'PAYLOAD_TOO_LARGE',
        'HEIC image exceeds the 10 MB upload limit.',
      );
    }
    return {
      base64: rawBase64,
      mimeType,
      previewDataUrl: rawDataUrl,
      width: 0,
      height: 0,
      originalName: file.name,
      wasResized: false,
    };
  }

  const naturalWidth = img.naturalWidth;
  const naturalHeight = img.naturalHeight;
  if (naturalWidth === 0 || naturalHeight === 0) {
    throw new ClientImageError('CORRUPT_IMAGE', 'Image has invalid dimensions.');
  }

  const longEdge = Math.max(naturalWidth, naturalHeight);
  const needsResize = longEdge > MAX_LONG_EDGE_PX;
  const scale = needsResize ? MAX_LONG_EDGE_PX / longEdge : 1;
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  let outputMime: AcceptedMimeType = mimeType;
  let outputDataUrl = rawDataUrl;

  if (needsResize || isHeic) {
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ClientImageError('INTERNAL_ERROR', 'Canvas context is unavailable.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    outputMime =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    outputDataUrl =
      outputMime === 'image/png'
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL(outputMime, 0.92);

    // If PNG is still over 9.2 MB encoded (accounting for JSON overhead), fall back to high-quality JPEG
    if (outputDataUrl.length > MAX_BODY_BYTES - 512 * 1024 && outputMime === 'image/png') {
      outputMime = 'image/jpeg';
      outputDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    }
  }

  const base64 = stripDataUrlPrefix(outputDataUrl);
  // Check JSON payload size budget (10 MB)
  if (base64.length + 256 > MAX_BODY_BYTES) {
    throw new ClientImageError(
      'PAYLOAD_TOO_LARGE',
      'Encoded image exceeds the 10 MB upload limit. Try a more compressed image.',
    );
  }

  return {
    base64,
    mimeType: outputMime,
    previewDataUrl: outputDataUrl,
    width: targetWidth,
    height: targetHeight,
    originalName: file.name,
    wasResized: needsResize,
  };
}

/**
 * Generates a realistic, high-contrast studio calibration slip PNG File on a canvas
 * so users can test the real /api/extract and /api/apply pipeline in one click.
 */
export async function createSampleDocumentFile(): Promise<File> {
  const width = 1280;
  const height = 820;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new ClientImageError('INTERNAL_ERROR', 'Unable to render sample image.');
  }

  // Subtle matte studio paper backdrop
  ctx.fillStyle = '#EAECEF';
  ctx.fillRect(0, 0, width, height);

  // Document card surface
  ctx.fillStyle = '#FAFBFD';
  ctx.fillRect(48, 42, width - 96, height - 84);
  ctx.strokeStyle = '#C9CFD8';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 42, width - 96, height - 84);

  // Top header band
  ctx.fillStyle = '#182232';
  ctx.fillRect(48, 42, width - 96, 118);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 34px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('NORTHSTAR METROLOGY LAB', 92, 98);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 18px "DM Sans", sans-serif';
  ctx.fillText('INSTRUMENT CALIBRATION CERTIFICATE', 92, 132);

  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText('CERT #NS-2026-8841', 900, 108);

  // Left equipment thumbnail frame ("portrait" block)
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(92, 200, 240, 290);
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(92, 200, 240, 290);

  // Clean technical dial illustration inside frame
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(212, 326, 68, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(212, 326);
  ctx.lineTo(256, 286);
  ctx.stroke();

  ctx.fillStyle = '#1E293B';
  ctx.font = '600 16px "JetBrains Mono", monospace';
  ctx.fillText('UNIT TAG: OS-402', 132, 464);

  // Structured data rows on right
  const rows: Array<[string, string, number, number]> = [
    ['ASSET NAME', 'OPTICAL SPECTROMETER MK-IV', 384, 224],
    ['CUSTODIAN', 'ELENA MARQUEZ', 384, 304],
    ['DEPARTMENT', 'PHOTONICS & SENSING', 804, 304],
    ['CALIBRATION DATE', '2026-09-14', 384, 384],
    ['NEXT DUE DATE', '2027-09-14', 804, 384],
    ['FACILITY', 'ZURICH BENCH B-12', 384, 464],
    ['TOLERANCE', '±0.002 NM', 804, 464],
  ];

  for (const [label, value, x, y] of rows) {
    ctx.fillStyle = '#64748B';
    ctx.font = '600 13px "DM Sans", sans-serif';
    ctx.fillText(label, x, y);

    ctx.fillStyle = '#0F172A';
    ctx.font = '600 24px "DM Sans", sans-serif';
    ctx.fillText(value, x, y + 32);
  }

  // Hairline divider
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, 540);
  ctx.lineTo(width - 92, 540);
  ctx.stroke();

  // Dense monospace block
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(92, 562, width - 184, 114);
  ctx.fillStyle = '#0F172A';
  ctx.font = '500 22px "JetBrains Mono", monospace';
  ctx.fillText('NSLAB<<OS402<MARQUEZ<<ELENA<<<<<<<<<<<<<20260914', 116, 610);
  ctx.fillText('884100294ZUR01<<002NM<<CALIBRATED<<<<<<<00918472', 116, 652);

  // Footer
  ctx.fillStyle = '#475569';
  ctx.font = '500 15px "DM Sans", sans-serif';
  ctx.fillText('LAB DIRECTOR: DR. HENRIK LINDHOLM', 92, 728);
  ctx.fillText('DOC REV 4.2 · ARCHIVE COPY', 960, 728);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new ClientImageError('INTERNAL_ERROR', 'Failed to encode sample PNG.'));
    }, 'image/png');
  });

  return new File([blob], 'calibration-certificate-sample.png', { type: 'image/png' });
}
