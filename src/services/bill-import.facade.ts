import { Injectable, inject, signal } from '@angular/core';
import { StoreService } from './store.service';
import { HistoryService } from './history.service';
import { AuthService } from './auth.service';
import { IndexedDbService } from './indexed-db.service';
import { seedPreviousMonthBaselineReadings } from './bill-calculator.helpers';
import { getPreviousMonthString } from './bill-table.helpers';
import { Store, StoreReading, UtilityType } from '../models';
import { ExcelImportSuccessEvent } from '../components/excel-import-modal.component';

export interface BillImportContext {
  getUtilityType: () => UtilityType;
  getSelectedMonth: () => string;
  getActiveStores: () => Store[];
  canConfigure: () => boolean;
  getReadingsForUtility: (type: UtilityType) => Map<string, StoreReading>;
  replaceReadingsForUtility: (type: UtilityType, updatedMap: Map<string, StoreReading>) => void;
  createDefaultReadingForStore: (storeId: string) => StoreReading;
  applyBillSummary: (type: UtilityType, summary: NonNullable<ExcelImportSuccessEvent['billSummary']>) => void;
  saveBill: () => void;
  cancelAutoSaveAndBeginLoading: () => void;
  resetFormValues: (type: UtilityType) => void;
  reloadCurrentSelection: () => void;
}

export interface BillImportDependencies {
  storeService?: StoreService;
  historyService?: HistoryService;
  authService?: AuthService;
  indexedDb?: IndexedDbService;
}

function safeInjectOptional<T>(token: new (...args: any[]) => T): T {
  try {
    return inject(token);
  } catch {
    return {} as T;
  }
}

/**
 * Sub-facade dedicada à importação de planilhas Excel e limpeza mensal de lojas/rateio.
 * Recebe os callbacks do host via configure(ctx), mantendo BillCalculatorFacade enxuto.
 */
@Injectable()
export class BillImportFacade {
  private storeService = safeInjectOptional(StoreService);
  private historyService = safeInjectOptional(HistoryService);
  private authService = safeInjectOptional(AuthService);
  private indexedDb = safeInjectOptional(IndexedDbService);

  private ctx: BillImportContext | null = null;

  readonly showExcelImportModal = signal<boolean>(false);

  configure(ctx: BillImportContext): void {
    this.ctx = ctx;
  }

  /** Permite injetar mocks em testes unitários isolados sem Angular TestBed. */
  setDependenciesForTest(deps: BillImportDependencies): void {
    if (deps.storeService) this.storeService = deps.storeService;
    if (deps.historyService) this.historyService = deps.historyService;
    if (deps.authService) this.authService = deps.authService;
    if (deps.indexedDb) this.indexedDb = deps.indexedDb;
  }

  openExcelImportModal(): void {
    if (!this.authService.canImport()) {
      alert('Apenas administradores podem importar dados em lote.');
      return;
    }
    this.showExcelImportModal.set(true);
  }

  closeExcelImportModal(): void {
    this.showExcelImportModal.set(false);
  }

