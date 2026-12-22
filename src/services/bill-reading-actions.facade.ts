import { Injectable, inject, signal } from '@angular/core';
import { StoreService, isStoreHiddenFromTech } from './store.service';
import { AuthService } from './auth.service';
import { IndexedDbService } from './indexed-db.service';
import { BillOcrPhotoFacade } from './bill-ocr-photo.facade';
import { BillGovernanceFacade } from './bill-governance.facade';
import {
  applySpreadsheetPasteToReadings,
  isBillRowCompleted,
  sanitizeReadingFieldValue
} from './bill-table.helpers';
import { getUtilityUnit } from './bill-calculator.helpers';
import { AnomalyModalData, StoreReading, UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { MeterSwapApplyEvent } from '../components/meter-swap-modal.component';

export interface BillReadingActionsContext {
  getUtilityType: () => UtilityType;
  getSelectedMonth: () => string;
  canEdit: () => boolean;
  canConfigure: () => boolean;
  getTableData: () => BillTableRow[];
  getFieldTableData: () => BillTableRow[];
  getPrevFrequentZeroPending: () => BillTableRow[];
  getReadingsForUtility: (type: UtilityType) => Map<string, StoreReading>;
  replaceReadingsForUtility: (type: UtilityType, updatedMap: Map<string, StoreReading>) => void;
  createDefaultReadingForStore: (storeId: string) => StoreReading;
  markDataLoaded: () => void;
  markPendingLocalEdits: () => void;
  saveBill: () => void;
  flushAutoSave: () => void;
  triggerQuickAutoSave: () => void;
  scheduleZeroReadingSave: () => void;
}

interface PendingReadingChange {
  prev: number;
  next: number;
  luc?: string;
  utilityType: UtilityType;
  month: string;
}

export interface BillReadingActionsDependencies {
  storeService?: StoreService;
  authService?: AuthService;
  indexedDb?: IndexedDbService;
  ocrPhotoFacade?: BillOcrPhotoFacade;
  governanceFacade?: BillGovernanceFacade;
}

function safeInjectOptional<T>(token: new (...args: any[]) => T): T {
  try {
    return inject(token);
  } catch {
    return {} as T;
  }
}

/**
 * Sub-facade dedicada às ações operacionais de leituras:
 * navegação passo a passo, notas/tags, justificativas, edição/colagem,
 * anomalias/rollover, exclusões/visibilidade, sugestão decimal 10× e troca de medidor.
 * Registra trilha de auditoria via BillGovernanceFacade.
 */
@Injectable()
export class BillReadingActionsFacade {
  private storeService = safeInjectOptional(StoreService);
  private authService = safeInjectOptional(AuthService);
  private indexedDb = safeInjectOptional(IndexedDbService);
  private ocrPhotoFacade = safeInjectOptional(BillOcrPhotoFacade);
  private governanceFacade = safeInjectOptional(BillGovernanceFacade);

  private ctx: BillReadingActionsContext | null = null;
  private readonly pendingReadingChanges = new Map<string, PendingReadingChange>();

  readonly stepIndex = signal<number>(0);
  readonly activeNoteStoreId = signal<string | null>(null);
  readonly activeNoteText = signal<string>('');
  readonly showQuickJustifyModal = signal<boolean>(false);
  readonly activeJustifyStore = signal<BillTableRow | null>(null);
  readonly activeAnomalyModal = signal<AnomalyModalData | null>(null);

  configure(ctx: BillReadingActionsContext): void {
    this.ctx = ctx;
  }

  /** Permite injetar mocks em testes unitários isolados sem Angular TestBed. */
  setDependenciesForTest(deps: BillReadingActionsDependencies): void {
    if (deps.storeService) this.storeService = deps.storeService;
    if (deps.authService) this.authService = deps.authService;
    if (deps.indexedDb) this.indexedDb = deps.indexedDb;
    if (deps.ocrPhotoFacade) this.ocrPhotoFacade = deps.ocrPhotoFacade;
    if (deps.governanceFacade) this.governanceFacade = deps.governanceFacade;
  }

  private getActor(): string {
    return this.authService.user()?.email || 'operador';
  }

  private getUnit(): string {
    return this.ctx ? getUtilityUnit(this.ctx.getUtilityType()) : 'kWh';
  }

  // --- STEP NAVIGATION ---
  quickAdjustReading(stepStore: BillTableRow | null, delta: number): void {
    if (!this.ctx?.canEdit() || !stepStore) return;
    const current = Number(stepStore.currentReading) || 0;
    const nextVal = Math.max(0, parseFloat((current + delta).toFixed(4)));
    this.updateDetailedReading(stepStore.storeId, 'reading', nextVal);
    this.onReadingBlur(stepStore.storeId);
  }

  copyPreviousReading(stepStore: BillTableRow | null): void {
    if (!this.ctx?.canEdit() || !stepStore) return;
    const prev = Number(stepStore.prevReading) || 0;
    this.updateDetailedReading(stepStore.storeId, 'reading', prev);
    this.onReadingBlur(stepStore.storeId);
    this.indexedDb.showToast(`🔁 Leitura anterior replicada (${prev}): Consumo 0`);
  }

  nextStep(): void {
    if (!this.ctx) return;
    const total = this.ctx.getFieldTableData().length;
    if (this.stepIndex() < total - 1) {
      this.stepIndex.update(i => i + 1);
    }
  }

  saveAndNextStep(stepStore: BillTableRow | null): void {
    if (!this.ctx || !stepStore) return;

    if (stepStore.validationAlert.hasAlert && !stepStore.anomalyConfirmed && stepStore.isRead) {
      this.openAnomalyModal(stepStore);
      return;
    }

    this.ctx.saveBill();
    this.indexedDb.showToast(`✓ Salvo: ${stepStore.luc} - ${stepStore.storeName}`);

    const list = this.ctx.getFieldTableData();
    const curr = this.stepIndex();
    if (curr < list.length - 1) {
      this.stepIndex.set(curr + 1);
    } else {
      const pendingIdx = list.findIndex(item => !isBillRowCompleted(item));
      if (pendingIdx !== -1) {
        this.stepIndex.set(pendingIdx);
        this.indexedDb.showToast(`🏁 Fim da rota! Saltando para pendente: ${list[pendingIdx].luc}`);
      } else {
        this.indexedDb.showToast('🎉 Parabéns! Todas as lojas da rota foram lidas!');
      }
    }
  }

  prevStep(): void {
    if (this.stepIndex() > 0) {
      this.stepIndex.update(i => i - 1);
    }
  }

  jumpToNextPending(): void {
    if (!this.ctx) return;
    const list = this.ctx.getFieldTableData();
    const current = this.stepIndex();
    const nextIdx = list.findIndex((item, idx) => idx > current && !isBillRowCompleted(item));
    if (nextIdx !== -1) {
      this.stepIndex.set(nextIdx);
      return;
    }
    const wrapIdx = list.findIndex(item => !isBillRowCompleted(item));
    if (wrapIdx !== -1) {
      this.stepIndex.set(wrapIdx);
    }
  }

  setStepIndex(idx: number): void {
    this.stepIndex.set(Number(idx) || 0);
  }

  // --- NOTES & TAGS ---
  openNoteEditor(storeId: string, currentNote?: string): void {
    this.activeNoteStoreId.set(storeId);
    this.activeNoteText.set(currentNote || '');
  }

  closeNoteEditor(): void {
    this.activeNoteStoreId.set(null);
    this.activeNoteText.set('');
  }

  saveNote(storeId: string): void {
    this.updateStoreNote(storeId, this.activeNoteText().trim());
    this.closeNoteEditor();
  }

  applyQuickTag(storeId: string, tag: string): void {
    if (!this.ctx) return;
    const item = this.ctx.getTableData().find(t => t.storeId === storeId);
    const existing = item?.note || '';
    const updated = existing ? `${existing} | ${tag}` : tag;
    this.updateStoreNote(storeId, updated);
  }

  clearNote(storeId: string): void {
    this.updateStoreNote(storeId, '');
  }

  updateStoreNote(storeId: string, noteText: string): void {
    if (!this.ctx || !this.authService.canEditReadings()) return;
    const type = this.ctx.getUtilityType();
    const map = new Map(this.ctx.getReadingsForUtility(type));
    const currentData = map.get(storeId) || this.ctx.createDefaultReadingForStore(storeId);
    map.set(storeId, { ...currentData, note: noteText });
    this.ctx.replaceReadingsForUtility(type, map);
  }

  // --- JUSTIFICATIONS ---
  openQuickJustifyModal(store: BillTableRow): void {
    this.activeJustifyStore.set(store);
    this.showQuickJustifyModal.set(true);
  }

  closeQuickJustifyModal(): void {
    this.showQuickJustifyModal.set(false);
    this.activeJustifyStore.set(null);
  }

  quickJustifyStore(storeId: string, reason: string, replicatePrevReading: boolean = true): void {
    if (!this.ctx || !this.authService.canEditReadings()) return;
    const item = this.ctx.getTableData().find(t => t.storeId === storeId);
    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const prevReading = item?.prevReading || 0;
    const newReading = replicatePrevReading ? prevReading : item?.currentReading || 0;

    const map = new Map(this.ctx.getReadingsForUtility(type));
    const currentData = map.get(storeId) || this.ctx.createDefaultReadingForStore(storeId);
    map.set(storeId, {
      ...currentData,
      reading: newReading,
      anomalyConfirmed: true,
      isJustified: true,
      justificationReason: reason,
      note: `[JUSTIFICADO] ${reason}`
    });
    this.ctx.replaceReadingsForUtility(type, map);

    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'justify',
      utilityType: type,
      month,
      storeId,
      luc: item?.luc,
      field: 'justificationReason',
      previousValue: currentData.reading,
      newValue: newReading,
      reason
    });

    this.ctx.markDataLoaded();
    this.ctx.triggerQuickAutoSave();
    this.closeQuickJustifyModal();
  }

  batchJustifyFrequentZero(): void {
    if (!this.ctx || !this.authService.canEditReadings()) return;
    const pendingFrequent = this.ctx.getPrevFrequentZeroPending();
    if (pendingFrequent.length === 0) return;

    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const actor = this.getActor();
    const map = new Map(this.ctx.getReadingsForUtility(type));

    for (const item of pendingFrequent) {
      const currentData = map.get(item.storeId) || this.ctx.createDefaultReadingForStore(item.storeId);
      const reason = item.learnedReason || 'Loja Fechada / Sem Consumo Recorrente';
      const newReading = item.prevReading || 0;
      map.set(item.storeId, {
        ...currentData,
        reading: newReading,
        anomalyConfirmed: true,
        isJustified: true,
        justificationReason: reason,
        note: `[JUSTIFICADO] ${reason}`
      });
      this.governanceFacade.recordAuditEvent({
        actor,
        action: 'justify',
        utilityType: type,
        month,
        storeId: item.storeId,
        luc: item.luc,
        field: 'justificationReason',
        previousValue: currentData.reading,
        newValue: newReading,
        reason
      });
    }
    this.ctx.replaceReadingsForUtility(type, map);

    this.ctx.markDataLoaded();
    this.ctx.triggerQuickAutoSave();
  }

  // --- READING EDITS, PASTE, DECIMAL FIX & METER SWAP ---
  updateDetailedReading(storeId: string, field: keyof StoreReading, value: unknown): void {
    if (!this.ctx || !this.authService.canEditReadings()) return;
    if (
      this.authService.isTech() &&
      field !== 'reading' &&
      field !== 'note' &&
      field !== 'hasPhoto' &&
      field !== 'photoTimestamp' &&
      field !== 'anomalyConfirmed' &&
      field !== 'isRollover' &&
      field !== 'isJustified' &&
      field !== 'justificationReason'
    ) {
      return;
    }

    this.ctx.markDataLoaded();
    this.ctx.markPendingLocalEdits();

    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const cleanValue = sanitizeReadingFieldValue(field, value, type);

    const map = new Map(this.ctx.getReadingsForUtility(type));
    const currentData = map.get(storeId) || this.ctx.createDefaultReadingForStore(storeId);
    const newData: StoreReading = { ...currentData, [field]: cleanValue };

    if (field === 'reading') {
      const numericNext = Number(cleanValue) || 0;
      const pendingKey = `${type}:${month}:${storeId}`;
      const existing = this.pendingReadingChanges.get(pendingKey);
      const rowLuc = this.ctx.getTableData().find(r => r.storeId === storeId)?.luc;
      this.pendingReadingChanges.set(pendingKey, {
        prev: existing ? existing.prev : currentData.reading,
        next: numericNext,
        luc: existing?.luc || rowLuc,
        utilityType: type,
        month
      });
      newData.anomalyConfirmed = false;
      newData.isRollover = false;
      this.ocrPhotoFacade.syncPhotoReadingValue(storeId, numericNext);
    }

    map.set(storeId, newData);
    this.ctx.replaceReadingsForUtility(type, map);

    if (field === 'reading' && cleanValue === 0) {
      this.ctx.scheduleZeroReadingSave();
    }
  }

  onReadingBlur(storeId: string): void {
    if (!this.ctx) return;
    this.ctx.flushAutoSave();

    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const row = this.ctx.getTableData().find(r => r.storeId === storeId);

    const pendingKey = `${type}:${month}:${storeId}`;
    const pending = this.pendingReadingChanges.get(pendingKey);
    if (pending) {
      this.pendingReadingChanges.delete(pendingKey);
      if (pending.prev !== pending.next) {
        this.governanceFacade.recordAuditEvent({
          actor: this.getActor(),
          action: 'reading_change',
          utilityType: pending.utilityType,
          month: pending.month,
          storeId,
          luc: pending.luc || row?.luc,
          field: 'reading',
          previousValue: pending.prev,
          newValue: pending.next
        });
      }
    }

    if (!row) return;
    if (row.validationAlert.hasAlert && !row.anomalyConfirmed && row.isRead) {
      this.openAnomalyModal(row);
    }
  }

  onPasteCell(event: ClipboardEvent, startStoreId: string, field: keyof StoreReading): void {
    if (!this.ctx || !this.authService.canEditReadings()) return;
    if (this.authService.isTech() && field !== 'reading') return;

    const text = event.clipboardData?.getData('text') || '';
    if (!text.includes('\n') && !text.includes('\r')) return;

    event.preventDefault();
    const type = this.ctx.getUtilityType();
    const updatedMap = applySpreadsheetPasteToReadings({
      clipboardText: text,
      startStoreId,
      field,
      tableData: this.ctx.getTableData(),
      currentReadings: this.ctx.getReadingsForUtility(type)
    });

    if (updatedMap) {
      this.ctx.replaceReadingsForUtility(type, updatedMap);
    }
  }

  applyDecimalTypoFix(storeId: string, suggestedReading: number): void {
    if (!this.ctx || !this.ctx.canEdit()) return;
    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const row = this.ctx.getTableData().find(r => r.storeId === storeId);
    const prevReading = this.ctx.getReadingsForUtility(type).get(storeId)?.reading ?? row?.currentReading ?? 0;
    const sanitizedReading = Number(sanitizeReadingFieldValue('reading', suggestedReading, type)) || 0;

    if (sanitizedReading === prevReading) return;

    this.updateDetailedReading(storeId, 'reading', sanitizedReading);
    this.pendingReadingChanges.delete(`${type}:${month}:${storeId}`);

    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'reading_change',
      utilityType: type,
      month,
      storeId,
      luc: row?.luc,
      field: 'reading',
      previousValue: prevReading,
      newValue: sanitizedReading,
      reason: 'Sugestão decimal 10× aplicada'
    });

    this.ctx.saveBill();
    this.indexedDb.showToast(`⚡ Leitura ajustada pela sugestão 10×: ${prevReading} → ${sanitizedReading}`);
  }

  applyMeterSwap(event: MeterSwapApplyEvent): void {
    if (!this.ctx || !this.ctx.canEdit()) return;
    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const row = this.ctx.getTableData().find(r => r.storeId === event.storeId);

    const map = new Map(this.ctx.getReadingsForUtility(type));
    const currentData = map.get(event.storeId) || this.ctx.createDefaultReadingForStore(event.storeId);
    const existingNote = (currentData.note || '').trim();
    const mergedNote = existingNote ? `${existingNote} | ${event.note}` : event.note;
    const previousSnapshot = {
      reading: currentData.reading,
      constant: currentData.constant,
      virtual: currentData.virtual ?? null
    };

    const updatedReading: StoreReading = {
      ...currentData,
      virtual: event.totalConsumption,
      reading: event.newMeterCurrentReading,
      constant: event.newConstant,
      isRollover: event.newRollover,
      note: mergedNote,
      anomalyConfirmed: true,
      ...(event.adjustment !== undefined ? { adjustment: event.adjustment } : {}),
      ...(event.fcm !== undefined ? { fcm: event.fcm } : {})
    };
    map.set(event.storeId, updatedReading);
    this.pendingReadingChanges.delete(`${type}:${month}:${event.storeId}`);
    this.ocrPhotoFacade.syncPhotoReadingValue(event.storeId, Number(event.newMeterCurrentReading) || 0);
    this.ctx.replaceReadingsForUtility(type, map);

    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'meter_swap',
      utilityType: type,
      month,
      storeId: event.storeId,
      luc: row?.luc,
      field: 'meter_swap',
      previousValue: previousSnapshot,
      newValue: {
        reading: event.newMeterCurrentReading,
        constant: event.newConstant,
        virtual: event.totalConsumption,
        oldMeterFinalReading: event.oldMeterFinalReading,
        newMeterInitialReading: event.newMeterInitialReading,
        ...(event.adjustment !== undefined ? { adjustment: event.adjustment } : {}),
        ...(event.fcm !== undefined ? { fcm: event.fcm } : {})
      },
      reason: mergedNote
    });

    this.ctx.markDataLoaded();
    this.governanceFacade.closeMeterSwapModal();
    this.ctx.triggerQuickAutoSave();
    this.indexedDb.showToast(`🔄 Troca de medidor aplicada (${event.totalConsumption.toFixed(2)} ${this.getUnit()}).`);
  }

  // --- ANOMALIES & ROLLOVER ---
  openAnomalyModal(item: BillTableRow): void {
    this.activeAnomalyModal.set({
      storeId: item.storeId,
      storeName: item.storeName,
      luc: item.luc,
      type: item.validationAlert.type,
      title: item.validationAlert.title,
      message: item.validationAlert.message,
      severity: item.validationAlert.severity,
      currentReading: item.currentReading,
      prevReading: item.prevReading,
      consumption: item.consumption,
      avgConsumption: item.validationAlert.avgConsumption,
      unit: this.getUnit(),
      isConfirmed: !!item.anomalyConfirmed,
      isRollover: !!item.isRollover,
      diffPct: item.validationAlert.diffPct
    });
  }

  confirmAnomaly(storeId: string): void {
    if (!this.ctx) return;
    const row = this.ctx.getTableData().find(r => r.storeId === storeId);
    this.updateDetailedReading(storeId, 'anomalyConfirmed', true);
    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'anomaly_confirm',
      utilityType: this.ctx.getUtilityType(),
      month: this.ctx.getSelectedMonth(),
      storeId,
      luc: row?.luc,
      field: 'anomalyConfirmed',
      previousValue: !!row?.anomalyConfirmed,
      newValue: true
    });
    this.activeAnomalyModal.set(null);
  }

  markRollover(storeId: string): void {
    if (!this.ctx) return;
    const row = this.ctx.getTableData().find(r => r.storeId === storeId);
    this.updateDetailedReading(storeId, 'isRollover', true);
    this.updateDetailedReading(storeId, 'anomalyConfirmed', true);
    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'anomaly_confirm',
      utilityType: this.ctx.getUtilityType(),
      month: this.ctx.getSelectedMonth(),
      storeId,
      luc: row?.luc,
      field: 'isRollover',
      previousValue: !!row?.isRollover,
      newValue: true,
      reason: 'Virada de medidor (rollover) confirmada'
    });
    this.activeAnomalyModal.set(null);
  }

  closeAnomalyModal(): void {
    this.activeAnomalyModal.set(null);
  }

  // --- EXCLUSIONS & VISIBILITY ---
  toggleExcludeFromBill(storeId: string): void {
    if (!this.ctx || !this.ctx.canConfigure()) return;
    const type = this.ctx.getUtilityType();
    const row = this.ctx.getTableData().find(r => r.storeId === storeId);
    const map = new Map(this.ctx.getReadingsForUtility(type));
    const currentData = map.get(storeId) || this.ctx.createDefaultReadingForStore(storeId);
    const prevExcluded = !!currentData.excludedFromBill;
    const nextExcluded = !prevExcluded;
    map.set(storeId, { ...currentData, excludedFromBill: nextExcluded });
    this.ctx.replaceReadingsForUtility(type, map);

    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'exclude_toggle',
      utilityType: type,
      month: this.ctx.getSelectedMonth(),
      storeId,
      luc: row?.luc,
      field: 'excludedFromBill',
      previousValue: prevExcluded,
      newValue: nextExcluded
    });
  }

  toggleHideFromTech(storeId: string): void {
    if (!this.ctx || !this.authService.canConfigureBill()) return;
    const type = this.ctx.getUtilityType();
    const typeLabel = type === 'luz' ? 'Energia' : type === 'agua' ? 'Água' : 'Gás';
    const store = this.storeService.stores().find(s => s.id === storeId);
    const prevHidden = isStoreHiddenFromTech(store, type);
    const willHide = !prevHidden;
    this.storeService.toggleHiddenFromTech(storeId, type);

    this.governanceFacade.recordAuditEvent({
      actor: this.getActor(),
      action: 'hide_tech_toggle',
      utilityType: type,
      month: this.ctx.getSelectedMonth(),
      storeId,
      luc: store?.luc,
      field: 'hiddenFromTech',
      previousValue: prevHidden,
      newValue: willHide
    });

    if (store) {
      this.indexedDb.showToast(
        willHide
          ? `🙈 ${store.luc} - ${store.name} marcada como Só ADM em ${typeLabel} (demais utilidades intactas)`
          : `👁️ ${store.luc} - ${store.name} visível novamente para o Técnico em ${typeLabel}`
      );
    }
  }
}
