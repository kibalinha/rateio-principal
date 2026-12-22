import { Injectable, inject } from '@angular/core';
import { SecuritySanitizerService } from './security-sanitizer.service';
import { SupabaseService } from './supabase.service';

import { MeterOcrResult, OcrReadingContext } from '../models';
import {
  GeminiGenerateContentSchema,
  GroqChatCompletionResponse,
  GroqChatCompletionSchema,
  OcrRawResponse,
  OcrRawResponseSchema,
  SPREADSHEET_MAPPING_KEYS,
  SpreadsheetMappingSchema,
} from '../models/schemas/ai.schema';
import { formatContextForPrompt } from './ocr-context';
import { prepareOcrPayloadImage } from './ocr-image-processor';

export type { MeterOcrResult };
export type OcrEngineProvider = 'qwen' | 'gemini' | 'openrouter';

const AI_PROXY_URL = '/api/ai';
const GEMINI_OCR_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_MAPPING_MODEL = 'gemini-3.5-flash-lite';
const OPENROUTER_OCR_MODEL = 'openrouter/free';
const OPENROUTER_VISION_FALLBACK_MODEL = 'google/gemma-3-27b-it:free';
const GROQ_OCR_MODEL = 'qwen/qwen3.8-27b';

/**
 * Chaves de IA NUNCA são embutidas no bundle. Por padrão todas as chamadas passam
 * pelo proxy server-side (/api/ai). Opcionalmente o operador pode informar a própria
 * chave (BYOK), que fica apenas no localStorage deste dispositivo.
 */
@Injectable({
  providedIn: 'root'
})
export class GeminiService {
  private sanitizer: SecuritySanitizerService = (() => {
    try {
      return inject(SecuritySanitizerService);
    } catch {
      return new SecuritySanitizerService();
    }
  })();

