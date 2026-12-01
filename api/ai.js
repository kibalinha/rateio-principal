// Proxy server-side (Vercel Function) para Groq e Gemini.
// As chaves ficam SOMENTE nas variáveis de ambiente do servidor (GROQ_API_KEY / GEMINI_API_KEY)
// e nunca são enviadas ao navegador.

const GROQ_MODELS = new Set(['qwen/qwen3.8-27b', 'llama-3.3-70b-versatile']);
const GEMINI_MODELS = new Set(['gemini-3.8-flash', 'gemini-2.5-flash']);
const MAX_BODY_BYTES = 4 * 1024 * 1024;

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
  const host = req.headers?.host || '';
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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido' });
  }
  if (!isOriginAllowed(req)) {
    return res.status(403).json({ error: 'Origem não autorizada' });
  }

  let body = {};
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body || '{}');
    } catch {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição' });
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body;
  }

  if (JSON.stringify(body).length > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Payload muito grande' });
  }

  const { provider, model, payload } = body;

  try {
    if (provider === 'groq') {
      const key = process.env.GROQ_API_KEY;
      if (!key) return res.status(503).json({ error: 'Groq não configurado no servidor' });
      if (!GROQ_MODELS.has(model)) return res.status(400).json({ error: 'Modelo não permitido' });

      const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, model })
      });
      const text = await upstream.text();
      res.status(upstream.status).setHeader('Content-Type', 'application/json');
      return res.send(text);
    }

    if (provider === 'gemini') {
      const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
      if (!key) return res.status(503).json({ error: 'Gemini não configurado no servidor' });
      if (!GEMINI_MODELS.has(model)) return res.status(400).json({ error: 'Modelo não permitido' });

      const upstream = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );
      const text = await upstream.text();
      res.status(upstream.status).setHeader('Content-Type', 'application/json');
      return res.send(text);
    }

    return res.status(400).json({ error: 'Provedor inválido' });
  } catch (err) {
    return res.status(502).json({ error: 'Falha ao contatar o provedor de IA' });
  }
}
