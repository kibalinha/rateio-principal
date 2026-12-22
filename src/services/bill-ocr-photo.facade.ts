import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { IndexedDbService } from './indexed-db.service';
import { GeminiService } from './gemini.service';
import { OcrFeedbackService } from './ocr-feedback.service';
import { SupabaseService } from './supabase.service';
import { StoreService } from './store.service';
import { buildReadingContext } from './ocr-context';
import { analyzeAndEnhanceBase64Image } from './ocr-image-processor';
import { getRecommendedProvider } from './ocr-stats';
import {
  MeterOcrResult,
  MeterPhotoRecord,
  OcrPendingConfirmation,
  StoreReading,
  UtilityType
} from '../models';
import { BillTableRow, OcrFeedbackItem } from '../components/bill-subcomponents.types';
import {
  BatchOcrProgress,
  EMPTY_BATCH_PROGRESS,
  OCR_FEEDBACK_PRESETS,
  buildConfirmedStoreIdSet,
  buildOcrFeedbackItem,
  buildPendingOcrEntry,
  buildPhotoDownloadFilename,
  buildPhotoWatermarkText,
  createInitialBatchProgress,
  extractDeletedStoreIdFromRealtimePayload,
  filterBatchOcrCandidates,
  formatInitialOcrModelLabel,
  getNextOcrEngine,
  loadPreviousMonthPhotos,
  mergeLocalAndCloudPhotos,
  reconcileReadingsPhotoMetadata,
  resolveBatchOcrMode,
  runBatchOcrQueue
} from './bill-ocr-batch.helpers';

export type { BatchOcrProgress };

export interface BillOcrPhotoHost {
  getUtilityType: () => UtilityType;
  getSelectedMonth: () => string;
  isLocked: () => boolean;
  getTableData: () => BillTableRow[];
  getReadingsForUtility: (type: UtilityType) => Map<string, StoreReading>;
  replaceReadingsForUtility: (type: UtilityType, updatedMap: Map<string, StoreReading>) => void;
  updateDetailedReading: (storeId: string, field: keyof StoreReading, value: any) => void;
  saveBill: () => void;
}

export interface BillOcrPhotoDependencies {
  indexedDb?: IndexedDbService;
  geminiService?: GeminiService;
  ocrFeedbackService?: OcrFeedbackService;
  supabaseService?: SupabaseService;
  storeService?: StoreService;
  analyzeImage?: typeof analyzeAndEnhanceBase64Image;
  batchDelayMs?: number;
}

/**
 * Facade responsável pela orquestração de fotos de medidores (IndexedDB + Supabase + Realtime),
 * leitura automática por OCR (Qwen/Gemini + dupla checagem + fila em lote),
 * confirmação/feedback de OCR e configuração local de chaves de IA (BYOK).
 */
@Injectable({
  providedIn: 'root'
})
export class BillOcrPhotoFacade implements OnDestroy {
  private indexedDb: IndexedDbService = {} as IndexedDbService;
  private geminiService: GeminiService = {} as GeminiService;
  private ocrFeedbackService: OcrFeedbackService = {} as OcrFeedbackService;
  private supabaseService: SupabaseService = {} as SupabaseService;
  private storeService: StoreService = {} as StoreService;
  private analyzeImage: typeof analyzeAndEnhanceBase64Image = analyzeAndEnhanceBase64Image;
  private batchDelayMs = 350;

  private host: BillOcrPhotoHost | null = null;
  private photoSubscriptionUnsubscribe: (() => void) | null = null;

  // --- METER PHOTO EVIDENCE STATE ---
  readonly meterPhotos = signal<Record<string, MeterPhotoRecord>>({});
  readonly prevMonthPhotos = signal<Record<string, MeterPhotoRecord>>({});
  readonly activePhotoRecord = signal<MeterPhotoRecord | null>(null);
  readonly showPhotoModal = signal<boolean>(false);
  readonly isCapturingPhoto = signal<string | null>(null);
  readonly isConfirmingPhotoDelete = signal<boolean>(false);

  // --- AI API KEY CONFIGURATION MODAL STATE ---
  readonly showAiKeyModal = signal<boolean>(false);
  readonly groqInputKey = signal<string>('');
  readonly geminiInputKey = signal<string>('');
  readonly openRouterInputKey = signal<string>('');
  readonly pendingOcrStoreId = signal<string | null>(null);

