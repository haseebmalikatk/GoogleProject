import { Type, type Schema } from '@google/genai';
import {
  DOCUMENT_FACES,
  DOCUMENT_LAYOUTS,
  ExtractionModelOutputSchema,
  FIELD_GROUPS,
  type ApplyFieldInput,
  type BBox,
  type ExtractionModelOutput,
  type RenderMode,
} from '../../shared/contracts';
import { AppError } from './errors';

export const EXTRACTION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    layout: {
      type: Type.STRING,
      enum: [...DOCUMENT_LAYOUTS],
      description: 'Whether the photo shows a single surface or two sides of a document.',
    },
    face: {
      type: Type.STRING,
      enum: [...DOCUMENT_FACES],
      description: 'Which face of the document is visible: front, back, or single.',
    },
    fields: {
      type: Type.ARRAY,
      description: 'Every distinct readable text field found in the image.',
      items: {
        type: Type.OBJECT,
        properties: {
          key: {
            type: Type.STRING,
            description: 'Stable snake_case identifier for this text field.',
          },
          label: {
            type: Type.STRING,
            description: 'Short human-readable label describing the field.',
          },
          value: {
            type: Type.STRING,
            description: 'Exact verbatim text string currently printed in the image.',
          },
          group: {
            type: Type.STRING,
            enum: [...FIELD_GROUPS],
            description:
              'Visual block containing the field: header, portrait, data rows, dense monospace block, or footer.',
          },
          bbox: {
            type: Type.ARRAY,
            description:
              'Tight bounding box [x, y, w, h] around the field value text, normalized 0 to 1 relative to image width and height.',
            items: { type: Type.NUMBER },
            minItems: '4',
            maxItems: '4',
          },
        },
        required: ['key', 'label', 'value', 'group', 'bbox'],
      },
    },
  },
  required: ['layout', 'face', 'fields'],
};

export const EXTRACTION_PROMPT = [
  'Analyze this document image and extract every editable text value visible on it.',
  'Do not assume a fixed template; read whatever layout is actually in the photo.',
  'For each text field, output:',
  '- key: unique snake_case identifier',
  '- label: concise field label (for example: Title, Reference Number, Issued Date, Address, Code Line 1)',
  '- value: the exact verbatim text currently rendered in that region',
  '- group: classify by visual block into one of: "header", "portrait", "data rows", "dense monospace block", "footer"',
  '- bbox: [x, y, w, h] normalized between 0 and 1 against the full image width and height, where (x, y) is the top-left corner and (w, h) are width and height tightly enclosing the editable text value.',
  'Order fields top-to-bottom, left-to-right. If no readable text exists in the image, return an empty fields array.',
].join('\n');

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return Math.round(n * 10000) / 10000;
}

export function normalizeBBox(raw: readonly number[]): BBox {
  const x = clamp01(raw[0] ?? 0);
  const y = clamp01(raw[1] ?? 0);
  const maxW = Math.max(0.005, 1 - x);
  const maxH = Math.max(0.005, 1 - y);
  const w = Math.min(maxW, Math.max(0.005, clamp01(raw[2] ?? 0.05)));
  const h = Math.min(maxH, Math.max(0.005, clamp01(raw[3] ?? 0.02)));
  return [x, y, w, h];
}

