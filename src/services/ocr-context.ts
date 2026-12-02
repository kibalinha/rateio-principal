import { OcrFeedbackEntry, OcrReadingContext } from '../models';

const MAX_CORRECTIONS = 3;

const intDigits = (n: number) => Math.floor(Math.abs(n)).toString().length;

/**
 * Seleciona o contexto para a leitura de um medidor a partir do histórico de conferências.
 * Prioriza correções da própria loja; completa com correções de outras lojas da mesma utilidade.
 */
export function buildReadingContext(
  entries: OcrFeedbackEntry[],
  params: { storeId: string; utilityType: string; previousReading?: number | null }
): OcrReadingContext {
  const sameUtility = entries.filter(e => e.utilityType === params.utilityType);
  const ofStore = sameUtility.filter(e => e.storeId === params.storeId);

  const newestFirst = (list: OcrFeedbackEntry[]) =>
    [...list].sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt));

  const storeCorrections = newestFirst(ofStore).filter(e => e.wasCorrected);
  const otherCorrections = newestFirst(sameUtility)
    .filter(e => e.storeId !== params.storeId && e.wasCorrected);

  const corrections = [...storeCorrections, ...otherCorrections]
    .slice(0, MAX_CORRECTIONS)
    .map(e => ({
      ocrValue: e.ocrValue,
      finalValue: e.finalValue,
      sameStore: e.storeId === params.storeId
    }));

  const newestOfStore = newestFirst(ofStore);
  const knownType = newestOfStore
    .map(e => e.meterType)
    .find(t => !!t && t !== 'indeterminado');

  const learnedBlackDigits = newestOfStore
    .map(e => e.blackDigitsCount)
    .find(n => typeof n === 'number' && n >= 2 && n <= 8) ?? null;

  const learnedRedDigits = newestOfStore
    .map(e => e.redDigitsCount)
    .find(n => typeof n === 'number' && n >= 1 && n <= 3) ?? null;

  const prev = params.previousReading;
  const hasPrev = typeof prev === 'number' && Number.isFinite(prev) && prev > 0;

  return {
    previousReading: hasPrev ? (prev as number) : null,
    expectedIntDigits: hasPrev ? intDigits(prev as number) : learnedBlackDigits,
    learnedBlackDigits,
    learnedRedDigits,
    meterType: knownType,
    corrections
  };
}

/** Converte o contexto em um bloco de texto para o prompt. Retorna '' se não houver nada útil. */
export function formatContextForPrompt(ctx?: OcrReadingContext | null, utilityType?: string): string {
  if (!ctx) return '';
  const lines: string[] = [];

  if (ctx.previousReading != null) {
    lines.push(
      `- Leitura do mês anterior deste medidor: ${ctx.previousReading} (${ctx.expectedIntDigits} dígitos inteiros). ` +
      `A leitura atual costuma ser maior ou igual a esse valor e ter o mesmo número de dígitos.`
    );
    if (utilityType === 'gas') {
      lines.push(
        `- NÚMEROS VERMELHOS / VÍRGULA EM GÁS: descarte-os totalmente! Todo dígito após a vírgula (,) ou dentro da área/moldura vermelha à direita (mesmo em rolete preto) é fração decimal e NUNCA entra na leitura.`
      );
    } else if (utilityType === 'agua') {
      lines.push(
        `- NÚMEROS VERMELHOS EM ÁGUA: descarte-os totalmente! Todo dígito impresso em tinta vermelha ou em fundo/moldura vermelha à direita é fração decimal e NUNCA entra na leitura.`
      );
    } else {
      lines.push(
        `- NÚMEROS VERMELHOS vs PONTO/VÍRGULA: Se o mostrador tiver dígitos vermelhos (frações decimais), descarte-os totalmente! ` +
        `Porém, se houver ponto ou vírgula entre dígitos normais/pretos (ex: 456.567 ou 456,567), considere o valor inteiro completo (456567).`
      );
    }
  }
  if (ctx.meterType) {
    lines.push(`- Tipo de medidor já identificado nesta loja: ${ctx.meterType}.`);
  }
  if (ctx.learnedBlackDigits != null || ctx.learnedRedDigits != null) {
    const blackPart = ctx.learnedBlackDigits != null ? `${ctx.learnedBlackDigits} dígitos inteiros (pretos)` : '';
    const redPart = ctx.learnedRedDigits != null ? `${ctx.learnedRedDigits} dígitos decimais vermelhos à direita (DESCARTAR)` : '';
    const profile = [blackPart, redPart].filter(Boolean).join(' + ');
    if (profile) {
      lines.push(`- Perfil físico memorizado deste medidor: ${profile}.`);
    }
  }
  if (ctx.corrections?.length) {
    lines.push('- Erros de leitura já corrigidos por técnicos (aprenda com eles):');
    for (const c of ctx.corrections) {
      lines.push(
        `  • ${c.sameStore ? 'neste medidor' : 'em outro medidor'}: a IA leu ${c.ocrValue}, mas o valor correto era ${c.finalValue}.`
      );
    }
  }

  if (!lines.length) return '';

  return [
    'CONTEXTO DESTE MEDIDOR (use APENAS para desambiguar dígitos duvidosos):',
    ...lines,
    'IMPORTANTE: o valor retornado deve vir do que a FOTO mostra. NUNCA copie a leitura anterior nem os exemplos acima; se a foto contradiz o contexto, confie na foto e use confidence "low" ou "medium".'
  ].join('\n');
}
