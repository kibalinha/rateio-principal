// Proxy server-side (Vercel Function) para Groq, Gemini e OpenRouter.
// As chaves ficam SOMENTE nas variáveis de ambiente do servidor (GROQ_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY)
// e nunca são enviadas ao navegador.

const GROQ_MODELS = new Set(['qwen/qwen3.8-27b', 'llama-3.3-70b-versatile']);
const GEMINI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3.8-flash']);
const OPENROUTER_MODELS = new Set([
  'openrouter/free',
  'google/gemma-3-27b-it:free',
  'qwen/qwen2.5-vl-72b-instruct:free',
  'meta-llama/llama-3.2-11b-vision-instruct:free'
]);
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 25_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_PER_MINUTE = 60;
const rateBuckets = new Map();

function getClientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd.length > 0) {
    return String(fwd[0]).split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkRateLimit(clientKey, limitPerMin = DEFAULT_RATE_LIMIT_PER_MINUTE, now = Date.now()) {
  const limit = Number.isFinite(limitPerMin) && limitPerMin > 0 ? Math.floor(limitPerMin) : DEFAULT_RATE_LIMIT_PER_MINUTE;
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const prev = rateBuckets.get(clientKey) || [];
  const active = prev.filter(ts => ts > cutoff);
  if (active.length >= limit) {
    rateBuckets.set(clientKey, active);
    return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((active[0] + RATE_LIMIT_WINDOW_MS - now) / 1000) };
  }
  active.push(now);
  rateBuckets.set(clientKey, active);
  return { allowed: true, remaining: limit - active.length, retryAfterSec: 0 };
}

function extractOrigin(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return '';
  try {
    return new URL(headerValue).origin;
  } catch {
    return '';
  }
}