  // --- BATCH OCR QUEUE STATE ---
  readonly showBatchOcrModal = signal<boolean>(false);
  readonly isBatchOcrRunning = signal<boolean>(false);
  readonly cancelBatchOcrRequested = signal<boolean>(false);
  readonly batchOcrProgress = signal<BatchOcrProgress>({ ...EMPTY_BATCH_PROGRESS });

  // --- OCR DUAL-ENGINE STATE ---
  readonly isReadingOcr = signal<string | null>(null);
  readonly ocrCurrentModelLabel = signal<string>('Gemini 3.5 Flash-Lite');
  readonly ocrFeedback = signal<Record<string, OcrFeedbackItem>>({});
  readonly ocrPending = signal<Record<string, OcrPendingConfirmation>>({});
  readonly showOcrQuality = signal<boolean>(false);

  constructor() {
    try {
      this.indexedDb = inject(IndexedDbService);
      this.geminiService = inject(GeminiService);
      this.ocrFeedbackService = inject(OcrFeedbackService);
      this.supabaseService = inject(SupabaseService);
      this.storeService = inject(StoreService);
    } catch {
      // Executando fora do contexto de injeção Angular (ex.: testes unitários isolados)
    }
  }

  /** Permite injetar mocks em testes unitários isolados sem Angular TestBed. */
  setDependenciesForTest(deps: BillOcrPhotoDependencies): void {
    if (deps.indexedDb) this.indexedDb = deps.indexedDb;
    if (deps.geminiService) this.geminiService = deps.geminiService;
    if (deps.ocrFeedbackService) this.ocrFeedbackService = deps.ocrFeedbackService;
    if (deps.supabaseService) this.supabaseService = deps.supabaseService;
    if (deps.storeService) this.storeService = deps.storeService;
    if (deps.analyzeImage) this.analyzeImage = deps.analyzeImage;
    if (deps.batchDelayMs !== undefined) this.batchDelayMs = deps.batchDelayMs;
  }

  bindHost(host: BillOcrPhotoHost): void {
    this.host = host;
  }

  private isSelectionActive(type: UtilityType, month: string): boolean {
    return Boolean(this.host && this.host.getUtilityType() === type && this.host.getSelectedMonth() === month);
  }

  private setPhotoInState(storeId: string, photo: MeterPhotoRecord): void {
    this.meterPhotos.update(prev => ({ ...prev, [storeId]: photo }));
    if (this.activePhotoRecord()?.storeId === storeId) {
      this.activePhotoRecord.set(photo);
    }
  }

  private async clearDeletedPhotoFromLocal(type: UtilityType, month: string, storeId: string): Promise<void> {
    await this.indexedDb.deleteMeterPhoto(type, month, storeId);
    if (this.isSelectionActive(type, month)) {
      this.host?.updateDetailedReading(storeId, 'hasPhoto', false);
      this.host?.updateDetailedReading(storeId, 'photoTimestamp', undefined);
    }
  }

  private async applySuccessfulOcrResult(
    storeId: string,
    photo: MeterPhotoRecord,
    ocrResult: MeterOcrResult
  ): Promise<MeterPhotoRecord> {
    this.host?.updateDetailedReading(storeId, 'reading', ocrResult.reading);
    this.registerOcrPending(storeId, ocrResult);

    const updatedPhoto: MeterPhotoRecord = { ...photo, readingValue: ocrResult.reading as number };
    await this.indexedDb.saveMeterPhoto(updatedPhoto);
    if (this.indexedDb.isOnline()) {
      this.supabaseService.syncMeterPhoto(updatedPhoto).catch(() => {});
    }
    return updatedPhoto;
  }

  /**
   * Antes sincronizava chaves de IA via Supabase (legíveis por qualquer cliente).
   * Agora as chaves ficam no servidor (/api/ai); nada é enviado ou baixado.
   */
  initAiKeysSync(): void {}

