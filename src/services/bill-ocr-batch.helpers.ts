import {
  MeterOcrResult,
  MeterPhotoRecord,
  OcrPendingConfirmation,
  StoreReading,
  UtilityType
} from '../models';
import { BillTableRow, OcrFeedbackItem } from '../components/bill-subcomponents.types';

export interface BatchOcrProgress {
  current: number;
  total: number;
  progressPct: number;
  currentStoreName: string;
  currentLuc: string;
  successCount: number;
  failCount: number;
  currentModel: string;
}

export type BatchOcrMode = 'pending' | 'unconfirmed' | 'all';

export interface OcrFeedbackEntryLike {
  utilityType: UtilityType;
  month: string;
  storeId: string;
}

export interface BatchOcrRateLimitedRetry {
  storeItem: BillTableRow;
  photo: MeterPhotoRecord;
}

export const OCR_FEEDBACK_PRESETS: Record<'offline' | 'missingKey' | 'captureError' | 'singleError', OcrFeedbackItem> = {
  offline: {
    success: true,
    message: 'Foto salva no IndexedDB! Em modo offline, digite a leitura manualmente.',
    confidence: 'medium',
    provider: 'none',
    modelName: 'Offline IndexedDB'
  },
  missingKey: {
    success: false,
    message: 'Chave de IA não configurada. Configure a chave no ícone 🤖 no topo para ativar a leitura automática.',
    confidence: 'low',
    provider: 'none',
    modelName: 'Sem chave configurada'
  },
  captureError: {
    success: false,
    message: 'Erro ao consultar o serviço de IA. Foto salva localmente; digite a leitura ou tente novamente.',
    confidence: 'low',
    provider: 'none',
    modelName: 'Erro'
  },
  singleError: {
    success: false,
    message: 'Erro na comunicação com o serviço de IA para leitura.',
    provider: 'none',
    modelName: 'Error'
  }
};

export const EMPTY_BATCH_PROGRESS: BatchOcrProgress = {
  current: 0,
  total: 0,
  progressPct: 0,
  currentStoreName: '',
  currentLuc: '',
  successCount: 0,
  failCount: 0,
  currentModel: ''
};

export function resolveBatchOcrMode(mode: boolean | BatchOcrMode): BatchOcrMode {
  return mode === true ? 'all' : mode === false ? 'pending' : mode;
}

export function buildConfirmedStoreIdSet(
  entries: ReadonlyArray<OcrFeedbackEntryLike>,
  type: UtilityType,
  month: string
): Set<string> {
  return new Set(
    entries
      .filter(e => e.utilityType === type && e.month === month)
      .map(e => e.storeId)
  );
}

export function filterBatchOcrCandidates(
  rows: ReadonlyArray<BillTableRow>,
  mode: BatchOcrMode,
  confirmedStoreIds: ReadonlySet<string>
): BillTableRow[] {
  return rows.filter(s => {
    if (!s.hasPhoto) return false;
    if (mode === 'all') return true;
    if (mode === 'unconfirmed') return !confirmedStoreIds.has(s.storeId);
    return !s.isRead || s.currentReading === 0;
  });
}

export function isRateLimitOcrError(error?: string | null): boolean {
  return Boolean(error && /429|rate[\s_-]?limit|quota/i.test(error));
}

export function getBatchOcrItemDelayMs(totalCandidates: number, baseDelayMs: number): number {
  if (baseDelayMs <= 0) return 0;
  return totalCandidates > 12 && baseDelayMs === 350 ? 2200 : baseDelayMs;
}

export function createInitialBatchProgress(
  total: number,
  firstCandidate?: BillTableRow,
  currentModel: string = 'Gemini 3.5 Flash-Lite / OpenRouter Free'
): BatchOcrProgress {
  return {
    current: 0,
    total,
    progressPct: 0,
    currentStoreName: firstCandidate?.storeName || '',
    currentLuc: firstCandidate?.luc || '',
    successCount: 0,
    failCount: 0,
    currentModel
  };
}

export function formatOcrModelLabel(provider?: string, fallbackUsed?: boolean): string {
  if (provider === 'openrouter') return '🌐 OpenRouter Free';
  if (provider === 'qwen') return '⚡ Qwen 3.8 27B (Groq)';
  return fallbackUsed ? '🤖 Gemini 3.5 Flash-Lite (Fallback)' : '🤖 Gemini 3.5 Flash-Lite';
}

