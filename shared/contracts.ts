import { z } from 'zod';

export const ACCEPTED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const;

export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

export const FIELD_GROUPS = [
  'header',
  'portrait',
  'data rows',
  'dense monospace block',
  'footer',
] as const;

export type FieldGroup = (typeof FIELD_GROUPS)[number];

export const DOCUMENT_LAYOUTS = ['single', 'two-sided'] as const;
export type DocumentLayout = (typeof DOCUMENT_LAYOUTS)[number];

export const DOCUMENT_FACES = ['front', 'back', 'single'] as const;
export type DocumentFace = (typeof DOCUMENT_FACES)[number];

export const RENDER_MODES = ['inpaint', 'full'] as const;
export type RenderMode = (typeof RENDER_MODES)[number];

export const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_LONG_EDGE_PX = 2048;

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const BBoxSchema = z.tuple([
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
]);

export type BBox = z.infer<typeof BBoxSchema>;

export const ExtractedFieldSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(160),
  value: z.string().max(2000),
  group: z.enum(FIELD_GROUPS),
  bbox: BBoxSchema,
});

export type ExtractedField = z.infer<typeof ExtractedFieldSchema>;

export const ExtractionModelOutputSchema = z.object({
  layout: z.enum(DOCUMENT_LAYOUTS),
  face: z.enum(DOCUMENT_FACES),
  fields: z.array(ExtractedFieldSchema),
});

export type ExtractionModelOutput = z.infer<typeof ExtractionModelOutputSchema>;

export const ExtractRequestSchema = z.object({
  image: z
    .string()
    .min(16, 'Image payload is empty')
    .refine(
      (val) => !val.startsWith('data:'),
      'Image must be raw base64 without a data-URL prefix',
    ),
  mimeType: z.enum(ACCEPTED_MIME_TYPES),
});

export type ExtractRequest = z.infer<typeof ExtractRequestSchema>;

export const ApplyFieldInputSchema = z.object({
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(160),
  value: z.string().max(2000),
  bbox: BBoxSchema,
});

export type ApplyFieldInput = z.infer<typeof ApplyFieldInputSchema>;

export const ApplyRequestSchema = z.object({
  docId: z.string().regex(UUID_REGEX, 'docId must be a valid UUID'),
  fields: z.array(ApplyFieldInputSchema).min(1, 'At least one field is required'),
  renderMode: z.enum(RENDER_MODES),
});

export type ApplyRequest = z.infer<typeof ApplyRequestSchema>;

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'CORRUPT_IMAGE',
  'ZERO_FIELDS_FOUND',
  'SAFETY_BLOCKED',
  'QUOTA_EXCEEDED',
  'RATE_LIMITED',
  'UPSTREAM_TIMEOUT',
  'DOCUMENT_NOT_FOUND',
  'RESULT_NOT_FOUND',
  'NOT_FOUND',
  'UPSTREAM_ERROR',
  'CONFIG_ERROR',
  'INTERNAL_ERROR',
]);

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export interface ApiErrorPayload {
  ok: false;
  error: {
    code: ApiErrorCode;
    message: string;
    retryable?: boolean;
  };
}

export interface ExtractResponse {
  ok: true;
  docId: string;
  width: number;
  height: number;
  layout: DocumentLayout;
  face: DocumentFace;
  fields: ExtractedField[];
}

export interface ApplyResponse {
  ok: true;
  image: string;
  resultId: string;
}

export type ApiResponse<T> = T | ApiErrorPayload;
