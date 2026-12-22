import { Injectable, inject } from '@angular/core';
import { UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { GeminiService } from './gemini.service';
import { SupabaseService } from './supabase.service';

export type AiPreAuditCategory =
  | 'typo'
  | 'leak_or_surge'
  | 'drop_or_rollover'
  | 'missing_photo'
  | 'justified'
  | 'normal_review';

export type AiPreAuditPriority = 'high' | 'medium' | 'low';

export interface AiPreAuditItem {
  storeId: string;
  luc: string;
  storeName: string;
  variation: number;
  costDiff: number;
  category: AiPreAuditCategory;
  categoryLabel: string;
  priority: AiPreAuditPriority;
  diagnosis: string;
  suggestedAction: string;
  hasPhoto: boolean;
  isJustified: boolean;
}

export interface AiPreAuditResult {
  source: 'ai' | 'local_fallback';
  modelLabel: string;
  summary: string;
  items: AiPreAuditItem[];
  analyzedAt: string;
}

export interface AiPreAuditPayload {
  utilityType: UtilityType;
  month: string;
  thresholdPct: number;
  minCostImpact: number;
  rows: BillTableRow[];
}

const AI_PROXY_URL = '/api/ai';
const GEMINI_AUDIT_MODEL = 'gemini-3.5-flash-lite';

export const PRE_AUDIT_CATEGORY_LABELS: Record<AiPreAuditCategory, string> = {
  typo: 'Provável erro de digitação',
  leak_or_surge: 'Possível vazamento / pico',
  drop_or_rollover: 'Queda acentuada / virada',
  missing_photo: 'Falta foto de evidência',
  justified: 'Justificado / em análise',
  normal_review: 'Revisão recomendada'
};

const VALID_CATEGORIES = new Set<AiPreAuditCategory>([
  'typo',
  'leak_or_surge',
  'drop_or_rollover',
  'missing_photo',
  'justified',
  'normal_review'
]);

const PRIORITY_RANK: Record<AiPreAuditPriority, number> = {
  high: 0,
  medium: 1,
  low: 2
};

function sortPreAuditItems(items: AiPreAuditItem[]): AiPreAuditItem[] {
  return [...items].sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    return Math.abs(b.costDiff) - Math.abs(a.costDiff);
  });
}

function normalizePriority(value: unknown, fallback: AiPreAuditPriority): AiPreAuditPriority {
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  return fallback;
}

export function classifyRowLocally(
  row: BillTableRow,
  utilityType: UtilityType
): AiPreAuditItem {
  const costDiff = Number(((row.cost || 0) - (row.prevCost || 0)).toFixed(2));
  const hasNote = !!(row.note && row.note.trim().length > 0);
  const isJustified = !!(row.isJustified || row.anomalyConfirmed || hasNote);

  let category: AiPreAuditCategory = 'normal_review';
  let priority: AiPreAuditPriority = 'medium';
  let diagnosis = `Variação de ${row.variation > 0 ? '+' : ''}${row.variation.toFixed(1)}% em relação ao mês anterior.`;
  let suggestedAction = 'Conferir leitura atual e confirmar com o histórico da loja.';

  if (isJustified) {
    category = 'justified';
    priority = 'low';
    diagnosis = hasNote
      ? `Já possui observação registrada: "${row.note.trim()}".`
      : 'Anomalia/variação já foi justificada ou confirmada.';
    suggestedAction = 'Validar apenas se o impacto em R$ está alinhado ao fechamento.';
  } else if (row.isHugeTypoJump || row.variation > 400 || row.isNegative) {
    category = 'typo';
    priority = 'high';
    diagnosis = row.isNegative
      ? 'Leitura atual menor que a anterior (possível digitação incorreta ou virada de relógio).'
      : `Salto extremo (${row.variation > 0 ? '+' : ''}${row.variation.toFixed(1)}%), típico de dígito extra ou ponto decimal trocado.`;
    suggestedAction = row.hasPhoto
      ? 'Abrir a foto do medidor e comparar dígito por dígito.'
      : 'Solicitar foto do visor ou reconferir presencialmente.';
  } else if (!row.hasPhoto && Math.abs(row.variation) >= 50) {
    category = 'missing_photo';
    priority = 'high';
    diagnosis = `Variação expressiva (${row.variation > 0 ? '+' : ''}${row.variation.toFixed(1)}%) sem foto de comprovação.`;
    suggestedAction = 'Registrar foto do medidor antes do fechamento.';
  } else if (row.variation > 30) {
    category = 'leak_or_surge';
    priority = Math.abs(costDiff) >= 150 || row.variation >= 80 ? 'high' : 'medium';
    diagnosis = utilityType === 'agua'
      ? `Aumento de +${row.variation.toFixed(1)}% no consumo de água — possível vazamento interno ou pico de operação.`
      : utilityType === 'gas'
        ? `Aumento de +${row.variation.toFixed(1)}% no consumo de gás — verificar equipamento, fator ou vazamento.`
        : `Aumento de +${row.variation.toFixed(1)}% no consumo de energia — verificar ar-condicionado, maquinário ou horário estendido.`;
    suggestedAction = row.hasPhoto
      ? 'Conferir foto e notificar/confirmar com o lojista se houve aumento de demanda.'
      : 'Conferir foto/medidor e justificar o motivo do aumento.';
  } else if (row.variation < -30) {
    category = 'drop_or_rollover';
    priority = Math.abs(costDiff) >= 150 || row.variation <= -70 ? 'high' : 'medium';
    diagnosis = row.isRollover
      ? 'Marcada como virada de medidor (rollover), mas com queda percentual relevante.'
      : `Queda de ${row.variation.toFixed(1)}% — pode indicar loja fechada, reforma, medidor travado ou erro de leitura.`;
    suggestedAction = 'Confirmar se a loja operou normalmente e se o medidor não está travado.';
  }

  return {
    storeId: row.storeId,
    luc: row.luc,
    storeName: row.storeName,
    variation: row.variation,
    costDiff,
    category,
    categoryLabel: PRE_AUDIT_CATEGORY_LABELS[category],
    priority,
    diagnosis,
    suggestedAction,
    hasPhoto: row.hasPhoto,
    isJustified
  };
}