export function parseAndNormalizeExtraction(rawJsonText: string): ExtractionModelOutput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new AppError(
      'UPSTREAM_ERROR',
      'Model returned malformed JSON during field extraction.',
      502,
      true,
    );
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new AppError(
      'UPSTREAM_ERROR',
      'Unexpected response format from field extraction model.',
      502,
      true,
    );
  }

  const candidate = parsed as Record<string, unknown>;
  const rawFields = Array.isArray(candidate['fields']) ? candidate['fields'] : [];

  const seenKeys = new Map<string, number>();
  const normalizedFields = rawFields
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .map((item, idx) => {
      const baseKey =
        typeof item['key'] === 'string' && item['key'].trim().length > 0
          ? item['key'].trim().slice(0, 100)
          : `field_${idx + 1}`;
      const count = seenKeys.get(baseKey) ?? 0;
      seenKeys.set(baseKey, count + 1);
      const uniqueKey = count === 0 ? baseKey : `${baseKey}_${count + 1}`;

      const label =
        typeof item['label'] === 'string' && item['label'].trim().length > 0
          ? item['label'].trim().slice(0, 160)
          : uniqueKey.replace(/_/g, ' ');

      const value = typeof item['value'] === 'string' ? item['value'].slice(0, 2000) : '';

      const rawGroup = typeof item['group'] === 'string' ? item['group'] : 'data rows';
      const group = (FIELD_GROUPS as readonly string[]).includes(rawGroup)
        ? rawGroup
        : 'data rows';

      const rawBbox = Array.isArray(item['bbox'])
        ? item['bbox'].map((v) => (typeof v === 'number' ? v : Number(v)))
        : [0, 0, 0.1, 0.04];

      return {
        key: uniqueKey,
        label,
        value,
        group,
        bbox: normalizeBBox(rawBbox),
      };
    });

  const normalized = {
    layout:
      typeof candidate['layout'] === 'string' &&
      (DOCUMENT_LAYOUTS as readonly string[]).includes(candidate['layout'])
        ? candidate['layout']
        : 'single',
    face:
      typeof candidate['face'] === 'string' &&
      (DOCUMENT_FACES as readonly string[]).includes(candidate['face'])
        ? candidate['face']
        : 'single',
    fields: normalizedFields,
  };

  const validated = ExtractionModelOutputSchema.safeParse(normalized);
  if (!validated.success) {
    throw new AppError(
      'UPSTREAM_ERROR',
      'Extracted field structure failed schema validation.',
      502,
      true,
    );
  }

  return validated.data;
}

function sanitizeFieldValueForPrompt(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/'/g, "\\'");
}

export function formatBBoxForPrompt(bbox: BBox): string {
  const [x, y, w, h] = bbox;
  return `[x=${x.toFixed(4)}, y=${y.toFixed(4)}, w=${w.toFixed(4)}, h=${h.toFixed(4)}]`;
}

export function buildApplyPrompt(
  fields: readonly ApplyFieldInput[],
  renderMode: RenderMode,
): string {
  const modePreamble =
    renderMode === 'full'
      ? 'Regenerate the full frame of this image with the exact text updates below, maintaining the original dimensions, lighting, paper grain, perspective, and layout.'
      : 'Edit this image in place, modifying only the specified text regions while leaving every unedited region pixel-identical.';

  const fieldInstructions = fields.map((field) => {
    const bboxDesc = formatBBoxForPrompt(field.bbox);
    const safeVal = sanitizeFieldValueForPrompt(field.value);
    return `- (${field.label}) replace the text at the region described by ${bboxDesc} with '${safeVal}'; preserve font, weight, colour, perspective, spacing and background texture; keep every unedited field pixel-identical.`;
  });

  return [
    modePreamble,
    'Normalized bounding boxes use [x, y, w, h] where (0, 0) is top-left and (1, 1) is bottom-right.',
    'Apply these edits:',
    ...fieldInstructions,
    'Return only the resulting edited image.',
  ].join('\n');
}

export function classifyGeminiError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown upstream model error';

  const normalized = message.toUpperCase();

  if (
    (err instanceof Error && err.name === 'AbortError') ||
    normalized.includes('TIMED OUT') ||
    normalized.includes('TIMEOUT') ||
    normalized.includes('DEADLINE_EXCEEDED')
  ) {
    return new AppError(
      'UPSTREAM_TIMEOUT',
      'The image processing model timed out after 30 seconds. Please retry.',
      504,
      true,
    );
  }

  if (
    normalized.includes('SAFETY') ||
    normalized.includes('PROHIBITED_CONTENT') ||
    normalized.includes('BLOCKED') ||
    normalized.includes('RECITATION') ||
    normalized.includes('IMAGE_OTHER')
  ) {
    return new AppError(
      'SAFETY_BLOCKED',
      'The model declined to process this image due to safety filters.',
      422,
      false,
    );
  }

  if (
    normalized.includes('RESOURCE_EXHAUSTED') ||
    normalized.includes('QUOTA') ||
    normalized.includes('429') ||
    normalized.includes('RATE LIMIT')
  ) {
    return new AppError(
      'QUOTA_EXCEEDED',
      'Gemini API quota exceeded. Wait a moment or check billing quota on your Gemini project.',
      429,
      true,
    );
  }

  if (
    normalized.includes('API_KEY_INVALID') ||
    normalized.includes('API KEY NOT VALID') ||
    normalized.includes('PERMISSION_DENIED')
  ) {
    return new AppError(
      'CONFIG_ERROR',
      'Server Gemini API key is invalid or lacks permission for this model.',
      500,
      false,
    );
  }

  return new AppError(
    'UPSTREAM_ERROR',
    `Upstream model request failed: ${message.slice(0, 180)}`,
    502,
    true,
  );
}