  /** Inscreve-se em eventos Realtime do Supabase para fotos (inserção, edição e exclusão). */
  subscribeToRealtimePhotos(): void {
    this.unsubscribeRealtimePhotos();
    this.photoSubscriptionUnsubscribe = this.supabaseService.subscribeToPhotos(async (payload) => {
      if (!this.host) return;
      const type = this.host.getUtilityType();
      const month = this.host.getSelectedMonth();

      try {
        const deletedStoreId = extractDeletedStoreIdFromRealtimePayload(payload);
        if (deletedStoreId) {
          if (this.isSelectionActive(type, month)) {
            this.meterPhotos.update(prev => {
              const copy = { ...prev };
              delete copy[deletedStoreId];
              return copy;
            });
          }
          await this.clearDeletedPhotoFromLocal(type, month, deletedStoreId);
        }

        const cloudPhotos = await this.supabaseService.fetchMeterPhotos(type, month);
        if (!this.isSelectionActive(type, month) || cloudPhotos === null) return;

        const { combined, deletedSyncedStoreIds } = mergeLocalAndCloudPhotos(this.meterPhotos(), cloudPhotos);
        for (const storeId of deletedSyncedStoreIds) {
          await this.clearDeletedPhotoFromLocal(type, month, storeId);
        }
        if (!this.isSelectionActive(type, month)) return;
        this.meterPhotos.set(combined);
      } catch (err) {
        console.warn('Erro ao processar evento Realtime de fotos:', err);
      }
    });
  }

  unsubscribeRealtimePhotos(): void {
    if (!this.photoSubscriptionUnsubscribe) return;
    try {
      this.photoSubscriptionUnsubscribe();
    } catch {
      // Ignora erro de teardown
    }
    this.photoSubscriptionUnsubscribe = null;
  }

  destroy(): void {
    this.unsubscribeRealtimePhotos();
  }

  ngOnDestroy(): void {
    this.destroy();
  }

  resetSelectionUi(): void {
    this.showPhotoModal.set(false);
    this.activePhotoRecord.set(null);
    this.isConfirmingPhotoDelete.set(false);
  }

  /**
   * Carrega fotos do mês selecionado e do mês anterior (incluindo retroativas)
   * preservando guardas de corrida assíncrona (`utilityType() === type && selectedMonth() === month`).
   */
  loadPhotosForSelection(
    type: UtilityType,
    month: string,
    prevMonth: string,
    prevMap: Map<string, { reading: number; consumption: number; cost?: number; month?: string }>
  ): Promise<void> {
    this.meterPhotos.set({});
    this.prevMonthPhotos.set({});

    const currentPhotosPromise = this.indexedDb.getMeterPhotosForMonth(type, month).then(async photos => {
      if (!this.isSelectionActive(type, month)) return;
      let combined: Record<string, MeterPhotoRecord> = { ...photos };

      if (this.indexedDb.isOnline()) {
        try {
          const cloudPhotos = await this.supabaseService.fetchMeterPhotos(type, month);
          if (!this.isSelectionActive(type, month)) return;
          if (cloudPhotos !== null) {
            const merged = mergeLocalAndCloudPhotos(photos, cloudPhotos);
            combined = merged.combined;
            for (const sId of merged.deletedSyncedStoreIds) {
              await this.clearDeletedPhotoFromLocal(type, month, sId);
            }
            for (const cp of merged.missingCloudPhotos) {
              await this.indexedDb.saveMeterPhoto({ ...cp, synced: true });
            }
          }
        } catch (e) {
          console.warn('Erro ao carregar fotos da nuvem:', e);
        }
      }

      if (!this.isSelectionActive(type, month)) return;
      this.meterPhotos.set(combined);

      if (this.host) {
        const { updatedMap, metaUpdated } = reconcileReadingsPhotoMetadata(
          this.host.getReadingsForUtility(type),
          combined
        );
        if (metaUpdated && this.isSelectionActive(type, month)) {
          this.host.replaceReadingsForUtility(type, updatedMap);
        }
      }
    }).catch(() => {
      if (this.isSelectionActive(type, month)) this.meterPhotos.set({});
    });

    const prevPhotosPromise = loadPreviousMonthPhotos({
      type,
      prevMonth,
      prevMap,
      isActive: () => this.isSelectionActive(type, month),
      isOnline: () => this.indexedDb.isOnline(),
      getLocalMonthPhotos: (m) => this.indexedDb.getMeterPhotosForMonth(type, m),
      getLocalPhoto: (m, storeId) => this.indexedDb.getMeterPhoto(type, m, storeId),
      fetchCloudMonthPhotos: (m) => this.supabaseService.fetchMeterPhotos(type, m)
    }).then(combinedPrev => {
      if (combinedPrev && this.isSelectionActive(type, month)) {
        this.prevMonthPhotos.set(combinedPrev);
      }
    }).catch(() => {
      if (this.isSelectionActive(type, month)) this.prevMonthPhotos.set({});
    });

    return Promise.all([currentPhotosPromise, prevPhotosPromise]).then(() => undefined);
  }

