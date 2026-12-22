import { MeterOcrResult, OcrReadingContext } from '../models';
import {
  OcrRawResponseSchema,
  SPREADSHEET_MAPPING_KEYS,
  SpreadsheetMappingSchema,
} from '../models/schemas/ai.schema';
import { formatContextForPrompt } from './ocr-context';

export type OcrEngineProvider = 'qwen' | 'gemini' | 'openrouter';

/**
 * Prompt compacto de OCR especializado por utilidade (gás, água ou luz).
 * Separa explicitamente blackDigits e redDigits antes de reading para nunca concatenar decimais vermelhos.
 */
export function buildCompactOcrPrompt(utilityType: string, context?: OcrReadingContext | null): string {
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
export function isOcrReadingSane(reading: number | null, context?: OcrReadingContext | null): boolean {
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

/**
 * Interpreta a resposta bruta do modelo OCR em um `MeterOcrResult` estruturado.
 */
export function parseOcrModelOutput(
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
        num = parseOcrReadingNumber(parsed.reading, parsed.detectedDigits);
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
    const val = parseOcrReadingNumber(numMatch[1]);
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

/**
 * Constrói o prompt para sugestão de mapeamento de colunas de planilhas.
 */
export function buildSpreadsheetMappingPrompt(
  headers: string[],
  sampleRows: Record<string, unknown>[],
  utilityType: 'luz' | 'agua' | 'gas'
): string {
  const trimmedSample = (sampleRows || []).slice(0, 6).map(row => {
    const compact: Record<string, string> = {};
    for (const h of headers) {
      compact[h] = String(row?.[h] ?? '').slice(0, 40);
    }
    return compact;
  });

  return `Você é um assistente especialista em planilhas de rateio de shopping center (${utilityType.toUpperCase()}).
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
}

/**
 * Faz o parse e validação segura do JSON de mapeamento de colunas retornado pela IA.
 */
export function parseSpreadsheetMappingJson(
  rawText: string,
  validHeaders: Set<string>
): Record<string, string> | null {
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
}