  onExcelImportApplied(event: ExcelImportSuccessEvent): void {
    if (!this.ctx) return;

    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();

    const ensured = this.storeService.ensureStoresForUtilityImport(
      event.updatedReadings.map(item => ({
        storeId: item.storeId,
        linkExistingStoreId: item.linkExistingStoreId,
        newStore: item.newStore
      })),
      type,
      month
    );

    const currentReadingsMap = new Map(this.ctx.getReadingsForUtility(type));
    const storesById = new Map(this.storeService.stores().map(s => [s.id, s]));
    const prevBaselineToSeed: Array<{ storeId: string; prevReading: number }> = [];
    let updatedCount = 0;

    event.updatedReadings.forEach((item, idx) => {
      const resolvedId = ensured.resolvedIds[idx] || item.storeId;
      if (!resolvedId) return;

      const current = currentReadingsMap.get(resolvedId) || this.ctx!.createDefaultReadingForStore(resolvedId);
      const readingChanged = item.reading !== current.reading;
      const updated: StoreReading = {
        ...current,
        reading: item.reading,
        calculatedConsumption: item.calculatedConsumption,
        ...(readingChanged ? { anomalyConfirmed: false, isRollover: false } : {})
      };

      if (item.constant !== undefined) updated.constant = item.constant;
      if (item.adjustment !== undefined) updated.adjustment = item.adjustment;
      if (item.virtual !== undefined) updated.virtual = item.virtual;
      if (item.adjustmentAdd !== undefined) updated.adjustmentAdd = item.adjustmentAdd;
      if (item.fcm !== undefined) updated.fcm = item.fcm;
      if (item.fluxoCost !== undefined) updated.fluxoCost = item.fluxoCost;
      if (item.note) updated.note = item.note;

      currentReadingsMap.set(resolvedId, updated);
      updatedCount++;

      if (
        event.applyPreviousReadingsBaseline &&
        !item.hasPrevInSystem &&
        item.prevReadingFromSheet &&
        item.prevReadingFromSheet > 0
      ) {
        prevBaselineToSeed.push({ storeId: resolvedId, prevReading: item.prevReadingFromSheet });
      }
    });

    let seededBaselineCount = 0;
    if (prevBaselineToSeed.length > 0) {
      const prevMonth = getPreviousMonthString(month);
      if (prevMonth) {
        const existingPrevBill = this.historyService.getBill(type, prevMonth);
        const seeded = seedPreviousMonthBaselineReadings({
          type,
          existingPrevBill,
          prevBaselineToSeed,
          storesById
        });
        seededBaselineCount = seeded.seededBaselineCount;
        if (seededBaselineCount > 0) {
          this.historyService.saveBill(type, prevMonth, seeded.prevBillToSave);
        }
      }
    }

    this.ctx.replaceReadingsForUtility(type, currentReadingsMap);

    let appliedSummaryInfo = '';
    if (event.billSummary && this.authService.canConfigureBill()) {
      const bs = event.billSummary;
      this.ctx.applyBillSummary(type, bs);
      if (bs.costItems && bs.costItems.length > 0) {
        appliedSummaryInfo += ` + fatura (${bs.costItems.length} ${bs.costItems.length === 1 ? 'item' : 'itens'})`;
      }
    }

    this.closeExcelImportModal();
    this.ctx.saveBill();
    if (ensured.createdCount > 0 || ensured.linkedCount > 0 || updatedCount > 0) {
      void this.storeService.flushSyncToSupabase();
    }

    const extraParts: string[] = [];
    if (ensured.createdCount > 0) extraParts.push(`${ensured.createdCount} criada(s)`);
    if (ensured.linkedCount > 0) extraParts.push(`${ensured.linkedCount} vinculada(s)`);
    if (seededBaselineCount > 0) extraParts.push('base anterior gravada');
    const detailSuffix = extraParts.length > 0 ? ` (${extraParts.join(', ')})` : '';
    this.indexedDb.showToast(`🎉 ${updatedCount} loja(s) importada(s)${detailSuffix}${appliedSummaryInfo} com sucesso!`);
  }

  async confirmClearMonthStores(): Promise<void> {
    if (!this.ctx) return;
    if (!this.ctx.canConfigure()) {
      alert('Apenas administradores podem apagar os dados deste mês com o rateio aberto.');
      return;
    }

    const type = this.ctx.getUtilityType();
    const month = this.ctx.getSelectedMonth();
    const typeLabel = type === 'luz' ? 'Energia/Luz' : type === 'agua' ? 'Água' : 'Gás';
    const count = this.ctx.getActiveStores().length;

    const confirmed = confirm(
      `ATENÇÃO: Deseja apagar todas as lojas de ${typeLabel} do mês de referência ${month}?\n\n` +
        `• Serão apagadas todas as ${count} lojas deste mês específico (${typeLabel} - ${month}).\n` +
        `• Os outros meses e as outras utilidades (Água, Gás, Luz) NÃO serão afetados.\n` +
        `• As lojas continuam salvas no Catálogo Geral.`
    );

    if (!confirmed) return;

    this.ctx.cancelAutoSaveAndBeginLoading();
    this.storeService.clearMonthlyStoreList(type, month);
    this.ctx.resetFormValues(type);
    await this.historyService.clearBillForMonth(type, month);
    await this.storeService.pruneOrphanStores(type);
    await this.storeService.flushSyncToSupabase();
    this.ctx.reloadCurrentSelection();

    this.indexedDb.showToast(`🗑️ Lojas e rateio de ${typeLabel} (${month}) apagados do sistema e do Supabase!`);
  }
}