  private supabase: SupabaseService | null = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return null;
    }
  })();

  private async getProxyHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const client = this.supabase?.getClient?.();
      if (client?.auth?.getSession) {
        const result = await client.auth.getSession();
        const token = result?.data?.session?.access_token;
        if (typeof token === 'string' && token.trim().length > 0) {
          headers['Authorization'] = `Bearer ${token.trim()}`;
        }
      }
    } catch {
      // Sem sessão/DI válida: segue sem header Authorization (modo opcional).
    }
    return headers;
  }

  private cooldownUntil: Record<OcrEngineProvider, number> = {
    gemini: 0,
    openrouter: 0,
    qwen: 0
  };

  constructor() { }

  isProviderInCooldown(provider: OcrEngineProvider): boolean {
    return Date.now() < (this.cooldownUntil[provider] || 0);
  }

  clearProviderCooldowns(): void {
    this.cooldownUntil = { gemini: 0, openrouter: 0, qwen: 0 };
  }

  private markProviderCooldown(provider: OcrEngineProvider, status: number, errText: string): void {
    if (status !== 429 && status !== 403 && status !== 401 && status !== 402 && status !== 404) return;
    const isPerMinuteLimit = /per[\s_-]*minute|rpm/i.test(errText);
    let durationMs = status === 429
      ? (isPerMinuteLimit ? 65_000 : 10 * 60_000)
      : 15 * 60_000;
    // Se Groq/OpenRouter informar "try again in XmYs"
    const match = errText.match(/try again in\s+(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
    if (match) {
      const mins = Number(match[1] || 0);
      const secs = Number(match[2] || 0);
      const parsedMs = (mins * 60 + secs) * 1000;
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        durationMs = Math.min(30 * 60_000, Math.max(30_000, parsedMs));
      }
    }
    this.cooldownUntil[provider] = Date.now() + durationMs;
  }

  private getLocalKey(name: 'gemini_api_key' | 'groq_api_key' | 'openrouter_api_key'): string {
    if (typeof localStorage === 'undefined') return '';
    try {
      return localStorage.getItem(name) || '';
    } catch {
      return '';
    }
  }

  /** Mantido por compatibilidade: chaves vindas da nuvem não são mais aceitas no cliente. */
  setCloudApiKeys(_groqKey?: string, _geminiKey?: string) { }

  /** O proxy do servidor está sempre disponível. */
  hasConfiguredApiKey(): boolean {
    return true;
  }

  getSavedGroqKey(): string {
    return this.getLocalKey('groq_api_key');
  }

  getSavedGeminiKey(): string {
    return this.getLocalKey('gemini_api_key');
  }

  getSavedOpenRouterKey(): string {
    return this.getLocalKey('openrouter_api_key');
  }

  getMaskedGroqKey(): string {
    return this.sanitizer.maskKey(this.getSavedGroqKey());
  }

  getMaskedGeminiKey(): string {
    return this.sanitizer.maskKey(this.getSavedGeminiKey());
  }

  getMaskedOpenRouterKey(): string {
    return this.sanitizer.maskKey(this.getSavedOpenRouterKey());
  }

  saveApiKeys(groqKey?: string, geminiKey?: string, openRouterKey?: string) {
    if (typeof localStorage === 'undefined') return;
    const apply = (provider: 'groq' | 'gemini' | 'openrouter', storageKey: string, raw?: string) => {
      if (raw === undefined) return;
      const trimmed = raw.trim();
      if (!trimmed) {
        try { localStorage.removeItem(storageKey); } catch {}
        return;
      }
      const valid = this.sanitizer.validateKey(provider, trimmed);
      if (!valid.valid) throw new Error(valid.error || `Chave ${provider} inválida`);
      try {
        localStorage.setItem(storageKey, valid.sanitizedKey);
      } catch (e) {
        throw new Error('Armazenamento local cheio (QuotaExceededError) ao salvar chave de IA.');
      }
    };
    apply('groq', 'groq_api_key', groqKey);
    apply('gemini', 'gemini_api_key', geminiKey);
    apply('openrouter', 'openrouter_api_key', openRouterKey);
    this.clearProviderCooldowns();
  }

  /** Chamada Groq (formato OpenAI chat/completions). Retorna o envelope validado da resposta. */
  private async callGroq(model: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<GroqChatCompletionResponse> {
    const localKey = this.getSavedGroqKey();
    const response = localKey
      ? await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${localKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, model }),
          signal
        })
      : await fetch(AI_PROXY_URL, {
          method: 'POST',
          headers: await this.getProxyHeaders(),
          body: JSON.stringify({ provider: 'groq', model, payload }),
          signal
        });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      this.markProviderCooldown('qwen', response.status, errText);
      throw new Error(`Groq HTTP ${response.status}: ${this.sanitizer.sanitize(errText.slice(0, 500))}`);
    }
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new Error('Groq retornou resposta inválida (não-JSON).');
    }
    const parsed = GroqChatCompletionSchema.safeParse(raw);
    return parsed.success ? parsed.data : {};
  }

  /** Chamada OpenRouter (formato OpenAI chat/completions). */
  private async callOpenRouter(model: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<GroqChatCompletionResponse> {
    const localKey = this.getSavedOpenRouterKey();
    const response = localKey
      ? await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${localKey}`,
            'Content-Type': 'application/json',
            'X-Title': 'Shopping Rateio OCR'
          },
          body: JSON.stringify({ ...payload, model }),
          signal
        })
      : await fetch(AI_PROXY_URL, {
          method: 'POST',
          headers: await this.getProxyHeaders(),
          body: JSON.stringify({ provider: 'openrouter', model, payload }),
          signal
        });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      this.markProviderCooldown('openrouter', response.status, errText);
      throw new Error(`OpenRouter HTTP ${response.status}: ${this.sanitizer.sanitize(errText.slice(0, 500))}`);
    }
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new Error('OpenRouter retornou resposta inválida (não-JSON).');
    }
    const parsed = GroqChatCompletionSchema.safeParse(raw);
    return parsed.success ? parsed.data : {};
  }

  /** Chamada Gemini generateContent (REST). Retorna o texto concatenado da resposta. */
  private async callGemini(
    model: string,
    parts: Array<Record<string, unknown>>,
    generationConfig?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<string> {
    const payload: Record<string, unknown> = { contents: [{ role: 'user', parts }] };
    if (generationConfig) payload['generationConfig'] = generationConfig;

    const localKey = this.getSavedGeminiKey();
    const response = localKey
      ? await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': localKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        })
      : await fetch(AI_PROXY_URL, {
          method: 'POST',
          headers: await this.getProxyHeaders(),
          body: JSON.stringify({ provider: 'gemini', model, payload }),
          signal
        });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      this.markProviderCooldown('gemini', response.status, errText);
      throw new Error(`Gemini HTTP ${response.status}: ${this.sanitizer.sanitize(errText.slice(0, 500))}`);
    }
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new Error('Gemini retornou resposta inválida (não-JSON).');
    }
    const parsed = GeminiGenerateContentSchema.safeParse(raw);
    if (!parsed.success) return '';
    return (parsed.data.candidates?.[0]?.content?.parts || [])
      .map(p => p.text || '')
      .join('');
  }

  /**
   * Prompt compacto de OCR especializado por utilidade (gás, água ou luz).
   * Separa explicitamente blackDigits e redDigits antes de reading para nunca concatenar decimais vermelhos.
   */
  private buildCompactOcrPrompt(utilityType: string, context?: OcrReadingContext | null): string {
    const ctxBlock = formatContextForPrompt(context, utilityType);

    if (utilityType === 'gas') {
      return `OCR industrial de precisão para medidor de gás canalizado (m³) — modelos diafragma BK-G4, BK-G6, BK-G10, BK-G16, BK-G25, Elster, Kromschröder, GMT, Itron, Lao.
${ctxBlock ? ctxBlock + '\n' : ''}REGRAS OBRIGATÓRIAS DE ZONA PRETA vs ZONA VERMELHA E VÍRGULA (CRÍTICO):
1. O visor do medidor de gás é dividido em DUAS ZONAS (geralmente separadas por uma VÍRGULA "," branca/vermelha e por uma ÁREA/MOLDURA VERMELHA à direita):
   - "blackDigits": APENAS os dígitos à ESQUERDA da vírgula (,) que ficam dentro da ZONA/MOLDURA PRETA = metros cúbicos inteiros (m³).
   - "redDigits": TODOS os 2 ou 3 dígitos à DIREITA da vírgula (,) ou dentro da ÁREA/FUNDO/MOLDURA VERMELHA (ATENÇÃO: nos medidores BK-G4/G6/G10/Elster, os roletes dentro da área vermelha têm fundo de rolete preto com número branco, MAS estão cercados pelo bloco/moldura VERMELHA e ficam APÓS a vírgula "," — TODOS eles são "redDigits" e DEVEM ser descartados!).
2. "reading" DEVE conter SOMENTE o número inteiro de "blackDigits" (antes da vírgula / fora da área vermelha). NUNCA inclua nenhum dígito que esteja após a vírgula ou dentro da moldura vermelha!
   - Ex 1 (BK-G10): zona preta "1 3 5 4 6 4" + vírgula "," + zona vermelha "4 8" => blackDigits:"135464", redDigits:"48", reading:135464 (NUNCA 1354644 nem 13546448).
   - Ex 2: zona preta "0 0 4 5 2" + vírgula "," + zona vermelha "7 8 9" => blackDigits:"00452", redDigits:"789", reading:452.
3. IGNORE número de série grande no topo (ex: 3979500), Qmax/Qmin, ano, código de barras e etiquetas. Rolete preto entre dois números => dígito menor já completado.
4. Responda APENAS JSON válido (sem markdown):
{"blackDigits":"135464","redDigits":"48","reading":135464,"detectedDigits":"135464","meterType":"analogico_rolete"|"digital"|"analogico_ponteiro"|"indeterminado","confidence":"high"|"medium"|"low","explanation":"6 dígitos na zona preta (135464); zona vermelha após vírgula descartada"}
Se ilegível/sem medidor: {"blackDigits":null,"redDigits":null,"reading":null,"detectedDigits":null,"meterType":"indeterminado","confidence":"low","explanation":"Visor ilegível"}`;
    }

    if (utilityType === 'agua') {
      return `OCR industrial de precisão para medidor de água/hidrômetro (m³).
${ctxBlock ? ctxBlock + '\n' : ''}REGRAS OBRIGATÓRIAS DE COR (CRÍTICO):
1. Observe a COR da tinta e do fundo de CADA rolete do mostrador principal (da esquerda para a direita):
   - "blackDigits": APENAS os dígitos impressos em TINTA PRETA (ou brancos em fundo preto) = metros cúbicos inteiros (m³).
   - "redDigits": os últimos 1, 2 ou 3 dígitos à direita impressos em TINTA VERMELHA (mesmo sobre fundo branco, como em hidrômetros Actaris, Itron, Elster, Saga) ou com fundo/moldura vermelha = frações decimais (litros).
2. "reading" DEVE conter SOMENTE o número inteiro de "blackDigits" (SEM zeros à esquerda e NUNCA incluindo "redDigits").
   - Ex 1: mostrador "1 8 5 8" (pretos) + "2 2" (vermelhos) => blackDigits:"1858", redDigits:"22", reading:1858.
   - Ex 2: mostrador "0 1 4 2" (pretos) + "8" (vermelho) => blackDigits:"0142", redDigits:"8", reading:142.
   - Ex 3: mostrador "0 0 1 8 6" (pretos) + "3 4 5" (vermelhos) => blackDigits:"00186", redDigits:"345", reading:186.
3. IGNORE ponteiros pequenos abaixo do visor, número de série, Qn, ano e modelo. Rolete preto entre dois números => dígito menor já completado.
4. Responda APENAS JSON válido (sem markdown):
{"blackDigits":"1858","redDigits":"22","reading":1858,"detectedDigits":"1858","meterType":"analogico_rolete"|"digital"|"analogico_ponteiro"|"indeterminado","confidence":"high"|"medium"|"low","explanation":"4 pretos (1858); 2 vermelhos (22) descartados"}
Se ilegível/sem medidor: {"blackDigits":null,"redDigits":null,"reading":null,"detectedDigits":null,"meterType":"indeterminado","confidence":"low","explanation":"Visor ilegível"}`;
    }

    return `OCR industrial de precisão para medidor de energia elétrica (kWh). Extraia a leitura acumulada (kWh) do mostrador principal.
${ctxBlock ? ctxBlock + '\n' : ''}REGRAS OBRIGATÓRIAS:
1. DÍGITOS VERMELHOS (se houver): em medidor mecânico com rolete vermelho (tinta vermelha ou fundo vermelho), coloque os pretos em "blackDigits", os vermelhos em "redDigits" e NUNCA inclua os vermelhos em "reading".
2. PONTO (.) OU VÍRGULA (,) NO DISPLAY (NÃO VERMELHOS): em medidor de energia digital LCD/LED, NUNCA descarte dígitos após "." ou "," — una todos os dígitos em um único inteiro (ex: "456.567" ou "456,567" => 456567; "1.510" => 1510).
3. IGNORE série, ano, modelo, tensão (220V/380V), amperagem e código de barras. Rolete preto entre dois números => dígito menor já completado.
4. Responda APENAS JSON válido (sem markdown):
{"blackDigits":"12345","redDigits":"","reading":12345,"detectedDigits":"12345","meterType":"digital"|"analogico_rolete"|"analogico_ponteiro"|"indeterminado","confidence":"high"|"medium"|"low","explanation":"curta (máx 12 palavras)"}
Se ilegível/sem medidor: {"blackDigits":null,"redDigits":null,"reading":null,"detectedDigits":null,"meterType":"indeterminado","confidence":"low","explanation":"Visor ilegível"}`;
  }

  /**
   * Valida se a leitura extraída é coerente com o contexto histórico para evitar chamadas duplas desnecessárias.
   */
  private isReadingSane(reading: number | null, context?: OcrReadingContext | null): boolean {
    if (reading === null || !Number.isFinite(reading) || reading < 0) return false;
    if (!context) return true;

    if (typeof context.expectedIntDigits === 'number' && context.expectedIntDigits >= 2) {
      const digits = Math.floor(Math.abs(reading)).toString().length;
      if (Math.abs(digits - context.expectedIntDigits) > 1) return false;
    }

    if (typeof context.previousReading === 'number' && context.previousReading > 0) {
      // Leitura menor que a anterior (sem virada óbvia) merece dupla checagem
      if (reading < context.previousReading) return false;
    }

    return true;
  }

  private parseOcrModelOutput(
    rawText: string,
    provider: OcrEngineProvider,
    modelName: string,
    fallbackUsed: boolean
  ): MeterOcrResult {
    const cleanJson = rawText.replace(/```json/gi, '').replace(/```/gi, '').trim();
    try {
      const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
      const rawParsed: unknown = JSON.parse(jsonMatch ? jsonMatch[0] : cleanJson);
      const validated = OcrRawResponseSchema.safeParse(rawParsed);
      if (validated.success) {
        const parsed = validated.data;
        const blackStr = parsed.blackDigits != null ? String(parsed.blackDigits).replace(/[^\d]/g, '') : '';
        const redStr = parsed.redDigits != null ? String(parsed.redDigits).replace(/[^\d]/g, '') : '';

        let num: number | null;
        if (blackStr) {
          // Quando o modelo separou explicitamente blackDigits e redDigits, usa blackDigits como fonte de verdade
          num = parseInt(blackStr, 10);
          if (isNaN(num)) num = null;
        } else {
          num = this.parseOcrNumber(parsed.reading, parsed.detectedDigits);
          // Salvaguarda: se redDigits veio preenchido e reading ainda terminou com redDigits concatenado, remove o sufixo vermelho
          if (num !== null && redStr) {
            const numStr = String(num);
            if (numStr.length > redStr.length && numStr.endsWith(redStr)) {
              const stripped = parseInt(numStr.slice(0, -redStr.length), 10);
              if (!isNaN(stripped)) num = stripped;
            }
          }
        }

        const detectedDigits = blackStr
          ? blackStr
          : (parsed.detectedDigits != null ? String(parsed.detectedDigits) : (num !== null ? String(num) : null));

        return {
          success: num !== null,
          reading: num,
          detectedDigits,
          blackDigitsCount: blackStr ? blackStr.length : (num !== null ? String(Math.floor(Math.abs(num))).length : null),
          redDigitsCount: redStr ? redStr.length : null,
          meterType: parsed.meterType || 'indeterminado',
          confidence: parsed.confidence || (num !== null ? 'medium' : 'low'),
          explanation: parsed.explanation || (num !== null ? `Leitura ${num} extraída (${modelName}).` : 'Leitura não identificada.'),
          provider,
          modelName,
          fallbackUsed
        };
      }
    } catch {
      // Cai para extração por regex abaixo
    }

    const numMatch = rawText.match(/(\d{2,8}(?:[.,]\d{1,3})?)/);
    if (numMatch) {
      const val = this.parseOcrNumber(numMatch[1]);
      if (val !== null) {
        return {
          success: true,
          reading: val,
          detectedDigits: numMatch[1],
          meterType: 'indeterminado',
          confidence: 'medium',
          explanation: `Leitura aproximada detectada (${modelName}): ${val}`,
          provider,
          modelName,
          fallbackUsed
        };
      }
    }

    return {
      success: false,
      reading: null,
      confidence: 'low',
      error: `Não foi possível interpretar a resposta de ${modelName}.`,
      provider,
      modelName,
      fallbackUsed
    };
  }

  private async runProviderOcr(
    provider: OcrEngineProvider,
    cleanBase64: string,
    mimeType: string,
    utilityType: string,
    isFallback: boolean,
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    if (provider === 'gemini') {
      return this.extractWithGemini(cleanBase64, mimeType, utilityType, isFallback, context);
    }
    if (provider === 'openrouter') {
      return this.extractWithOpenRouter(cleanBase64, mimeType, utilityType, isFallback, context);
    }
    return this.extractWithQwen(cleanBase64, mimeType, utilityType, isFallback, context);
  }

  /**
   * Extrai a leitura numérica de consumo de um medidor.
   * ESTRATÉGIA MULTI-PROVEDOR:
   * 1º Gemini 2.5 Flash-Lite (melhor custo-benefício/velocidade)
   * 2º OpenRouter (openrouter/free)
   * 3º Qwen 3.8 27B (Groq)
   * Respeita cooldown automático em erros 429/403 para não desperdiçar tempo/requisições.
   */
  async extractMeterReading(
    imageBase64: string,
    utilityType: string = 'luz',
    forceProvider?: OcrEngineProvider,
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    if (!imageBase64) {
      return {
        success: false,
        reading: null,
        confidence: 'low',
        error: 'Nenhuma imagem fornecida para leitura.',
        provider: 'none',
        modelName: 'None'
      };
    }

    let sourceImage = imageBase64;
    let cleanBase64 = imageBase64;
    let mimeType = 'image/jpeg';

    // Se for URL remota (ex: imagem pública do Supabase Storage no PC)
    if (imageBase64.startsWith('http://') || imageBase64.startsWith('https://')) {
      const fetchController = new AbortController();
      const fetchTimeout = setTimeout(() => fetchController.abort(), 15000);
      try {
        const resp = await fetch(imageBase64, { signal: fetchController.signal });
        if (!resp.ok) {
          throw new Error(`Falha HTTP ${resp.status} ao baixar foto.`);
        }
        const blob = await resp.blob();
        if (blob.size > 15 * 1024 * 1024) {
          throw new Error('Imagem remota excede o limite de 15 MB para OCR.');
        }
        mimeType = blob.type || 'image/jpeg';
        const buffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 8192;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunkSize)));
        }
        cleanBase64 = btoa(binary);
        sourceImage = `data:${mimeType};base64,${cleanBase64}`;
      } catch (fetchErr: unknown) {
        console.error('Erro ao baixar foto da nuvem para OCR:', this.sanitizer.sanitizeError(fetchErr));
        const errMessage = this.sanitizer.sanitizeError(fetchErr) || 'Falha de rede';
        return {
          success: false,
          reading: null,
          confidence: 'low',
          error: `Erro ao baixar imagem da nuvem: ${errMessage}`,
          provider: 'none',
          modelName: 'None'
        };
      } finally {
        clearTimeout(fetchTimeout);
      }
    }

    // Otimiza resolução (max 768px) preservando cores originais para distinguir dígitos vermelhos dos pretos
    const optimizedDataUrl = await prepareOcrPayloadImage(sourceImage, {
      maxDimension: 768,
      quality: 0.80,
      enhanceContrast: false
    });

    if (optimizedDataUrl.includes(';base64,')) {
      const parts = optimizedDataUrl.split(';base64,');
      const mimeMatch = parts[0].match(/data:([^;]+)/);
      if (mimeMatch) {
        mimeType = mimeMatch[1];
      }
      cleanBase64 = parts[1];
    } else if (!sourceImage.startsWith('http')) {
      cleanBase64 = optimizedDataUrl;
    }

    const defaultChain: OcrEngineProvider[] = ['gemini', 'openrouter', 'qwen'];
    const orderedProviders: OcrEngineProvider[] = forceProvider
      ? [forceProvider, ...defaultChain.filter(p => p !== forceProvider)]
      : defaultChain;

    // Prioriza provedores fora de cooldown; se todos estiverem em cooldown, tenta na ordem padrão mesmo assim
    const healthy = orderedProviders.filter(p => !this.isProviderInCooldown(p));
    const candidates = healthy.length > 0 ? healthy : orderedProviders;

    let lastResult: MeterOcrResult | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const provider = candidates[i];
      const isFallback = i > 0;
      const result = await this.runProviderOcr(provider, cleanBase64, mimeType, utilityType, isFallback, context);
      if (result.success && result.reading !== null) {
        const reconciled = reconcileExtraRedDigits(result.reading, utilityType, context);
        const finalResult: MeterOcrResult = reconciled.adjusted
          ? {
              ...result,
              reading: reconciled.reading,
              detectedDigits: String(reconciled.reading),
              confidence: 'medium',
              explanation: reconciled.note || result.explanation
            }
          : result;
        console.log(`[OCR Pipeline] Leitura ${finalResult.reading} extraída via ${finalResult.modelName}.`);
        return finalResult;
      }
      lastResult = result;
    }

    return lastResult || {
      success: false,
      reading: null,
      confidence: 'low',
      error: 'Todos os provedores de OCR falharam.',
      provider: 'none',
      modelName: 'None'
    };
  }

  /**
   * Executa dupla checagem (Consenso) somente quando necessário:
   * - Pula a 2ª chamada se confidence === 'high', OU se confidence === 'medium' e a leitura passa na validação de sanidade.
   * - Reduz drasticamente o consumo de tokens em lotes e capturas normais.
   */
  async extractWithDualCheck(
    imageBase64: string,
    utilityType: string = 'luz',
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    const primary = await this.extractMeterReading(imageBase64, utilityType, undefined, context);
    if (!primary.success || primary.reading === null) {
      return primary;
    }

    const sane = this.isReadingSane(primary.reading, context);
    if (primary.confidence === 'high' || (primary.confidence === 'medium' && sane)) {
      return primary;
    }

    // Identifica o segundo motor saudável para cross-validation
    const order: OcrEngineProvider[] = ['gemini', 'openrouter', 'qwen'];
    const secondaryProvider = order.find(p => p !== primary.provider && !this.isProviderInCooldown(p));
    if (!secondaryProvider) {
      return primary;
    }

    try {
      const secondary = await this.extractMeterReading(imageBase64, utilityType, secondaryProvider, context);

      if (secondary.success && secondary.reading !== null) {
        const agreement = Math.abs(primary.reading - secondary.reading) < 0.001;
        const qwenVal = primary.provider === 'qwen' ? primary.reading : (secondary.provider === 'qwen' ? secondary.reading : null);
        const geminiVal = primary.provider === 'gemini' ? primary.reading : (secondary.provider === 'gemini' ? secondary.reading : null);

        return {
          ...primary,
          confidence: agreement ? 'high' : 'medium',
          explanation: agreement
            ? `✓ Consenso confirmado: ${primary.modelName} e ${secondary.modelName} concordam com ${primary.reading}.`
            : `⚠️ Atenção: ${primary.modelName} leu ${primary.reading} e ${secondary.modelName} leu ${secondary.reading}. Confira no mostrador!`,
          dualCheck: {
            performed: true,
            qwenValue: qwenVal,
            geminiValue: geminiVal,
            agreement,
            divergenceNotice: agreement ? undefined : `${primary.modelName}: ${primary.reading} | ${secondary.modelName}: ${secondary.reading}`
          }
        };
      }
    } catch (secErr) {
      console.warn('[OCR DualCheck] Falha na validação secundária, mantendo leitura primária:', secErr);
    }

    return primary;
  }

  /**
   * Extração de medidor com Qwen 3.8 27B via Groq API
   */
  async extractWithQwen(
    cleanBase64: string,
    mimeType: string,
    utilityType: string,
    isFallbackOrContext?: boolean | OcrReadingContext | null,
    maybeContext?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    const isFallback = typeof isFallbackOrContext === 'boolean' ? isFallbackOrContext : false;
    const context = typeof isFallbackOrContext === 'boolean' ? maybeContext : isFallbackOrContext;
    const prompt = this.buildCompactOcrPrompt(utilityType, context);
    const dataUrl = `data:${mimeType};base64,${cleanBase64}`;
    const modelLabel = isFallback ? 'Qwen 3.8 27B (Groq Fallback)' : 'Qwen 3.8 27B (Groq)';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000);

    try {
      const data = await this.callGroq(GROQ_OCR_MODEL, {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        max_tokens: 180
      }, controller.signal);

      const content = data.choices?.[0]?.message?.content || '{}';
      return this.parseOcrModelOutput(content, 'qwen', modelLabel, isFallback);
    } catch (error: unknown) {
      const sanitizedErr = this.sanitizer.sanitizeError(error);
      this.sanitizer.safeLog('warn', 'OCR Groq', 'Falha na chamada ao Qwen 3.8 27B:', sanitizedErr);
      return {
        success: false,
        reading: null,
        confidence: 'low',
        error: sanitizedErr || 'Falha ao processar com Qwen 3.8 27B.',
        provider: 'qwen',
        modelName: modelLabel,
        fallbackUsed: isFallback
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Extração de medidor com OpenRouter (roteador openrouter/free + fallback Vision explícito)
   */
  async extractWithOpenRouter(
    cleanBase64: string,
    mimeType: string,
    utilityType: string,
    isFallback: boolean = false,
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    const prompt = this.buildCompactOcrPrompt(utilityType, context);
    const dataUrl = `data:${mimeType};base64,${cleanBase64}`;
    const modelLabel = isFallback ? 'OpenRouter Free (Fallback)' : 'OpenRouter Free';
    const modelsToTry = [OPENROUTER_OCR_MODEL, OPENROUTER_VISION_FALLBACK_MODEL];

    let lastError = 'Falha ao processar com OpenRouter Free.';
    for (let m = 0; m < modelsToTry.length; m++) {
      const targetModel = modelsToTry[m];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 22000);
      try {
        const data = await this.callOpenRouter(targetModel, {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } }
              ]
            }
          ],
          temperature: 0,
          max_tokens: 350
        }, controller.signal);

        const content = data.choices?.[0]?.message?.content || '{}';
        const label = m === 0 ? modelLabel : `OpenRouter Vision (${targetModel.split('/')[1]})`;
        const parsed = this.parseOcrModelOutput(content, 'openrouter', label, isFallback || m > 0);
        if (parsed.success && parsed.reading !== null) {
          return parsed;
        }
        this.sanitizer.safeLog('warn', 'OCR OpenRouter', `${targetModel} não retornou leitura válida:`, content.slice(0, 200));
        lastError = parsed.error || lastError;
      } catch (error: unknown) {
        const sanitizedErr = this.sanitizer.sanitizeError(error);
        this.sanitizer.safeLog('warn', 'OCR OpenRouter', `Falha na chamada ao ${targetModel}:`, sanitizedErr);
        lastError = sanitizedErr || lastError;
        // Se foi erro de autenticação/rate-limit global (401/402/403/429), não insiste no 2º modelo OpenRouter
        if (/\b(401|402|403|429)\b/.test(sanitizedErr)) {
          break;
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    return {
      success: false,
      reading: null,
      confidence: 'low',
      error: lastError,
      provider: 'openrouter',
      modelName: modelLabel,
      fallbackUsed: isFallback
    };
  }

  /**
   * Extração de medidor com Google Gemini 3.5 Flash-Lite (custo-benefício máximo e baixa latência)
   */
  async extractWithGemini(
    cleanBase64: string,
    mimeType: string,
    utilityType: string,
    isFallback: boolean = false,
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    const modelLabel = isFallback ? 'Gemini 3.5 Flash-Lite (Fallback)' : 'Gemini 3.5 Flash-Lite';
    try {
      const prompt = this.buildCompactOcrPrompt(utilityType, context);
      const imagePart = {
        inlineData: {
          mimeType,
          data: cleanBase64,
        },
      };
      const textPart = { text: prompt };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 22000);
      let rawText = '';
      try {
        rawText = await this.callGemini(
          GEMINI_OCR_MODEL,
          [imagePart, textPart],
          {
            responseMimeType: 'application/json',
            temperature: 0,
            maxOutputTokens: 200
          },
          controller.signal
        );
      } finally {
        clearTimeout(timeout);
      }

      return this.parseOcrModelOutput(rawText, 'gemini', modelLabel, isFallback);
    } catch (error: unknown) {
      const sanitizedErr = this.sanitizer.sanitizeError(error);
      this.sanitizer.safeLog('error', 'OCR Gemini', 'Erro na extração de leitura com Gemini:', sanitizedErr);
      return {
        success: false,
        reading: null,
        confidence: 'low',
        error: sanitizedErr || 'Falha na comunicação com Gemini para leitura do medidor.',
        provider: 'gemini',
        modelName: modelLabel,
        fallbackUsed: isFallback
      };
    }
  }

  /**
   * Sanitiza e normaliza números extraídos por OCR.
   * - Números com ponto (.) ou vírgula (,) no mostrador (ex: "456.567" ou "456,567" ou "1.510")
   *   são interpretados como valor inteiro contínuo (ex: 456567).
   * - Descarte de decimais aplica-se estritamente a dígitos com cor vermelha
   *   identificados pelo modelo no prompt. Dígitos com ponto ou vírgula são
   *   preservados integralmente como número inteiro.
   */
  public parseOcrNumber(rawVal: unknown, detectedDigits?: unknown): number | null {
    return parseOcrReadingNumber(rawVal, detectedDigits);
  }

  async analyzeRateio(data: unknown): Promise<string> {
    try {
      const prompt = `
        Você é um especialista em gestão de shopping centers e eficiência energética.
        Analise os dados de rateio abaixo (custos de Água, Luz ou Gás distribuídos entre lojas).
        Identifique anomalias, lojas com consumo desproporcional à sua área (se fornecida) ou categoria, e sugira ações para economia.
        Use formatação Markdown clara. Seja conciso e profissional.
        
        Dados do Rateio:
        ${JSON.stringify(data, null, 2)}
      `;

      const text = await this.callGemini(GEMINI_OCR_MODEL, [{ text: prompt }]);
      return text || 'Não foi possível gerar a análise.';
    } catch (error) {
      console.error('Erro ao chamar Gemini:', error);
      return 'Erro ao conectar com a IA. Verifique sua chave de API ou tente novamente.';
    }
  }

  /**
   * Usa IA (Gemini ou Groq) como assistente opcional para mapear colunas de planilhas
   * muito desorganizadas ou com nomes fora do padrão.
   * Envia apenas os nomes das colunas e até 6 linhas de amostra.
   */
  async suggestSpreadsheetMapping(
    headers: string[],
    sampleRows: Record<string, unknown>[],
    utilityType: 'luz' | 'agua' | 'gas'
  ): Promise<Record<string, string> | null> {
    if (!headers || headers.length === 0) return null;
    const validHeaders = new Set(headers);
    const trimmedSample = (sampleRows || []).slice(0, 6).map(row => {
      const compact: Record<string, string> = {};
      for (const h of headers) {
        compact[h] = String(row?.[h] ?? '').slice(0, 40);
      }
      return compact;
    });

    const prompt = `Você é um assistente especialista em planilhas de rateio de shopping center (${utilityType.toUpperCase()}).
Receba os cabeçalhos exatos e uma amostra de até 6 linhas e retorne APENAS um objeto JSON válido (sem markdown) mapeando cada campo para o NOME EXATO de um cabeçalho da lista (ou "" se não existir):
Campos permitidos:
- "luc": código da loja/espaço (ex: LUC, SUC, Unidade, 1001/1002)
- "contrato": número de contrato (ex: 20000610)
- "storeName": nome fantasia / lojista
- "meterNumber": número do medidor / hidrômetro
- "prevReading": leitura anterior do medidor
- "reading": leitura ATUAL do medidor (ponteiro atual, NÃO o consumo nem leitura anterior)
- "constant": constante / fator TC do medidor (ex: 1, 40, 50, 1000)
- "virtual": consumo virtual / estimado
- "adjustment": fator de ajuste multiplicativo
- "fluxoCost": recuperação de fluxo (R$)
- "note": observação / anotação de campo

Cabeçalhos disponíveis: ${JSON.stringify(headers)}
Amostra: ${JSON.stringify(trimmedSample)}`;

    const parseSafeJson = (rawText: string): Record<string, string> | null => {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) return null;
      const rawParsed: unknown = JSON.parse(match[0]);
      const validated = SpreadsheetMappingSchema.safeParse(rawParsed);
      if (!validated.success) return null;
      const clean: Record<string, string> = {};
      for (const key of SPREADSHEET_MAPPING_KEYS) {
        const val = validated.data[key];
        clean[key] = validHeaders.has(val) ? val : '';
      }
      return clean;
    };

    try {
      const text = await this.callGemini('gemini-2.5-flash', [{ text: prompt }]);
      const mapped = parseSafeJson(text);
      if (mapped) return mapped;
    } catch (err) {
      console.warn('Gemini mapping fallback falhou, tentando Groq:', err);
    }

    try {
      const payload = await this.callGroq('llama-3.3-70b-versatile', {
        temperature: 0,
        messages: [{ role: 'user', content: prompt }]
      });
      const content = payload?.choices?.[0]?.message?.content || '';
      const mapped = parseSafeJson(content);
      if (mapped) return mapped;
    } catch (err) {
      console.warn('Groq mapping falhou:', err);
    }

    return null;
  }
}

/**
 * Sanitiza e normaliza números extraídos por OCR.
 * - Números com ponto (.) ou vírgula (,) no mostrador (ex: "456.567" ou "456,567" ou "1.510")
 *   são interpretados como valor inteiro contínuo unificado (ex: 456567).
 * - Descarte de frações aplica-se estritamente a dígitos com cor vermelha
 *   filtrados no prompt da IA.
 */
export function parseOcrReadingNumber(rawVal: unknown, detectedDigits?: unknown): number | null {
  // 1. Se detectedDigits tem separador de ponto ou vírgula (ex: "456.567" ou "456,567")
  if (detectedDigits !== undefined && detectedDigits !== null) {
    const digitsStr = String(detectedDigits).trim();
    if (/[\d]+[.,][\d]+/.test(digitsStr)) {
      const cleaned = digitsStr.replace(/[^\d]/g, '');
      if (cleaned) {
        const parsed = parseInt(cleaned, 10);
        if (!isNaN(parsed)) return parsed;
      }
    }
  }

  // 2. Se rawVal for float (ex: 456.567 gerado pelo parser JSON)
  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal) || rawVal < 0) {
      return null;
    }
    if (!Number.isInteger(rawVal)) {
      const floatStr = String(rawVal).replace(/[^\d]/g, '');
      const parsed = parseInt(floatStr, 10);
      if (!isNaN(parsed)) return parsed;
    }
    return rawVal;
  }

  // 3. String de rawVal ou fallback para detectedDigits
  const str = String(rawVal ?? detectedDigits ?? '').trim();
  if (!str) return null;

  // Se a string contiver ponto ou vírgula entre números (ex: "456.567" ou "456,567" ou "1.510")
  if (/[\d]+[.,][\d]+/.test(str)) {
    const cleaned = str.replace(/[^\d]/g, '');
    if (cleaned) {
      const parsed = parseInt(cleaned, 10);
      if (!isNaN(parsed)) return parsed;
    }
  }

  // Extração padrão de números contínuos
  const match = str.match(/\d+/);
  if (match) {
    const parsed = parseInt(match[0], 10);
    return isNaN(parsed) ? null : parsed;
  }

  return null;
}

/**
 * Pós-validação determinística para água e gás:
 * Se o OCR acidentalmente concatenou 1, 2 ou 3 dígitos vermelhos decimais à direita
 * (ex: leu 1354644 quando o mês anterior era 135400, ou 185822 quando era 1850),
 * trunca os dígitos decimais extras quando o valor ajustado fica exatamente na faixa esperada.
 */
export function reconcileExtraRedDigits(
  reading: number,
  utilityType: string,
  context?: OcrReadingContext | null
): { reading: number; adjusted: boolean; note?: string } {
  if (utilityType !== 'agua' && utilityType !== 'gas') {
    return { reading, adjusted: false };
  }
  const prev = context?.previousReading;
  if (typeof prev !== 'number' || !Number.isFinite(prev) || prev < 10) {
    return { reading, adjusted: false };
  }
  if (!Number.isFinite(reading) || reading <= prev * 5) {
    return { reading, adjusted: false };
  }

  const maxExpected = Math.max(prev * 2.5, prev + 500);
  for (const [digits, divisor] of [[1, 10], [2, 100], [3, 1000]] as const) {
    const candidate = Math.floor(reading / divisor);
    if (candidate >= prev && candidate <= maxExpected) {
      return {
        reading: candidate,
        adjusted: true,
        note: `Ajuste automático: ${digits} dígito(s) decimal(is) vermelho(s) removido(s) (${reading} → ${candidate}, anterior: ${prev}).`
      };
    }
  }

  return { reading, adjusted: false };
}