export function formatInitialOcrModelLabel(
  smartProvider: string,
  effectiveProvider?: 'qwen' | 'gemini' | 'openrouter',
  isSingleRun: boolean = false
): string {
  if (effectiveProvider === 'gemini') return 'Gemini 3.5 Flash-Lite';
  if (effectiveProvider === 'openrouter') return 'OpenRouter Free';
  if (effectiveProvider === 'qwen') return 'Qwen 3.8 27B (Groq)';
  if (smartProvider === 'gemini') {
    return isSingleRun ? 'Gemini 3.5 Flash-Lite (Recomendado)' : 'Gemini 3.5 Flash-Lite';
  }
  if (!isSingleRun && smartProvider === 'qwen') {
    return 'Qwen 3.8 27B (Groq)';
  }
  return 'Gemini 3.5 Flash-Lite + OpenRouter Free';
}

export function buildPendingOcrEntry(ocrResult: MeterOcrResult): OcrPendingConfirmation | null {
  if (ocrResult.reading === null) return null;
  return {
    ocrValue: ocrResult.reading,
    detectedDigits: ocrResult.detectedDigits ?? null,
    blackDigitsCount: ocrResult.blackDigitsCount ?? null,
    redDigitsCount: ocrResult.redDigitsCount ?? null,
    meterType: ocrResult.meterType,
    confidence: ocrResult.confidence,
    provider: ocrResult.provider,
    modelName: ocrResult.modelName,
    fallbackUsed: ocrResult.fallbackUsed,
    dualCheck: ocrResult.dualCheck
  };
}

export function buildOcrFeedbackItem(
  ocrResult: MeterOcrResult,
  context: 'capture' | 'single'
): OcrFeedbackItem {
  if (ocrResult.success && ocrResult.reading !== null) {
    const modelDesc = formatOcrModelLabel(ocrResult.provider, ocrResult.fallbackUsed);
    const message = context === 'capture'
      ? `${modelDesc}: Leitura ${ocrResult.reading} preenchida automaticamente!`
      : `${modelDesc}: Leitura ${ocrResult.reading} detectada (${ocrResult.confidence === 'high' ? 'Alta Confiança' : 'Média'})!`;
    return {
      success: true,
      message,
      reading: ocrResult.reading,
      confidence: ocrResult.confidence,
      explanation: ocrResult.explanation,
      provider: ocrResult.provider,
      modelName: ocrResult.modelName,
      fallbackUsed: ocrResult.fallbackUsed
    };
  }

  const fallbackMessage = context === 'capture'
    ? 'A IA não identificou com nitidez os números do visor. Você pode digitar manualmente.'
    : 'Não foi possível detectar os dígitos do mostrador nesta foto.';

  return {
    success: false,
    message: ocrResult.explanation || ocrResult.error || fallbackMessage,
    confidence: ocrResult.confidence,
    provider: ocrResult.provider,
    modelName: ocrResult.modelName
  };
}

export function getNextOcrEngine(currentProvider?: string): 'qwen' | 'gemini' | 'openrouter' {
  if (currentProvider === 'gemini') return 'openrouter';
  if (currentProvider === 'openrouter') return 'qwen';
  return 'gemini';
}

export function buildPhotoWatermarkText(
  luc: string,
  storeName: string,
  type: UtilityType,
  currentReading: number
): string {
  const utilLabel = type === 'luz' ? 'Luz' : type === 'agua' ? 'Água' : 'Gás';
  return `${luc} • ${storeName} • ${utilLabel} • Leitura: ${currentReading || 0}`;
}

export function buildPhotoDownloadFilename(photo: MeterPhotoRecord): string {
  return `Evidencia_Medidor_${photo.type.toUpperCase()}_${photo.month}_${photo.luc}.jpg`;
}

export function extractDeletedStoreIdFromRealtimePayload(payload: any): string | null {
  if (payload?.eventType !== 'DELETE' || !payload.old) return null;
  const deletedId = String(payload.old.id || '');
  return payload.old.store_id || (deletedId ? deletedId.split('_')[2] : null) || null;
}