  /** Mantém o valor da leitura sincronizado na foto associada quando o usuário edita/apaga no campo. */
  syncPhotoReadingValue(storeId: string, cleanValue: number): void {
    const photo = this.meterPhotos()[storeId];
    if (!photo || photo.readingValue === cleanValue) return;

    const updatedPhoto: MeterPhotoRecord = { ...photo, readingValue: cleanValue };
    this.setPhotoInState(storeId, updatedPhoto);
    this.indexedDb.saveMeterPhoto(updatedPhoto).catch(() => {});
    if (this.indexedDb.isOnline()) {
      this.supabaseService.syncMeterPhoto(updatedPhoto).catch(() => {});
    }
  }

  /** Captura, comprime, aplica marca d'água, salva em IndexedDB/Supabase e aciona OCR automático. */
  async onPhotoCaptured(
    event: Event,
    storeId: string,
    storeName: string,
    luc: string,
    currentReading: number
  ): Promise<void> {
    if (!this.host) return;
    const input = event.target as HTMLInputElement;
    if (!input?.files || input.files.length === 0) return;
    const file = input.files[0];
    input.value = '';

    const type = this.host.getUtilityType();
    const month = this.host.getSelectedMonth();
    this.isCapturingPhoto.set(storeId);

    try {
      const compressedBase64 = await this.indexedDb.compressImage(file, {
        maxWidth: 1200,
        maxHeight: 1200,
        quality: 0.72,
        watermarkText: buildPhotoWatermarkText(luc, storeName, type, currentReading)
      });

      const { enhancedDataUrl, quality } = await this.analyzeImage(compressedBase64);
      if (quality.warningMessage) this.indexedDb.showToast(quality.warningMessage);

      const record: MeterPhotoRecord = {
        id: `${type}_${month}_${storeId}`,
        type,
        month,
        storeId,
        storeName,
        luc,
        readingValue: currentReading || 0,
        photoDataUrl: compressedBase64,
        capturedAt: new Date().toISOString(),
        synced: false
      };

      await this.indexedDb.saveMeterPhoto(record);
      if (this.indexedDb.isOnline()) {
        try {
          if (await this.supabaseService.syncMeterPhoto(record)) {
            record.synced = true;
            await this.indexedDb.saveMeterPhoto(record);
          }
        } catch (syncErr) {
          console.warn('Envio imediato ao Supabase pendente (será enviado na reconexão):', syncErr);
        }
      }
      await this.indexedDb.refreshPendingCount();

      if (!this.isSelectionActive(type, month)) return;
      this.setPhotoInState(storeId, { ...record });
      this.host.updateDetailedReading(storeId, 'hasPhoto', true);
      this.host.updateDetailedReading(storeId, 'photoTimestamp', record.capturedAt);

      const isOnline = (typeof navigator !== 'undefined' && navigator.onLine) || this.indexedDb.isOnline();
      if (!isOnline) {
        this.ocrFeedback.update(prev => ({ ...prev, [storeId]: OCR_FEEDBACK_PRESETS.offline }));
        return;
      }

      await this.ensureApiKeysFromCloud();
      if (!this.isSelectionActive(type, month)) return;

      if (!this.geminiService.hasConfiguredApiKey()) {
        this.pendingOcrStoreId.set(storeId);
        await this.openAiKeyModal();
        this.indexedDb.showToast('⚙️ Configure a chave Groq ou Gemini no ícone 🤖 para ativar a IA no celular.');
        this.ocrFeedback.update(prev => ({ ...prev, [storeId]: OCR_FEEDBACK_PRESETS.missingKey }));
        return;
      }

      this.indexedDb.showToast('🤖 Lendo visor do medidor com IA...');
      this.isReadingOcr.set(storeId);
      const ocrCtx = this.buildOcrContext(storeId, type);
      const smartProvider = getRecommendedProvider(this.ocrFeedbackService.entries(), type, ocrCtx?.meterType);
      this.ocrCurrentModelLabel.set(formatInitialOcrModelLabel(smartProvider, undefined, false));

      try {
        const ocrResult = await this.geminiService.extractWithDualCheck(enhancedDataUrl, type, ocrCtx);
        if (!this.isSelectionActive(type, month)) return;

        if (ocrResult.success && ocrResult.reading !== null) {
          const updatedRecord = await this.applySuccessfulOcrResult(storeId, record, ocrResult);
          if (!this.isSelectionActive(type, month)) return;
          this.setPhotoInState(storeId, updatedRecord);
          this.host.saveBill();
        }
        this.ocrFeedback.update(prev => ({
          ...prev,
          [storeId]: buildOcrFeedbackItem(ocrResult, 'capture')
        }));
      } catch (ocrErr) {
        console.error('Falha no pipeline de OCR do medidor:', ocrErr);
        if (this.isSelectionActive(type, month)) {
          this.ocrFeedback.update(prev => ({ ...prev, [storeId]: OCR_FEEDBACK_PRESETS.captureError }));
        }
      } finally {
        if (this.isReadingOcr() === storeId) this.isReadingOcr.set(null);
      }
    } catch (err) {
      console.error('Erro ao processar foto:', err);
    } finally {
      if (this.isCapturingPhoto() === storeId) this.isCapturingPhoto.set(null);
      input.value = '';
    }
  }

