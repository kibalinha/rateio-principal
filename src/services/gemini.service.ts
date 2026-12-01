import { Injectable, inject } from '@angular/core';
import { SecuritySanitizerService } from './security-sanitizer.service';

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

export type { MeterOcrResult };

const AI_PROXY_URL = '/api/ai';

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

  constructor() { }

  private getLocalKey(name: 'gemini_api_key' | 'groq_api_key'): string {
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

  getMaskedGroqKey(): string {
    return this.sanitizer.maskKey(this.getSavedGroqKey());
  }

  getMaskedGeminiKey(): string {
    return this.sanitizer.maskKey(this.getSavedGeminiKey());
  }

  saveApiKeys(groqKey?: string, geminiKey?: string) {
    if (typeof localStorage === 'undefined') return;
    const apply = (provider: 'groq' | 'gemini', storageKey: string, raw?: string) => {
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
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', model, payload }),
          signal
        });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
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
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'gemini', model, payload }),
          signal
        });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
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
   * Extrai a leitura numérica de consumo de um medidor.
   * ESTRATÉGIA: Prioriza Qwen 3.8 27B (Groq ultra-rápido) -> caso falhe ou não detecte, usa Gemini 3.8 Flash como fallback.
   */
  async extractMeterReading(
    imageBase64: string,
    utilityType: string = 'luz',
    forceProvider?: 'qwen' | 'gemini',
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
    } else if (imageBase64.includes(';base64,')) {
      const parts = imageBase64.split(';base64,');
      const mimeMatch = parts[0].match(/data:([^;]+)/);
      if (mimeMatch) {
        mimeType = mimeMatch[1];
      }
      cleanBase64 = parts[1];
    }

    // Se forçou Gemini, prioriza Gemini (com fallback para Qwen se falhar e não for estrito)
    if (forceProvider === 'gemini') {
      try {
        const gemResult = await this.extractWithGemini(cleanBase64, mimeType, utilityType, false, context);
        if (gemResult.success && gemResult.reading !== null) return gemResult;
        console.warn('[OCR Pipeline] Gemini não detectou leitura. Acionando Fallback Qwen 3.8 27B...');
        return await this.extractWithQwen(cleanBase64, mimeType, utilityType, context);
      } catch {
        return await this.extractWithQwen(cleanBase64, mimeType, utilityType, context);
      }
    }

    // Se forçou especificamente Qwen
    if (forceProvider === 'qwen') {
      return await this.extractWithQwen(cleanBase64, mimeType, utilityType, context);
    }

    // FLUXO PADRÃO: 1º Qwen 3.8 27B (Groq) -> 2º Fallback Gemini 3.8 Flash
    try {
      console.log('[OCR Pipeline] Tentativa 1: Executando OCR com Qwen 3.8 27B (Groq)...');
      const qwenResult = await this.extractWithQwen(cleanBase64, mimeType, utilityType, context);

      if (qwenResult.success && qwenResult.reading !== null) {
        console.log('[OCR Pipeline] Sucesso com Qwen 3.8 27B:', qwenResult.reading);
        return qwenResult;
      }

      console.warn('[OCR Pipeline] Qwen não identificou leitura válida ou retornou erro. Acionando Fallback Gemini 3.8 Flash...');
      const geminiResult = await this.extractWithGemini(cleanBase64, mimeType, utilityType, true, context);
      return geminiResult;
    } catch (err) {
      console.error('[OCR Pipeline] Erro no Qwen 3.8 27B, acionando Gemini 3.8 Flash Fallback...', err);
      return await this.extractWithGemini(cleanBase64, mimeType, utilityType, true, context);
    }
  }

  /**
   * Executa dupla checagem (Consenso) comparando Qwen e Gemini na mesma foto.
   * Se ambos concordarem, a confiança é elevada para 'high'.
   * Se divergirem, alerta o usuário com os dois valores para conferência rápida.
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

    // Otimização crucial para Mobile: se a leitura já veio com Alta Confiança,
    // não gasta mais 15s de rede móvel fazendo uma segunda chamada desnecessária!
    if (primary.confidence === 'high') {
      return primary;
    }

    // Identifica o segundo motor para cross-validation
    const secondaryProvider = primary.provider === 'qwen' ? 'gemini' : 'qwen';
    try {
      const secondary = await this.extractMeterReading(imageBase64, utilityType, secondaryProvider, context);

      if (secondary.success && secondary.reading !== null) {
        const agreement = Math.abs(primary.reading - secondary.reading) < 0.001;
        const qwenVal = primary.provider === 'qwen' ? primary.reading : secondary.reading;
        const geminiVal = primary.provider === 'gemini' ? primary.reading : secondary.reading;

        return {
          ...primary,
          confidence: agreement ? 'high' : 'medium',
          explanation: agreement
            ? `✓ Consenso confirmado: Qwen e Gemini concordam com ${primary.reading}.`
            : `⚠️ Atenção: Qwen leu ${qwenVal} e Gemini leu ${geminiVal}. Confira no mostrador!`,
          dualCheck: {
            performed: true,
            qwenValue: qwenVal,
            geminiValue: geminiVal,
            agreement,
            divergenceNotice: agreement ? undefined : `Qwen: ${qwenVal} | Gemini: ${geminiVal}`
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
  async extractWithQwen(cleanBase64: string, mimeType: string, utilityType: string, context?: OcrReadingContext | null): Promise<MeterOcrResult> {
    const utilDesc = utilityType === 'luz'
      ? 'energia elétrica (kWh)'
      : utilityType === 'agua'
        ? 'água / hidrômetro (m³)'
        : 'gás canalizado (m³)';

    const prompt = `
Você é um leitor óptico (OCR) industrial de precisão absoluta para medidores de ${utilDesc} em shopping centers.
Analise a foto deste medidor (relógio analógico de roletes mecânicos ou visor digital LCD/LED).

OBJETIVO:
Identificar e extrair o valor numérico acumulado atual de consumo no mostrador principal.
${formatContextForPrompt(context) ? '\n' + formatContextForPrompt(context) + '\n' : ''}
REGRAS OBRIGATÓRIAS DE LEITURA E FORMATAÇÃO:
1. REGRA DE NÚMEROS VERMELHOS (APENAS COR FÍSICA VERMELHA):
   • Em medidores mecânicos/analógicos de água (hidrômetros) ou gás com roletes coloridos, descarte APENAS os dígitos que tiverem fundo VERMELHO ou números impressos em VERMELHO (frações decimais).
   • NUNCA concatene os números vermelhos aos pretos!
     - Exemplo 1: Se o medidor tem roletes pretos "0142" e rolete vermelho "8", a leitura correta é 142 (o dígito vermelho é descartado).
     - Exemplo 2: Se o medidor tem roletes pretos "0452" e roletes vermelhos "78", a leitura correta é 452.
   • A regra de descarte aplica-se EXCLUSIVAMENTE a números com COR VERMELHA no mostrador!

2. REGRA CRÍTICA PARA PONTO (.) OU VÍRGULA (,) NO MOSTRADOR (EX: 456.567):
   • Em medidores de energia elétrica ou visores digitais LCD/LED, números exibidos com ponto ou vírgula (como "456.567", "456,567" ou "123.456") NÃO são frações descartáveis!
   • NUNCA descarte números após o ponto ou vírgula!
   • Considere sempre o VALOR INTEIRO COMPLETO (unificando todos os dígitos):
     - Se o mostrador exibir "456.567", a leitura DEVE ser 456567 (NUNCA descarte o 567 e NUNCA retorne 456).
     - Se o mostrador exibir "456,567", a leitura DEVE ser 456567.
     - Se o mostrador exibir "1.510", a leitura DEVE ser 1510.
     - Se o mostrador exibir "000456.567", a leitura DEVE ser 456567.
   • O campo "reading" DEVE ser o número inteiro puro (exemplo: 456567 ou 1510).

3. IGNORE número de série, ano, modelo, tensão (ex: 220V, 380V), amperagem ou código de barras.

4. Se o rolete mecânico preto estiver entre dois números, use o dígito mais baixo já completado.

5. Responda ESTRITAMENTE em formato JSON com esta estrutura:
{
  "reading": 12345,
  "detectedDigits": "12345",
  "meterType": "digital" | "analogico_rolete" | "analogico_ponteiro" | "indeterminado",
  "confidence": "high" | "medium" | "low",
  "explanation": "Leitura dos dígitos pretos inteiros: 12345 (números vermelhos decimais descartados)"
}

Se o visor estiver ilegível, escuro ou sem medidor visível:
{
  "reading": null,
  "detectedDigits": null,
  "meterType": "indeterminado",
  "confidence": "low",
  "explanation": "Visor do medidor ilegível ou não detectado na foto"
}
`;

    const dataUrl = `data:${mimeType};base64,${cleanBase64}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000); // 22s timeout resiliente para redes móveis 3G/4G/5G

    try {
      const data = await this.callGroq('qwen/qwen3.8-27b', {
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
          temperature: 0.1,
          max_tokens: 300
        }, controller.signal);

      const content = data.choices?.[0]?.message?.content || '{}';
      const cleanJson = content.replace(/```json/gi, '').replace(/```/gi, '').trim();
      const jsonMatch = cleanJson.match(/\{[\s\S]*\}/);
      const rawParsed: unknown = JSON.parse(jsonMatch ? jsonMatch[0] : cleanJson);
      const validated = OcrRawResponseSchema.safeParse(rawParsed);
      const parsed: OcrRawResponse = validated.success ? validated.data : {};

      const num = this.parseOcrNumber(parsed.reading, parsed.detectedDigits);
      const detectedDigits = parsed.detectedDigits != null ? String(parsed.detectedDigits) : (num !== null ? String(num) : null);

      return {
        success: num !== null,
        reading: num,
        detectedDigits,
        meterType: parsed.meterType || 'indeterminado',
        confidence: parsed.confidence || (num !== null ? 'high' : 'low'),
        explanation: parsed.explanation || (num !== null ? `Leitura ${num} extraída com Qwen 3.8 27B.` : 'Leitura não identificada.'),
        provider: 'qwen',
        modelName: 'Qwen 3.8 27B (Groq)',
        fallbackUsed: false
      };

    } catch (error: unknown) {
      const sanitizedErr = this.sanitizer.sanitizeError(error);
      this.sanitizer.safeLog('warn', 'OCR Groq', 'Falha na chamada ao Qwen 3.8 27B:', sanitizedErr);
      return {
        success: false,
        reading: null,
        confidence: 'low',
        error: sanitizedErr || 'Falha ao processar com Qwen 3.8 27B.',
        provider: 'qwen',
        modelName: 'Qwen 3.8 27B (Groq)',
        fallbackUsed: false
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Extração de medidor com Google Gemini 3.8 Flash (Fallback ou Verificação)
   */
  async extractWithGemini(
    cleanBase64: string,
    mimeType: string,
    utilityType: string,
    isFallback: boolean = false,
    context?: OcrReadingContext | null
  ): Promise<MeterOcrResult> {
    try {
      const utilDesc = utilityType === 'luz'
        ? 'energia elétrica (kWh)'
        : utilityType === 'agua'
          ? 'água / hidrômetro (m³)'
          : 'gás canalizado (m³)';

      const prompt = `
Você é um leitor óptico (OCR) industrial de alta precisão para medidores de ${utilDesc} em shopping centers.
Analise a imagem deste medidor (relógio analógico de roletes, ponteiros ou display digital LCD/LED).

OBJETIVO PRINCIPAL:
Identificar e extrair com máxima acurácia o número atual acumulado de consumo exibido no mostrador principal.
${formatContextForPrompt(context) ? '\n' + formatContextForPrompt(context) + '\n' : ''}
REGRAS OBRIGATÓRIAS DE LEITURA E FORMATAÇÃO:
1. REGRA DE NÚMEROS VERMELHOS (APENAS COR FÍSICA VERMELHA):
   • Em medidores mecânicos/analógicos de água (hidrômetros) ou gás com roletes coloridos, descarte APENAS os dígitos que tiverem fundo VERMELHO ou números impressos em VERMELHO (frações decimais).
   • NUNCA concatene os números vermelhos aos pretos!
     - Exemplo 1: Se o medidor tem roletes pretos "0142" e rolete vermelho "8", a leitura correta é 142 (o dígito vermelho é descartado).
     - Exemplo 2: Se o medidor tem roletes pretos "0452" e roletes vermelhos "78", a leitura correta é 452.
   • A regra de descarte aplica-se EXCLUSIVAMENTE a números com COR VERMELHA no mostrador!

2. REGRA CRÍTICA PARA PONTO (.) OU VÍRGULA (,) NO MOSTRADOR (EX: 456.567):
   • Em medidores de energia elétrica ou visores digitais LCD/LED, números exibidos com ponto ou vírgula (como "456.567", "456,567" ou "123.456") NÃO são frações descartáveis!
   • NUNCA descarte números após o ponto ou vírgula!
   • Considere sempre o VALOR INTEIRO COMPLETO (unificando todos os dígitos):
     - Se o mostrador exibir "456.567", a leitura DEVE ser 456567 (NUNCA descarte o 567 e NUNCA retorne 456).
     - Se o mostrador exibir "456,567", a leitura DEVE ser 456567.
     - Se o mostrador exibir "1.510", a leitura DEVE ser 1510.
     - Se o mostrador exibir "000456.567", a leitura DEVE ser 456567.
   • O campo "reading" DEVE ser o número inteiro puro (exemplo: 456567 ou 1510).

3. IGNORE qualquer número de série, ano de fabricação, código de barras, modelo, tensão (ex: 220V, 380V), amperagem ou constante do disco.

4. Se o relógio estiver entre dois números num rolete preto, considere o dígito mais baixo já ultrapassado (regra padrão de leituristas de utilidades).

5. Responda ESTRITAMENTE em formato JSON compatível com:
{
  "reading": 12345,
  "detectedDigits": "12345",
  "meterType": "digital" | "analogico_rolete" | "analogico_ponteiro" | "indeterminado",
  "confidence": "high" | "medium" | "low",
  "explanation": "Identificado no mostrador de roletes pretos inteiros: 12345 (números vermelhos decimais descartados)"
}

Se a imagem estiver sem medidor, com desfoque total ou ilegível:
{
  "reading": null,
  "detectedDigits": null,
  "meterType": "indeterminado",
  "confidence": "low",
  "explanation": "Display do medidor ilegível ou não detectado na foto"
}
`;

      const imagePart = {
        inlineData: {
          mimeType,
          data: cleanBase64,
        },
      };

      const textPart = {
        text: prompt,
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 22000);
      let rawText = '';
      try {
        rawText = await this.callGemini(
          'gemini-3.8-flash',
          [imagePart, textPart],
          { responseMimeType: 'application/json' },
          controller.signal
        );
      } finally {
        clearTimeout(timeout);
      }
      const cleanJson = rawText.replace(/```json/gi, '').replace(/```/gi, '').trim();

      try {
        const rawParsed: unknown = JSON.parse(cleanJson);
        const validated = OcrRawResponseSchema.safeParse(rawParsed);
        if (!validated.success) {
          throw new Error('Resposta OCR Gemini fora do schema esperado');
        }
        const parsed = validated.data;
        const num = this.parseOcrNumber(parsed.reading, parsed.detectedDigits);
        const detectedDigits = parsed.detectedDigits != null ? String(parsed.detectedDigits) : (num !== null ? String(num) : null);

        return {
          success: num !== null,
          reading: num,
          detectedDigits,
          meterType: parsed.meterType || 'indeterminado',
          confidence: parsed.confidence || (num !== null ? 'medium' : 'low'),
          explanation: parsed.explanation || (num !== null ? `Leitura ${num} extraída com sucesso pelo Gemini.` : 'Leitura não identificada.'),
          provider: 'gemini',
          modelName: isFallback ? 'Gemini 3.8 Flash (Fallback)' : 'Gemini 3.8 Flash',
          fallbackUsed: isFallback
        };
      } catch (e) {
        // Fallback: extração por regex caso o JSON esteja com formatação residual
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
              explanation: `Leitura aproximada detectada pelo Gemini: ${val}`,
              provider: 'gemini',
              modelName: isFallback ? 'Gemini 3.8 Flash (Fallback)' : 'Gemini 3.8 Flash',
              fallbackUsed: isFallback
            };
          }
        }
        return {
          success: false,
          reading: null,
          confidence: 'low',
          error: 'Não foi possível interpretar a resposta da IA Gemini.',
          provider: 'gemini',
          modelName: isFallback ? 'Gemini 3.8 Flash (Fallback)' : 'Gemini 3.8 Flash',
          fallbackUsed: isFallback
        };
      }

    } catch (error: unknown) {
      const sanitizedErr = this.sanitizer.sanitizeError(error);
      this.sanitizer.safeLog('error', 'OCR Gemini', 'Erro na extração de leitura com Gemini:', sanitizedErr);
      return {
        success: false,
        reading: null,
        confidence: 'low',
        error: sanitizedErr || 'Falha na comunicação com Gemini para leitura do medidor.',
        provider: 'gemini',
        modelName: isFallback ? 'Gemini 3.8 Flash (Fallback)' : 'Gemini 3.8 Flash',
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

      const text = await this.callGemini('gemini-3.8-flash', [{ text: prompt }]);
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
