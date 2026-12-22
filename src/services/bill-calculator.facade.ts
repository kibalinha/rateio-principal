import { Injectable, inject, signal, computed, effect, untracked } from '@angular/core';
import { StoreService, generateUUID, isStoreHiddenFromTech } from './store.service';
import { HistoryService } from './history.service';
import { AuthService } from './auth.service';
import { IndexedDbService } from './indexed-db.service';
import { ApportionmentEngineService, parsePtBrNumber, formatPtBrInput, roundCurrency } from './apportionment-engine.service';
import { BillOcrPhotoFacade } from './bill-ocr-photo.facade';
import { BillExportFacade, BillExportSnapshot, StoreVoucherContext } from './bill-export.facade';
import { AiPreAuditResult, AiPreAuditService, buildJustificationDraft } from './ai-pre-audit.service';
import { AuditLogService } from './audit-log.service';
import { VariationConfigService } from './variation-config.service';
import { buildExecutiveClosingSummary } from './closing-summary.helpers';
import {
  computeHistoricalStats,
  computeZeroConsumptionLearning,
  HistoricalStoreStats,
  ZeroConsumptionLearning
} from './bill-audit.helpers';
import {
  applySpreadsheetPasteToReadings,
  BillStatusFilter,
  buildBillTableRows,
  computeClosingChecklist,
  computeGasDistributionStats,
  computePrevMonthAudit,
  createDefaultCostItems,
  createDefaultReading,
  DEFAULT_HIGH_VARIATION_THRESHOLD_PCT,
  filterAndSortBillRows,
  getPreviousMonthString,
  isBillRowCompleted,
  isBillRowHighVariation,
  isBillRowUnjustified,
  resolvePreviousReading,
  sanitizeReadingFieldValue
} from './bill-table.helpers';
import {
  buildReadingsToSave,
  computeBillDistributionTotals,
  countUtilityReadings,
  getCurrentYearMonth,
  getUtilityUnit,
  normalizeLoadedBillReadings,
  normalizeLoadedCostItems,
  resolveActiveStoresForBill,
  resolveStoresForImportModal,
  seedPreviousMonthBaselineReadings,
  shiftYearMonth,
  shouldIgnoreOrphanedBill,
  UtilityStatsSummary
} from './bill-calculator.helpers';
import {
  AnomalyModalData,
  BillData,
  CostItem,
  MeterPhotoRecord,
  Store,
  StoreReading,
  UtilityType
} from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { ExcelImportSuccessEvent } from '../components/excel-import-modal.component';

@Injectable()
export class BillCalculatorFacade {
  readonly storeService = inject(StoreService);
  readonly historyService = inject(HistoryService);
  readonly authService = inject(AuthService);
  readonly indexedDb = inject(IndexedDbService);
  readonly apportionmentEngine = inject(ApportionmentEngineService);
  readonly ocrPhotoFacade = inject(BillOcrPhotoFacade);
  readonly billExportFacade = inject(BillExportFacade);
  readonly aiPreAuditService = inject(AiPreAuditService);
  readonly auditLogService = inject(AuditLogService);
  readonly variationConfigService = inject(VariationConfigService);

  // Core Selection State
  readonly utilityType = signal<UtilityType>('luz');
  readonly selectedMonth = signal<string>(getCurrentYearMonth());

  readonly selectedMonthFormatted = computed(() =>
    this.billExportFacade.formatMonthLong(this.selectedMonth())
  );

  readonly isCurrentMonth = computed(() => this.selectedMonth() === getCurrentYearMonth());

  readonly dataLoaded = signal(false);
  readonly lastSaved = signal<string | null>(null);

  // Auto-Save Status
  readonly saveStatus = signal<'saved' | 'saving' | 'error'>('saved');
  isProgrammaticLoading = true;
  isSaving = false;
  hasPendingLocalEdits = false;
  private suppressAutoSaveFromReconcile = false;
  autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

  // Export State (delegado ao BillExportFacade)
  readonly isExportingExcel = this.billExportFacade.isExportingExcel;
  readonly isExportingZip = this.billExportFacade.isExportingZip;
  readonly isExportingControladoria = this.billExportFacade.isExportingControladoria;
  readonly isExportingHtml = this.billExportFacade.isExportingHtml;

  // UI State for Mobile
  readonly isConfigOpen = signal(false);

  // Field / Mobile Enhanced State
  readonly searchQuery = signal<string>('');
  readonly statusFilter = signal<BillStatusFilter>('all');
  readonly audienceFilter = signal<'all' | 'only_tech' | 'hidden_tech'>('all');
  readonly highVariationThresholdPct = computed(() =>
    this.variationConfigService.getThreshold(this.utilityType())
  );
  readonly highVariationMinCostImpact = signal<number>(0);
  readonly highVariationOnlyUnjustified = signal<boolean>(false);
  readonly summaryCopied = signal<boolean>(false);
  readonly sortBy = signal<string>('route');
  readonly sortDirection = signal<'asc' | 'desc'>('asc');
  readonly mobileViewMode = signal<'cards' | 'step'>('cards');
  readonly stepIndex = signal<number>(0);
  readonly activeNoteStoreId = signal<string | null>(null);
  readonly activeNoteText = signal<string>('');

  // Previous Month Continuity Audit State
  readonly showPrevMonthAuditModal = signal<boolean>(false);
  readonly showQuickJustifyModal = signal<boolean>(false);
  readonly activeJustifyStore = signal<BillTableRow | null>(null);

  // AI Pre-Audit State (Var. > ±30%)
  readonly showAiPreAuditModal = signal<boolean>(false);
  readonly isRunningAiPreAudit = signal<boolean>(false);
  readonly aiPreAuditResult = signal<AiPreAuditResult | null>(null);

  // Meter Photo Evidence (delegado ao BillOcrPhotoFacade)
  readonly meterPhotos = this.ocrPhotoFacade.meterPhotos;
  readonly prevMonthPhotos = this.ocrPhotoFacade.prevMonthPhotos;
  readonly activePhotoRecord = this.ocrPhotoFacade.activePhotoRecord;
  readonly showPhotoModal = this.ocrPhotoFacade.showPhotoModal;
  readonly isCapturingPhoto = this.ocrPhotoFacade.isCapturingPhoto;
  readonly isConfirmingPhotoDelete = this.ocrPhotoFacade.isConfirmingPhotoDelete;

  // Lock / Month Consolidation State
  readonly isLocked = signal<boolean>(false);
  readonly lockedAt = signal<string | null>(null);
  readonly lockedBy = signal<string | null>(null);
  readonly canEdit = computed(() => !this.isLocked() && this.authService.canEditReadings());
  readonly canConfigure = computed(() => !this.isLocked() && this.authService.canConfigureBill());

  // AI API Key Configuration Modal (delegado ao BillOcrPhotoFacade)
  readonly showAiKeyModal = this.ocrPhotoFacade.showAiKeyModal;
  readonly groqInputKey = this.ocrPhotoFacade.groqInputKey;
  readonly geminiInputKey = this.ocrPhotoFacade.geminiInputKey;
  readonly openRouterInputKey = this.ocrPhotoFacade.openRouterInputKey;
  readonly pendingOcrStoreId = this.ocrPhotoFacade.pendingOcrStoreId;

  // Store Voucher / Espelho do Lojista State (delegado ao BillExportFacade)
  readonly showVoucherModal = this.billExportFacade.showVoucherModal;
  readonly selectedVoucherData = this.billExportFacade.selectedVoucherData;

  // Anomaly Audit Modal
  readonly activeAnomalyModal = signal<AnomalyModalData | null>(null);

  // Month Closing & Audit Checklist
  readonly showClosingChecklistModal = signal<boolean>(false);