  // --- AI API KEY CONFIGURATION ---

  private async ensureApiKeysFromCloud(): Promise<void> {
    // Chaves agora residem no servidor (/api/ai).
  }

  async openAiKeyModal(): Promise<void> {
    this.groqInputKey.set(this.geminiService.getSavedGroqKey());
    this.geminiInputKey.set(this.geminiService.getSavedGeminiKey());
    this.openRouterInputKey.set(this.geminiService.getSavedOpenRouterKey?.() || '');
    this.showAiKeyModal.set(true);
  }

  onAiKeysSaved(keys: { groqKey: string; geminiKey: string; openRouterKey?: string }): void {
    this.groqInputKey.set(keys.groqKey);
    this.geminiInputKey.set(keys.geminiKey);
    if (keys.openRouterKey !== undefined) this.openRouterInputKey.set(keys.openRouterKey);
    this.saveAiKeysAndProceed();
  }

  closeAiKeyModal(): void {
    this.showAiKeyModal.set(false);
    this.pendingOcrStoreId.set(null);
  }

  saveAiKeysAndProceed(): void {
    try {
      this.geminiService.saveApiKeys(this.groqInputKey(), this.geminiInputKey(), this.openRouterInputKey());
      this.showAiKeyModal.set(false);
      this.indexedDb.showToast('✓ Chaves de IA salvas com segurança localmente neste dispositivo!');
      const pendingId = this.pendingOcrStoreId();
      if (pendingId) {
        this.pendingOcrStoreId.set(null);
        void this.runOcrOnPhoto(pendingId);
      }
    } catch (err: any) {
      this.indexedDb.showToast(`⚠️ ${err?.message || 'Erro ao validar formato de chaves'}`);
    }
  }

  // --- SINGLE PHOTO OCR ---

  async runOcrOnPhoto(
    storeId: string,
    forceProvider?: 'auto' | 'qwen' | 'gemini' | 'openrouter',
    customImageDataUrl?: string
  ): Promise<void> {
    if (!this.host) return;
    const effectiveProvider: 'qwen' | 'gemini' | 'openrouter' | undefined = forceProvider === 'auto' ? undefined : forceProvider;
    const type = this.host.getUtilityType();
    const month = this.host.getSelectedMonth();
    const photo = this.meterPhotos()[storeId];
    if (!photo) return;
    const imageToProcess = customImageDataUrl || photo.photoDataUrl;

    if (!this.geminiService.hasConfiguredApiKey()) {
      await this.ensureApiKeysFromCloud();
      if (!this.isSelectionActive(type, month)) return;
    }

    if (!this.geminiService.hasConfiguredApiKey()) {
      this.pendingOcrStoreId.set(storeId);
      await this.openAiKeyModal();
      this.indexedDb.showToast('⚙️ Configure sua chave Groq ou Gemini para ativar a leitura por IA.');
      return;
    }

    const ocrCtx = this.buildOcrContext(storeId, type);
    const smartProvider = effectiveProvider || getRecommendedProvider(this.ocrFeedbackService.entries(), type, ocrCtx?.meterType);

    this.isReadingOcr.set(storeId);
    this.ocrCurrentModelLabel.set(formatInitialOcrModelLabel(smartProvider, effectiveProvider, true));

    try {
      const ocrResult = effectiveProvider
        ? await this.geminiService.extractMeterReading(imageToProcess, type, effectiveProvider, ocrCtx)
        : await this.geminiService.extractWithDualCheck(imageToProcess, type, ocrCtx);

      if (!this.isSelectionActive(type, month)) return;

      if (ocrResult.success && ocrResult.reading !== null) {
        const updatedPhoto = await this.applySuccessfulOcrResult(storeId, photo, ocrResult);
        if (!this.isSelectionActive(type, month)) return;
        this.setPhotoInState(storeId, updatedPhoto);
        this.host.saveBill();
      }
      this.ocrFeedback.update(prev => ({
        ...prev,
        [storeId]: buildOcrFeedbackItem(ocrResult, 'single')
      }));
    } catch {
      if (this.isSelectionActive(type, month)) {
        this.ocrFeedback.update(prev => ({ ...prev, [storeId]: OCR_FEEDBACK_PRESETS.singleError }));
      }
    } finally {
      if (this.isReadingOcr() === storeId) this.isReadingOcr.set(null);
    }
  }