export function buildLocalPreAuditFallback(payload: AiPreAuditPayload): AiPreAuditResult {
  const items = sortPreAuditItems(
    payload.rows.map(row => classifyRowLocally(row, payload.utilityType))
  );
  const highCount = items.filter(i => i.priority === 'high').length;
  const noPhotoCount = items.filter(i => !i.hasPhoto).length;
  const summary =
    items.length === 0
      ? 'Nenhuma loja fora da faixa selecionada.'
      : `Análise local de ${items.length} loja(s) fora de ±${payload.thresholdPct}%: ${highCount} de prioridade alta e ${noPhotoCount} sem foto.`;

  return {
    source: 'local_fallback',
    modelLabel: 'Análise Local (regras)',
    summary,
    items,
    analyzedAt: new Date().toISOString()
  };
}

function extractJsonText(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseAiPreAuditJson(
  rawText: string,
  payload: AiPreAuditPayload,
  modelLabel = 'Gemini'
): AiPreAuditResult | null {
  try {
    const parsed = JSON.parse(extractJsonText(rawText));
    if (!parsed || typeof parsed !== 'object') return null;

    const rawItems: unknown[] = Array.isArray((parsed as any).items) ? (parsed as any).items : [];
    const byId = new Map<string, BillTableRow>(payload.rows.map(r => [r.storeId, r]));
    const seen = new Set<string>();
    const items: AiPreAuditItem[] = [];

    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue;
      const storeId = String((entry as any).storeId || '');
      const row = byId.get(storeId);
      if (!row || seen.has(storeId)) continue;
      seen.add(storeId);

      const fallback = classifyRowLocally(row, payload.utilityType);
      const rawCategory = String((entry as any).category || '');
      const category: AiPreAuditCategory = VALID_CATEGORIES.has(rawCategory as AiPreAuditCategory)
        ? (rawCategory as AiPreAuditCategory)
        : fallback.category;

      items.push({
        storeId: row.storeId,
        luc: row.luc,
        storeName: row.storeName,
        variation: row.variation,
        costDiff: fallback.costDiff,
        category,
        categoryLabel: PRE_AUDIT_CATEGORY_LABELS[category],
        priority: normalizePriority((entry as any).priority, fallback.priority),
        diagnosis: typeof (entry as any).diagnosis === 'string' && (entry as any).diagnosis.trim()
          ? (entry as any).diagnosis.trim()
          : fallback.diagnosis,
        suggestedAction: typeof (entry as any).suggestedAction === 'string' && (entry as any).suggestedAction.trim()
          ? (entry as any).suggestedAction.trim()
          : fallback.suggestedAction,
        hasPhoto: row.hasPhoto,
        isJustified: fallback.isJustified
      });
    }

    // Garante que nenhuma loja filtrada fique de fora
    for (const row of payload.rows) {
      if (!seen.has(row.storeId)) {
        items.push(classifyRowLocally(row, payload.utilityType));
      }
    }

    const sorted = sortPreAuditItems(items);
    const summary =
      typeof (parsed as any).summary === 'string' && (parsed as any).summary.trim()
        ? (parsed as any).summary.trim()
        : buildLocalPreAuditFallback(payload).summary;

    return {
      source: 'ai',
      modelLabel,
      summary,
      items: sorted,
      analyzedAt: new Date().toISOString()
    };
  } catch {
    return null;
  }
}