  // Batch OCR Queue State (delegado ao BillOcrPhotoFacade)
  readonly showBatchOcrModal = this.ocrPhotoFacade.showBatchOcrModal;
  readonly isBatchOcrRunning = this.ocrPhotoFacade.isBatchOcrRunning;
  readonly cancelBatchOcrRequested = this.ocrPhotoFacade.cancelBatchOcrRequested;
  readonly batchOcrProgress = this.ocrPhotoFacade.batchOcrProgress;

  // OCR Dual-Engine State (delegado ao BillOcrPhotoFacade)
  readonly isReadingOcr = this.ocrPhotoFacade.isReadingOcr;
  readonly ocrCurrentModelLabel = this.ocrPhotoFacade.ocrCurrentModelLabel;
  readonly ocrFeedback = this.ocrPhotoFacade.ocrFeedback;
  readonly ocrPending = this.ocrPhotoFacade.ocrPending;
  readonly showOcrQuality = this.ocrPhotoFacade.showOcrQuality;

  // Detailed Mode State (Luz / Agua / Gas)
  readonly luzCostItems = signal<CostItem[]>(createDefaultCostItems('luz'));
  readonly luzBssKeys = ['bss1', 'bss2', 'bss3', 'bss4'] as const;
  readonly luzConsumption = signal({ bss1: 0, bss2: 0, bss3: 0, bss4: 0 });
  readonly luzAC = signal<number>(0);

  readonly aguaCostItems = signal<CostItem[]>(createDefaultCostItems('agua'));
  readonly aguaTotalReading = signal<number>(0);
  readonly aguaAC = signal<number>(0);

  readonly gasCostItems = signal<CostItem[]>(createDefaultCostItems('gas'));
  readonly gasTotalReading = signal<number>(0);
  readonly gasAutoDistribute = signal<boolean>(true);

  readonly readings = signal<{
    luz: Map<string, StoreReading>;
    agua: Map<string, StoreReading>;
    gas: Map<string, StoreReading>;
  }>({
    luz: new Map(),
    agua: new Map(),
    gas: new Map()
  });

  // Excel Import State
  readonly showExcelImportModal = signal<boolean>(false);

  // Computed: Utility Stats
  readonly utilityStats = computed<UtilityStatsSummary>(() => {
    const month = this.selectedMonth();
    const activeType = this.utilityType();
    const reads = this.readings();
    const bills = this.historyService.bills();
    this.storeService.stores();
    this.storeService.monthlyStoreLists();

    const countUtil = (type: UtilityType) => {
      const stores = this.storeService.getStoresForMonth(type, month, false);
      const activeMap = type === activeType ? reads[type] : null;
      const savedReadings = bills[`${type}_${month}`]?.readings || {};
      return countUtilityReadings(stores, activeMap, savedReadings);
    };

    return {
      luz: countUtil('luz'),
      agua: countUtil('agua'),
      gas: countUtil('gas')
    };
  });

  readonly previousReadings = computed(() => {
    const type = this.utilityType();
    const month = this.selectedMonth();
    this.historyService.bills();
    this.storeService.stores();
    this.storeService.monthlyStoreLists();
    return this.historyService.getLastValidReadings(type, month);
  });

  readonly hasMonthlyListForSelectedMonth = computed(() =>
    this.storeService.hasMonthlyList(this.utilityType(), this.selectedMonth())
  );

  readonly activeStores = computed<Store[]>(() => {
    const type = this.utilityType();
    const month = this.selectedMonth();
    return resolveActiveStoresForBill({
      type,
      month,
      monthStores: this.storeService.getStoresForMonth(type, month, false),
      allStores: this.storeService.stores(),
      monthlyLists: this.storeService.monthlyStoreLists(),
      readingsMap: this.readings()[type]
    });
  });

  readonly storesForImportModal = computed<Store[]>(() =>
    resolveStoresForImportModal({
      type: this.utilityType(),
      month: this.selectedMonth(),
      activeStores: this.activeStores(),
      allStores: this.storeService.stores(),
      monthlyLists: this.storeService.monthlyStoreLists(),
      getStoresForMonth: (t, m, includeHidden) => this.storeService.getStoresForMonth(t, m, includeHidden)
    })
  );

  readonly currentCostItems = computed(() => {
    switch (this.utilityType()) {
      case 'luz':
        return this.luzCostItems();
      case 'agua':
        return this.aguaCostItems();
      case 'gas':
        return this.gasCostItems();
    }
  });

  readonly currentACConsumption = computed(() => {
    if (this.utilityType() === 'luz') return this.luzAC();
    if (this.utilityType() === 'agua') return this.aguaAC();
    return 0;
  });

  readonly totalBillAmount = computed(() =>
    (this.currentCostItems() || []).reduce((acc, item) => acc + parsePtBrNumber(item?.value), 0)
  );

  readonly totalConsumption = computed(() => {
    if (this.utilityType() === 'luz') {
      const c = this.luzConsumption() || { bss1: 0, bss2: 0, bss3: 0, bss4: 0 };
      return parsePtBrNumber(c.bss1) + parsePtBrNumber(c.bss2) + parsePtBrNumber(c.bss3) + parsePtBrNumber(c.bss4);
    }
    if (this.utilityType() === 'agua') return parsePtBrNumber(this.aguaTotalReading());
    if (this.utilityType() === 'gas') return parsePtBrNumber(this.gasTotalReading());
    return 0;
  });

  readonly calculatedUnitPrice = computed(() =>
    this.apportionmentEngine.calculateUnitPrice(this.totalBillAmount(), this.totalConsumption())
  );

  readonly historicalStats = computed<Map<string, HistoricalStoreStats>>(() => {
    const currentMonth = this.selectedMonth();
    return computeHistoricalStats({
      allData: this.historyService.getAllData(),
      type: this.utilityType(),
      currentMonth,
      prevMonth: this.getPreviousMonth(currentMonth),
      activeStores: this.activeStores(),
      allStores: this.storeService.stores(),
      monthlyStoreLists: this.storeService.monthlyStoreLists()
    });
  });

  readonly zeroConsumptionLearning = computed<Map<string, ZeroConsumptionLearning>>(() => {
    const currentMonth = this.selectedMonth();
    return computeZeroConsumptionLearning({
      allData: this.historyService.getAllData(),
      type: this.utilityType(),
      currentMonth,
      prevMonth: this.getPreviousMonth(currentMonth),
      activeStores: this.activeStores(),
      allStores: this.storeService.stores(),
      monthlyStoreLists: this.storeService.monthlyStoreLists()
    });
  });

  readonly tableData = computed<BillTableRow[]>(() => {
    const type = this.utilityType();
    return buildBillTableRows({
      stores: this.activeStores(),
      utilityType: type,
      unitPrice: this.calculatedUnitPrice(),
      readingsMap: this.readings()[type],
      prevReadings: this.previousReadings(),
      historicalStats: this.historicalStats(),
      zeroLearningMap: this.zeroConsumptionLearning(),
      meterPhotos: this.meterPhotos(),
      gasTotalReading: this.gasTotalReading() || 0,
      gasAutoDistribute: this.gasAutoDistribute(),
      apportionmentEngine: this.apportionmentEngine
    });
  });

  readonly pendingOcrCount = computed(
    () => this.tableData().filter(s => s.hasPhoto && (!s.isRead || s.currentReading === 0)).length
  );

  readonly totalPhotosCount = computed(() => this.tableData().filter(s => s.hasPhoto).length);

  readonly unconfirmedPhotosCount = computed(() => {
    const confirmedIds = this.ocrPhotoFacade.getConfirmedStoreIds(this.utilityType(), this.selectedMonth());
    return this.tableData().filter(s => s.hasPhoto && !confirmedIds.has(s.storeId)).length;
  });

  readonly distributionTotals = computed(() => computeBillDistributionTotals(this.tableData()));
  readonly totalStoresPhysicalConsumption = computed(() => this.distributionTotals().physicalConsumption);
  readonly totalStoresPhysicalCost = computed(() => this.distributionTotals().physicalCost);
  readonly totalDistributedConsumption = computed(() => this.distributionTotals().distributedConsumption);
  readonly totalDistributedCost = computed(() => this.distributionTotals().distributedCost);
  readonly excludedSapCost = computed(() => this.distributionTotals().excludedSapCost);
  readonly excludedSapCount = computed(() => this.distributionTotals().excludedSapCount);

