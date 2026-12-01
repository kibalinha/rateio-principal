import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
});