function isOriginAllowed(req) {
  const allowed = (process.env.AI_ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => extractOrigin(s) || s.replace(/\/+$/, ''));

  const reqOrigin = extractOrigin(req.headers?.origin || req.headers?.referer || '');

  if (allowed.length > 0) {
    return Boolean(reqOrigin) && allowed.includes(reqOrigin);
  }

  // Sem AI_ALLOWED_ORIGINS explícita: restringe à mesma origem (host) em produção
  const hostHeader = req.headers?.host;
  const host = Array.isArray(hostHeader) ? hostHeader[0] : (hostHeader || '');
  if (reqOrigin && host) {
    try {
      return new URL(reqOrigin).host === host;
    } catch {
      return false;
    }
  }

  if (req.headers?.['sec-fetch-site'] === 'same-origin') {
    return true;
  }

  return process.env.VERCEL_ENV !== 'production' && process.env.NODE_ENV !== 'production';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

async function forwardUpstreamJson(res, upstream, meta) {
  const text = await upstream.text();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (meta?.provider) {
    res.setHeader('X-AI-Provider', meta.provider);
  }
  if (typeof meta?.startedAt === 'number') {
    res.setHeader('X-AI-Latency-Ms', String(Math.max(0, Date.now() - meta.startedAt)));
  }

  if (!text) {
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `Erro HTTP ${upstream.status} do provedor de IA` });
    }
    return res.status(502).json({ error: 'Resposta vazia do provedor de IA' });
  }

  try {
    const parsed = JSON.parse(text);
    return res.status(upstream.status).json(parsed);
  } catch {
    if (!upstream.ok) {
      return res.status(upstream.status).json({
        error: `Erro HTTP ${upstream.status} do provedor de IA`,
        details: text.slice(0, 300)
      });
    }
    return res.status(502).json({ error: 'Resposta inválida (não-JSON) do provedor de IA' });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido' });
  }
  if (!isOriginAllowed(req)) {
    return res.status(403).json({ error: 'Origem não autorizada' });
  }

  const startedAt = Date.now();
  const limitPerMin = Number(process.env.AI_RATE_LIMIT_PER_MINUTE) || DEFAULT_RATE_LIMIT_PER_MINUTE;
  const rate = checkRateLimit(getClientIp(req), limitPerMin, startedAt);
  if (typeof res.setHeader === 'function') {
    res.setHeader('X-AI-RateLimit-Remaining', String(rate.remaining));
  }
  if (!rate.allowed) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
    }
    return res.status(429).json({ error: 'Limite de requisições de IA excedido. Tente novamente em instantes.' });
  }

  const contentLength = Number(req.headers?.['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Payload muito grande' });
  }

  const contentTypeHeader = req.headers?.['content-type'];
  if (typeof contentTypeHeader === 'string' && contentTypeHeader.trim() !== '') {
    const lowerCt = contentTypeHeader.toLowerCase();
    if (!lowerCt.includes('application/json') && !lowerCt.includes('text/plain')) {
      return res.status(415).json({ error: 'Content-Type não suportado; utilize application/json' });
    }
  }

  let body;
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
      return res.status(413).json({ error: 'Payload muito grande' });
    }
    try {
      body = JSON.parse(req.body || '{}');
    } catch {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição' });
    }
  } else if (Buffer.isBuffer(req.body)) {
    if (req.body.byteLength > MAX_BODY_BYTES) {
      return res.status(413).json({ error: 'Payload muito grande' });
    }
    try {
      body = JSON.parse(req.body.toString('utf8') || '{}');
    } catch {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição' });
    }
  } else if (req.body === undefined) {
    body = {};
  } else {
    body = req.body;
  }

  if (!isPlainObject(body)) {
    return res.status(400).json({ error: 'Corpo da requisição deve ser um objeto JSON' });
  }

  const serializedBody = JSON.stringify(body);
  if (Buffer.byteLength(serializedBody, 'utf8') > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Payload muito grande' });
  }

  const { provider, model, payload } = body;

  if (typeof provider !== 'string' || !provider) {
    return res.status(400).json({ error: 'Provedor inválido' });
  }

  if (provider !== 'groq' && provider !== 'gemini' && provider !== 'openrouter') {
    return res.status(400).json({ error: 'Provedor inválido' });
  }

  if (!isPlainObject(payload)) {
    return res.status(400).json({ error: 'Payload inválido' });
  }

  try {
    if (provider === 'groq') {
      const key = process.env.GROQ_API_KEY;
      if (!key) return res.status(503).json({ error: 'Groq não configurado no servidor' });
      if (typeof model !== 'string' || !GROQ_MODELS.has(model)) {
        return res.status(400).json({ error: 'Modelo não permitido' });
      }

      const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, model }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
      });
      return await forwardUpstreamJson(res, upstream, { provider: 'groq', startedAt });
    }

    if (provider === 'gemini') {
      const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!key) return res.status(503).json({ error: 'Gemini não configurado no servidor' });
      if (typeof model !== 'string' || !GEMINI_MODELS.has(model)) {
        return res.status(400).json({ error: 'Modelo não permitido' });
      }

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
        }
      );
      return await forwardUpstreamJson(res, upstream, { provider: 'gemini', startedAt });
    }

    if (provider === 'openrouter') {
      const key = process.env.OPENROUTER_API_KEY;
      if (!key) return res.status(503).json({ error: 'OpenRouter não configurado no servidor' });
      if (typeof model !== 'string' || !OPENROUTER_MODELS.has(model)) {
        return res.status(400).json({ error: 'Modelo não permitido' });
      }

      const referer = extractOrigin(req.headers?.origin || req.headers?.referer || '') || 'https://rateiobss.vercel.app';
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': referer,
          'X-Title': 'Shopping Rateio OCR'
        },
        body: JSON.stringify({ ...payload, model }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
      });
      return await forwardUpstreamJson(res, upstream, { provider: 'openrouter', startedAt });
    }

    return res.status(400).json({ error: 'Provedor inválido' });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      return res.status(504).json({ error: 'Tempo limite excedido ao contatar o provedor de IA' });
    }
    return res.status(502).json({ error: 'Falha ao contatar o provedor de IA' });
  }
}
