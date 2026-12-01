import { describe, it, expect } from 'vitest';
import {
  GeminiGenerateContentSchema,
  GroqChatCompletionSchema,
  OcrRawResponseSchema,
  SpreadsheetMappingSchema,
  SupabaseBillRowSchema,
  SupabaseHiddenFromTechUtilitySchema,
  SupabaseMeterPhotoRowSchema,
  SupabaseRealtimeRecordSchema,
  SupabaseStoreRowSchema,
} from './index';

describe('Zod Schemas - AI Responses', () => {
  describe('GroqChatCompletionSchema', () => {
    it('aceita envelope Groq válido com choices[0].message.content', () => {
      const result = GroqChatCompletionSchema.safeParse({
        choices: [{ message: { content: '{"reading": 1234}' } }],
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.choices?.[0]?.message?.content).toBe('{"reading": 1234}');
      }
    });

    it('rejeita quando choices não é array', () => {
      const result = GroqChatCompletionSchema.safeParse({ choices: 'invalid' });
      expect(result.success).toBe(false);
    });
  });

  describe('GeminiGenerateContentSchema', () => {
    it('aceita envelope Gemini válido com candidates[0].content.parts', () => {
      const result = GeminiGenerateContentSchema.safeParse({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.candidates?.[0]?.content?.parts?.[0]?.text).toBe('ok');
      }
    });

    it('rejeita quando candidates não é array', () => {
      const result = GeminiGenerateContentSchema.safeParse({ candidates: 42 });
      expect(result.success).toBe(false);
    });
  });

  describe('OcrRawResponseSchema', () => {
    it('aceita payload OCR completo válido', () => {
      const result = OcrRawResponseSchema.safeParse({
        reading: 12345,
        detectedDigits: '12345',
        meterType: 'digital',
        confidence: 'high',
        explanation: 'Leitura clara',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.reading).toBe(12345);
        expect(result.data.meterType).toBe('digital');
        expect(result.data.confidence).toBe('high');
      }
    });

    it('aceita leitura nula e aplica fallback em meterType/confidence desconhecidos', () => {
      const result = OcrRawResponseSchema.safeParse({
        reading: null,
        detectedDigits: null,
        meterType: 'desconhecido_x',
        confidence: 'ultra',
        explanation: null,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.meterType).toBe('indeterminado');
        expect(result.data.confidence).toBe('low');
      }
    });

    it('rejeita entrada não-objeto (ex: array ou primitivo)', () => {
      expect(OcrRawResponseSchema.safeParse(['123']).success).toBe(false);
      expect(OcrRawResponseSchema.safeParse('123').success).toBe(false);
    });
  });

  describe('SpreadsheetMappingSchema', () => {
    it('preenche campos ausentes com string vazia e sanitiza não-strings', () => {
      const result = SpreadsheetMappingSchema.safeParse({
        luc: 'LUC',
        reading: 'Leitura Atual',
        constant: 123,
        note: null,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.luc).toBe('LUC');
        expect(result.data.reading).toBe('Leitura Atual');
        expect(result.data.constant).toBe('');
        expect(result.data.note).toBe('');
        expect(result.data.contrato).toBe('');
      }
    });

    it('rejeita quando payload não é objeto', () => {
      expect(SpreadsheetMappingSchema.safeParse(null).success).toBe(false);
      expect(SpreadsheetMappingSchema.safeParse('invalid').success).toBe(false);
    });
  });
});

describe('Zod Schemas - Supabase Rows', () => {
  describe('SupabaseStoreRowSchema', () => {
    it('aceita linha de loja válida e normaliza ids numéricos para string', () => {
      const result = SupabaseStoreRowSchema.safeParse({
        id: 101,
        luc: 101,
        contrato: 'C-200',
        name: 'Loja Teste',
        route_order: 5,
        meter_number: 'REL-101',
        active: true,
        uses_luz: true,
        uses_agua: false,
        uses_gas: false,
        updated_at: '2026-11-30T12:00:00.000Z',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.id).toBe('101');
        expect(result.data.luc).toBe('101');
        expect(result.data.name).toBe('Loja Teste');
        expect(result.data.meter_number).toBe('REL-101');
        expect(result.data.updated_at).toBe('2026-11-30T12:00:00.000Z');
      }
    });

    it('rejeita linha sem campos obrigatórios (id, luc, name)', () => {
      expect(SupabaseStoreRowSchema.safeParse({ id: '1' }).success).toBe(false);
    });
  });

  describe('SupabaseMeterPhotoRowSchema', () => {
    it('aceita registro de foto válido', () => {
      const result = SupabaseMeterPhotoRowSchema.safeParse({
        id: 'luz_2026-11_s1',
        type: 'luz',
        month: '2026-11',
        store_id: 's1',
        store_name: 'Loja 1',
        luc: '101',
        reading_value: 500,
        photo_data_url: 'https://example.com/photo.jpg',
        captured_at: '2026-11-01T10:00:00Z',
        note: null,
      });
      expect(result.success).toBe(true);
    });

    it('rejeita utilidade inválida', () => {
      const result = SupabaseMeterPhotoRowSchema.safeParse({
        id: 'x',
        type: 'internet',
        month: '2026-11',
        store_id: 's1',
        store_name: 'Loja 1',
        luc: '101',
        photo_data_url: 'https://example.com/photo.jpg',
        captured_at: '2026-11-01T10:00:00Z',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('SupabaseBillRowSchema & SupabaseRealtimeRecordSchema', () => {
    it('aceita linha de fatura válida e rejeita sem id', () => {
      expect(
        SupabaseBillRowSchema.safeParse({
          id: 'luz_2026-11',
          type: 'luz',
          month: '2026-11',
          data: { acInput: 10 },
        }).success
      ).toBe(true);
      expect(SupabaseBillRowSchema.safeParse({ type: 'luz' }).success).toBe(false);
    });

    it('aceita registro realtime com id numérico ou string', () => {
      const res = SupabaseRealtimeRecordSchema.safeParse({ id: 99, type: 'config' });
      expect(res.success).toBe(true);
    });
  });

  describe('SupabaseHiddenFromTechUtilitySchema', () => {
    it('normaliza arrays válidos e aplica fallback [] em campos inválidos', () => {
      const res = SupabaseHiddenFromTechUtilitySchema.safeParse({
        hiddenIds: [1, '2'],
        hiddenLucs: 'not-an-array',
        hiddenContratos: ['C1'],
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.hiddenIds).toEqual(['1', '2']);
        expect(res.data.hiddenLucs).toEqual([]);
        expect(res.data.hiddenContratos).toEqual(['C1']);
      }
    });
  });
});