  /** Retorna os IDs de lojas cujas leituras OCR já foram confirmadas no mês/utilidade atual. */
  getConfirmedStoreIds(type: UtilityType, month: string): Set<string> {
    return buildConfirmedStoreIdSet(this.ocrFeedbackService.entries?.() || [], type, month);
  }

  /** Guarda a leitura da IA para o técnico conferir (passo 1 do aprendizado do OCR). */
  registerOcrPending(storeId: string, ocrResult: MeterOcrResult): void {
    const entry = buildPendingOcrEntry(ocrResult);
    if (!entry) return;
    this.ocrPending.update(prev => ({ ...prev, [storeId]: entry }));
  }

  /** Contexto do medidor (leitura anterior + correções passadas) para melhorar a precisão do OCR. */
  buildOcrContext(storeId: string, utilityTypeOverride?: UtilityType) {
    const type = utilityTypeOverride || this.host?.getUtilityType() || 'luz';
    const item = this.host?.getTableData().find(s => s.storeId === storeId);
    return buildReadingContext(this.ocrFeedbackService.entries(), {
      storeId,
      utilityType: type,
      previousReading: item?.prevReading ?? null
    });
  }

  /** Relê a foto com o motor diferente do usado antes. */
  retryOcrWithOtherEngine(storeId: string): Promise<void> {
    return this.runOcrOnPhoto(storeId, getNextOcrEngine(this.ocrPending()[storeId]?.provider));
  }

  /** Técnico confirma (ou corrige no campo) a leitura sugerida pela IA e a correção é registrada. */
  confirmOcrReading(storeId: string, currentValue: number | string | null | undefined): void {
    if (!this.host) return;
    const pending = this.ocrPending()[storeId];
    if (!pending) return;

    const finalValue = Number(currentValue);
    if (currentValue === null || currentValue === undefined || currentValue === '' || !Number.isFinite(finalValue)) {
      this.indexedDb.showToast('⚠️ Informe a leitura antes de confirmar.');
      return;
    }

    const store = this.storeService.stores().find(s => s.id === storeId);
    const entry = this.ocrFeedbackService.record({
      storeId,
      storeName: store?.name || this.meterPhotos()[storeId]?.storeName || storeId,
      utilityType: this.host.getUtilityType(),
      month: this.host.getSelectedMonth(),
      finalValue,
      pending
    });

    const photo = this.meterPhotos()[storeId];
    if (photo && photo.readingValue !== finalValue) {
      const updated = { ...photo, readingValue: finalValue };
      this.indexedDb.saveMeterPhoto(updated).then(() => {
        if (this.indexedDb.isOnline()) this.supabaseService.syncMeterPhoto(updated).catch(() => {});
      }).catch(() => {});
      this.setPhotoInState(storeId, updated);
    }

    this.ocrPending.update(prev => {
      const next = { ...prev };
      delete next[storeId];
      return next;
    });
    this.dismissOcrFeedback(storeId);
    this.host.saveBill();
    this.indexedDb.showToast(
      entry.wasCorrected
        ? `✏️ Correção registrada: IA ${entry.ocrValue} → ${entry.finalValue}`
        : '✓ Leitura confirmada!'
    );
  }