export function mergeLocalAndCloudPhotos(
  localPhotos: Record<string, MeterPhotoRecord>,
  cloudPhotos: Record<string, MeterPhotoRecord>
): {
  combined: Record<string, MeterPhotoRecord>;
  deletedSyncedStoreIds: string[];
  missingCloudPhotos: MeterPhotoRecord[];
} {
  const combined: Record<string, MeterPhotoRecord> = { ...cloudPhotos };
  const deletedSyncedStoreIds: string[] = [];

  for (const [storeId, photo] of Object.entries(localPhotos)) {
    if (!photo.synced && !cloudPhotos[storeId]) {
      combined[storeId] = photo;
    } else if (photo.synced && !cloudPhotos[storeId]) {
      deletedSyncedStoreIds.push(storeId);
    }
  }

  const missingCloudPhotos = Object.values(cloudPhotos).filter(cp => !localPhotos[cp.storeId]);
  return { combined, deletedSyncedStoreIds, missingCloudPhotos };
}

export function reconcileReadingsPhotoMetadata(
  currentReadings: Map<string, StoreReading>,
  photos: Record<string, MeterPhotoRecord>
): { updatedMap: Map<string, StoreReading>; metaUpdated: boolean } {
  let metaUpdated = false;
  const updatedMap = new Map(currentReadings);

  for (const [storeId, photo] of Object.entries(photos)) {
    const curReading = updatedMap.get(storeId);
    if (curReading && (!curReading.hasPhoto || curReading.photoTimestamp !== photo.capturedAt)) {
      updatedMap.set(storeId, {
        ...curReading,
        hasPhoto: true,
        photoTimestamp: photo.capturedAt
      });
      metaUpdated = true;
    }
  }

  return { updatedMap, metaUpdated };
}

export interface BatchOcrRunnerCallbacks {
  isActive: () => boolean;
  isCancelled: () => boolean;
  onCancelToast: (successCount: number) => void;
  getCachedPhoto: (storeId: string) => MeterPhotoRecord | undefined;
  loadPhotoFromDisk: (storeId: string) => Promise<MeterPhotoRecord | null>;
  cachePhoto: (photo: MeterPhotoRecord) => void;
  extractReading: (photoDataUrl: string, storeId: string) => Promise<MeterOcrResult>;
  applySuccess: (storeId: string, photo: MeterPhotoRecord, result: MeterOcrResult) => Promise<void>;
  onProgress: (progress: BatchOcrProgress) => void;
  onProgressCounts: (successCount: number, failCount: number) => void;
  onRetryStatus: (currentStoreName: string, currentLuc: string, currentModel: string) => void;
  clearCooldowns: () => void;
  delayMs: number;
}

