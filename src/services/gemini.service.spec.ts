import { describe, it, expect, afterEach, vi } from 'vitest';
import { GeminiService, parseOcrReadingNumber, reconcileExtraRedDigits } from './gemini.service';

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

  it('extractWithOpenRouter extrai leitura JSON com openrouter/free e passa signal ao fetch', async () => {
    let seenSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
      seenSignal = init?.signal as AbortSignal | undefined;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"reading": 456567, "detectedDigits": "456.567", "meterType": "digital", "confidence": "high"}' } }]
        })
      };
    }) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithOpenRouter('AAAA', 'image/jpeg', 'luz', true);

    expect(seenSignal).toBeDefined();
    expect(res.success).toBe(true);
    expect(res.reading).toBe(456567);
    expect(res.provider).toBe('openrouter');
    expect(res.fallbackUsed).toBe(true);
  });

  it('ativa cooldown em 403/429 e pula o provedor em chamadas seguintes (economizando tokens/requisições)', async () => {
    const calledProviders: string[] = [];
    globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      calledProviders.push(body.provider);
      if (body.provider === 'gemini') {
        return { ok: false, status: 403, text: async () => 'PERMISSION_DENIED' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"reading": 890, "detectedDigits": "890", "meterType": "digital", "confidence": "high"}' } }]
        })
      };
    }) as any;

    const svc = new GeminiService();
    const res1 = await svc.extractMeterReading('data:image/jpeg;base64,AAAA', 'luz');
    expect(res1.success).toBe(true);
    expect(res1.provider).toBe('openrouter');
    expect(svc.isProviderInCooldown('gemini')).toBe(true);

    // 2ª chamada deve ir direto para openrouter sem tentar gemini novamente
    const beforeLen = calledProviders.length;
    const res2 = await svc.extractMeterReading('data:image/jpeg;base64,AAAA', 'luz');
    expect(res2.success).toBe(true);
    expect(calledProviders.slice(beforeLen)).toEqual(['openrouter']);
  });

  it('extractWithDualCheck pula 2ª chamada quando confidence=medium e leitura passa na sanidade', async () => {
    let fetchCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      fetchCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"reading": 1520, "detectedDigits": "1520", "meterType": "digital", "confidence": "medium"}' }] } }]
        })
      };
    }) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithDualCheck('data:image/jpeg;base64,AAAA', 'luz', {
      previousReading: 1480,
      expectedIntDigits: 4
    });

    expect(res.success).toBe(true);
    expect(res.reading).toBe(1520);
    expect(fetchCalls).toBe(1);
  });

  it('usa blackDigits e descarta redDigits mesmo se reading vier concatenado (ex: 1858 preto + 22 vermelho => 1858)', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: '{"blackDigits":"1858","redDigits":"22","reading":185822,"detectedDigits":"185822","meterType":"analogico_rolete","confidence":"high"}'
            }]
          }
        }]
      })
    })) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithGemini('AAAA', 'image/jpeg', 'agua', false);

    expect(res.success).toBe(true);
    expect(res.reading).toBe(1858);
    expect(res.detectedDigits).toBe('1858');
  });

  it('reconcileExtraRedDigits corrige automaticamente dígitos vermelhos extras em gás e água com base na leitura anterior', () => {
    // Gás BK-G10: leu 1354644 (1 dígito vermelho extra) quando anterior era 135400
    const gasFix = reconcileExtraRedDigits(1354644, 'gas', { previousReading: 135400, expectedIntDigits: 6 });
    expect(gasFix.adjusted).toBe(true);
    expect(gasFix.reading).toBe(135464);

    // Água Actaris: leu 185822 (2 dígitos vermelhos extras) quando anterior era 1850
    const waterFix = reconcileExtraRedDigits(185822, 'agua', { previousReading: 1850, expectedIntDigits: 4 });
    expect(waterFix.adjusted).toBe(true);
    expect(waterFix.reading).toBe(1858);

    // Leitura normal não sofre alteração
    const normal = reconcileExtraRedDigits(1858, 'agua', { previousReading: 1850, expectedIntDigits: 4 });
    expect(normal.adjusted).toBe(false);
    expect(normal.reading).toBe(1858);

    // Energia elétrica (luz) nunca é truncada
    const electric = reconcileExtraRedDigits(456567, 'luz', { previousReading: 4500, expectedIntDigits: 4 });
    expect(electric.adjusted).toBe(false);
    expect(electric.reading).toBe(456567);
  });

  it('extractWithOpenRouter aciona modelo Vision explícito quando openrouter/free não retorna leitura válida', async () => {
    const requestedModels: string[] = [];
    globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      requestedModels.push(body.model);
      if (body.model === 'openrouter/free') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: 'Não consigo ver imagens.' } }] })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"blackDigits":"135464","redDigits":"48","reading":135464,"confidence":"high"}' } }]
        })
      };
    }) as any;

    const svc = new GeminiService();
    const res = await svc.extractWithOpenRouter('AAAA', 'image/jpeg', 'gas', false);

    expect(requestedModels).toEqual(['openrouter/free', 'google/gemma-3-27b-it:free']);
    expect(res.success).toBe(true);
    expect(res.reading).toBe(135464);
    expect(res.provider).toBe('openrouter');
  });
});