  dismissOcrFeedback(storeId: string): void {
    this.ocrFeedback.update(prev => {
      const next = { ...prev };
      delete next[storeId];
      return next;
    });
  }

  // --- BATCH OCR QUEUE EXECUTION ---

  async openBatchOcrModal(pendingCount: number, totalPhotosCount: number): Promise<void> {
    await this.ensureApiKeysFromCloud();
    if (!this.geminiService.hasConfiguredApiKey()) {
      await this.openAiKeyModal();
      this.indexedDb.showToast('⚙️ Configure sua chave Groq ou Gemini para ativar a leitura por IA.');
      return;
    }
    if (totalPhotosCount === 0) {
      this.indexedDb.showToast('Nenhuma foto capturada neste mês para processar.');
      return;
    }
    this.batchOcrProgress.set(
      createInitialBatchProgress(
        pendingCount > 0 ? pendingCount : totalPhotosCount,
        undefined,
        'Gemini 3.5 Flash-Lite + OpenRouter Free'
      )
    );
    this.showBatchOcrModal.set(true);
  }

  closeBatchOcrModal(): void {
    if (this.isBatchOcrRunning()) return;
    this.showBatchOcrModal.set(false);
  }

  cancelBatchOcr(): void {
    this.cancelBatchOcrRequested.set(true);
  }

  async executeBatchOcr(mode: boolean | 'pending' | 'unconfirmed' | 'all' = false): Promise<void> {
    if (!this.host) return;
    const resolvedMode = resolveBatchOcrMode(mode);
    const type = this.host.getUtilityType();
    const month = this.host.getSelectedMonth();

    if (!this.geminiService.hasConfiguredApiKey()) {
      await this.ensureApiKeysFromCloud();
      if (!this.isSelectionActive(type, month)) return;
    }

    if (!this.geminiService.hasConfiguredApiKey()) {
      await this.openAiKeyModal();
      this.indexedDb.showToast('⚙️ Configure sua chave Groq ou Gemini para ativar a leitura por IA.');
      return;
    }

    if (this.host.isLocked()) {
      this.indexedDb.showToast('🔒 Mês bloqueado para edições.');
      return;
    }

    const confirmedStoreIds = this.getConfirmedStoreIds(type, month);
    const candidates = filterBatchOcrCandidates(this.host.getTableData(), resolvedMode, confirmedStoreIds);
    if (candidates.length === 0) {
      this.indexedDb.showToast('Nenhuma foto pendente encontrada para processamento.');
      return;
    }

    this.isBatchOcrRunning.set(true);
    this.cancelBatchOcrRequested.set(false);
    this.showBatchOcrModal.set(true);
    this.batchOcrProgress.set(createInitialBatchProgress(candidates.length, candidates[0]));

    let outcome = { success: 0, fail: 0, abortedByNavigation: false };
    try {
      outcome = await runBatchOcrQueue(candidates, {
        isActive: () => this.isSelectionActive(type, month),
        isCancelled: () => this.cancelBatchOcrRequested(),
        onCancelToast: (ok) => this.indexedDb.showToast(`⏹️ Fila cancelada pelo usuário. (${ok} leitura(s) salvas)`),
        getCachedPhoto: (storeId) => this.meterPhotos()[storeId],
        loadPhotoFromDisk: (storeId) => this.indexedDb.getMeterPhoto(type, month, storeId),
        cachePhoto: (photo) => this.meterPhotos.update(prev => ({ ...prev, [photo.storeId]: photo })),
        extractReading: (photoDataUrl, storeId) =>
          this.geminiService.extractMeterReading(photoDataUrl, type, undefined, this.buildOcrContext(storeId, type)),
        applySuccess: async (storeId, photo, result) => {
          const updatedPhoto = await this.applySuccessfulOcrResult(storeId, photo, result);
          if (this.isSelectionActive(type, month)) {
            this.meterPhotos.update(prev => ({ ...prev, [storeId]: updatedPhoto }));
          }
        },
        onProgress: (progress) => this.batchOcrProgress.set(progress),
        onProgressCounts: (successCount, failCount) =>
          this.batchOcrProgress.update(p => ({ ...p, successCount, failCount })),
        onRetryStatus: (currentStoreName, currentLuc, currentModel) =>
          this.batchOcrProgress.update(p => ({ ...p, currentStoreName, currentLuc, currentModel })),
        clearCooldowns: () => this.geminiService.clearProviderCooldowns?.(),
        delayMs: this.batchDelayMs
      });
    } finally {
      this.isBatchOcrRunning.set(false);
    }

    if (!outcome.abortedByNavigation && this.isSelectionActive(type, month)) {
      this.host.saveBill();
      this.indexedDb.showToast(
        `⚡ Fila finalizada: ${outcome.success} leitura(s) extraídas com sucesso, ${outcome.fail} não detectadas.`
      );
    }
  }

