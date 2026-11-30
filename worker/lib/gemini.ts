import { GoogleGenAI, type GenerateContentResponse } from '@google/genai';
import type {
  AcceptedMimeType,
  ApplyFieldInput,
  ExtractionModelOutput,
  RenderMode,
} from '../../shared/contracts';
import { AppError } from './errors';
import {
  buildApplyPrompt,
  classifyGeminiError,
  EXTRACTION_PROMPT,
  EXTRACTION_RESPONSE_SCHEMA,
  parseAndNormalizeExtraction,
} from './prompt';

export const GEMINI_TIMEOUT_MS = 30_000;
export const EXTRACT_MODEL = 'gemini-2.5-flash';
export const APPLY_MODEL = 'gemini-2.5-flash-image';

export interface GeminiApplyOutput {
  base64: string;
  mimeType: string;
}

export interface GeminiService {
  extractFields(
    base64Image: string,
    mimeType: AcceptedMimeType,
  ): Promise<ExtractionModelOutput>;
  applyFieldEdits(
    base64Image: string,
    mimeType: string,
    fields: readonly ApplyFieldInput[],
    renderMode: RenderMode,
  ): Promise<GeminiApplyOutput>;
}

async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new AppError(
          'UPSTREAM_TIMEOUT',
          'Gemini request timed out after 30 seconds. Please try again.',
          504,
          true,
        ),
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function assertNotBlocked(response: GenerateContentResponse): void {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason && String(blockReason) !== 'BLOCKED_REASON_UNSPECIFIED') {
    throw new AppError(
      'SAFETY_BLOCKED',
      `The model declined to process this image (${blockReason}).`,
      422,
      false,
    );
  }

  const finishReason = response.candidates?.[0]?.finishReason;
  if (
    finishReason === 'SAFETY' ||
    finishReason === 'PROHIBITED_CONTENT' ||
    finishReason === 'BLOCKLIST' ||
    finishReason === 'SPII' ||
    finishReason === 'IMAGE_SAFETY' ||
    finishReason === 'IMAGE_PROHIBITED_CONTENT'
  ) {
    throw new AppError(
      'SAFETY_BLOCKED',
      `The model declined to render this edit (${finishReason}).`,
      422,
      false,
    );
  }
}

export function createGeminiService(apiKey: string): GeminiService {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new AppError(
      'CONFIG_ERROR',
      'GEMINI_API_KEY is not configured on the server.',
      500,
      false,
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  return {
    async extractFields(
      base64Image: string,
      mimeType: AcceptedMimeType,
    ): Promise<ExtractionModelOutput> {
      try {
        const response = await withTimeout(
          (signal) =>
            ai.models.generateContent({
              model: EXTRACT_MODEL,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: base64Image,
                    },
                  },
                  {
                    text: EXTRACTION_PROMPT,
                  },
                ],
              },
              config: {
                responseMimeType: 'application/json',
                responseSchema: EXTRACTION_RESPONSE_SCHEMA,
                abortSignal: signal,
              },
            }),
          GEMINI_TIMEOUT_MS,
        );

        assertNotBlocked(response);

        const text = response.text;
        if (!text || text.trim().length === 0) {
          throw new AppError(
            'ZERO_FIELDS_FOUND',
            'No readable text fields were detected in this image.',
            422,
            false,
          );
        }

        const extracted = parseAndNormalizeExtraction(text.trim());
        if (extracted.fields.length === 0) {
          throw new AppError(
            'ZERO_FIELDS_FOUND',
            'No readable text fields were found in this image.',
            422,
            false,
          );
        }

        return extracted;
      } catch (err) {
        throw classifyGeminiError(err);
      }
    },

    async applyFieldEdits(
      base64Image: string,
      mimeType: string,
      fields: readonly ApplyFieldInput[],
      renderMode: RenderMode,
    ): Promise<GeminiApplyOutput> {
      const prompt = buildApplyPrompt(fields, renderMode);

      try {
        const response = await withTimeout(
          (signal) =>
            ai.models.generateContent({
              model: APPLY_MODEL,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: base64Image,
                    },
                  },
                  {
                    text: prompt,
                  },
                ],
              },
              config: {
                abortSignal: signal,
              },
            }),
          GEMINI_TIMEOUT_MS,
        );

        assertNotBlocked(response);

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            return {
              base64: part.inlineData.data,
              mimeType: part.inlineData.mimeType ?? 'image/png',
            };
          }
        }

        throw new AppError(
          'UPSTREAM_ERROR',
          'Image model completed without returning an edited image. Ensure image generation is enabled on your Gemini project.',
          502,
          true,
        );
      } catch (err) {
        throw classifyGeminiError(err);
      }
    },
  };
}
