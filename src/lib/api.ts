import type {
  AcceptedMimeType,
  ApiErrorCode,
  ApiErrorPayload,
  ApplyFieldInput,
  ApplyResponse,
  ExtractResponse,
  RenderMode,
} from '../../shared/contracts';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export class ApiClientError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly retryable: boolean;

  constructor(code: ApiErrorCode, message: string, status: number, retryable = false) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiClientError(
      'INTERNAL_ERROR',
      `Server returned a non-JSON response (HTTP ${res.status}).`,
      res.status,
      res.status >= 500,
    );
  }

  if (
    typeof body === 'object' &&
    body !== null &&
    'ok' in body &&
    (body as { ok: boolean }).ok === true
  ) {
    return body as T;
  }

  const errPayload = body as Partial<ApiErrorPayload>;
  const code = errPayload.error?.code ?? 'INTERNAL_ERROR';
  const message =
    errPayload.error?.message ?? `Request failed with status ${res.status}.`;
  const retryable = Boolean(errPayload.error?.retryable) || res.status === 504 || res.status === 429;

  throw new ApiClientError(code, message, res.status, retryable);
}

export async function extractDocumentFields(
  imageBase64: string,
  mimeType: AcceptedMimeType,
): Promise<ExtractResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageBase64, mimeType }),
    });
  } catch {
    throw new ApiClientError(
      'UPSTREAM_ERROR',
      'Unable to reach the FieldEdit API server. Check your connection and retry.',
      0,
      true,
    );
  }

  return parseJsonResponse<ExtractResponse>(response);
}

export async function applyDocumentEdits(params: {
  docId: string;
  fields: ApplyFieldInput[];
  renderMode: RenderMode;
}): Promise<ApplyResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/api/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  } catch {
    throw new ApiClientError(
      'UPSTREAM_ERROR',
      'Unable to reach the FieldEdit API server. Check your connection and retry.',
      0,
      true,
    );
  }

  return parseJsonResponse<ApplyResponse>(response);
}

export function getResultDownloadUrl(resultId: string): string {
  return `${API_BASE}/api/result/${encodeURIComponent(resultId)}`;
}