  // --- PHOTO VIEWER & MANAGEMENT ---

  openPhotoViewer(storeId: string, customRecord?: MeterPhotoRecord): void {
    if (customRecord) {
      this.activePhotoRecord.set(customRecord);
      this.showPhotoModal.set(true);
      return;
    }

    const photo = this.meterPhotos()[storeId];
    if (photo) {
      this.activePhotoRecord.set(photo);
      this.showPhotoModal.set(true);
      return;
    }

    if (!this.host) return;
    const type = this.host.getUtilityType();
    const month = this.host.getSelectedMonth();
    this.indexedDb.getMeterPhoto(type, month, storeId).then(async rec => {
      if (!this.isSelectionActive(type, month)) return;
      if (rec) {
        this.setPhotoInState(storeId, rec);
        this.showPhotoModal.set(true);
      } else if (this.indexedDb.isOnline()) {
        try {
          const cloudPhotos = await this.supabaseService.fetchMeterPhotos(type, month);
          if (!this.isSelectionActive(type, month) || !cloudPhotos?.[storeId]) return;
          const cloudPhoto = cloudPhotos[storeId];
          this.setPhotoInState(storeId, cloudPhoto);
          this.showPhotoModal.set(true);
          await this.indexedDb.saveMeterPhoto(cloudPhoto);
        } catch {}
      }
    }).catch(() => {});
  }

  async syncSinglePhoto(photo: MeterPhotoRecord): Promise<void> {
    if (!this.indexedDb.isOnline()) {
      this.indexedDb.showToast('⚠️ Sem conexão com a internet no momento.');
      return;
    }
    const ok = await this.supabaseService.syncMeterPhoto(photo);
    if (ok) {
      const syncedPhoto: MeterPhotoRecord = { ...photo, synced: true };
      await this.indexedDb.saveMeterPhoto(syncedPhoto);
      if (this.isSelectionActive(photo.type, photo.month)) {
        this.setPhotoInState(photo.storeId, syncedPhoto);
      }
      await this.indexedDb.refreshPendingCount();
      this.indexedDb.showToast(`☁️ Foto de ${photo.luc} enviada ao Supabase com sucesso!`);
    } else {
      this.indexedDb.showToast(`⚠️ Falha ao sincronizar foto de ${photo.luc} com Supabase.`);
    }
  }

  closePhotoViewer(): void {
    this.showPhotoModal.set(false);
    this.activePhotoRecord.set(null);
    this.isConfirmingPhotoDelete.set(false);
  }

  confirmDeletePhoto(storeId: string, storeName?: string): void {
    if (confirm(`Tem certeza que deseja excluir a foto do medidor de ${storeName || 'desta loja'}?`)) {
      void this.removePhoto(storeId);
    }
  }

  async removePhoto(storeId: string): Promise<void> {
    if (!this.host) return;
    const type = this.host.getUtilityType();
    const month = this.host.getSelectedMonth();

    this.closePhotoViewer();
    this.meterPhotos.update(prev => {
      const copy = { ...prev };
      delete copy[storeId];
      return copy;
    });
    this.host.updateDetailedReading(storeId, 'hasPhoto', false);
    this.host.updateDetailedReading(storeId, 'photoTimestamp', undefined);
    this.host.saveBill();

    await this.indexedDb.deleteMeterPhoto(type, month, storeId);
    if (this.indexedDb.isOnline()) {
      await this.supabaseService.deleteMeterPhoto(type, month, storeId).catch(() => {});
    }
    this.indexedDb.showToast('🗑️ Foto excluída com sucesso do dispositivo e da nuvem!');
  }

  downloadActivePhoto(): void {
    const photo = this.activePhotoRecord();
    if (!photo || typeof document === 'undefined') return;
    const a = document.createElement('a');
    a.href = photo.photoDataUrl;
    a.download = buildPhotoDownloadFilename(photo);
    a.click();
  }
}
