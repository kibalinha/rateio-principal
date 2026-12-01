import { z } from 'zod';

/**
 * Schemas Zod para validação de envelopes de resposta de IA (Groq/Gemini)
 * e payloads JSON estruturados retornados pelos modelos.
 */

export const GroqChatCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullable().optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

export type GroqChatCompletionResponse = z.infer<typeof GroqChatCompletionSchema>;

export const GeminiGenerateContentSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                })
              )
              .optional(),
          })
          .optional(),
      })
    )
    .optional(),
});

export type GeminiGenerateContentResponse = z.infer<typeof GeminiGenerateContentSchema>;

export const MeterTypeSchema = z.enum([
  'digital',
  'analogico_rolete',
  'analogico_ponteiro',
  'indeterminado',
]);

export const OcrConfidenceSchema = z.enum(['high', 'medium', 'low']);

export const OcrRawResponseSchema = z.object({
  blackDigits: z.union([z.string(), z.number()]).nullable().optional(),
  redDigits: z.union([z.string(), z.number()]).nullable().optional(),
  reading: z.union([z.number(), z.string()]).nullable().optional(),
  detectedDigits: z.union([z.string(), z.number()]).nullable().optional(),
  meterType: MeterTypeSchema.catch('indeterminado').optional(),
  confidence: OcrConfidenceSchema.catch('low').optional(),
  explanation: z.string().nullable().optional(),
});

export type OcrRawResponse = z.infer<typeof OcrRawResponseSchema>;

export const SPREADSHEET_MAPPING_KEYS = [
  'luc',
  'contrato',
  'storeName',
  'meterNumber',
  'prevReading',
  'reading',
  'constant',
  'virtual',
  'adjustment',
  'fluxoCost',
  'note',
] as const;

export type SpreadsheetMappingKey = (typeof SPREADSHEET_MAPPING_KEYS)[number];

export const SpreadsheetMappingSchema = z.object({
  luc: z.string().catch('').default(''),
  contrato: z.string().catch('').default(''),
  storeName: z.string().catch('').default(''),
  meterNumber: z.string().catch('').default(''),
  prevReading: z.string().catch('').default(''),
  reading: z.string().catch('').default(''),
  constant: z.string().catch('').default(''),
  virtual: z.string().catch('').default(''),
  adjustment: z.string().catch('').default(''),
  fluxoCost: z.string().catch('').default(''),
  note: z.string().catch('').default(''),
});

export type SpreadsheetMappingResponse = z.infer<typeof SpreadsheetMappingSchema>;
