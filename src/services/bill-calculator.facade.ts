import { Injectable, inject, signal, computed, effect, untracked } from '@angular/core';
import { StoreService, generateUUID } from './store.service';
import { HistoryService } from './history.service';
import { AuthService } from './auth.service';
import { IndexedDbService } from './indexed-db.service';
import { ApportionmentEngineService, computeReconciliationBalance, parsePtBrNumber, formatPtBrInput, roundCurrency } from './apportionment-engine.service';
import { BillOcrPhotoFacade } from './bill-ocr-photo.facade';
import { BillExportFacade, BillExportSnapshot, StoreVoucherContext } from './bill-export.facade';
import { BillGovernanceFacade } from './bill-governance.facade';
import { BillImportFacade } from './bill-import.facade';
import { BillReadingActionsFacade } from './bill-reading-actions.facade';
import { computeHistoricalStats, computeZeroConsumptionLearning, HistoricalStoreStats, ZeroConsumptionLearning } from './bill-audit.helpers';
import {
  BillStatusFilter, buildBillTableRows, computeClosingChecklist, computeGasDistributionStats, computePrevMonthAudit,
  createDefaultCostItems, createDefaultReading, filterAndSortBillRows, getPreviousMonthString,
  isBillRowCompleted, isBillRowHighVariation, isBillRowUnjustified, resolvePreviousReading
} from './bill-table.helpers';
import {
  buildReadingsToSave, computeBillDistributionTotals, countUtilityReadings, getCurrentYearMonth, getUtilityUnit,
  normalizeLoadedBillReadings, normalizeLoadedCostItems, resolveActiveStoresForBill, resolveStoresForImportModal,
  shiftYearMonth, shouldIgnoreOrphanedBill, UtilityStatsSummary
} from './bill-calculator.helpers';
import { BillData, CostItem, MeterPhotoRecord, Store, StoreReading, UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { ExcelImportSuccessEvent } from '../components/excel-import-modal.component';
import { MeterSwapApplyEvent } from '../components/meter-swap-modal.component';

@Injectable()
export class BillCalculatorFacade {
  readonly storeService = inject(StoreService);
  readonly historyService = inject(HistoryService);
  readonly authService = inject(AuthService);
  readonly indexedDb = inject(IndexedDbService);
  readonly apportionmentEngine = inject(ApportionmentEngineService);
  readonly ocrPhotoFacade = inject(BillOcrPhotoFacade);
  readonly billExportFacade = inject(BillExportFacade);
  readonly governanceFacade = inject(BillGovernanceFacade);
  readonly importFacade = inject(BillImportFacade);
  readonly readingActionsFacade = inject(BillReadingActionsFacade);

  // Core Selection & Save State
  readonly utilityType = signal<UtilityType>('luz');
  readonly selectedMonth = signal<string>(getCurrentYearMonth());
  readonly selectedMonthFormatted = computed(() => this.billExportFacade.formatMonthLong(this.selectedMonth()));
  readonly isCurrentMonth = computed(() => this.selectedMonth() === getCurrentYearMonth());
  readonly dataLoaded = signal(false);
  readonly lastSaved = signal<string | null>(null);
  readonly saveStatus = signal<'saved' | 'saving' | 'error'>('saved');
  isProgrammaticLoading = true;
  isSaving = false;
  hasPendingLocalEdits = false;
  private suppressAutoSaveFromReconcile = false;
  autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

  // UI / Filter / Sort / Modal State
  readonly isConfigOpen = signal(false);
  readonly searchQuery = signal<string>('');
  readonly statusFilter = signal<BillStatusFilter>('all');
  readonly audienceFilter = signal<'all' | 'only_tech' | 'hidden_tech'>('all');
  readonly sortBy = signal<string>('route');
  readonly sortDirection = signal<'asc' | 'desc'>('asc');
  readonly mobileViewMode = signal<'cards' | 'step'>('cards');
  readonly showPrevMonthAuditModal = signal<boolean>(false);
  readonly showClosingChecklistModal = signal<boolean>(false);

  // Sub-facade Signal Aliases
  readonly isExportingExcel = this.billExportFacade.isExportingExcel;
  readonly isExportingZip = this.billExportFacade.isExportingZip;
  readonly isExportingControladoria = this.billExportFacade.isExportingControladoria;
  readonly isExportingHtml = this.billExportFacade.isExportingHtml;
  readonly showVoucherModal = this.billExportFacade.showVoucherModal;
  readonly selectedVoucherData = this.billExportFacade.selectedVoucherData;
  readonly showExcelImportModal = this.importFacade.showExcelImportModal;

  readonly stepIndex = this.readingActionsFacade.stepIndex;
  readonly activeNoteStoreId = this.readingActionsFacade.activeNoteStoreId;
  readonly activeNoteText = this.readingActionsFacade.activeNoteText;
  readonly showQuickJustifyModal = this.readingActionsFacade.showQuickJustifyModal;
  readonly activeJustifyStore = this.readingActionsFacade.activeJustifyStore;
  readonly activeAnomalyModal = this.readingActionsFacade.activeAnomalyModal;

  readonly highVariationThresholdPct = computed(() => this.governanceFacade.getThreshold(this.utilityType()));
  readonly highVariationMinCostImpact = this.governanceFacade.highVariationMinCostImpact;
  readonly highVariationOnlyUnjustified = this.governanceFacade.highVariationOnlyUnjustified;
  readonly requireEvidenceForHighVariation = this.governanceFacade.requireEvidenceForHighVariation;
  readonly summaryCopied = this.governanceFacade.summaryCopied;
  readonly isAuditSyncing = this.governanceFacade.isAuditSyncing;
  readonly closingApproval = computed(() => this.governanceFacade.getApproval(this.utilityType(), this.selectedMonth()));
  readonly auditLogEntries = computed(() => this.governanceFacade.auditEntriesForSelection(this.utilityType(), this.selectedMonth()));
  readonly auditLogCount = computed(() => this.auditLogEntries().length);
  readonly showAuditLogModal = this.governanceFacade.showAuditLogModal;
  readonly showHighVariationReviewModal = this.governanceFacade.showHighVariationReviewModal;
  readonly showMeterSwapModal = this.governanceFacade.showMeterSwapModal;
  readonly activeMeterSwapStore = this.governanceFacade.activeMeterSwapStore;
  readonly showAiPreAuditModal = this.governanceFacade.showAiPreAuditModal;
  readonly isRunningAiPreAudit = this.governanceFacade.isRunningAiPreAudit;
  readonly aiPreAuditResult = this.governanceFacade.aiPreAuditResult;

  readonly meterPhotos = this.ocrPhotoFacade.meterPhotos;
  readonly prevMonthPhotos = this.ocrPhotoFacade.prevMonthPhotos;
  readonly activePhotoRecord = this.ocrPhotoFacade.activePhotoRecord;
  readonly showPhotoModal = this.ocrPhotoFacade.showPhotoModal;
  readonly isCapturingPhoto = this.ocrPhotoFacade.isCapturingPhoto;
  readonly isConfirmingPhotoDelete = this.ocrPhotoFacade.isConfirmingPhotoDelete;
  readonly showAiKeyModal = this.ocrPhotoFacade.showAiKeyModal;
  readonly groqInputKey = this.ocrPhotoFacade.groqInputKey;
  readonly geminiInputKey = this.ocrPhotoFacade.geminiInputKey;
  readonly openRouterInputKey = this.ocrPhotoFacade.openRouterInputKey;
  readonly pendingOcrStoreId = this.ocrPhotoFacade.pendingOcrStoreId;
  readonly showBatchOcrModal = this.ocrPhotoFacade.showBatchOcrModal;
  readonly isBatchOcrRunning = this.ocrPhotoFacade.isBatchOcrRunning;
  readonly cancelBatchOcrRequested = this.ocrPhotoFacade.cancelBatchOcrRequested;
  readonly batchOcrProgress = this.ocrPhotoFacade.batchOcrProgress;
  readonly isReadingOcr = this.ocrPhotoFacade.isReadingOcr;
  readonly ocrCurrentModelLabel = this.ocrPhotoFacade.ocrCurrentModelLabel;
  readonly ocrFeedback = this.ocrPhotoFacade.ocrFeedback;
  readonly ocrPending = this.ocrPhotoFacade.ocrPending;
  readonly showOcrQuality = this.ocrPhotoFacade.showOcrQuality;

  // Lock & Permissions State
  readonly isLocked = signal<boolean>(false);
  readonly lockedAt = signal<string | null>(null);
  readonly lockedBy = signal<string | null>(null);
  readonly canEdit = computed(() => !this.isLocked() && this.authService.canEditReadings());
  readonly canConfigure = computed(() => !this.isLocked() && this.authService.canConfigureBill());

  // Detailed Utility Inputs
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
  readonly readings = signal<{ luz: Map<string, StoreReading>; agua: Map<string, StoreReading>; gas: Map<string, StoreReading> }>({
    luz: new Map(), agua: new Map(), gas: new Map()
  });

  // --- COMPUTEDS ---
  readonly utilityStats = computed<UtilityStatsSummary>(() => {
    const month = this.selectedMonth(), activeType = this.utilityType(), reads = this.readings(), bills = this.historyService.bills();
    this.storeService.stores(); this.storeService.monthlyStoreLists();
    const count = (t: UtilityType) => countUtilityReadings(this.storeService.getStoresForMonth(t, month, false), t === activeType ? reads[t] : null, bills[`${t}_${month}`]?.readings || {});
    return { luz: count('luz'), agua: count('agua'), gas: count('gas') };
  });

  readonly previousReadings = computed(() => {
    const type = this.utilityType(), month = this.selectedMonth();
    this.historyService.bills(); this.storeService.stores(); this.storeService.monthlyStoreLists();
    return this.historyService.getLastValidReadings(type, month);
  });

  readonly hasMonthlyListForSelectedMonth = computed(() => this.storeService.hasMonthlyList(this.utilityType(), this.selectedMonth()));

  readonly activeStores = computed<Store[]>(() => {
    const type = this.utilityType(), month = this.selectedMonth();
    return resolveActiveStoresForBill({
      type, month, monthStores: this.storeService.getStoresForMonth(type, month, false),
      allStores: this.storeService.stores(), monthlyLists: this.storeService.monthlyStoreLists(), readingsMap: this.readings()[type]
    });
  });

  readonly storesForImportModal = computed<Store[]>(() => resolveStoresForImportModal({
    type: this.utilityType(), month: this.selectedMonth(), activeStores: this.activeStores(),
    allStores: this.storeService.stores(), monthlyLists: this.storeService.monthlyStoreLists(),
    getStoresForMonth: (t, m, includeHidden) => this.storeService.getStoresForMonth(t, m, includeHidden)
  }));

  readonly currentCostItems = computed(() => this.utilityType() === 'luz' ? this.luzCostItems() : this.utilityType() === 'agua' ? this.aguaCostItems() : this.gasCostItems());
  readonly currentACConsumption = computed(() => this.utilityType() === 'luz' ? this.luzAC() : this.utilityType() === 'agua' ? this.aguaAC() : 0);
  readonly totalBillAmount = computed(() => (this.currentCostItems() || []).reduce((acc, item) => acc + parsePtBrNumber(item?.value), 0));

  readonly totalConsumption = computed(() => {
    const type = this.utilityType();
    if (type === 'luz') {
      const c = this.luzConsumption() || { bss1: 0, bss2: 0, bss3: 0, bss4: 0 };
      return parsePtBrNumber(c.bss1) + parsePtBrNumber(c.bss2) + parsePtBrNumber(c.bss3) + parsePtBrNumber(c.bss4);
    }
    return type === 'agua' ? parsePtBrNumber(this.aguaTotalReading()) : parsePtBrNumber(this.gasTotalReading());
  });

  readonly calculatedUnitPrice = computed(() => this.apportionmentEngine.calculateUnitPrice(this.totalBillAmount(), this.totalConsumption()));

  readonly historicalStats = computed<Map<string, HistoricalStoreStats>>(() => computeHistoricalStats({
    allData: this.historyService.getAllData(), type: this.utilityType(), currentMonth: this.selectedMonth(),
    prevMonth: this.getPreviousMonth(this.selectedMonth()), activeStores: this.activeStores(),
    allStores: this.storeService.stores(), monthlyStoreLists: this.storeService.monthlyStoreLists()
  }));

  readonly zeroConsumptionLearning = computed<Map<string, ZeroConsumptionLearning>>(() => computeZeroConsumptionLearning({
    allData: this.historyService.getAllData(), type: this.utilityType(), currentMonth: this.selectedMonth(),
    prevMonth: this.getPreviousMonth(this.selectedMonth()), activeStores: this.activeStores(),
    allStores: this.storeService.stores(), monthlyStoreLists: this.storeService.monthlyStoreLists()
  }));

  readonly tableData = computed<BillTableRow[]>(() => buildBillTableRows({
    stores: this.activeStores(), utilityType: this.utilityType(), unitPrice: this.calculatedUnitPrice(),
    readingsMap: this.readings()[this.utilityType()], prevReadings: this.previousReadings(),
    historicalStats: this.historicalStats(), zeroLearningMap: this.zeroConsumptionLearning(),
    meterPhotos: this.meterPhotos(), gasTotalReading: this.gasTotalReading() || 0,
    gasAutoDistribute: this.gasAutoDistribute(), apportionmentEngine: this.apportionmentEngine
  }));

  readonly pendingOcrCount = computed(() => this.tableData().filter(s => s.hasPhoto && (!s.isRead || s.currentReading === 0)).length);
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

  readonly gasDistributionStats = computed(() => computeGasDistributionStats({
    utilityType: this.utilityType(), gasTotalReading: this.gasTotalReading() || 0,
    gasAutoDistribute: this.gasAutoDistribute(), tableData: this.tableData(),
    totalBillAmount: this.totalBillAmount(), totalDistributedCost: this.totalDistributedCost()
  }));

  readonly fieldTableData = computed(() => {
    const all = this.tableData();
    if (!this.authService.isAdmin()) return all.filter(item => !item.hiddenFromTech);
    const audience = this.audienceFilter();
    return audience === 'only_tech' ? all.filter(i => !i.hiddenFromTech) : audience === 'hidden_tech' ? all.filter(i => i.hiddenFromTech) : all;
  });

  readonly hiddenFromTechCount = computed(() => this.tableData().filter(item => item.hiddenFromTech).length);
  readonly visibleToTechCount = computed(() => this.tableData().filter(item => !item.hiddenFromTech).length);

  readonly fieldStats = computed(() => {
    const list = this.fieldTableData(), total = list.length;
    const completed = list.filter(item => isBillRowCompleted(item)).length;
    const alerts = list.filter(item => item.hasSuspiciousAlert).length;
    const highVarMatching = list.filter(item => isBillRowHighVariation(item, {
      thresholdPct: this.highVariationThresholdPct(), minCostImpact: this.highVariationMinCostImpact()
    }));
    const highVariationUnjustified = highVarMatching.filter(item => isBillRowUnjustified(item)).length;
    const highVariation = this.highVariationOnlyUnjustified() ? highVariationUnjustified : highVarMatching.length;
    return { total, completed, pending: total - completed, alerts, highVariation, highVariationUnjustified, progressPct: total > 0 ? Math.round((completed / total) * 100) : 0 };
  });

  readonly prevMonthAudit = computed(() => computePrevMonthAudit(this.fieldTableData()));
  readonly airConditioningConsumption = computed(() => this.currentACConsumption());
  readonly airConditioningCost = computed(() => roundCurrency(this.apportionmentEngine.calculateAirConditioningCost(this.airConditioningConsumption(), this.calculatedUnitPrice())));

  readonly commonArea = computed(() => {
    const hasExcludedGasTransfer = this.excludedSapCount() > 0 && (this.excludedSapCost() > 0 || this.totalDistributedConsumption() > 0);
    const isGasProportional = this.utilityType() === 'gas' && this.gasAutoDistribute() && !hasExcludedGasTransfer;
    return this.apportionmentEngine.calculateCommonArea(
      this.totalConsumption(), this.totalBillAmount(), this.totalDistributedConsumption(),
      this.totalDistributedCost(), this.airConditioningConsumption(), this.airConditioningCost(), isGasProportional
    );
  });

  readonly commonAreaConsumption = computed(() => this.commonArea().consumption);
  readonly commonAreaCost = computed(() => this.commonArea().cost);
  readonly isOverMetered = computed(() => Boolean(this.commonArea().isOverMetered));
  readonly overMeteringConsumption = computed(() => this.commonArea().overMeteringConsumption || 0);
  readonly overMeteringCost = computed(() => this.commonArea().overMeteringCost || 0);

  readonly reconciliationBalance = computed(() => computeReconciliationBalance({
    totalBill: this.totalBillAmount(), tenantsCost: this.totalDistributedCost(),
    acCost: this.airConditioningCost(), commonAreaCost: this.commonAreaCost()
  }));

  readonly closingChecklist = computed(() => computeClosingChecklist({
    tableData: this.tableData(), prevAudit: this.prevMonthAudit(),
    totalBillAmount: this.totalBillAmount() || 0, totalDistributedCost: this.totalDistributedCost() || 0,
    airConditioningCost: this.airConditioningCost() || 0, commonAreaCost: this.commonAreaCost() || 0,
    gasTotalReading: this.gasTotalReading() || 0, gasAutoDistribute: this.gasAutoDistribute(),
    isLocked: this.isLocked(), lockedAt: this.lockedAt(), lockedBy: this.lockedBy(),
    highVariationThresholdPct: this.highVariationThresholdPct(),
    highVariationMinCostImpact: this.highVariationMinCostImpact(),
    requireEvidenceForHighVariation: this.requireEvidenceForHighVariation()
  }));

  readonly filteredTableData = computed(() => filterAndSortBillRows({
    rows: this.fieldTableData(), statusFilter: this.statusFilter(), searchQuery: this.searchQuery(),
    sortBy: this.sortBy(), sortDirection: this.sortDirection(),
    highVariationThresholdPct: this.highVariationThresholdPct(),
    highVariationMinCostImpact: this.highVariationMinCostImpact(),
    highVariationOnlyUnjustified: this.highVariationOnlyUnjustified()
  }));

  readonly highVariationRows = computed(() => filterAndSortBillRows({
    rows: this.fieldTableData(), statusFilter: 'high_variation', searchQuery: '', sortBy: 'variation', sortDirection: 'desc',
    highVariationThresholdPct: this.highVariationThresholdPct(),
    highVariationMinCostImpact: this.highVariationMinCostImpact(),
    highVariationOnlyUnjustified: this.highVariationOnlyUnjustified()
  }));

  readonly currentStepStore = computed(() => {
    const list = this.fieldTableData();
    return list.length === 0 ? null : list[Math.min(Math.max(0, this.stepIndex()), list.length - 1)];
  });

  readonly nextStepStore = computed(() => {
    const list = this.fieldTableData(), curr = this.stepIndex();
    return curr < list.length - 1 ? list[curr + 1] : null;
  });

  readonly stepReadCount = computed(() => this.fieldTableData().filter(s => isBillRowCompleted(s)).length);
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
        this.suppressAutoSaveFromReconcile = true;
        this.readings.update(curr => ({ ...curr, [type]: updatedMap }));
      },
      updateDetailedReading: (storeId, field, value) => this.updateDetailedReading(storeId, field, value),
      saveBill: () => this.internalSave()
    });

    this.importFacade.configure({
      getUtilityType: () => this.utilityType(),
      getSelectedMonth: () => this.selectedMonth(),
      getActiveStores: () => this.activeStores(),
      canConfigure: () => this.canConfigure(),
      getReadingsForUtility: type => this.readings()[type],
      replaceReadingsForUtility: (type, updatedMap) => this.readings.update(curr => ({ ...curr, [type]: updatedMap })),
      createDefaultReadingForStore: storeId => this.createDefaultReadingForStore(storeId),
      applyBillSummary: (type, bs) => this.applyImportedBillSummary(type, bs),
      saveBill: () => this.internalSave(),
      cancelAutoSaveAndBeginLoading: () => { this.isProgrammaticLoading = true; this.clearAutoSaveTimer(); },
      resetFormValues: type => this.resetFormValues(type),
      reloadCurrentSelection: () => this.loadDataForCurrentSelection()
    });

    this.readingActionsFacade.configure({
      getUtilityType: () => this.utilityType(),
      getSelectedMonth: () => this.selectedMonth(),
      canEdit: () => this.canEdit(),
      canConfigure: () => this.canConfigure(),
      getTableData: () => this.tableData(),
      getFieldTableData: () => this.fieldTableData(),
      getPrevFrequentZeroPending: () => this.prevMonthAudit().frequentZeroPending,
      getReadingsForUtility: type => this.readings()[type],
      replaceReadingsForUtility: (type, updatedMap) => this.readings.update(curr => ({ ...curr, [type]: updatedMap })),
      createDefaultReadingForStore: storeId => this.createDefaultReadingForStore(storeId),
      markDataLoaded: () => this.dataLoaded.set(true),
      markPendingLocalEdits: () => { this.hasPendingLocalEdits = true; },
      saveBill: () => this.internalSave(),
      flushAutoSave: () => this.flushAutoSave(),
      triggerQuickAutoSave: () => this.triggerQuickAutoSave(),
      scheduleZeroReadingSave: () => this.scheduleAutoSave(100)
    });

    this.ocrPhotoFacade.initAiKeysSync();
    void this.governanceFacade.syncFromCloud(this.utilityType(), this.selectedMonth());

    effect(() => { this.utilityType(); this.selectedMonth(); untracked(() => this.loadDataForCurrentSelection()); }, { allowSignalWrites: true });
    effect(() => { if (this.authService.isTech() && this.isMobile()) this.isConfigOpen.set(false); }, { allowSignalWrites: true });
    effect(() => {
      const remote = this.historyService.bills()[`${this.utilityType()}_${this.selectedMonth()}`];
      untracked(() => {
        if (!remote || this.isSaving || this.isProgrammaticLoading) return;
        if (remote.lastUpdated && remote.lastUpdated !== this.lastSaved()) this.loadDataForCurrentSelection();
      });
    }, { allowSignalWrites: true });

    effect(onCleanup => {
      this.currentCostItems(); this.luzConsumption(); this.aguaTotalReading();
      this.gasTotalReading(); this.gasAutoDistribute(); this.currentACConsumption(); this.readings();
      untracked(() => {
        if (this.suppressAutoSaveFromReconcile) { this.suppressAutoSaveFromReconcile = false; return; }
        if (this.isProgrammaticLoading || !this.authService.canEditReadings()) return;
        this.hasPendingLocalEdits = true;
        this.saveStatus.set('saving');
        this.scheduleAutoSave(800);
        onCleanup(() => this.clearAutoSaveTimer());
      });
    });

    this.ocrPhotoFacade.subscribeToRealtimePhotos();
    this.governanceFacade.startRealtimeSync(() => ({
      utilityType: this.utilityType(),
      month: this.selectedMonth()
    }));
  }

  private clearAutoSaveTimer() { if (this.autoSaveTimer) { clearTimeout(this.autoSaveTimer); this.autoSaveTimer = null; } }
  private scheduleAutoSave(delayMs: number) {
    this.clearAutoSaveTimer();
    this.autoSaveTimer = setTimeout(() => { this.autoSaveTimer = null; if (!this.isProgrammaticLoading) this.internalSave(); }, delayMs);
  }
  destroy() { this.clearAutoSaveTimer(); this.ocrPhotoFacade.destroy(); this.governanceFacade.stopRealtimeSync(); }
  isMobile(): boolean { return typeof window !== 'undefined' ? window.innerWidth < 1280 : false; }
  toggleConfigVisibility() { this.isConfigOpen.update(v => !v); }

  flushAutoSave() {
    const hadPending = this.hasPendingLocalEdits || this.autoSaveTimer !== null;
    this.clearAutoSaveTimer();
    if (hadPending && !this.isProgrammaticLoading && this.authService.canEditReadings()) this.internalSave();
  }

  refreshFromCloudOnResume() {
    if (this.isSaving || this.hasPendingLocalEdits) return;
    if (typeof this.historyService?.refreshBillsFromSupabase === 'function') {
      this.historyService.refreshBillsFromSupabase().catch(() => {});
    }
    void this.governanceFacade.syncFromCloud(this.utilityType(), this.selectedMonth());
  }

  private prepareSelectionSwitch() {
    if (this.autoSaveTimer) { this.clearAutoSaveTimer(); this.internalSave(); }
    this.isProgrammaticLoading = true;
    this.saveStatus.set('saved');
    this.stepIndex.set(0);
    this.showPhotoModal.set(false);
    this.activePhotoRecord.set(null);
    this.activeAnomalyModal.set(null);
    this.governanceFacade.closeMeterSwapModal();
    this.governanceFacade.closeHighVariationReviewModal();
  }

  setUtility(type: UtilityType) {
    if (this.utilityType() === type) return;
    this.prepareSelectionSwitch();
    this.importFacade.closeExcelImportModal();
    this.utilityType.set(type);
  }

  onMonthChange(newMonth: string) {
    if (this.selectedMonth() === newMonth) return;
    this.prepareSelectionSwitch();
    this.selectedMonth.set(newMonth);
  }

  goToPreviousMonth() { this.onMonthChange(shiftYearMonth(this.selectedMonth(), -1)); }
  goToNextMonth() { this.onMonthChange(shiftYearMonth(this.selectedMonth(), 1)); }
  goToCurrentMonth() { this.onMonthChange(getCurrentYearMonth()); }
  getPreviousMonth(currentMonth: string): string { return getPreviousMonthString(currentMonth); }
  getUnit(): string { return getUtilityUnit(this.utilityType()); }
  formatPtBr(value: number | null | undefined): string { return formatPtBrInput(value, 4); }
  getPercentage(cost: number): string {
    const total = this.totalBillAmount();
    return !Number.isFinite(total) || total <= 0 || !Number.isFinite(cost) ? '0.0' : ((cost / total) * 100).toFixed(2);
  }

  private createDefaultReadingForStore(storeId: string): StoreReading {
    const base = createDefaultReading();
    const store = this.storeService.stores().find(s => s.id === storeId);
    const prevEntry = store ? resolvePreviousReading(store, this.previousReadings()) : this.previousReadings().get(storeId);
    const inheritedConst = Number(prevEntry?.constant);
    if (Number.isFinite(inheritedConst) && inheritedConst > 0) base.constant = inheritedConst;
    return base;
  }

  private applyImportedBillSummary(type: UtilityType, bs: NonNullable<ExcelImportSuccessEvent['billSummary']>) {
    if (bs.costItems?.length) {
      if (type === 'luz') this.luzCostItems.set(bs.costItems);
      else if (type === 'agua') this.aguaCostItems.set(bs.costItems);
      else this.gasCostItems.set(bs.costItems);
    }
    if (type === 'luz' && bs.luzConsumption) this.luzConsumption.set({ ...bs.luzConsumption });
    else if (type === 'agua' && bs.totalConsumption && bs.totalConsumption > 0) this.aguaTotalReading.set(bs.totalConsumption);
    else if (type === 'gas' && bs.totalConsumption && bs.totalConsumption > 0) this.gasTotalReading.set(bs.totalConsumption);
    if (bs.acConsumption && bs.acConsumption > 0) {
      if (type === 'luz') this.luzAC.set(bs.acConsumption);
      else if (type === 'agua') this.aguaAC.set(bs.acConsumption);
    }
  }

  // --- PERSISTENCE ---
  internalSave() {
    if (!this.authService.canEditReadings() || this.isProgrammaticLoading) return;
    this.hasPendingLocalEdits = false;
    this.isSaving = true;
    this.dataLoaded.set(true);
    const type = this.utilityType(), month = this.selectedMonth();
    const dataToSave: BillData = {
      costItems: this.currentCostItems(),
      consumptionInput: type === 'luz' ? this.luzConsumption() : type === 'agua' ? this.aguaTotalReading() : this.gasTotalReading(),
      acInput: this.currentACConsumption(),
      readings: buildReadingsToSave({ readingsMap: this.readings()[type], tableData: this.tableData(), existingStoreIds: new Set(this.storeService.stores().map(s => s.id)) }),
      lastUpdated: new Date().toISOString(),
      isLocked: this.isLocked(),
      lockedAt: this.lockedAt() || undefined,
      lockedBy: this.lockedBy() || undefined,
      gasAutoDistribute: type === 'gas' ? this.gasAutoDistribute() : undefined
    };
    this.historyService.saveBill(type, month, dataToSave);
    this.lastSaved.set(this.historyService.getBill(type, month)?.lastUpdated || dataToSave.lastUpdated);
    this.saveStatus.set('saved');
    setTimeout(() => { this.isSaving = false; }, 400);
  }

  loadDataForCurrentSelection() {
    this.isProgrammaticLoading = true;
    this.hasPendingLocalEdits = false;
    this.suppressAutoSaveFromReconcile = false;
    this.clearAutoSaveTimer();
    const type = this.utilityType(), month = this.selectedMonth();
    this.meterPhotos.set({});
    this.prevMonthPhotos.set({});

    const rawExistingData = this.historyService.getBill(type, month);
    const existingData = shouldIgnoreOrphanedBill({
      rawExistingData, type, month, monthlyLists: this.storeService.monthlyStoreLists(),
      hasMonthlyList: this.storeService.hasMonthlyList(type, month), currentStores: this.storeService.stores()
    }) ? null : rawExistingData;

    if (existingData) {
      this.isLocked.set(!!existingData.isLocked);
      this.lockedAt.set(existingData.lockedAt || null);
      this.lockedBy.set(existingData.lockedBy || null);
      const costItems = normalizeLoadedCostItems(existingData.costItems);
      if (type === 'luz') {
        this.luzCostItems.set(costItems);
        const ci = existingData.consumptionInput;
        this.luzConsumption.set(ci && typeof ci === 'object'
          ? { bss1: parsePtBrNumber(ci.bss1), bss2: parsePtBrNumber(ci.bss2), bss3: parsePtBrNumber(ci.bss3), bss4: parsePtBrNumber(ci.bss4) }
          : { bss1: parsePtBrNumber(ci), bss2: 0, bss3: 0, bss4: 0 });
        this.luzAC.set(parsePtBrNumber(existingData.acInput));
      } else if (type === 'agua') {
        this.aguaCostItems.set(costItems);
        this.aguaTotalReading.set(parsePtBrNumber(existingData.consumptionInput));
        this.aguaAC.set(parsePtBrNumber(existingData.acInput));
      } else {
        this.gasCostItems.set(costItems);
        this.gasAutoDistribute.set(existingData.gasAutoDistribute !== undefined ? existingData.gasAutoDistribute : true);
        this.gasTotalReading.set(parsePtBrNumber(existingData.consumptionInput));
      }
      this.readings.update(curr => ({ ...curr, [type]: normalizeLoadedBillReadings(existingData.readings) }));
      this.lastSaved.set(existingData.lastUpdated);
      this.dataLoaded.set(true);
    } else {
      this.resetFormValues(type);
      this.lastSaved.set(null); this.dataLoaded.set(false);
      this.isLocked.set(false); this.lockedAt.set(null); this.lockedBy.set(null);
    }

    void this.ocrPhotoFacade.loadPhotosForSelection(type, month, this.getPreviousMonth(month), this.previousReadings());
    this.saveStatus.set('saved');
    setTimeout(() => { this.isProgrammaticLoading = false; this.saveStatus.set('saved'); }, 300);
  }

  resetFormValues(type: UtilityType) {
    if (type === 'luz') {
      this.luzCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.luzConsumption.set({ bss1: 0, bss2: 0, bss3: 0, bss4: 0 }); this.luzAC.set(0);
    } else if (type === 'agua') {
      this.aguaCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.aguaTotalReading.set(0); this.aguaAC.set(0);
    } else {
      this.gasCostItems.update(items => items.map(i => ({ ...i, value: 0 })));
      this.gasTotalReading.set(0);
    }
    this.readings.update(curr => ({ ...curr, [type]: new Map() }));
  }

  // --- COST ITEMS & CONSUMPTION MUTATORS ---
  private updateCostItems(updater: (items: CostItem[]) => CostItem[]) {
    const type = this.utilityType();
    if (type === 'luz') this.luzCostItems.update(updater);
    else if (type === 'agua') this.aguaCostItems.update(updater);
    else this.gasCostItems.update(updater);
  }
  addCostItem() { if (this.authService.canConfigureBill()) this.updateCostItems(items => [...items, { id: generateUUID(), name: 'Novo Item de Custo', value: 0 }]); }
  removeCostItem(id: string) { if (this.authService.canConfigureBill()) this.updateCostItems(items => items.filter(i => i.id !== id)); }
  updateItemValue(id: string, val: number) { if (this.authService.canConfigureBill()) { const v = parsePtBrNumber(val); this.updateCostItems(items => items.map(i => i.id === id ? { ...i, value: v } : i)); } }
  updateItemName(id: string, name: string) { if (this.authService.canConfigureBill()) this.updateCostItems(items => items.map(i => i.id === id ? { ...i, name } : i)); }
  updateLuzCons(field: keyof ReturnType<typeof this.luzConsumption>, value: number) { if (this.authService.canConfigureBill()) this.luzConsumption.update(c => ({ ...c, [field]: Number(value) || 0 })); }
  onLuzConsInput(field: keyof ReturnType<typeof this.luzConsumption>, event: Event) { if (this.authService.canConfigureBill()) this.updateLuzCons(field, parsePtBrNumber((event.target as HTMLInputElement).value)); }
  onLuzConsBlur(field: keyof ReturnType<typeof this.luzConsumption>, event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) this.updateLuzCons(field, parsePtBrNumber(input.value));
    input.value = this.formatPtBr(this.luzConsumption()[field]);
  }
  onTotalReadingInput(type: 'agua' | 'gas', event: Event) {
    if (!this.authService.canConfigureBill()) return;
    const parsed = parsePtBrNumber((event.target as HTMLInputElement).value);
    if (type === 'agua') this.aguaTotalReading.set(parsed); else this.gasTotalReading.set(parsed);
  }
  onTotalReadingBlur(type: 'agua' | 'gas', event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) {
      const parsed = parsePtBrNumber(input.value);
      if (type === 'agua') this.aguaTotalReading.set(parsed); else this.gasTotalReading.set(parsed);
    }
    input.value = this.formatPtBr(type === 'agua' ? this.aguaTotalReading() : this.gasTotalReading());
  }
  setAirConditioning(val: number) {
    if (!this.authService.canConfigureBill()) return;
    const safeVal = Number.isNaN(Number(val)) ? 0 : Number(val);
    if (this.utilityType() === 'luz') this.luzAC.set(safeVal); else if (this.utilityType() === 'agua') this.aguaAC.set(safeVal);
  }
  onAcInput(event: Event) { if (this.authService.canConfigureBill()) this.setAirConditioning(parsePtBrNumber((event.target as HTMLInputElement).value)); }
  onAcBlur(event: Event) {
    const input = event.target as HTMLInputElement;
    if (this.authService.canConfigureBill()) this.setAirConditioning(parsePtBrNumber(input.value));
    input.value = this.formatPtBr(this.currentACConsumption());
  }

  // --- SORT, FILTER & AUDIT NAVIGATION ---
  toggleSort(col: string) {
    if (this.sortBy() === col || (col === 'storeName' && this.sortBy() === 'name')) { this.sortDirection.update(d => d === 'asc' ? 'desc' : 'asc'); return; }
    this.sortBy.set(col);
    const descFirst = ['consumption', 'cost', 'prevCost', 'currentReading', 'prevReading', 'prevConsumption', 'variation', 'fluxoCost', 'adjustmentAdd', 'virtual', 'hasPhoto'];
    this.sortDirection.set(descFirst.includes(col) ? 'desc' : 'asc');
  }
  setQuickSort(col: 'route' | 'luc' | 'name') {
    if (this.sortBy() === col || (col === 'name' && this.sortBy() === 'storeName')) this.sortDirection.update(d => d === 'asc' ? 'desc' : 'asc');
    else { this.sortBy.set(col); this.sortDirection.set('asc'); }
  }
  togglePrevMissingFilter() { if (this.statusFilter() === 'prev_missing') this.statusFilter.set('all'); else this.filterByPrevMissingAndClose(); }
  filterByPrevMissingAndClose() { this.statusFilter.set('prev_missing'); this.sortBy.set('route'); this.sortDirection.set('asc'); this.mobileViewMode.set('cards'); this.showPrevMonthAuditModal.set(false); }
  jumpToStoreFromAudit(storeId: string) {
    this.showPrevMonthAuditModal.set(false); this.mobileViewMode.set('cards');
    if (this.statusFilter() === 'completed') this.statusFilter.set('all');
    setTimeout(() => {
      const el = document.getElementById('store-row-' + storeId) || document.getElementById('store-card-' + storeId);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const input = (document.getElementById('reading-input-' + storeId) || document.getElementById('reading-card-input-' + storeId) || el.querySelector('input[type="number"]')) as HTMLInputElement | null;
      if (input) { input.focus(); input.select(); }
    }, 150);
  }
  triggerQuickAutoSave() { this.scheduleAutoSave(200); }

  // --- CLOSING CHECKLIST & LOCK ---
  openClosingChecklist() { this.showClosingChecklistModal.set(true); }
  closeClosingChecklist() { this.showClosingChecklistModal.set(false); }

  freezeMonthWithChecklist() {
    if (!this.authService.isAdmin()) { alert('Apenas administradores podem fechar e congelar o rateio mensal.'); return; }
    const chk = this.closingChecklist();
    if (chk.evidence.required && !chk.evidence.passed) {
      alert(`Fechamento bloqueado: a evidência obrigatória exige foto ou justificativa para lojas com variação acima de ±${chk.evidence.thresholdPct}%. Restam ${chk.evidence.missingCount} loja(s) sem evidência.`);
      return;
    }
    if (!chk.canFreeze) {
      const parts: string[] = [];
      if (!chk.readings.passed) parts.push(`${chk.readings.pendingStores} loja(s) pendente(s)`);
      if (!chk.anomalies.passed) parts.push(`${chk.anomalies.uninspectedCount} inconsistência(s) não auditada(s)`);
      if (!chk.continuity.passed) parts.push(`${chk.continuity.pendingCount} loja(s) do mês anterior pendente(s)`);
      if (!confirm(`Atenção: O checklist detectou pendências em aberto (${parts.join(', ')}).\n\nDeseja realmente congelar o rateio deste mês mesmo assim?`)) return;
    }
    const actor = this.authService.user()?.email || 'Administrador';
    this.isLocked.set(true); this.lockedAt.set(new Date().toISOString()); this.lockedBy.set(actor);
    this.governanceFacade.recordAuditEvent({ actor, action: 'freeze_month', utilityType: this.utilityType(), month: this.selectedMonth(), field: 'isLocked', previousValue: false, newValue: true });
    this.internalSave();
    this.indexedDb.showToast(`🔒 Rateio de ${this.utilityType().toUpperCase()} (${this.selectedMonth()}) congelado com sucesso!`);
  }

  unfreezeMonth() {
    if (!this.authService.canConfigureBill()) return;
    if (!confirm(`Deseja REABRIR o rateio de ${this.utilityType().toUpperCase()} (${this.selectedMonth()}) para novas edições?`)) return;
    const actor = this.authService.user()?.email || 'Administrador';
    this.isLocked.set(false); this.lockedAt.set(null); this.lockedBy.set(null);
    this.governanceFacade.recordAuditEvent({ actor, action: 'unfreeze_month', utilityType: this.utilityType(), month: this.selectedMonth(), field: 'isLocked', previousValue: true, newValue: false });
    this.internalSave();
    this.indexedDb.showToast('🔓 Rateio reaberto para edições.');
  }

  // --- DELEGATIONS: IMPORT ---
  openExcelImportModal() { this.importFacade.openExcelImportModal(); }
  closeExcelImportModal() { this.importFacade.closeExcelImportModal(); }
  onExcelImportApplied(event: ExcelImportSuccessEvent) { this.importFacade.onExcelImportApplied(event); }
  confirmClearMonthStores() { return this.importFacade.confirmClearMonthStores(); }

  // --- DELEGATIONS: READING ACTIONS ---
  quickAdjustReading(stepStore: BillTableRow | null, delta: number) { this.readingActionsFacade.quickAdjustReading(stepStore, delta); }
  copyPreviousReading(stepStore: BillTableRow | null) { this.readingActionsFacade.copyPreviousReading(stepStore); }
  nextStep() { this.readingActionsFacade.nextStep(); }
  saveAndNextStep(stepStore: BillTableRow | null) { this.readingActionsFacade.saveAndNextStep(stepStore); }
  prevStep() { this.readingActionsFacade.prevStep(); }
  jumpToNextPending() { this.readingActionsFacade.jumpToNextPending(); }
  setStepIndex(idx: number) { this.readingActionsFacade.setStepIndex(idx); }
  openQuickJustifyModal(store: BillTableRow) { this.readingActionsFacade.openQuickJustifyModal(store); }
  closeQuickJustifyModal() { this.readingActionsFacade.closeQuickJustifyModal(); }
  quickJustifyStore(storeId: string, reason: string, replicatePrevReading = true) { this.readingActionsFacade.quickJustifyStore(storeId, reason, replicatePrevReading); }
  batchJustifyFrequentZero() { this.readingActionsFacade.batchJustifyFrequentZero(); }
  openNoteEditor(storeId: string, currentNote?: string) { this.readingActionsFacade.openNoteEditor(storeId, currentNote); }
  closeNoteEditor() { this.readingActionsFacade.closeNoteEditor(); }
  saveNote(storeId: string) { this.readingActionsFacade.saveNote(storeId); }
  applyQuickTag(storeId: string, tag: string) { this.readingActionsFacade.applyQuickTag(storeId, tag); }
  clearNote(storeId: string) { this.readingActionsFacade.clearNote(storeId); }
  updateStoreNote(storeId: string, noteText: string) { this.readingActionsFacade.updateStoreNote(storeId, noteText); }
  updateDetailedReading(storeId: string, field: keyof StoreReading, value: unknown) { this.readingActionsFacade.updateDetailedReading(storeId, field, value); }
  onReadingBlur(storeId: string) { this.readingActionsFacade.onReadingBlur(storeId); }
  openAnomalyModal(item: BillTableRow) { this.readingActionsFacade.openAnomalyModal(item); }
  confirmAnomaly(storeId: string) { this.readingActionsFacade.confirmAnomaly(storeId); }
  markRollover(storeId: string) { this.readingActionsFacade.markRollover(storeId); }
  closeAnomalyModal() { this.readingActionsFacade.closeAnomalyModal(); }
  toggleExcludeFromBill(storeId: string) { this.readingActionsFacade.toggleExcludeFromBill(storeId); }
  toggleHideFromTech(storeId: string) { this.readingActionsFacade.toggleHideFromTech(storeId); }
  onPasteCell(event: ClipboardEvent, startStoreId: string, field: keyof StoreReading) { this.readingActionsFacade.onPasteCell(event, startStoreId, field); }
  applyDecimalTypoFix(storeId: string, suggestedReading: number) { this.readingActionsFacade.applyDecimalTypoFix(storeId, suggestedReading); }
  applyMeterSwap(event: MeterSwapApplyEvent) { this.readingActionsFacade.applyMeterSwap(event); }

  // --- DELEGATIONS: EXPORTS & VOUCHER ---
  private buildExportSnapshot(): BillExportSnapshot {
    const type = this.utilityType();
    return {
      utilityType: type, month: this.selectedMonth(), unitPrice: this.calculatedUnitPrice(), totalBill: this.totalBillAmount(),
      totalConsumption: this.totalConsumption(), totalDistributedCost: this.totalDistributedCost(),
      totalStoreConsumption: this.totalDistributedConsumption(), airConditioningConsumption: this.airConditioningConsumption(),
      airConditioningCost: this.airConditioningCost(), commonAreaConsumption: this.commonAreaConsumption(),
      commonAreaCost: this.commonAreaCost(), costItems: this.currentCostItems(),
      consumptionInput: type === 'luz' ? this.luzConsumption() : type === 'agua' ? this.aguaTotalReading() : this.gasTotalReading(),
      tableData: this.tableData()
    };
  }
  private buildVoucherContext(): StoreVoucherContext {
    return { utilityType: this.utilityType(), month: this.selectedMonth(), unitPrice: this.calculatedUnitPrice() || 0, meterPhotos: this.meterPhotos() };
  }
  exportToExcel() { this.billExportFacade.exportToExcel(this.buildExportSnapshot()); }
  exportInteractiveHtml() { this.billExportFacade.exportInteractiveHtml(this.buildExportSnapshot(), this.historyService.getAllData()); }
  async exportControladoria() {
    const type = this.utilityType();
    if (type !== 'agua' && type !== 'gas' && type !== 'luz') return;
    await this.billExportFacade.exportControladoria(type, this.historyService.getAllData(), this.storeService.stores(), this.selectedMonth());
  }
  async exportControladoriaAgua() { await this.billExportFacade.exportControladoriaAgua(this.historyService.getAllData(), this.storeService.stores(), this.selectedMonth()); }
  exportToCsv() { this.billExportFacade.exportToCsv(this.buildExportSnapshot()); }
  async exportPackageZip() { await this.billExportFacade.exportPackageZip(this.buildExportSnapshot(), this.meterPhotos()); }
  openStoreVoucher(item: BillTableRow | null | undefined) { this.billExportFacade.openStoreVoucher(item, this.buildVoucherContext()); }
  openStoreVoucherByStoreId(storeId?: string | null) { this.billExportFacade.openStoreVoucherByStoreId(storeId, this.tableData(), this.buildVoucherContext()); }
  closeStoreVoucher() { this.billExportFacade.closeStoreVoucher(); }

  // --- DELEGATIONS: PHOTO / OCR ---
  onPhotoCaptured(event: Event, storeId: string, storeName: string, luc: string, currentReading: number) { return this.ocrPhotoFacade.onPhotoCaptured(event, storeId, storeName, luc, currentReading); }
  onAiKeysSaved(keys: { groqKey: string; geminiKey: string; openRouterKey?: string }) { this.ocrPhotoFacade.onAiKeysSaved(keys); }
  closeAiKeyModal() { this.ocrPhotoFacade.closeAiKeyModal(); }
  runOcrOnPhoto(storeId: string, forceProvider?: 'auto' | 'qwen' | 'gemini' | 'openrouter', customImageDataUrl?: string) { return this.ocrPhotoFacade.runOcrOnPhoto(storeId, forceProvider, customImageDataUrl); }
  retryOcrWithOtherEngine(storeId: string) { return this.ocrPhotoFacade.retryOcrWithOtherEngine(storeId); }
  confirmOcrReading(storeId: string, currentValue: number | string | null | undefined) { this.ocrPhotoFacade.confirmOcrReading(storeId, currentValue); }
  dismissOcrFeedback(storeId: string) { this.ocrPhotoFacade.dismissOcrFeedback(storeId); }
  openBatchOcrModal() { return this.ocrPhotoFacade.openBatchOcrModal(this.pendingOcrCount(), this.totalPhotosCount()); }
  closeBatchOcrModal() { this.ocrPhotoFacade.closeBatchOcrModal(); }
  cancelBatchOcr() { this.ocrPhotoFacade.cancelBatchOcr(); }
  executeBatchOcr(mode: boolean | 'pending' | 'unconfirmed' | 'all' = false) { return this.ocrPhotoFacade.executeBatchOcr(mode); }
  openPhotoViewer(storeId: string, customRecord?: MeterPhotoRecord) { this.ocrPhotoFacade.openPhotoViewer(storeId, customRecord); }
  syncSinglePhoto(photo: MeterPhotoRecord) { return this.ocrPhotoFacade.syncSinglePhoto(photo); }
  closePhotoViewer() { this.ocrPhotoFacade.closePhotoViewer(); }
  confirmDeletePhoto(storeId: string, storeName?: string) { this.ocrPhotoFacade.confirmDeletePhoto(storeId, storeName); }
  removePhoto(storeId: string) { return this.ocrPhotoFacade.removePhoto(storeId); }
  downloadActivePhoto() { this.ocrPhotoFacade.downloadActivePhoto(); }

  // --- DELEGATIONS: GOVERNANCE ---
  openAiPreAudit() { this.showAiPreAuditModal.set(true); void this.runAiPreAudit(); }
  runAiPreAudit() { return this.governanceFacade.runAiPreAudit({ utilityType: this.utilityType(), month: this.selectedMonth(), rows: this.highVariationRows() }); }
  closeAiPreAudit() { this.showAiPreAuditModal.set(false); }
  openAuditLogModal() { this.governanceFacade.openAuditLogModal(); }
  closeAuditLogModal() { this.governanceFacade.closeAuditLogModal(); }
  openHighVariationReviewModal() { this.governanceFacade.openHighVariationReviewModal(); }
  closeHighVariationReviewModal() { this.governanceFacade.closeHighVariationReviewModal(); }
  openMeterSwapModal(store: BillTableRow) { this.governanceFacade.openMeterSwapModal(store); }
  closeMeterSwapModal() { this.governanceFacade.closeMeterSwapModal(); }
  syncGovernanceFromCloud() { return this.governanceFacade.syncFromCloud(this.utilityType(), this.selectedMonth()); }
  justifyStoreFromAiPreAudit(storeId: string) {
    const row = this.fieldTableData().find(r => r.storeId === storeId);
    if (!row) return;
    this.governanceFacade.recordJustifyFromPreAudit(row, this.utilityType(), this.selectedMonth(), this.authService.user()?.email || 'operador');
    this.showAiPreAuditModal.set(false);
    this.openQuickJustifyModal(row);
  }
  setHighVariationThreshold(pct: number) { this.governanceFacade.setThreshold(this.utilityType(), this.selectedMonth(), pct, this.authService.user()?.email || 'operador', this.canConfigure()); }
  setRequireEvidenceForHighVariation(required: boolean): boolean { return this.governanceFacade.setRequireEvidenceForHighVariation(required, this.utilityType(), this.selectedMonth(), this.authService.user()?.email || 'operador', this.canConfigure()); }
  getJustificationDraft(storeId: string): string {
    const row = this.fieldTableData().find(r => r.storeId === storeId);
    return row ? this.governanceFacade.getJustificationDraft(row, this.utilityType(), this.selectedMonth()) : '';
  }
  copyExecutiveClosingSummary(): Promise<string> {
    return this.governanceFacade.copyExecutiveClosingSummary({
      utilityType: this.utilityType(), month: this.selectedMonth(), totalBillAmount: this.totalBillAmount(),
      totalDistributedCost: this.totalDistributedCost(), airConditioningCost: this.airConditioningCost(),
      commonAreaCost: this.commonAreaCost(), rows: this.fieldTableData()
    });
  }
  markAnalystReviewed() { this.governanceFacade.markAnalystReviewed(this.utilityType(), this.selectedMonth(), this.authService.user()?.email || 'Analista', this.canEdit()); }
  markManagerApproved() { this.governanceFacade.markManagerApproved(this.utilityType(), this.selectedMonth(), this.authService.user()?.email || 'Gerência', this.canConfigure()); }
  resetClosingApproval() { this.governanceFacade.resetApproval(this.utilityType(), this.selectedMonth(), this.authService.user()?.email || 'operador', this.canConfigure()); }
}