  readonly gasDistributionStats = computed(() =>
    computeGasDistributionStats({
      utilityType: this.utilityType(),
      gasTotalReading: this.gasTotalReading() || 0,
      gasAutoDistribute: this.gasAutoDistribute(),
      tableData: this.tableData(),
      totalBillAmount: this.totalBillAmount(),
      totalDistributedCost: this.totalDistributedCost()
    })
  );

  readonly fieldTableData = computed(() => {
    const all = this.tableData();
    if (this.authService.isTech()) {
      return all.filter(item => !item.hiddenFromTech);
    }
    const audience = this.audienceFilter();
    if (audience === 'only_tech') return all.filter(item => !item.hiddenFromTech);
    if (audience === 'hidden_tech') return all.filter(item => item.hiddenFromTech);
    return all;
  });

  readonly hiddenFromTechCount = computed(
    () => this.tableData().filter(item => item.hiddenFromTech).length
  );

  readonly visibleToTechCount = computed(
    () => this.tableData().filter(item => !item.hiddenFromTech).length
  );

  readonly fieldStats = computed(() => {
    const list = this.fieldTableData();
    const total = list.length;
    const completed = list.filter(item => isBillRowCompleted(item)).length;
    const pending = total - completed;
    const alerts = list.filter(item => item.hasSuspiciousAlert).length;
    const highVarMatching = list.filter(item =>
      isBillRowHighVariation(item, {
        thresholdPct: this.highVariationThresholdPct(),
        minCostImpact: this.highVariationMinCostImpact()
      })
    );
    const highVariationUnjustified = highVarMatching.filter(item => isBillRowUnjustified(item)).length;
    const highVariation = this.highVariationOnlyUnjustified() ? highVariationUnjustified : highVarMatching.length;
    const progressPct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, pending, alerts, highVariation, highVariationUnjustified, progressPct };
  });

  readonly prevMonthAudit = computed(() => computePrevMonthAudit(this.fieldTableData()));

  readonly airConditioningConsumption = computed(() => this.currentACConsumption());
  readonly airConditioningCost = computed(
    () => roundCurrency(this.apportionmentEngine.calculateAirConditioningCost(
      this.airConditioningConsumption(),
      this.calculatedUnitPrice()
    ))
  );

  readonly commonArea = computed(() => {
    const hasExcludedGasTransfer =
      this.excludedSapCount() > 0 && (this.excludedSapCost() > 0 || this.totalDistributedConsumption() > 0);
    const isGasProportional = this.utilityType() === 'gas' && this.gasAutoDistribute() && !hasExcludedGasTransfer;
    return this.apportionmentEngine.calculateCommonArea(
      this.totalConsumption(),
      this.totalBillAmount(),
      this.totalDistributedConsumption(),
      this.totalDistributedCost(),
      this.airConditioningConsumption(),
      this.airConditioningCost(),
      isGasProportional
    );
  });

  readonly commonAreaConsumption = computed(() => this.commonArea().consumption);
  readonly commonAreaCost = computed(() => this.commonArea().cost);
  readonly isOverMetered = computed(() => Boolean(this.commonArea().isOverMetered));
  readonly overMeteringConsumption = computed(() => this.commonArea().overMeteringConsumption || 0);
  readonly overMeteringCost = computed(() => this.commonArea().overMeteringCost || 0);

  readonly closingChecklist = computed(() =>
    computeClosingChecklist({
      tableData: this.tableData(),
      prevAudit: this.prevMonthAudit(),
      totalBillAmount: this.totalBillAmount() || 0,
      totalDistributedCost: this.totalDistributedCost() || 0,
      airConditioningCost: this.airConditioningCost() || 0,
      commonAreaCost: this.commonAreaCost() || 0,
      gasTotalReading: this.gasTotalReading() || 0,
      gasAutoDistribute: this.gasAutoDistribute(),
      isLocked: this.isLocked(),
      lockedAt: this.lockedAt(),
      lockedBy: this.lockedBy()
    })
  );

  readonly filteredTableData = computed(() =>
    filterAndSortBillRows({
      rows: this.fieldTableData(),
      statusFilter: this.statusFilter(),
      searchQuery: this.searchQuery(),
      sortBy: this.sortBy(),
      sortDirection: this.sortDirection(),
      highVariationThresholdPct: this.highVariationThresholdPct(),
      highVariationMinCostImpact: this.highVariationMinCostImpact(),
      highVariationOnlyUnjustified: this.highVariationOnlyUnjustified()
    })
  );

  readonly highVariationRows = computed(() =>
    filterAndSortBillRows({
      rows: this.fieldTableData(),
      statusFilter: 'high_variation',
      searchQuery: '',
      sortBy: 'variation',
      sortDirection: 'desc',
      highVariationThresholdPct: this.highVariationThresholdPct(),
      highVariationMinCostImpact: this.highVariationMinCostImpact(),
      highVariationOnlyUnjustified: this.highVariationOnlyUnjustified()
    })
  );

  readonly currentStepStore = computed(() => {
    const list = this.fieldTableData();
    if (list.length === 0) return null;
    const idx = Math.min(Math.max(0, this.stepIndex()), list.length - 1);
    return list[idx];
  });

  readonly nextStepStore = computed(() => {
    const list = this.fieldTableData();
    const curr = this.stepIndex();
    return curr < list.length - 1 ? list[curr + 1] : null;
  });

  readonly stepReadCount = computed(
    () => this.fieldTableData().filter(s => isBillRowCompleted(s)).length
  );

  readonly stepProgressPercent = computed(() => {
    const total = this.fieldTableData().length;
    return total === 0 ? 0 : Math.round((this.stepReadCount() / total) * 100);
  });

  constructor() {
    this.ocrPhotoFacade.bindHost({
      getUtilityType: () => this.utilityType(),
      getSelectedMonth: () => this.selectedMonth(),
      isLocked: () => this.isLocked(),
      getTableData: () => this.tableData(),
      getReadingsForUtility: type => this.readings()[type],
      replaceReadingsForUtility: (type, updatedMap) => {
        // Reconciliação de metadados visuais de fotos (hasPhoto/photoTimestamp) não é edição do usuário
        // e nunca deve disparar auto-save nem sobrescrever leituras na nuvem.
        this.suppressAutoSaveFromReconcile = true;
        this.readings.update(curr => ({ ...curr, [type]: updatedMap }));
      },
      updateDetailedReading: (storeId, field, value) => this.updateDetailedReading(storeId, field, value),
      saveBill: () => this.internalSave()
    });

    this.ocrPhotoFacade.initAiKeysSync();

    effect(
      () => {
        this.utilityType();
        this.selectedMonth();
        untracked(() => {
          this.loadDataForCurrentSelection();
        });
      },
      { allowSignalWrites: true }
    );

    effect(
      () => {
        if (this.authService.isTech() && this.isMobile()) {
          this.isConfigOpen.set(false);
        }
      },
      { allowSignalWrites: true }
    );

    effect(
      () => {
        const bills = this.historyService.bills();
        const currentKey = `${this.utilityType()}_${this.selectedMonth()}`;
        const remote = bills[currentKey];
        untracked(() => {
          if (!remote || this.isSaving || this.isProgrammaticLoading) return;
          if (remote.lastUpdated && remote.lastUpdated !== this.lastSaved()) {
            this.loadDataForCurrentSelection();
          }
        });
      },
      { allowSignalWrites: true }
    );

    effect(onCleanup => {
      this.currentCostItems();
      this.luzConsumption();
      this.aguaTotalReading();
      this.gasTotalReading();
      this.gasAutoDistribute();
      this.currentACConsumption();
      this.readings();

      untracked(() => {
        if (this.suppressAutoSaveFromReconcile) {
          this.suppressAutoSaveFromReconcile = false;
          return;
        }
        if (this.isProgrammaticLoading) return;
        if (!this.authService.canEditReadings()) return;

        this.hasPendingLocalEdits = true;
        this.saveStatus.set('saving');
        if (this.autoSaveTimer) {
          clearTimeout(this.autoSaveTimer);
        }
        this.autoSaveTimer = setTimeout(() => {
          this.autoSaveTimer = null;
          if (!this.isProgrammaticLoading) {
            this.internalSave();
          }
        }, 800);

        onCleanup(() => {
          if (this.autoSaveTimer) {
            clearTimeout(this.autoSaveTimer);
            this.autoSaveTimer = null;
          }
        });
      });
    });

    this.ocrPhotoFacade.subscribeToRealtimePhotos();
  }

  destroy() {
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.ocrPhotoFacade.destroy();
  }

  isMobile(): boolean {
    return typeof window !== 'undefined' ? window.innerWidth < 1280 : false;
  }

  toggleConfigVisibility() {
    this.isConfigOpen.update(v => !v);
  }

  flushAutoSave() {
    const hadPending = this.hasPendingLocalEdits || this.autoSaveTimer !== null;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    if (hadPending && !this.isProgrammaticLoading && this.authService.canEditReadings()) {
      this.internalSave();
    }
  }

  refreshFromCloudOnResume() {
    if (this.isSaving || this.hasPendingLocalEdits) return;
    if (typeof this.historyService?.refreshBillsFromSupabase === 'function') {
      this.historyService.refreshBillsFromSupabase().catch(() => {});
    }
  }

  setUtility(type: UtilityType) {
    if (this.utilityType() === type) return;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
      this.internalSave();
    }
    this.isProgrammaticLoading = true;
    this.saveStatus.set('saved');
    this.stepIndex.set(0);
    this.showPhotoModal.set(false);
    this.activePhotoRecord.set(null);
    this.activeAnomalyModal.set(null);
    this.showExcelImportModal.set(false);
    this.utilityType.set(type);
  }

  onMonthChange(newMonth: string) {
    if (this.selectedMonth() === newMonth) return;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
      this.internalSave();
    }
    this.isProgrammaticLoading = true;
    this.saveStatus.set('saved');
    this.stepIndex.set(0);
    this.showPhotoModal.set(false);
    this.activePhotoRecord.set(null);
    this.activeAnomalyModal.set(null);
    this.selectedMonth.set(newMonth);
  }

  goToPreviousMonth() {
    this.onMonthChange(shiftYearMonth(this.selectedMonth(), -1));
  }

  goToNextMonth() {
    this.onMonthChange(shiftYearMonth(this.selectedMonth(), 1));
  }

  goToCurrentMonth() {
    this.onMonthChange(getCurrentYearMonth());
  }

  getPreviousMonth(currentMonth: string): string {
    return getPreviousMonthString(currentMonth);
  }

  getUnit(): string {
    return getUtilityUnit(this.utilityType());
  }

  private createDefaultReadingForStore(storeId: string): StoreReading {
    const base = createDefaultReading();
    const store = this.storeService.stores().find(s => s.id === storeId);
    const prevEntry = store
      ? resolvePreviousReading(store, this.previousReadings())
      : this.previousReadings().get(storeId);
    const inheritedConst = Number(prevEntry?.constant);
    if (Number.isFinite(inheritedConst) && inheritedConst > 0) {
      base.constant = inheritedConst;
    }
    return base;
  }

  formatPtBr(value: number | null | undefined): string {
    return formatPtBrInput(value, 4);
  }

  getPercentage(cost: number): string {
    const total = this.totalBillAmount();
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(cost)) return '0.0';
    return ((cost / total) * 100).toFixed(2);
  }

  // --- EXCEL IMPORT ---
  openExcelImportModal() {
    if (!this.authService.canImport()) {
      alert('Apenas administradores podem importar dados em lote.');
      return;
    }
    this.showExcelImportModal.set(true);
  }

  closeExcelImportModal() {
    this.showExcelImportModal.set(false);
  }

  onExcelImportApplied(event: ExcelImportSuccessEvent) {
    const type = this.utilityType();
    const month = this.selectedMonth();

    const ensured = this.storeService.ensureStoresForUtilityImport(
      event.updatedReadings.map(item => ({
        storeId: item.storeId,
        linkExistingStoreId: item.linkExistingStoreId,
        newStore: item.newStore
      })),
      type,
      month
    );

    const currentReadingsMap = new Map(this.readings()[type] as Map<string, StoreReading>);
    const storesById = new Map(this.storeService.stores().map(s => [s.id, s]));
    const prevBaselineToSeed: Array<{ storeId: string; prevReading: number }> = [];
    let updatedCount = 0;

    event.updatedReadings.forEach((item, idx) => {
      const resolvedId = ensured.resolvedIds[idx] || item.storeId;
      if (!resolvedId) return;

      const current = currentReadingsMap.get(resolvedId) || this.createDefaultReadingForStore(resolvedId);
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
      const prevMonth = this.getPreviousMonth(month);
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

    this.readings.update(curr => ({ ...curr, [type]: currentReadingsMap }));

    let appliedSummaryInfo = '';
    if (event.billSummary && this.authService.canConfigureBill()) {
      const bs = event.billSummary;
      if (bs.costItems && bs.costItems.length > 0) {
        if (type === 'luz') this.luzCostItems.set(bs.costItems);
        else if (type === 'agua') this.aguaCostItems.set(bs.costItems);
        else this.gasCostItems.set(bs.costItems);
        appliedSummaryInfo += ` + fatura (${bs.costItems.length} ${bs.costItems.length === 1 ? 'item' : 'itens'})`;
      }
      if (type === 'luz' && bs.luzConsumption) {
        this.luzConsumption.set({ ...bs.luzConsumption });
      } else if (type === 'agua' && bs.totalConsumption && bs.totalConsumption > 0) {
        this.aguaTotalReading.set(bs.totalConsumption);
      } else if (type === 'gas' && bs.totalConsumption && bs.totalConsumption > 0) {
        this.gasTotalReading.set(bs.totalConsumption);
      }
      if (bs.acConsumption && bs.acConsumption > 0) {
        if (type === 'luz') this.luzAC.set(bs.acConsumption);
        else if (type === 'agua') this.aguaAC.set(bs.acConsumption);
      }
    }

    this.closeExcelImportModal();
    this.internalSave();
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

  // --- PERSISTENCE ---
  internalSave() {
    if (!this.authService.canEditReadings()) return;
    if (this.isProgrammaticLoading) return;
    this.hasPendingLocalEdits = false;
    this.isSaving = true;
    this.dataLoaded.set(true);

    const type = this.utilityType();
    const month = this.selectedMonth();

    const readingsToSave = buildReadingsToSave({
      readingsMap: this.readings()[type] as Map<string, StoreReading>,
      tableData: this.tableData(),
      existingStoreIds: new Set(this.storeService.stores().map(s => s.id))
    });

    const dataToSave: BillData = {
      costItems: this.currentCostItems(),
      consumptionInput:
        type === 'luz' ? this.luzConsumption() : type === 'agua' ? this.aguaTotalReading() : this.gasTotalReading(),
      acInput: this.currentACConsumption(),
      readings: readingsToSave,
      lastUpdated: new Date().toISOString(),
      isLocked: this.isLocked(),
      lockedAt: this.lockedAt() || undefined,
      lockedBy: this.lockedBy() || undefined,
      gasAutoDistribute: type === 'gas' ? this.gasAutoDistribute() : undefined
    };

    this.historyService.saveBill(type, month, dataToSave);
    const persisted = this.historyService.getBill(type, month);
    this.lastSaved.set(persisted?.lastUpdated || dataToSave.lastUpdated);
    this.saveStatus.set('saved');

    setTimeout(() => {
      this.isSaving = false;
    }, 400);
  }

  async confirmClearMonthStores() {
    const type = this.utilityType();
    const month = this.selectedMonth();
    const typeLabel = type === 'luz' ? 'Energia/Luz' : type === 'agua' ? 'Água' : 'Gás';
    const count = this.activeStores().length;

    const confirmed = confirm(
      `ATENÇÃO: Deseja apagar todas as lojas de ${typeLabel} do mês de referência ${month}?\n\n` +
        `• Serão apagadas todas as ${count} lojas deste mês específico (${typeLabel} - ${month}).\n` +
        `• Os outros meses e as outras utilidades (Água, Gás, Luz) NÃO serão afetados.\n` +
        `• As lojas continuam salvas no Catálogo Geral.`
    );

    if (!confirmed) return;

    this.isProgrammaticLoading = true;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }

    this.storeService.clearMonthlyStoreList(type, month);
    this.resetFormValues(type);
    await this.historyService.clearBillForMonth(type, month);
    await this.storeService.pruneOrphanStores(type);
    await this.storeService.flushSyncToSupabase();
    this.loadDataForCurrentSelection();

    this.indexedDb.showToast(`🗑️ Lojas e rateio de ${typeLabel} (${month}) apagados do sistema e do Supabase!`);
  }

  loadDataForCurrentSelection() {
    this.isProgrammaticLoading = true;
    this.hasPendingLocalEdits = false;
    this.suppressAutoSaveFromReconcile = false;
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    const type = this.utilityType();
    const month = this.selectedMonth();
    this.meterPhotos.set({});
    this.prevMonthPhotos.set({});

    const rawExistingData = this.historyService.getBill(type, month);
    const ignoreOrphan = shouldIgnoreOrphanedBill({
      rawExistingData,
      type,
      month,
      monthlyLists: this.storeService.monthlyStoreLists(),
      hasMonthlyList: this.storeService.hasMonthlyList(type, month),
      currentStores: this.storeService.stores()
    });
    const existingData = ignoreOrphan ? null : rawExistingData;

    if (existingData) {
      this.isLocked.set(!!existingData.isLocked);
      this.lockedAt.set(existingData.lockedAt || null);
      this.lockedBy.set(existingData.lockedBy || null);

      const normalizedCostItems = normalizeLoadedCostItems(existingData.costItems);
      if (type === 'luz') this.luzCostItems.set(normalizedCostItems);
      else if (type === 'agua') this.aguaCostItems.set(normalizedCostItems);
      else if (type === 'gas') {
        this.gasCostItems.set(normalizedCostItems);
        this.gasAutoDistribute.set(existingData.gasAutoDistribute !== undefined ? existingData.gasAutoDistribute : true);
      }

      if (type === 'luz') {
        const ci = existingData.consumptionInput;
        if (ci && typeof ci === 'object') {
          this.luzConsumption.set({
            bss1: parsePtBrNumber(ci.bss1),
            bss2: parsePtBrNumber(ci.bss2),
            bss3: parsePtBrNumber(ci.bss3),
            bss4: parsePtBrNumber(ci.bss4)
          });
        } else {
          this.luzConsumption.set({ bss1: parsePtBrNumber(ci), bss2: 0, bss3: 0, bss4: 0 });
        }
      } else if (type === 'agua') {
        this.aguaTotalReading.set(parsePtBrNumber(existingData.consumptionInput));
      } else if (type === 'gas') {
        this.gasTotalReading.set(parsePtBrNumber(existingData.consumptionInput));
      }

      if (type === 'luz') this.luzAC.set(parsePtBrNumber(existingData.acInput));
      else if (type === 'agua') this.aguaAC.set(parsePtBrNumber(existingData.acInput));

      const map = normalizeLoadedBillReadings(existingData.readings);
      this.readings.update(curr => ({ ...curr, [type]: map }));

      this.lastSaved.set(existingData.lastUpdated);
      this.dataLoaded.set(true);
    } else {
      this.resetFormValues(type);
      this.lastSaved.set(null);
      this.dataLoaded.set(false);
      this.isLocked.set(false);
      this.lockedAt.set(null);
      this.lockedBy.set(null);
    }

    const prevMonth = this.getPreviousMonth(month);
    const prevMap = this.previousReadings();
    void this.ocrPhotoFacade.loadPhotosForSelection(type, month, prevMonth, prevMap);

    this.saveStatus.set('saved');
    setTimeout(() => {
      this.isProgrammaticLoading = false;
      this.saveStatus.set('saved');
    }, 300);
  }

  resetFormValues(type: UtilityType) {
    if (type === 'luz') {
      this.luzCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.luzConsumption.set({ bss1: 0, bss2: 0, bss3: 0, bss4: 0 });
      this.luzAC.set(0);
      this.readings.update(curr => ({ ...curr, luz: new Map() }));
    } else if (type === 'agua') {
      this.aguaCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.aguaTotalReading.set(0);
      this.aguaAC.set(0);
      this.readings.update(curr => ({ ...curr, agua: new Map() }));
    } else if (type === 'gas') {
      this.gasCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.gasTotalReading.set(0);
      this.readings.update(curr => ({ ...curr, gas: new Map() }));
    }
  }

  // --- COST ITEMS & CONSUMPTION MUTATORS ---
  addCostItem() {
    if (!this.authService.canConfigureBill()) return;
    const newItem: CostItem = { id: generateUUID(), name: 'Novo Item de Custo', value: 0 };
    if (this.utilityType() === 'luz') this.luzCostItems.update(items => [...items, newItem]);
    else if (this.utilityType() === 'agua') this.aguaCostItems.update(items => [...items, newItem]);
    else if (this.utilityType() === 'gas') this.gasCostItems.update(items => [...items, newItem]);
  }

  removeCostItem(id: string) {
    if (!this.authService.canConfigureBill()) return;
    if (this.utilityType() === 'luz') this.luzCostItems.update(items => items.filter(i => i.id !== id));
    else if (this.utilityType() === 'agua') this.aguaCostItems.update(items => items.filter(i => i.id !== id));
    else if (this.utilityType() === 'gas') this.gasCostItems.update(items => items.filter(i => i.id !== id));
  }

  updateItemValue(id: string, newValue: number) {
    if (!this.authService.canConfigureBill()) return;
    const type = this.utilityType();
    const safeVal = parsePtBrNumber(newValue);
    const updater = (items: CostItem[]) => items.map(item => (item.id === id ? { ...item, value: safeVal } : item));
    if (type === 'luz') this.luzCostItems.update(updater);
    else if (type === 'agua') this.aguaCostItems.update(updater);
    else if (type === 'gas') this.gasCostItems.update(updater);
  }

  updateItemName(id: string, newName: string) {
    if (!this.authService.canConfigureBill()) return;
    const type = this.utilityType();
    const updater = (items: CostItem[]) => items.map(item => (item.id === id ? { ...item, name: newName } : item));
    if (type === 'luz') this.luzCostItems.update(updater);
    else if (type === 'agua') this.aguaCostItems.update(updater);
    else if (type === 'gas') this.gasCostItems.update(updater);
  }

  updateLuzCons(field: keyof ReturnType<typeof this.luzConsumption>, value: number) {
    if (!this.authService.canConfigureBill()) return;
    this.luzConsumption.update(current => ({ ...current, [field]: Number(value) || 0 }));
  }

  onLuzConsInput(field: keyof ReturnType<typeof this.luzConsumption>, event: Event) {
    if (!this.authService.canConfigureBill()) return;
    const raw = (event.target as HTMLInputElement).value;
    this.updateLuzCons(field, parsePtBrNumber(raw));
  }

  onLuzConsBlur(field: keyof ReturnType<typeof this.luzConsumption>, event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) {
      this.updateLuzCons(field, parsePtBrNumber(input.value));
    }
    input.value = this.formatPtBr(this.luzConsumption()[field]);
  }

  onTotalReadingInput(type: 'agua' | 'gas', event: Event) {
    if (!this.authService.canConfigureBill()) return;
    const parsed = parsePtBrNumber((event.target as HTMLInputElement).value);
    if (type === 'agua') this.aguaTotalReading.set(parsed);
    else this.gasTotalReading.set(parsed);
  }

  onTotalReadingBlur(type: 'agua' | 'gas', event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) {
      const parsed = parsePtBrNumber(input.value);
      if (type === 'agua') this.aguaTotalReading.set(parsed);
      else this.gasTotalReading.set(parsed);
    }
    input.value = this.formatPtBr(type === 'agua' ? this.aguaTotalReading() : this.gasTotalReading());
  }

  setAirConditioning(val: number) {
    if (!this.authService.canConfigureBill()) return;
    const num = Number(val);
    const safeVal = isNaN(num) ? 0 : num;
    if (this.utilityType() === 'luz') this.luzAC.set(safeVal);
    else if (this.utilityType() === 'agua') this.aguaAC.set(safeVal);
  }

  onAcInput(event: Event) {
    if (!this.authService.canConfigureBill()) return;
    this.setAirConditioning(parsePtBrNumber((event.target as HTMLInputElement).value));
  }

  onAcBlur(event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) {
      this.setAirConditioning(parsePtBrNumber(input.value));
    }
    input.value = this.formatPtBr(this.currentACConsumption());
  }

  // --- SORT & FILTER ---
  toggleSort(col: string) {
    const isCurrent = this.sortBy() === col || (col === 'storeName' && this.sortBy() === 'name');
    if (isCurrent) {
      this.sortDirection.update(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      this.sortBy.set(col);
      const descFirstCols = [
        'consumption', 'cost', 'prevCost', 'currentReading', 'prevReading', 'prevConsumption',
        'variation', 'fluxoCost', 'adjustmentAdd', 'virtual', 'hasPhoto'
      ];
      this.sortDirection.set(descFirstCols.includes(col) ? 'desc' : 'asc');
    }
  }

  setQuickSort(col: 'route' | 'luc' | 'name') {
    if (this.sortBy() === col || (col === 'name' && this.sortBy() === 'storeName')) {
      this.sortDirection.update(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      this.sortBy.set(col);
      this.sortDirection.set('asc');
    }
  }

  // --- STEP NAVIGATION ---
  quickAdjustReading(stepStore: BillTableRow | null, delta: number) {
    if (!this.canEdit() || !stepStore) return;
    const current = Number(stepStore.currentReading) || 0;
    const nextVal = Math.max(0, parseFloat((current + delta).toFixed(4)));
    this.updateDetailedReading(stepStore.storeId, 'reading', nextVal);
    this.onReadingBlur(stepStore.storeId);
  }

  copyPreviousReading(stepStore: BillTableRow | null) {
    if (!this.canEdit() || !stepStore) return;
    const prev = Number(stepStore.prevReading) || 0;
    this.updateDetailedReading(stepStore.storeId, 'reading', prev);
    this.onReadingBlur(stepStore.storeId);
    this.indexedDb.showToast(`🔁 Leitura anterior replicada (${prev}): Consumo 0`);
  }

  nextStep() {
    const total = this.fieldTableData().length;
    if (this.stepIndex() < total - 1) {
      this.stepIndex.update(i => i + 1);
    }
  }

  saveAndNextStep(stepStore: BillTableRow | null) {
    if (!stepStore) return;

    if (stepStore.validationAlert.hasAlert && !stepStore.anomalyConfirmed && stepStore.isRead) {
      this.openAnomalyModal(stepStore);
      return;
    }

    this.internalSave();
    this.indexedDb.showToast(`✓ Salvo: ${stepStore.luc} - ${stepStore.storeName}`);

    const list = this.fieldTableData();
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

  prevStep() {
    if (this.stepIndex() > 0) {
      this.stepIndex.update(i => i - 1);
    }
  }

  jumpToNextPending() {
    const list = this.fieldTableData();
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

  setStepIndex(idx: number) {
    this.stepIndex.set(Number(idx) || 0);
  }

  // --- AUDIT & JUSTIFICATION ---
  togglePrevMissingFilter() {
    if (this.statusFilter() === 'prev_missing') {
      this.statusFilter.set('all');
    } else {
      this.statusFilter.set('prev_missing');
      this.sortBy.set('route');
      this.sortDirection.set('asc');
      this.mobileViewMode.set('cards');
    }
  }

  filterByPrevMissingAndClose() {
    this.statusFilter.set('prev_missing');
    this.sortBy.set('route');
    this.sortDirection.set('asc');
    this.mobileViewMode.set('cards');
    this.showPrevMonthAuditModal.set(false);
  }

  jumpToStoreFromAudit(storeId: string) {
    this.showPrevMonthAuditModal.set(false);
    this.mobileViewMode.set('cards');
    if (this.statusFilter() === 'completed') {
      this.statusFilter.set('all');
    }
    setTimeout(() => {
      const el = document.getElementById('store-row-' + storeId) || document.getElementById('store-card-' + storeId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const input = (document.getElementById('reading-input-' + storeId) ||
          document.getElementById('reading-card-input-' + storeId) ||
          el.querySelector('input[type="number"]')) as HTMLInputElement | null;
        if (input) {
          input.focus();
          input.select();
        }
      }
    }, 150);
  }

  openQuickJustifyModal(store: BillTableRow) {
    this.activeJustifyStore.set(store);
    this.showQuickJustifyModal.set(true);
  }

  closeQuickJustifyModal() {
    this.showQuickJustifyModal.set(false);
    this.activeJustifyStore.set(null);
  }

  quickJustifyStore(storeId: string, reason: string, replicatePrevReading: boolean = true) {
    if (!this.authService.canEditReadings()) return;
    const item = this.tableData().find(t => t.storeId === storeId);
    const type = this.utilityType();
    const prevReading = item?.prevReading || 0;
    const newReading = replicatePrevReading ? prevReading : item?.currentReading || 0;

    this.readings.update(curr => {
      const map = new Map(curr[type] as Map<string, StoreReading>);
      const currentData = map.get(storeId) || this.createDefaultReadingForStore(storeId);
      map.set(storeId, {
        ...currentData,
        reading: newReading,
        anomalyConfirmed: true,
        isJustified: true,
        justificationReason: reason,
        note: `[JUSTIFICADO] ${reason}`
      });
      return { ...curr, [type]: map };
    });

    this.dataLoaded.set(true);
    this.triggerQuickAutoSave();
    this.closeQuickJustifyModal();
  }

  batchJustifyFrequentZero() {
    if (!this.authService.canEditReadings()) return;
    const pendingFrequent = this.prevMonthAudit().frequentZeroPending;
    if (pendingFrequent.length === 0) return;

    const type = this.utilityType();
    this.readings.update(curr => {
      const map = new Map(curr[type] as Map<string, StoreReading>);
      for (const item of pendingFrequent) {
        const currentData = map.get(item.storeId) || this.createDefaultReadingForStore(item.storeId);
        const reason = item.learnedReason || 'Loja Fechada / Sem Consumo Recorrente';
        map.set(item.storeId, {
          ...currentData,
          reading: item.prevReading || 0,
          anomalyConfirmed: true,
          isJustified: true,
          justificationReason: reason,
          note: `[JUSTIFICADO] ${reason}`
        });
      }
      return { ...curr, [type]: map };
    });

    this.dataLoaded.set(true);
    this.triggerQuickAutoSave();
  }

  triggerQuickAutoSave() {
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
    }
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null;
      if (!this.isProgrammaticLoading) {
        this.internalSave();
      }
    }, 200);
  }

  // --- NOTES ---
  openNoteEditor(storeId: string, currentNote?: string) {
    this.activeNoteStoreId.set(storeId);
    this.activeNoteText.set(currentNote || '');
  }

  closeNoteEditor() {
    this.activeNoteStoreId.set(null);
    this.activeNoteText.set('');
  }

  saveNote(storeId: string) {
    this.updateStoreNote(storeId, this.activeNoteText().trim());
    this.closeNoteEditor();
  }

  applyQuickTag(storeId: string, tag: string) {
    const item = this.tableData().find(t => t.storeId === storeId);
    const existing = item?.note || '';
    const updated = existing ? `${existing} | ${tag}` : tag;
    this.updateStoreNote(storeId, updated);
  }

  clearNote(storeId: string) {
    this.updateStoreNote(storeId, '');
  }

  updateStoreNote(storeId: string, noteText: string) {
    if (!this.authService.canEditReadings()) return;
    const type = this.utilityType();
    this.readings.update(curr => {
      const map = new Map(curr[type] as Map<string, StoreReading>);
      const currentData = map.get(storeId) || this.createDefaultReadingForStore(storeId);
      map.set(storeId, { ...currentData, note: noteText });
      return { ...curr, [type]: map };
    });
  }

  // --- READING UPDATERS & ANOMALIES ---
  updateDetailedReading(storeId: string, field: keyof StoreReading, value: unknown) {
    if (!this.authService.canEditReadings()) return;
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

    this.dataLoaded.set(true);
    this.hasPendingLocalEdits = true;

    const type = this.utilityType();
    const cleanValue = sanitizeReadingFieldValue(field, value, type);

    this.readings.update(curr => {
      const map = new Map(curr[type] as Map<string, StoreReading>);
      const currentData = map.get(storeId) || this.createDefaultReadingForStore(storeId);
      const newData: StoreReading = { ...currentData, [field]: cleanValue };
      if (field === 'reading') {
        newData.anomalyConfirmed = false;
        newData.isRollover = false;
        this.ocrPhotoFacade.syncPhotoReadingValue(storeId, Number(cleanValue) || 0);
      }
      map.set(storeId, newData);
      return { ...curr, [type]: map };
    });

    if (field === 'reading' && cleanValue === 0) {
      if (this.autoSaveTimer) {
        clearTimeout(this.autoSaveTimer);
      }
      this.autoSaveTimer = setTimeout(() => {
        this.autoSaveTimer = null;
        if (!this.isProgrammaticLoading) {
          this.internalSave();
        }
      }, 100);
    }
  }

  onReadingBlur(storeId: string) {
    this.flushAutoSave();

    const row = this.tableData().find(r => r.storeId === storeId);
    if (!row) return;

    if (row.validationAlert.hasAlert && !row.anomalyConfirmed && row.isRead) {
      this.activeAnomalyModal.set({
        storeId: row.storeId,
        storeName: row.storeName,
        luc: row.luc,
        type: row.validationAlert.type,
        title: row.validationAlert.title,
        message: row.validationAlert.message,
        severity: row.validationAlert.severity,
        currentReading: row.currentReading,
        prevReading: row.prevReading,
        consumption: row.consumption,
        avgConsumption: row.validationAlert.avgConsumption,
        unit: this.getUnit(),
        isConfirmed: false,
        isRollover: !!row.isRollover,
        diffPct: row.validationAlert.diffPct
      });
    }
  }

  openAnomalyModal(item: BillTableRow) {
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

  confirmAnomaly(storeId: string) {
    this.updateDetailedReading(storeId, 'anomalyConfirmed', true);
    this.activeAnomalyModal.set(null);
  }

  markRollover(storeId: string) {
    this.updateDetailedReading(storeId, 'isRollover', true);
    this.updateDetailedReading(storeId, 'anomalyConfirmed', true);
    this.activeAnomalyModal.set(null);
  }

  closeAnomalyModal() {
    this.activeAnomalyModal.set(null);
  }

  toggleExcludeFromBill(storeId: string) {
    if (!this.canConfigure()) return;
    const type = this.utilityType();
    this.readings.update(curr => {
      const map = new Map(curr[type] as Map<string, StoreReading>);
      const currentData = map.get(storeId) || this.createDefaultReadingForStore(storeId);
      map.set(storeId, { ...currentData, excludedFromBill: !currentData.excludedFromBill });
      return { ...curr, [type]: map };
    });
  }

  toggleHideFromTech(storeId: string) {
    if (!this.authService.canConfigureBill()) return;
    const type = this.utilityType();
    const typeLabel = type === 'luz' ? 'Energia' : type === 'agua' ? 'Água' : 'Gás';
    const store = this.storeService.stores().find(s => s.id === storeId);
    const willHide = !isStoreHiddenFromTech(store, type);
    this.storeService.toggleHiddenFromTech(storeId, type);
    if (store) {
      this.indexedDb.showToast(
        willHide
          ? `🙈 ${store.luc} - ${store.name} marcada como Só ADM em ${typeLabel} (demais utilidades intactas)`
          : `👁️ ${store.luc} - ${store.name} visível novamente para o Técnico em ${typeLabel}`
      );
    }
  }

  // --- CLOSING CHECKLIST & LOCK ---
  openClosingChecklist() {
    this.showClosingChecklistModal.set(true);
  }

  closeClosingChecklist() {
    this.showClosingChecklistModal.set(false);
  }

  freezeMonthWithChecklist() {
    if (!this.authService.isAdmin()) {
      alert('Apenas administradores podem fechar e congelar o rateio mensal.');
      return;
    }

    const chk = this.closingChecklist();
    if (!chk.canFreeze) {
      const parts: string[] = [];
      if (!chk.readings.passed) parts.push(`${chk.readings.pendingStores} loja(s) pendente(s)`);
      if (!chk.anomalies.passed) parts.push(`${chk.anomalies.uninspectedCount} inconsistência(s) não auditada(s)`);
      const proceed = confirm(
        `Atenção: O checklist detectou pendências em aberto (${parts.join(', ')}).\n\nDeseja realmente congelar o rateio deste mês mesmo assim?`
      );
      if (!proceed) return;
    }

    this.isLocked.set(true);
    this.lockedAt.set(new Date().toISOString());
    this.lockedBy.set(this.authService.user()?.email || 'Administrador');
    this.internalSave();
    this.indexedDb.showToast(`🔒 Rateio de ${this.utilityType().toUpperCase()} (${this.selectedMonth()}) congelado com sucesso!`);
  }

  unfreezeMonth() {
    if (!this.authService.isAdmin()) return;
    const confirmUnlock = confirm(
      `Deseja REABRIR o rateio de ${this.utilityType().toUpperCase()} (${this.selectedMonth()}) para novas edições?`
    );
    if (!confirmUnlock) return;
    this.isLocked.set(false);
    this.lockedAt.set(null);
    this.lockedBy.set(null);
    this.internalSave();
    this.indexedDb.showToast('🔓 Rateio reaberto para edições.');
  }

  // --- PASTE ---
  onPasteCell(event: ClipboardEvent, startStoreId: string, field: keyof StoreReading) {
    if (!this.authService.canEditReadings()) return;
    if (this.authService.isTech() && field !== 'reading') return;

    const text = event.clipboardData?.getData('text') || '';
    if (!text.includes('\n') && !text.includes('\r')) return;

    event.preventDefault();
    const type = this.utilityType();
    const updatedMap = applySpreadsheetPasteToReadings({
      clipboardText: text,
      startStoreId,
      field,
      tableData: this.tableData(),
      currentReadings: this.readings()[type]
    });

    if (updatedMap) {
      this.readings.update(curr => ({ ...curr, [type]: updatedMap }));
    }
  }

  // --- EXPORTS & VOUCHER ---
  private buildExportSnapshot(): BillExportSnapshot {
    const type = this.utilityType();
    return {
      utilityType: type,
      month: this.selectedMonth(),
      unitPrice: this.calculatedUnitPrice(),
      totalBill: this.totalBillAmount(),
      totalConsumption: this.totalConsumption(),
      totalDistributedCost: this.totalDistributedCost(),
      totalStoreConsumption: this.totalDistributedConsumption(),
      airConditioningConsumption: this.airConditioningConsumption(),
      airConditioningCost: this.airConditioningCost(),
      commonAreaConsumption: this.commonAreaConsumption(),
      commonAreaCost: this.commonAreaCost(),
      costItems: this.currentCostItems(),
      consumptionInput:
        type === 'luz'
          ? this.luzConsumption()
          : type === 'agua'
            ? this.aguaTotalReading()
            : this.gasTotalReading(),
      tableData: this.tableData()
    };
  }

  private buildVoucherContext(): StoreVoucherContext {
    return {
      utilityType: this.utilityType(),
      month: this.selectedMonth(),
      unitPrice: this.calculatedUnitPrice() || 0,
      meterPhotos: this.meterPhotos()
    };
  }

  exportToExcel() {
    this.billExportFacade.exportToExcel(this.buildExportSnapshot());
  }

  exportInteractiveHtml() {
    this.billExportFacade.exportInteractiveHtml(
      this.buildExportSnapshot(),
      this.historyService.getAllData()
    );
  }

  async exportControladoria() {
    const type = this.utilityType();
    if (type !== 'agua' && type !== 'gas' && type !== 'luz') return;
    await this.billExportFacade.exportControladoria(
      type,
      this.historyService.getAllData(),
      this.storeService.stores(),
      this.selectedMonth()
    );
  }

  async exportControladoriaAgua() {
    await this.billExportFacade.exportControladoriaAgua(
      this.historyService.getAllData(),
      this.storeService.stores(),
      this.selectedMonth()
    );
  }

  exportToCsv() {
    this.billExportFacade.exportToCsv(this.buildExportSnapshot());
  }

  async exportPackageZip() {
    await this.billExportFacade.exportPackageZip(this.buildExportSnapshot(), this.meterPhotos());
  }

  openStoreVoucher(item: BillTableRow | null | undefined) {
    this.billExportFacade.openStoreVoucher(item, this.buildVoucherContext());
  }

  openStoreVoucherByStoreId(storeId?: string | null) {
    this.billExportFacade.openStoreVoucherByStoreId(storeId, this.tableData(), this.buildVoucherContext());
  }

  closeStoreVoucher() {
    this.billExportFacade.closeStoreVoucher();
  }

  // --- PHOTO / OCR DELEGATIONS ---
  onPhotoCaptured(event: Event, storeId: string, storeName: string, luc: string, currentReading: number) {
    return this.ocrPhotoFacade.onPhotoCaptured(event, storeId, storeName, luc, currentReading);
  }

  onAiKeysSaved(keys: { groqKey: string; geminiKey: string; openRouterKey?: string }) {
    this.ocrPhotoFacade.onAiKeysSaved(keys);
  }

  closeAiKeyModal() {
    this.ocrPhotoFacade.closeAiKeyModal();
  }

  runOcrOnPhoto(storeId: string, forceProvider?: 'auto' | 'qwen' | 'gemini' | 'openrouter', customImageDataUrl?: string) {
    return this.ocrPhotoFacade.runOcrOnPhoto(storeId, forceProvider, customImageDataUrl);
  }

  retryOcrWithOtherEngine(storeId: string) {
    return this.ocrPhotoFacade.retryOcrWithOtherEngine(storeId);
  }

  confirmOcrReading(storeId: string, currentValue: number | string | null | undefined) {
    this.ocrPhotoFacade.confirmOcrReading(storeId, currentValue);
  }

  dismissOcrFeedback(storeId: string) {
    this.ocrPhotoFacade.dismissOcrFeedback(storeId);
  }

  openBatchOcrModal() {
    return this.ocrPhotoFacade.openBatchOcrModal(this.pendingOcrCount(), this.totalPhotosCount());
  }

  closeBatchOcrModal() {
    this.ocrPhotoFacade.closeBatchOcrModal();
  }

  cancelBatchOcr() {
    this.ocrPhotoFacade.cancelBatchOcr();
  }

  executeBatchOcr(mode: boolean | 'pending' | 'unconfirmed' | 'all' = false) {
    return this.ocrPhotoFacade.executeBatchOcr(mode);
  }

  openPhotoViewer(storeId: string, customRecord?: MeterPhotoRecord) {
    this.ocrPhotoFacade.openPhotoViewer(storeId, customRecord);
  }

  syncSinglePhoto(photo: MeterPhotoRecord) {
    return this.ocrPhotoFacade.syncSinglePhoto(photo);
  }

  closePhotoViewer() {
    this.ocrPhotoFacade.closePhotoViewer();
  }

  confirmDeletePhoto(storeId: string, storeName?: string) {
    this.ocrPhotoFacade.confirmDeletePhoto(storeId, storeName);
  }

  removePhoto(storeId: string) {
    return this.ocrPhotoFacade.removePhoto(storeId);
  }

  downloadActivePhoto() {
    this.ocrPhotoFacade.downloadActivePhoto();
  }

  openAiPreAudit() {
    this.showAiPreAuditModal.set(true);
    void this.runAiPreAudit();
  }

  async runAiPreAudit() {
    this.isRunningAiPreAudit.set(true);
    try {
      const result = await this.aiPreAuditService.auditHighVariationStores({
        utilityType: this.utilityType(),
        month: this.selectedMonth(),
        thresholdPct: this.highVariationThresholdPct(),
        minCostImpact: this.highVariationMinCostImpact(),
        rows: this.highVariationRows()
      });
      this.aiPreAuditResult.set(result);
    } finally {
      this.isRunningAiPreAudit.set(false);
    }
  }

  closeAiPreAudit() {
    this.showAiPreAuditModal.set(false);
  }

  justifyStoreFromAiPreAudit(storeId: string) {
    const row = this.fieldTableData().find(r => r.storeId === storeId);
    if (!row) return;
    this.auditLogService.record({
      actor: this.authService.user()?.email || 'operador',
      action: 'justify',
      utilityType: this.utilityType(),
      month: this.selectedMonth(),
      storeId: row.storeId,
      luc: row.luc,
      reason: 'Aberta justificativa via Pré-auditoria IA'
    });
    this.showAiPreAuditModal.set(false);
    this.openQuickJustifyModal(row);
  }

  setHighVariationThreshold(pct: number) {
    const prev = this.highVariationThresholdPct();
    const updated = this.variationConfigService.setThreshold(this.utilityType(), pct);
    if (prev !== updated) {
      this.auditLogService.record({
        actor: this.authService.user()?.email || 'operador',
        action: 'threshold_change',
        utilityType: this.utilityType(),
        month: this.selectedMonth(),
        field: 'highVariationThresholdPct',
        previousValue: prev,
        newValue: updated
      });
    }
  }

  getJustificationDraft(storeId: string): string {
    const row = this.fieldTableData().find(r => r.storeId === storeId);
    if (!row) return '';
    return buildJustificationDraft(row, this.utilityType(), this.selectedMonth());
  }

  async copyExecutiveClosingSummary(): Promise<string> {
    const text = buildExecutiveClosingSummary({
      utilityType: this.utilityType(),
      month: this.selectedMonth(),
      thresholdPct: this.highVariationThresholdPct(),
      minCostImpact: this.highVariationMinCostImpact(),
      totalBillAmount: this.totalBillAmount(),
      totalDistributedCost: this.totalDistributedCost(),
      airConditioningCost: this.airConditioningCost(),
      commonAreaCost: this.commonAreaCost(),
      rows: this.fieldTableData(),
      analystReviewedBy: this.lockedBy(),
      managerApprovedBy: this.isLocked() ? this.lockedBy() : null
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.summaryCopied.set(true);
        setTimeout(() => this.summaryCopied.set(false), 2500);
      }
    } catch {
      // Clipboard indisponível em ambiente sem permissão
    }
    return text;
  }
}