export function buildCompactPreAuditPayloadRows(rows: BillTableRow[]) {
  // Minimização de dados: envia apenas storeId e LUC (sem nome fantasia/contrato para a IA externa).
  return rows.slice(0, 40).map(r => ({
    storeId: r.storeId,
    luc: r.luc,
    prevReading: r.prevReading,
    currentReading: r.currentReading,
    prevConsumption: Number((r.prevConsumption || 0).toFixed(2)),
    consumption: Number((r.consumption || 0).toFixed(2)),
    variationPct: Number((r.variation || 0).toFixed(1)),
    prevCost: Number((r.prevCost || 0).toFixed(2)),
    cost: Number((r.cost || 0).toFixed(2)),
    costDiff: Number(((r.cost || 0) - (r.prevCost || 0)).toFixed(2)),
    hasPhoto: r.hasPhoto,
    isJustified: r.isJustified || r.anomalyConfirmed,
    note: r.note || '',
    isRollover: r.isRollover,
    isHugeTypoJump: r.isHugeTypoJump,
    isNegative: r.isNegative
  }));
}

export function buildJustificationDraft(
  row: BillTableRow,
  utilityType: UtilityType,
  month?: string
): string {
  const unitLabel = utilityType === 'luz' ? 'kWh' : 'm³';
  const utilityLabel = utilityType === 'luz' ? 'energia elétrica' : utilityType === 'agua' ? 'água' : 'gás';
  const diff = (row.cost || 0) - (row.prevCost || 0);
  const diffSign = diff >= 0 ? '+' : '-';
  const varSign = row.variation >= 0 ? '+' : '';
  const period = month ? ` (${month})` : '';
  const photoText = row.hasPhoto ? 'com foto de evidência registrada' : 'sem foto registrada até o momento';
  const absDiff = Math.abs(diff).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  return `Referente ao rateio de ${utilityLabel}${period}, a unidade ${row.luc} (${row.storeName}) apresentou leitura anterior ${row.prevReading} e atual ${row.currentReading}, resultando em consumo de ${(row.consumption || 0).toFixed(2)} ${unitLabel} (${varSign}${row.variation.toFixed(1)}% vs. mês anterior; impacto de ${diffSign}${absDiff}), ${photoText}.`;
}

@Injectable({
  providedIn: 'root'
})
export class AiPreAuditService {
  private geminiService: GeminiService = (() => {
    try {
      return inject(GeminiService);
    } catch {
      return new GeminiService();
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

  async auditHighVariationStores(
    payload: AiPreAuditPayload,
    signal?: AbortSignal
  ): Promise<AiPreAuditResult> {
    if (payload.rows.length === 0) {
      return buildLocalPreAuditFallback(payload);
    }

    const compactRows = buildCompactPreAuditPayloadRows(payload.rows);

    const prompt = [
      'Você é um auditor sênior de rateio de despesas de shopping center.',
      `Analise as lojas abaixo da utilidade "${payload.utilityType}" no mês "${payload.month}" que estão com variação acima de ±${payload.thresholdPct}% (piso mínimo de impacto: R$ ${payload.minCostImpact}).`,
      'Responda APENAS em JSON válido (sem markdown extra), no formato:',
      '{"summary": "resumo executivo em 1 frase curta", "items": [{"storeId": "...", "category": "typo|leak_or_surge|drop_or_rollover|missing_photo|justified|normal_review", "priority": "high|medium|low", "diagnosis": "1 frase objetiva", "suggestedAction": "ação prática curta"}]}',
      `Dados: ${JSON.stringify(compactRows)}`
    ].join('\n');

    const geminiPayload = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    };

    try {
      const localKey = this.geminiService.getSavedGeminiKey();
      const response = localKey
        ? await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_AUDIT_MODEL}:generateContent?key=${encodeURIComponent(localKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(geminiPayload),
              signal
            }
          )
        : await fetch(AI_PROXY_URL, {
            method: 'POST',
            headers: await this.getProxyHeaders(),
            body: JSON.stringify({
              provider: 'gemini',
              model: GEMINI_AUDIT_MODEL,
              payload: geminiPayload
            }),
            signal
          });

      if (!response.ok) {
        return buildLocalPreAuditFallback(payload);
      }

      const data = await response.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
          .join('') || '';

      if (!text) return buildLocalPreAuditFallback(payload);

      return parseAiPreAuditJson(text, payload, 'Gemini Flash-Lite') || buildLocalPreAuditFallback(payload);
    } catch {
      return buildLocalPreAuditFallback(payload);
    }
  }
}
