import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import handler, { checkDistributedRateLimit, verifySupabaseBearerAuth } from '../../api/ai.js';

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
    expect(resPayload.headers['X-AI-Provider']).toBe('groq');
    expect(resPayload.headers['X-AI-Latency-Ms']).toBeDefined();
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
      expect(res.headers['X-AI-Provider']).toBe('groq');
      expect(res.headers['X-AI-Latency-Ms']).toBeDefined();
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
      expect(res.body?.details).toBeUndefined();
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

    it('envia headers X-AI-Provider e X-AI-Latency-Ms em erros 503 (chave ausente) e 502 (falha de rede)', async () => {
      delete process.env.GROQ_API_KEY;
      const req503: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res503 = createMockRes();
      await handler(req503, res503);
      expect(res503.statusCode).toBe(503);
      expect(res503.headers['X-AI-Provider']).toBe('groq');
      expect(res503.headers['X-AI-Latency-Ms']).toBeDefined();

      process.env.GROQ_API_KEY = 'gsk_test_server_key_1234567890';
      globalThis.fetch = vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as any;
      const req502: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res502 = createMockRes();
      await handler(req502, res502);
      expect(res502.statusCode).toBe(502);
      expect(res502.headers['X-AI-Provider']).toBe('groq');
      expect(res502.headers['X-AI-Latency-Ms']).toBeDefined();
    });
  });

  describe('checkDistributedRateLimit (Redis/KV + fallback memória)', () => {
    const envKeys = [
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'KV_REST_API_URL',
      'KV_REST_API_TOKEN',
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};

    beforeEach(() => {
      for (const k of envKeys) {
        savedEnv[k] = process.env[k];
        delete process.env[k];
      }
    });

    afterEach(() => {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    it('usa memória quando Redis/KV não estão configurados', async () => {
      const fetchMock = vi.fn();
      const clientKey = `mem-only-${Date.now()}-${Math.random()}`;
      const res = await checkDistributedRateLimit(clientKey, 3, 120_000, fetchMock as any);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(res).toEqual({
        allowed: true,
        remaining: 2,
        retryAfterSec: 0,
        backend: 'memory',
      });
    });

    it('usa Upstash Redis REST pipeline dentro do limite e acima do limite', async () => {
      process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.upstash.io///';
      process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token-xyz';

      const now = 60_000 * 10 + 15_000;
      const expectedKey = `ai_rl:10:user-abc`;
      let capturedUrl = '';
      let capturedInit: RequestInit | undefined;

      const fetchWithinLimit = vi.fn(async (url: any, init?: RequestInit) => {
        capturedUrl = String(url);
        capturedInit = init;
        return {
          ok: true,
          status: 200,
          json: async () => [{ result: 2 }, { result: 1 }],
        };
      });

      const okRes = await checkDistributedRateLimit('user-abc', 5, now, fetchWithinLimit as any);
      expect(capturedUrl).toBe('https://redis.example.upstash.io/pipeline');
      expect(capturedInit?.method).toBe('POST');
      expect((capturedInit?.headers as Record<string, string>)?.Authorization).toBe('Bearer upstash-token-xyz');
      expect((capturedInit?.headers as Record<string, string>)?.['Content-Type']).toBe('application/json');
      expect(JSON.parse(String(capturedInit?.body))).toEqual([
        ['INCR', expectedKey],
        ['EXPIRE', expectedKey, 60, 'NX'],
      ]);
      expect(capturedInit?.signal).toBeDefined();
      expect(okRes).toEqual({
        allowed: true,
        remaining: 3,
        retryAfterSec: 0,
        backend: 'redis',
      });

      const fetchOverLimit = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [{ result: 6 }, { result: 0 }],
      }));

      const blockedRes = await checkDistributedRateLimit('user-abc', 5, now, fetchOverLimit as any);
      expect(blockedRes).toEqual({
        allowed: false,
        remaining: 0,
        retryAfterSec: 45,
        backend: 'redis',
      });
    });

    it('aceita fallback de env vars KV_REST_API_URL e KV_REST_API_TOKEN', async () => {
      process.env.KV_REST_API_URL = 'https://kv.example.vercel-storage.com/';
      process.env.KV_REST_API_TOKEN = 'kv-token-123';

      let capturedUrl = '';
      const fetchMock = vi.fn(async (url: any) => {
        capturedUrl = String(url);
        return {
          ok: true,
          status: 200,
          json: async () => [{ result: 1 }, { result: 1 }],
        };
      });

      const res = await checkDistributedRateLimit('kv-client', 10, 60_000, fetchMock as any);
      expect(capturedUrl).toBe('https://kv.example.vercel-storage.com/pipeline');
      expect(res.backend).toBe('redis');
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(9);
    });

    it('faz fallback para memória em erro de rede, erro HTTP e JSON inválido', async () => {
      process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.upstash.io';
      process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token-xyz';

      const clientKey = `fallback-client-${Date.now()}-${Math.random()}`;

      const netFail = vi.fn(async () => {
        throw new Error('ECONNRESET');
      });
      const r1 = await checkDistributedRateLimit(clientKey, 2, 1000, netFail as any);
      expect(r1).toEqual({ allowed: true, remaining: 1, retryAfterSec: 0, backend: 'memory' });

      const httpFail = vi.fn(async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: 'unavailable' }),
      }));
      const r2 = await checkDistributedRateLimit(clientKey, 2, 2000, httpFail as any);
      expect(r2).toEqual({ allowed: true, remaining: 0, retryAfterSec: 0, backend: 'memory' });

      const jsonFail = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      }));
      const r3 = await checkDistributedRateLimit(clientKey, 2, 3000, jsonFail as any);
      expect(r3.allowed).toBe(false);
      expect(r3.remaining).toBe(0);
      expect(r3.backend).toBe('memory');

      const expireFailClient = `fallback-expire-${Date.now()}-${Math.random()}`;
      const expireFail = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [{ result: 1 }, { error: 'ERR syntax error' }],
      }));
      const r4 = await checkDistributedRateLimit(expireFailClient, 5, 4000, expireFail as any);
      expect(r4).toEqual({ allowed: true, remaining: 4, retryAfterSec: 0, backend: 'memory' });
    });
  });

  describe('verifySupabaseBearerAuth, AI_REQUIRE_AUTH e headers de rate limit', () => {
    const envKeys = [
      'AI_REQUIRE_AUTH',
      'AI_ALLOWED_ROLES',
      'AI_RATE_LIMIT_PER_MINUTE',
      'SUPABASE_URL',
      'SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_ANON_KEY',
      'GROQ_API_KEY',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'KV_REST_API_URL',
      'KV_REST_API_TOKEN',
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      for (const k of envKeys) {
        savedEnv[k] = process.env[k];
        delete process.env[k];
      }
      process.env.GROQ_API_KEY = 'gsk_test_server_key_1234567890';
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    it('libera sem chamar Supabase quando AI_REQUIRE_AUTH não é true', async () => {
      const fetchMock = vi.fn();
      const result = await verifySupabaseBearerAuth({ headers: {} }, fetchMock as any);
      expect(result).toEqual({ ok: true });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('bloqueia com 401 quando AI_REQUIRE_AUTH=true e header Bearer está ausente', async () => {
      process.env.AI_REQUIRE_AUTH = 'true';
      process.env.SUPABASE_URL = 'https://proj.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-123';

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app', 'x-forwarded-for': '10.0.0.10' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(res.statusCode).toBe(401);
      expect(res.body?.error).toBe('Autenticação necessária');
    });

    it('retorna 503 quando AI_REQUIRE_AUTH=true mas Supabase não está configurado', async () => {
      process.env.AI_REQUIRE_AUTH = 'true';

      const result = await verifySupabaseBearerAuth({
        headers: { authorization: 'Bearer test-jwt' },
      });

      expect(result).toEqual({
        ok: false,
        status: 503,
        error: 'Autenticação não configurada no servidor',
      });
    });

    it('bloqueia com 403 quando papel do usuário não está em AI_ALLOWED_ROLES', async () => {
      process.env.AI_REQUIRE_AUTH = 'true';
      process.env.AI_ALLOWED_ROLES = 'admin, gestor';
      process.env.SUPABASE_URL = 'https://proj.supabase.co/';
      process.env.SUPABASE_PUBLISHABLE_KEY = 'pub-key-123';

      globalThis.fetch = vi.fn(async (url: any) => {
        if (String(url).includes('/auth/v1/user')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'user-viewer', app_metadata: { role: 'viewer' } }),
          };
        }
        throw new Error(`Chamada inesperada: ${url}`);
      }) as any;

      const req: any = {
        method: 'POST',
        headers: {
          origin: 'https://app.vercel.app',
          authorization: 'Bearer valid-viewer-jwt',
          'x-forwarded-for': '10.0.0.11',
        },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(res.statusCode).toBe(403);
      expect(res.body?.error).toBe('Permissão insuficiente para usar a IA');
    });

    it('rejeita com 403 quando user_metadata.role é admin mas app_metadata.role está ausente', async () => {
      process.env.AI_REQUIRE_AUTH = 'true';
      process.env.AI_ALLOWED_ROLES = 'admin';
      process.env.SUPABASE_URL = 'https://proj.supabase.co';
      process.env.SUPABASE_PUBLISHABLE_KEY = 'pub-key-123';

      globalThis.fetch = vi.fn(async (url: any) => {
        if (String(url).includes('/auth/v1/user')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'user-spoof', user_metadata: { role: 'admin' } }),
          };
        }
        throw new Error(`Chamada inesperada: ${url}`);
      }) as any;

      const req: any = {
        method: 'POST',
        headers: {
          origin: 'https://app.vercel.app',
          authorization: 'Bearer valid-spoof-jwt',
          'x-forwarded-for': '10.0.0.14',
        },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(res.statusCode).toBe(403);
      expect(res.body?.error).toBe('Permissão insuficiente para usar a IA');
    });

    it('libera usuário autorizado e envia headers X-AI-RateLimit-Backend e X-AI-RateLimit-Remaining', async () => {
      process.env.AI_REQUIRE_AUTH = 'true';
      process.env.AI_ALLOWED_ROLES = 'admin,gestor';
      process.env.AI_RATE_LIMIT_PER_MINUTE = '10';
      process.env.SUPABASE_URL = 'https://proj.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-fallback';
      process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.upstash.io';
      process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token';

      let authHeaders: Record<string, string> | undefined;
      let redisBody: any;

      globalThis.fetch = vi.fn(async (url: any, init?: RequestInit) => {
        const u = String(url);
        if (u === 'https://proj.supabase.co/auth/v1/user') {
          authHeaders = init?.headers as Record<string, string>;
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'user-gestor-42', app_metadata: { role: 'gestor' } }),
          };
        }
        if (u === 'https://redis.example.upstash.io/pipeline') {
          redisBody = JSON.parse(String(init?.body));
          return {
            ok: true,
            status: 200,
            json: async () => [{ result: 3 }, { result: 0 }],
          };
        }
        if (u === 'https://api.groq.com/openai/v1/chat/completions') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
          };
        }
        throw new Error(`URL inesperada: ${u}`);
      }) as any;

      const req: any = {
        method: 'POST',
        headers: {
          origin: 'https://app.vercel.app',
          authorization: 'Bearer valid-gestor-jwt',
          'x-forwarded-for': '10.0.0.12',
        },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(authHeaders?.Authorization).toBe('Bearer valid-gestor-jwt');
      expect(authHeaders?.apikey).toBe('anon-key-fallback');
      expect(redisBody?.[0]?.[1]).toContain('user-gestor-42');
      expect(res.statusCode).toBe(200);
      expect(res.headers['X-AI-RateLimit-Backend']).toBe('redis');
      expect(res.headers['X-AI-RateLimit-Remaining']).toBe('7');
      expect(res.headers['X-AI-Provider']).toBe('groq');
      expect(res.headers['X-AI-Latency-Ms']).toBeDefined();
    });

    it('retorna 429 com Retry-After e headers de rate limit quando Redis excede o limite', async () => {
      process.env.AI_RATE_LIMIT_PER_MINUTE = '2';
      process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.upstash.io';
      process.env.UPSTASH_REDIS_REST_TOKEN = 'upstash-token';

      globalThis.fetch = vi.fn(async (url: any) => {
        if (String(url) === 'https://redis.example.upstash.io/pipeline') {
          return {
            ok: true,
            status: 200,
            json: async () => [{ result: 3 }, { result: 0 }],
          };
        }
        throw new Error(`Não deveria chamar upstream: ${url}`);
      }) as any;

      const req: any = {
        method: 'POST',
        headers: { origin: 'https://app.vercel.app', 'x-forwarded-for': '10.0.0.13' },
        body: { provider: 'groq', model: 'llama-3.3-70b-versatile', payload: { messages: [] } },
      };
      const res = createMockRes();
      await handler(req, res);

      expect(res.statusCode).toBe(429);
      expect(res.headers['X-AI-RateLimit-Backend']).toBe('redis');
      expect(res.headers['X-AI-RateLimit-Remaining']).toBe('0');
      expect(Number(res.headers['Retry-After'])).toBeGreaterThan(0);
    });
  });
});