export async function runBatchOcrQueue(
  candidates: ReadonlyArray<BillTableRow>,
  callbacks: BatchOcrRunnerCallbacks
): Promise<{ success: number; fail: number; abortedByNavigation: boolean }> {
  let success = 0;
  let fail = 0;
  let abortedByNavigation = false;
  const total = candidates.length;
  const rateLimitedRetries: BatchOcrRateLimitedRetry[] = [];

  for (let i = 0; i < total; i++) {
    if (!callbacks.isActive()) {
      abortedByNavigation = true;
      break;
    }
    if (callbacks.isCancelled()) {
      callbacks.onCancelToast(success);
      break;
    }

    const storeItem = candidates[i];
    let photo = callbacks.getCachedPhoto(storeItem.storeId);

    if (!photo) {
      const diskRec = await callbacks.loadPhotoFromDisk(storeItem.storeId);
      if (!callbacks.isActive()) {
        abortedByNavigation = true;
        break;
      }
      if (diskRec) {
        photo = diskRec;
        callbacks.cachePhoto(diskRec);
      }
    }

    callbacks.onProgress({
      current: i + 1,
      total,
      progressPct: Math.round(((i + 1) / total) * 100),
      currentStoreName: storeItem.storeName,
      currentLuc: storeItem.luc,
      successCount: success,
      failCount: fail,
      currentModel: 'Gemini 3.5 Flash-Lite + OpenRouter Free'
    });

    if (photo && photo.photoDataUrl) {
      try {
        const ocrResult = await callbacks.extractReading(photo.photoDataUrl, storeItem.storeId);
        if (!callbacks.isActive()) {
          abortedByNavigation = true;
          break;
        }
        if (ocrResult.success && ocrResult.reading !== null) {
          await callbacks.applySuccess(storeItem.storeId, photo, ocrResult);
          success++;
        } else {
          fail++;
          if (isRateLimitOcrError(ocrResult.error)) {
            rateLimitedRetries.push({ storeItem, photo });
          }
        }
      } catch {
        fail++;
      }
    } else {
      fail++;
    }

    callbacks.onProgressCounts(success, fail);

    const itemDelay = getBatchOcrItemDelayMs(total, callbacks.delayMs);
    if (i < total - 1 && itemDelay > 0) {
      await new Promise(r => setTimeout(r, itemDelay));
    }
  }

  // Segunda passada automática para fotos que bateram em 429 (rate limit / 15 RPM)
  if (!abortedByNavigation && !callbacks.isCancelled() && rateLimitedRetries.length > 0) {
    if (callbacks.delayMs > 0) {
      for (let sec = 62; sec > 0; sec--) {
        if (!callbacks.isActive()) {
          abortedByNavigation = true;
          break;
        }
        if (callbacks.isCancelled()) break;
        callbacks.onRetryStatus(
          `Reprocessando ${rateLimitedRetries.length} foto(s) após limite de cota`,
          '429',
          `Aguardando cota liberar... ${sec}s`
        );
        await new Promise(r => setTimeout(r, 1000));
      }
    }

    if (!abortedByNavigation && !callbacks.isCancelled()) {
      callbacks.clearCooldowns();
      for (let r = 0; r < rateLimitedRetries.length; r++) {
        if (!callbacks.isActive()) {
          abortedByNavigation = true;
          break;
        }
        if (callbacks.isCancelled()) break;

        const { storeItem, photo } = rateLimitedRetries[r];
        callbacks.onRetryStatus(
          `${storeItem.storeName} (Retentativa ${r + 1}/${rateLimitedRetries.length})`,
          storeItem.luc,
          'Gemini 3.5 Flash-Lite (Retentativa 429)'
        );

        try {
          const retryRes = await callbacks.extractReading(photo.photoDataUrl, storeItem.storeId);
          if (!callbacks.isActive()) {
            abortedByNavigation = true;
            break;
          }
          if (retryRes.success && retryRes.reading !== null) {
            await callbacks.applySuccess(storeItem.storeId, photo, retryRes);
            success++;
            fail = Math.max(0, fail - 1);
            callbacks.onProgressCounts(success, fail);
          }
        } catch {
          // Mantém como falha
        }

        if (r < rateLimitedRetries.length - 1 && callbacks.delayMs > 0) {
          await new Promise(rsv => setTimeout(rsv, 2200));
        }
      }
    }
  }

  return { success, fail, abortedByNavigation };
}

export async function loadPreviousMonthPhotos(params: {
  type: UtilityType;
  prevMonth: string;
  prevMap: Map<string, { reading: number; consumption: number; cost?: number; month?: string }>;
  isActive: () => boolean;
  isOnline: () => boolean;
  getLocalMonthPhotos: (month: string) => Promise<Record<string, MeterPhotoRecord>>;
  getLocalPhoto: (month: string, storeId: string) => Promise<MeterPhotoRecord | null | undefined>;
  fetchCloudMonthPhotos: (month: string) => Promise<Record<string, MeterPhotoRecord> | null>;
}): Promise<Record<string, MeterPhotoRecord> | null> {
  const prevPhotos = await params.getLocalMonthPhotos(params.prevMonth);
  if (!params.isActive()) return null;

  let combinedPrev: Record<string, MeterPhotoRecord> = { ...prevPhotos };
  if (params.isOnline()) {
    try {
      const cloudPrev = await params.fetchCloudMonthPhotos(params.prevMonth);
      if (!params.isActive()) return null;
      if (cloudPrev) combinedPrev = { ...cloudPrev, ...combinedPrev };
    } catch {
      // Ignora falha temporária na nuvem para fotos anteriores
    }
  }

  for (const [storeId, prevInfo] of params.prevMap.entries()) {
    if (!params.isActive()) return null;
    if (prevInfo.month && prevInfo.month !== params.prevMonth && !combinedPrev[storeId]) {
      try {
        const olderPhoto = await params.getLocalPhoto(prevInfo.month, storeId);
        if (olderPhoto) {
          combinedPrev[storeId] = olderPhoto;
        } else if (params.isOnline()) {
          const cloudPhotosOlder = await params.fetchCloudMonthPhotos(prevInfo.month);
          if (cloudPhotosOlder?.[storeId]) combinedPrev[storeId] = cloudPhotosOlder[storeId];
        }
      } catch {
        // Ignora falha individual
      }
    }
  }

  return params.isActive() ? combinedPrev : null;
}
