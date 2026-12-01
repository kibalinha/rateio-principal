import { describe, it, expect, afterEach, vi } from 'vitest';
import { GeminiService, parseOcrReadingNumber } from './gemini.service';

describe('OCR - parseOcrReadingNumber', () => {
  it('deve converter número com ponto em inteiro unificado (ex: 456.567 -> 456567)', () => {
    expect(parseOcrReadingNumber(456.567)).toBe(456567);
    expect(parseOcrReadingNumber('456.567')).toBe(456567);
  });

  it('deve converter número com vírgula em inteiro unificado (ex: "456,567" -> 456567)', () => {
    expect(parseOcrReadingNumber('456,567')).toBe(456567);
  });

  it('deve recuperar o número completo quando reading vier truncado mas detectedDigits tiver o ponto/vírgula', () => {
    expect(parseOcrReadingNumber(456, '456.567')).toBe(456567);
    expect(parseOcrReadingNumber(456, '456,567')).toBe(456567);
  });

  it('deve tratar medidores com zeros à esquerda e ponto (ex: "000456.567" -> 456567)', () => {
    expect(parseOcrReadingNumber('000456.567')).toBe(456567);
    expect(parseOcrReadingNumber(null, '000456.567')).toBe(456567);
  });

  it('deve tratar separadores de milhar como "1.510" ou "12.345"', () => {
    expect(parseOcrReadingNumber('1.510')).toBe(1510);
    expect(parseOcrReadingNumber('1,510')).toBe(1510);
    expect(parseOcrReadingNumber('12.345')).toBe(12345);
  });

  it('deve manter inteiros puros sem alteração (ex: 142 -> 142)', () => {
    expect(parseOcrReadingNumber(142)).toBe(142);
    expect(parseOcrReadingNumber('0142')).toBe(142);
    expect(parseOcrReadingNumber(1510)).toBe(1510);
  });

  it('deve ignorar unidades de texto anexadas ao número (ex: "456.567 kWh")', () => {
    expect(parseOcrReadingNumber('456.567 kWh')).toBe(456567);
  });

  it('deve retornar null para valores nulos, vazios, negativos ou não finitos', () => {
    expect(parseOcrReadingNumber(null)).toBeNull();
    expect(parseOcrReadingNumber('')).toBeNull();
    expect(parseOcrReadingNumber(undefined)).toBeNull();
    expect(parseOcrReadingNumber('abc')).toBeNull();
    expect(parseOcrReadingNumber(Infinity)).toBeNull();
    expect(parseOcrReadingNumber(-Infinity)).toBeNull();
    expect(parseOcrReadingNumber(NaN)).toBeNull();
    expect(parseOcrReadingNumber(-150)).toBeNull();
  });
});

describe('GeminiService - Pipeline OCR e Tratamento de Erros', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('extractWithQwen aceita JSON envolto em markdown fences e passa signal ao fetch', async () => {
    let seenSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
      seenSignal = init?.signal as AbortSignal | undefined;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: '```json\n{"reading": 1234, "detectedDigits": "1234", "meterType": "digital", "confidence": "high"}\n```'
              }
            }
          ]
        })
      };
    }) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithQwen('AAAA', 'image/jpeg', 'luz');

    expect(seenSignal).toBeDefined();
    expect(res.success).toBe(true);
    expect(res.reading).toBe(1234);
  });

  it('extractWithGemini passa AbortSignal ao fetch e retorna erro seguro em falha de rede', async () => {
    let seenSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
      seenSignal = init?.signal as AbortSignal | undefined;
      throw new Error('Failed with AIzaSyA1234567890abcdef1234567890abcdef99');
    }) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithGemini('AAAA', 'image/jpeg', 'agua', true);

    expect(seenSignal).toBeDefined();
    expect(res.success).toBe(false);
    expect(res.error).not.toContain('AIzaSyA1234567890');
    expect(res.fallbackUsed).toBe(true);
  });
});
