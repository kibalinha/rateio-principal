import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import handler from '../../api/ai.js';

function createMockRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
    send(data: any) {
      this.body = data;
      return this;
    },
  };
  return res;
}

describe('API Proxy /api/ai', () => {
  const originalAllowed = process.env.AI_ALLOWED_ORIGINS;
  const originalVercelEnv = process.env.VERCEL_ENV;

  beforeEach(() => {
    process.env.AI_ALLOWED_ORIGINS = 'https://app.vercel.app';
    process.env.VERCEL_ENV = 'production';
  });

  afterEach(() => {
    if (originalAllowed === undefined) delete process.env.AI_ALLOWED_ORIGINS;
    else process.env.AI_ALLOWED_ORIGINS = originalAllowed;

    if (originalVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = originalVercelEnv;
  });

  it('bloqueia origem maliciosa com prefixo igual à origem permitida (403)', async () => {
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app.evil.com' },
      body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: {} },
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(403);
  });

  it('retorna 400 Bad Request para corpo JSON malformado', async () => {
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app' },
      body: '{invalid-json',
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body?.error).toContain('JSON inválido');
  });

  it('aceita origem exata permitida e prossegue até validação de provider/chave', async () => {
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app' },
      body: { provider: 'desconhecido', model: 'x', payload: {} },
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body?.error).toBe('Provedor inválido');
  });

  it('rejeita payload multi-byte UTF-8 acima de 4MB mesmo quando string.length <= 4MB (413)', async () => {
    // 1.5M caracteres de 3 bytes UTF-8 ('€') => .length ~ 1.5M, Buffer.byteLength ~ 4.5MB > 4MB
    const multiByteStr = '€'.repeat(1_500_000);
    const req: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app' },
      body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { text: multiByteStr } },
    };
    const res = createMockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(413);
    expect(res.body?.error).toContain('Payload muito grande');
  });

  it('valida payload como objeto plano e Content-Type inválido', async () => {
    const reqInvalidCt: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app', 'content-type': 'application/x-www-form-urlencoded' },
      body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: {} },
    };
    const resCt = createMockRes();
    await handler(reqInvalidCt, resCt);
    expect(resCt.statusCode).toBe(415);

    const reqInvalidPayload: any = {
      method: 'POST',
      headers: { origin: 'https://app.vercel.app' },
      body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: 'not-an-object' },
    };
    const resPayload = createMockRes();
    await handler(reqInvalidPayload, resPayload);
    expect(resPayload.statusCode).toBe(400);
    expect(resPayload.body?.error).toBe('Payload inválido');
  });

  describe('Chamadas upstream (Groq/Gemini), timeouts e respostas não-JSON', () => {
    const originalFetch = globalThis.fetch;
    const originalGroqKey = process.env.GROQ_API_KEY;
    const originalGeminiKey = process.env.GEMINI_API_KEY;

    beforeEach(() => {
      process.env.GROQ_API_KEY = 'gsk_test_server_key_1234567890';
      process.env.GEMINI_API_KEY = 'AIzaSyTestServerKey12345678901234567890';
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = originalGroqKey;
      if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalGeminiKey;
    });

    it('passa AbortSignal para fetch upstream e retorna 504 em TimeoutError', async () => {
      let capturedSignal: AbortSignal | undefined;
      globalThis.fetch = vi.fn(async (_url: any, init?: RequestInit) => {
        capturedSignal = init?.signal as AbortSignal | undefined;
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      }) as any;

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();

      await handler(req, res);

      expect(capturedSignal).toBeDefined();
      expect(res.statusCode).toBe(504);
      expect(res.headers['Cache-Control']).toBe('no-store');
    });

    it('converte resposta HTML/não-JSON de erro upstream em JSON estruturado', async () => {
      globalThis.fetch = vi.fn(async () => ({
        ok: false,
        status: 502,
        text: async () => '<html><body>502 Bad Gateway</body></html>',
      })) as any;

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'gemini', model: 'gemini-3.8-flash', payload: { contents: [] } },
      };
      const res = createMockRes();

      await handler(req, res);

      expect(res.statusCode).toBe(502);
      expect(res.headers['Content-Type']).toBe('application/json');
      expect(res.body?.error).toContain('Erro HTTP 502');
    });

    it('retorna 502 quando upstream responde 200 com corpo não-JSON', async () => {
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => 'not-json-body',
      })) as any;

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();

      await handler(req, res);

      expect(res.statusCode).toBe(502);
      expect(res.body?.error).toContain('não-JSON');
    });

    it('encaminha chamadas para OpenRouter (openrouter/free) quando OPENROUTER_API_KEY está configurada', async () => {
      const origOrKey = process.env.OPENROUTER_API_KEY;
      process.env.OPENROUTER_API_KEY = 'sk-or-v1-test-key-1234567890abcdef';
      let capturedUrl = '';
      try {
        globalThis.fetch = vi.fn(async (url: any) => {
          capturedUrl = String(url);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ choices: [{ message: { content: '{"reading":123}' } }] }),
          };
        }) as any;

        const req: any = {
          method: 'POST',
          headers: { origin: 'https://app.vercel.app' },
          body: { provider: 'openrouter', model: 'openrouter/free', payload: { messages: [] } },
        };
        const res = createMockRes();
        await handler(req, res);

        expect(capturedUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect(res.statusCode).toBe(200);
        expect(res.body?.choices?.[0]?.message?.content).toContain('123');
      } finally {
        if (origOrKey === undefined) delete process.env.OPENROUTER_API_KEY;
        else process.env.OPENROUTER_API_KEY = origOrKey;
      }
    });

    it('aceita modelo gemini-3.5-flash-lite no provedor gemini', async () => {
      let capturedUrl = '';
      globalThis.fetch = vi.fn(async (url: any) => {
        capturedUrl = String(url);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"reading":500}' }] } }] }),
        };
      }) as any;

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'gemini', model: 'gemini-3.5-flash-lite', payload: { contents: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(capturedUrl).toContain('gemini-3.5-flash-lite:generateContent');
      expect(res.statusCode).toBe(200);
    });
  });
});
