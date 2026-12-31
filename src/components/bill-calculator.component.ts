import { Component, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { BillOcrPhotoFacade } from '../services/bill-ocr-photo.facade';
import { BillExportFacade } from '../services/bill-export.facade';
import { BillGovernanceFacade } from '../services/bill-governance.facade';
import { BillImportFacade } from '../services/bill-import.facade';
import { BillReadingActionsFacade } from '../services/bill-reading-actions.facade';
import { BillCalculatorFacade } from '../services/bill-calculator.facade';
import { AnomalyModalData, ExcelImportRowPreview } from '../models';
import { BillTableRow } from './bill-subcomponents.types';

import { AnomalyModalComponent } from './anomaly-modal.component';
import { MeterPhotoModalComponent } from './meter-photo-modal.component';
import { OcrQualityPanelComponent } from './ocr-quality-panel.component';
import { ExcelImportModalComponent, ExcelImportSuccessEvent } from './excel-import-modal.component';
import { StoreVoucherModalComponent } from './store-voucher-modal.component';
import { QuickJustifyModalComponent } from './quick-justify-modal.component';
import { PrevMonthAuditModalComponent } from './prev-month-audit-modal.component';
import { ClosingChecklistModalComponent } from './closing-checklist-modal.component';
import { AiKeyConfigModalComponent } from './ai-key-config-modal.component';
import { BatchOcrModalComponent } from './batch-ocr-modal.component';
import { BillDesktopTableComponent } from './bill-desktop-table.component';
import { BillMobileCardsComponent } from './bill-mobile-cards.component';
import { BillGuidedRouteComponent } from './bill-guided-route.component';
import { BillFooterSummaryComponent } from './bill-footer-summary.component';
import { BillTopBarComponent } from './bill-top-bar.component';
import { BillUtilityConfigComponent } from './bill-utility-config.component';
import { BillFieldControlsComponent } from './bill-field-controls.component';
import { BillNoteModalComponent } from './bill-note-modal.component';
import { AiPreAuditModalComponent } from './ai-pre-audit-modal.component';
import { MeterSwapModalComponent } from './meter-swap-modal.component';
import { AuditLogModalComponent } from './audit-log-modal.component';
import { HighVariationReviewModalComponent } from './high-variation-review-modal.component';
import { StoreComparisonModalComponent } from './store-comparison-modal.component';
import { MultiMonthExportModalComponent } from './multi-month-export-modal.component';
import { ReportExportService } from '../services/report-export.service';

export type { ExcelImportRowPreview, AnomalyModalData, ExcelImportSuccessEvent };

@Component({
  selector: 'app-bill-calculator',
  standalone: true,
  providers: [
    BillOcrPhotoFacade,
    BillExportFacade,
    BillGovernanceFacade,
    BillImportFacade,
    BillReadingActionsFacade,
    BillCalculatorFacade
  ],
  imports: [
    CommonModule,
    FormsModule,
    AnomalyModalComponent,
    MeterPhotoModalComponent,
    OcrQualityPanelComponent,
    ExcelImportModalComponent,
    StoreVoucherModalComponent,
    QuickJustifyModalComponent,
    PrevMonthAuditModalComponent,
    ClosingChecklistModalComponent,
    AiPreAuditModalComponent,
    AiKeyConfigModalComponent,
    BatchOcrModalComponent,
    BillDesktopTableComponent,
    BillMobileCardsComponent,
    BillGuidedRouteComponent,
    BillFooterSummaryComponent,
    BillTopBarComponent,
    BillUtilityConfigComponent,
    BillFieldControlsComponent,
    BillNoteModalComponent,
    MeterSwapModalComponent,
    AuditLogModalComponent,
    HighVariationReviewModalComponent,
    StoreComparisonModalComponent,
    MultiMonthExportModalComponent
  ],
  template: `
    <div class="space-y-6 pb-20 md:pb-0">
      <app-bill-top-bar
        [selectedMonth]="facade.selectedMonth()"
        [isCurrentMonth]="facade.isCurrentMonth()"
        [isLocked]="facade.isLocked()"
        [lockedAt]="facade.lockedAt()"
        [lockedBy]="facade.lockedBy()"
        [utilityType]="facade.utilityType()"
        [utilityStats]="facade.utilityStats()"
        [saveStatus]="facade.saveStatus()"
        [lastSaved]="facade.lastSaved()"
        [isOnline]="facade.indexedDb.isOnline()"
        [pendingSyncCount]="facade.indexedDb.pendingCount()"
        [syncStatus]="facade.indexedDb.syncStatus()"
        [isAdmin]="facade.authService.isAdmin()"
        [isViewer]="facade.authService.isViewer()"
        [canConfigureBill]="facade.authService.canConfigureBill()"
        [pendingOcrCount]="facade.pendingOcrCount()"
        [isBatchOcrRunning]="facade.isBatchOcrRunning()"
        [batchOcrProgress]="facade.batchOcrProgress()"
        [canFreeze]="facade.closingChecklist().canFreeze"
        [checklistPendingCount]="facade.closingChecklist().readings.pendingStores + facade.closingChecklist().anomalies.uninspectedCount + facade.closingChecklist().continuity.pendingCount"
        [isExportingExcel]="facade.isExportingExcel()"
        [isExportingZip]="facade.isExportingZip()"
        [isExportingControladoria]="facade.isExportingControladoria()"
        [isExportingHtml]="facade.isExportingHtml()"
        [hasTableRows]="facade.tableData().length > 0"
        [canClearMonth]="facade.activeStores().length > 0 || facade.totalBillAmount() > 0 || facade.totalConsumption() > 0 || facade.dataLoaded()"
        [activeStoresCount]="facade.activeStores().length"
        [auditLogCount]="facade.auditLogCount()"
        (previousMonth)="facade.goToPreviousMonth()"
        (nextMonth)="facade.goToNextMonth()"
        (currentMonthClick)="facade.goToCurrentMonth()"
        (monthChange)="facade.onMonthChange($event)"
        (utilityChange)="facade.setUtility($event)"
        (syncPending)="facade.indexedDb.syncPendingData()"
        (openOcrQuality)="facade.showOcrQuality.set(true)"
        (openBatchOcr)="facade.openBatchOcrModal()"
        (openClosingChecklist)="facade.openClosingChecklist()"
        (openAuditLog)="facade.openAuditLogModal()"
        (unfreezeMonth)="facade.unfreezeMonth()"
        (exportExcel)="facade.exportToExcel()"
        (openMultiMonthExport)="showMultiMonthExportModal.set(true)"
        (exportControladoria)="facade.exportControladoria()"
        (exportHtml)="facade.exportInteractiveHtml()"
        (exportZip)="facade.exportPackageZip()"
        (clearMonthStores)="facade.confirmClearMonthStores()"
      />

      <div class="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <!-- Left Column: Inputs (Collapsible on Mobile for Techs) -->
        <div class="xl:col-span-1 space-y-6">
          <app-bill-utility-config
            [isConfigOpen]="facade.isConfigOpen()"
            [isMobile]="facade.isMobile()"
            [utilityType]="facade.utilityType()"
            [canConfigureBill]="facade.authService.canConfigureBill()"
            [canConfigure]="facade.canConfigure()"
            [costItems]="facade.currentCostItems()"
            [totalBillAmount]="facade.totalBillAmount()"
            [totalConsumption]="facade.totalConsumption()"
            [calculatedUnitPrice]="facade.calculatedUnitPrice()"
            [unit]="facade.getUnit()"
            [luzConsumption]="facade.luzConsumption()"
            [aguaTotalReading]="facade.aguaTotalReading()"
            [gasTotalReading]="facade.gasTotalReading()"
            [gasAutoDistribute]="facade.gasAutoDistribute()"
            [gasDistributionStats]="facade.gasDistributionStats()"
            (toggleConfig)="facade.toggleConfigVisibility()"
            (utilityChange)="facade.setUtility($event)"
            (addCostItem)="facade.addCostItem()"
            (removeCostItem)="facade.removeCostItem($event)"
            (updateItemName)="facade.updateItemName($event.id, $event.name)"
            (updateItemValue)="facade.updateItemValue($event.id, $event.value)"
            (luzConsInput)="facade.onLuzConsInput($event.key, $event.event)"
            (luzConsBlur)="facade.onLuzConsBlur($event.key, $event.event)"
            (totalReadingInput)="facade.onTotalReadingInput($event.type, $event.event)"
            (totalReadingBlur)="facade.onTotalReadingBlur($event.type, $event.event)"
            (gasAutoDistributeChange)="facade.gasAutoDistribute.set($event)"
          />
        </div>

        <!-- Right Column: Stores Table & Final Summary -->
        <div class="xl:col-span-2 flex flex-col gap-6">
          <div class="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
            <app-bill-field-controls
              [utilityType]="facade.utilityType()"
              [unit]="facade.getUnit()"
              [selectedMonth]="facade.selectedMonth()"
              [previousMonthLabel]="facade.getPreviousMonth(facade.selectedMonth())"
              [isExportingExcel]="facade.isExportingExcel()"
              [isExportingZip]="facade.isExportingZip()"
              [hasTableRows]="facade.tableData().length > 0"
              [canImport]="facade.authService.canImport()"
              [canConfigureBill]="facade.authService.canConfigureBill()"
              [canConfigure]="facade.canConfigure()"
              [isAdmin]="facade.authService.isAdmin()"
              [isViewer]="facade.authService.isViewer()"
              [isLocked]="facade.isLocked()"
              [activeStoresCount]="facade.activeStores().length"
              [totalDistributedCost]="facade.totalDistributedCost()"
              [gasDistributionStats]="facade.gasDistributionStats()"
              [fieldStats]="facade.fieldStats()"
              [pendingOcrCount]="facade.pendingOcrCount()"
              [totalPhotosCount]="facade.totalPhotosCount()"
              [prevMonthAudit]="facade.prevMonthAudit()"
              [statusFilter]="facade.statusFilter()"
              [audienceFilter]="facade.audienceFilter()"
              [highVariationThresholdPct]="facade.highVariationThresholdPct()"
              [highVariationMinCostImpact]="facade.highVariationMinCostImpact()"
              [highVariationOnlyUnjustified]="facade.highVariationOnlyUnjustified()"
              [summaryCopied]="facade.summaryCopied()"
              [mobileViewMode]="facade.mobileViewMode()"
              [searchQuery]="facade.searchQuery()"
              [sortBy]="facade.sortBy()"
              [sortDirection]="facade.sortDirection()"
              [hiddenFromTechCount]="facade.hiddenFromTechCount()"
              [visibleToTechCount]="facade.visibleToTechCount()"
              [currentStepRouteOrder]="facade.currentStepStore()?.routeOrder"
              [stepIndex]="facade.stepIndex()"
              (exportExcel)="facade.exportToExcel()"
              (exportZip)="facade.exportPackageZip()"
              (openImportModal)="facade.openExcelImportModal()"
              (clearMonthStores)="facade.confirmClearMonthStores()"
              (toggleGasAutoDistribute)="facade.gasAutoDistribute.set(!facade.gasAutoDistribute())"
              (openClosingChecklist)="facade.openClosingChecklist()"
              (openBatchOcr)="facade.openBatchOcrModal()"
              (batchJustifyZero)="facade.batchJustifyFrequentZero()"
              (togglePrevMissingFilter)="facade.togglePrevMissingFilter()"
              (statusFilterChange)="facade.statusFilter.set($event)"
              (audienceFilterChange)="facade.audienceFilter.set($event)"
              (highVariationThresholdPctChange)="facade.setHighVariationThreshold($event)"
              (highVariationMinCostImpactChange)="facade.highVariationMinCostImpact.set($event)"
              (highVariationOnlyUnjustifiedChange)="facade.highVariationOnlyUnjustified.set($event)"
              (copyExecutiveSummary)="facade.copyExecutiveClosingSummary()"
              (openHighVariationReview)="facade.openHighVariationReviewModal()"
              (openAiPreAudit)="facade.openAiPreAudit()"
              (openPrevMonthAudit)="facade.showPrevMonthAuditModal.set(true)"
              (mobileViewModeChange)="facade.mobileViewMode.set($event)"
              (searchQueryChange)="facade.searchQuery.set($event)"
              (quickSort)="facade.setQuickSort($event)"
            />

            <!-- DESKTOP TABLE VIEW -->
            @if (facade.mobileViewMode() === 'cards') {
              <app-bill-desktop-table
                [utilityType]="facade.utilityType()"
                [unit]="facade.getUnit()"
                [selectedMonth]="facade.selectedMonth()"
                [prevMonth]="facade.getPreviousMonth(facade.selectedMonth())"
                [rows]="facade.filteredTableData()"
                [fieldStats]="facade.fieldStats()"
                [sortBy]="facade.sortBy()"
                [sortDirection]="facade.sortDirection()"
                [statusFilter]="facade.statusFilter()"
                [searchQuery]="facade.searchQuery()"
                [hasMonthlyListForSelectedMonth]="facade.hasMonthlyListForSelectedMonth()"
                [canEdit]="facade.canEdit()"
                [canConfigure]="facade.canConfigure()"
                [canConfigureBill]="facade.authService.canConfigureBill()"
                [totalDistributedConsumption]="facade.totalDistributedConsumption()"
                [totalDistributedCost]="facade.totalDistributedCost()"
                [isReadingOcr]="facade.isReadingOcr()"
                [meterPhotos]="facade.meterPhotos()"
                [highVariationThresholdPct]="facade.highVariationThresholdPct()"
                [highVariationMinCostImpact]="facade.highVariationMinCostImpact()"
                (toggleSort)="facade.toggleSort($event)"
                (readingChange)="facade.updateDetailedReading($event.storeId, $event.field, $event.value)"
                (readingBlur)="facade.onReadingBlur($event)"
                (pasteCell)="facade.onPasteCell($event.event, $event.storeId, $event.field)"
                (toggleExcludeFromBill)="facade.toggleExcludeFromBill($event)"
                (toggleHideFromTech)="facade.toggleHideFromTech($event)"
                (openStoreVoucher)="facade.openStoreVoucher($event)"
                (openStoreComparison)="openStoreComparison($event)"
                (openAnomalyModal)="facade.openAnomalyModal($event)"
                (openQuickJustifyModal)="facade.openQuickJustifyModal($event)"
                (quickJustifyStore)="facade.quickJustifyStore($event.storeId, $event.reason, $event.replicatePrevReading)"
                (openNoteEditor)="facade.openNoteEditor($event.storeId, $event.currentNote)"
                (openPhotoViewer)="facade.openPhotoViewer($event.storeId, $event.customRecord)"
                (runOcr)="facade.runOcrOnPhoto($event)"
                (deletePhoto)="facade.confirmDeletePhoto($event.storeId, $event.storeName)"
                (photoCaptured)="facade.onPhotoCaptured($event.event, $event.storeId, $event.storeName, $event.luc, $event.currentReading)"
                (applyDecimalTypo)="facade.applyDecimalTypoFix($event.storeId, $event.suggestedReading)"
                (openMeterSwap)="facade.openMeterSwapModal($event)"
                (resetStatusFilter)="facade.statusFilter.set('all')"
              />
            }

            <!-- MOBILE INTERFACE -->
            <div class="md:hidden no-print">
              @if (facade.mobileViewMode() === 'cards') {
                <app-bill-mobile-cards
                  [unit]="facade.getUnit()"
                  [selectedMonth]="facade.selectedMonth()"
                  [prevMonth]="facade.getPreviousMonth(facade.selectedMonth())"
                  [rows]="facade.filteredTableData()"
                  [statusFilter]="facade.statusFilter()"
                  [searchQuery]="facade.searchQuery()"
                  [hasMonthlyListForSelectedMonth]="facade.hasMonthlyListForSelectedMonth()"
                  [canEdit]="facade.canEdit()"
                  [canConfigure]="facade.canConfigure()"
                  [canConfigureBill]="facade.authService.canConfigureBill()"
                  [isReadingOcr]="facade.isReadingOcr()"
                  [isCapturingPhoto]="facade.isCapturingPhoto()"
                  [ocrCurrentModelLabel]="facade.ocrCurrentModelLabel()"
                  [ocrFeedback]="facade.ocrFeedback()"
                  [ocrPending]="facade.ocrPending()"
                  [meterPhotos]="facade.meterPhotos()"
                  [highVariationThresholdPct]="facade.highVariationThresholdPct()"
                  [highVariationMinCostImpact]="facade.highVariationMinCostImpact()"
                  (toggleExcludeFromBill)="facade.toggleExcludeFromBill($event)"
                  (readingChange)="facade.updateDetailedReading($event.storeId, $event.field, $event.value)"
                  (readingBlur)="facade.onReadingBlur($event)"
                  (dismissOcrFeedback)="facade.dismissOcrFeedback($event)"
                  (confirmOcrReading)="facade.confirmOcrReading($event.storeId, $event.value)"
                  (retryOcrWithOtherEngine)="facade.retryOcrWithOtherEngine($event)"
                  (openQuickJustifyModal)="facade.openQuickJustifyModal($event)"
                  (quickJustifyStore)="facade.quickJustifyStore($event.storeId, $event.reason, $event.replicatePrevReading)"
                  (confirmAnomaly)="facade.confirmAnomaly($event)"
                  (markRollover)="facade.markRollover($event)"
                  (clearNote)="facade.clearNote($event)"
                  (applyQuickTag)="facade.applyQuickTag($event.storeId, $event.tag)"
                  (openNoteEditor)="facade.openNoteEditor($event.storeId, $event.currentNote)"
                  (openPhotoViewer)="facade.openPhotoViewer($event.storeId, $event.customRecord)"
                  (runOcr)="facade.runOcrOnPhoto($event)"
                  (photoCaptured)="facade.onPhotoCaptured($event.event, $event.storeId, $event.storeName, $event.luc, $event.currentReading)"
                  (deletePhoto)="facade.confirmDeletePhoto($event.storeId, $event.storeName)"
                  (applyDecimalTypo)="facade.applyDecimalTypoFix($event.storeId, $event.suggestedReading)"
                  (openMeterSwap)="facade.openMeterSwapModal($event)"
                  (openStoreComparison)="openStoreComparison($event)"
                  (resetStatusFilter)="facade.statusFilter.set('all')"
                  (resetFilters)="facade.statusFilter.set('all'); facade.searchQuery.set('')"
                />
              }
              @if (facade.mobileViewMode() === 'step') {
                <app-bill-guided-route
                  [utilityType]="facade.utilityType()"
                  [unit]="facade.getUnit()"
                  [selectedMonth]="facade.selectedMonth()"
                  [prevMonth]="facade.getPreviousMonth(facade.selectedMonth())"
                  [stepIndex]="facade.stepIndex()"
                  [currentStepStore]="facade.currentStepStore()"
                  [nextStepStore]="facade.nextStepStore()"
                  [fieldTableData]="facade.fieldTableData()"
                  [stepReadCount]="facade.stepReadCount()"
                  [stepProgressPercent]="facade.stepProgressPercent()"
                  [canEdit]="facade.canEdit()"
                  [canConfigure]="facade.canConfigure()"
                  [isReadingOcr]="facade.isReadingOcr()"
                  [isCapturingPhoto]="facade.isCapturingPhoto()"
                  [ocrCurrentModelLabel]="facade.ocrCurrentModelLabel()"
                  [ocrFeedback]="facade.ocrFeedback()"
                  [ocrPending]="facade.ocrPending()"
                  [meterPhotos]="facade.meterPhotos()"
                  [prevMonthPhotos]="facade.prevMonthPhotos()"
                  (jumpToNextPending)="facade.jumpToNextPending()"
                  (stepIndexChange)="facade.setStepIndex($event)"
                  (toggleExcludeFromBill)="facade.toggleExcludeFromBill($event)"
                  (openPhotoViewer)="facade.openPhotoViewer($event.storeId, $event.customRecord)"
                  (runOcr)="facade.runOcrOnPhoto($event)"
                  (photoCaptured)="facade.onPhotoCaptured($event.event, $event.storeId, $event.storeName, $event.luc, $event.currentReading)"
                  (deletePhoto)="facade.confirmDeletePhoto($event.storeId, $event.storeName)"
                  (dismissOcrFeedback)="facade.dismissOcrFeedback($event)"
                  (confirmOcrReading)="facade.confirmOcrReading($event.storeId, $event.value)"
                  (retryOcrWithOtherEngine)="facade.retryOcrWithOtherEngine($event)"
                  (readingChange)="facade.updateDetailedReading($event.storeId, $event.field, $event.value)"
                  (readingBlur)="facade.onReadingBlur($event)"
                  (saveAndNextStep)="facade.saveAndNextStep($event)"
                  (copyPreviousReading)="facade.copyPreviousReading($event)"
                  (quickAdjustReading)="facade.quickAdjustReading($event.stepStore, $event.delta)"
                  (confirmAnomaly)="facade.confirmAnomaly($event)"
                  (markRollover)="facade.markRollover($event)"
                  (openNoteEditor)="facade.openNoteEditor($event.storeId, $event.currentNote)"
                  (clearNote)="facade.clearNote($event)"
                  (applyQuickTag)="facade.applyQuickTag($event.storeId, $event.tag)"
                  (prevStep)="facade.prevStep()"
                  (nextStep)="facade.nextStep()"
                />
              }
            </div>
          </div>

          <!-- Footer Summary (ALL TYPES) -->
          <app-bill-footer-summary
            [utilityType]="facade.utilityType()"
            [unit]="facade.getUnit()"
            [commonAreaConsumption]="facade.commonAreaConsumption()"
            [commonAreaCost]="facade.commonAreaCost()"
            [commonAreaPct]="facade.getPercentage(facade.commonAreaCost())"
            [isOverMetered]="facade.isOverMetered()"
            [overMeteringConsumption]="facade.overMeteringConsumption()"
            [overMeteringCost]="facade.overMeteringCost()"
            [airConditioningConsumption]="facade.airConditioningConsumption()"
            [airConditioningCost]="facade.airConditioningCost()"
            [airConditioningPct]="facade.getPercentage(facade.airConditioningCost())"
            [totalDistributedConsumption]="facade.totalDistributedConsumption()"
            [totalDistributedCost]="facade.totalDistributedCost()"
            [distributedPct]="facade.getPercentage(facade.totalDistributedCost())"
            [excludedSapCost]="facade.excludedSapCost()"
            [excludedSapCount]="facade.excludedSapCount()"
            [acConsumptionFormatted]="facade.formatPtBr(facade.currentACConsumption())"
            [canConfigure]="facade.canConfigure()"
            [reconciliationBalance]="facade.reconciliationBalance()"
            (acInput)="facade.onAcInput($event)"
            (acBlur)="facade.onAcBlur($event)"
          />
        </div>
      </div>

      <app-bill-note-modal
        [storeId]="facade.activeNoteStoreId()"
        [noteText]="facade.activeNoteText()"
        (noteTextChange)="facade.activeNoteText.set($event)"
        (save)="facade.saveNote($event)"
        (close)="facade.closeNoteEditor()"
      />

      <app-meter-photo-modal
        [isOpen]="facade.showPhotoModal()"
        [photo]="facade.activePhotoRecord()"
        [isOnline]="facade.indexedDb.isOnline()"
        [enableOcr]="facade.canEdit() && facade.activePhotoRecord()?.month === facade.selectedMonth()"
        [enableVoucher]="true"
        [enableReplace]="facade.canEdit() && facade.activePhotoRecord()?.month === facade.selectedMonth()"
        [enableDelete]="facade.canEdit() && facade.activePhotoRecord()?.month === facade.selectedMonth()"
        [isReplacing]="facade.isCapturingPhoto() === facade.activePhotoRecord()?.storeId"
        [isReadingOcr]="facade.isReadingOcr()"
        [ocrModelLabel]="facade.ocrCurrentModelLabel()"
        [ocrFeedback]="facade.ocrFeedback()"
        (close)="facade.closePhotoViewer()"
        (download)="facade.downloadActivePhoto()"
        (syncPhoto)="facade.syncSinglePhoto($event)"
        (runOcr)="facade.runOcrOnPhoto($event.storeId, $event.provider === 'auto' ? undefined : $event.provider, $event.customImageDataUrl)"
        (openVoucher)="facade.openStoreVoucherByStoreId($event)"
        (replacePhoto)="facade.onPhotoCaptured($event.event, $event.photo.storeId, $event.photo.storeName, $event.photo.luc, $event.photo.readingValue)"
        (deletePhoto)="facade.removePhoto($event.storeId)"
        (dismissFeedback)="facade.dismissOcrFeedback($event)"
      />

      <app-ocr-quality-panel [isOpen]="facade.showOcrQuality()" (close)="facade.showOcrQuality.set(false)" />

      <app-ai-key-config-modal
        [isOpen]="facade.showAiKeyModal()"
        [groqKey]="facade.groqInputKey()"
        [geminiKey]="facade.geminiInputKey()"
        [openRouterKey]="facade.openRouterInputKey()"
        (closed)="facade.closeAiKeyModal()"
        (saved)="facade.onAiKeysSaved($event)"
      />

      <app-batch-ocr-modal
        [isOpen]="facade.showBatchOcrModal()"
        [isRunning]="facade.isBatchOcrRunning()"
        [progress]="facade.batchOcrProgress()"
        [pendingCount]="facade.pendingOcrCount()"
        [unconfirmedCount]="facade.unconfirmedPhotosCount()"
        [totalPhotosCount]="facade.totalPhotosCount()"
        (closed)="facade.closeBatchOcrModal()"
        (cancel)="facade.cancelBatchOcr()"
        (execute)="facade.executeBatchOcr($event)"
      />

      <app-store-voucher-modal
        [isOpen]="facade.showVoucherModal()"
        [voucher]="facade.selectedVoucherData()"
        (close)="facade.closeStoreVoucher()"
      />

      <app-anomaly-modal
        [isOpen]="!!facade.activeAnomalyModal()"
        [data]="facade.activeAnomalyModal()"
        (close)="facade.closeAnomalyModal()"
        (confirm)="facade.confirmAnomaly($event)"
        (rollover)="facade.markRollover($event)"
      />

      <app-excel-import-modal
        [isOpen]="facade.showExcelImportModal()"
        [utilityType]="facade.utilityType()"
        [selectedMonth]="facade.selectedMonth()"
        [activeStores]="facade.storesForImportModal()"
        [allStores]="facade.storeService.stores()"
        [previousReadings]="facade.previousReadings()"
        [unit]="facade.getUnit()"
        (close)="facade.closeExcelImportModal()"
        (importSuccess)="facade.onExcelImportApplied($event)"
      />

      <app-closing-checklist-modal
        [isOpen]="facade.showClosingChecklistModal()"
        [checklist]="facade.closingChecklist()"
        [isLocked]="facade.isLocked()"
        [lockedAt]="facade.lockedAt()"
        [lockedBy]="facade.lockedBy()"
        [utilityType]="facade.utilityType()"
        [selectedMonth]="facade.selectedMonth()"
        [isExportingExcel]="facade.isExportingExcel()"
        [isExportingZip]="facade.isExportingZip()"
        [approval]="facade.closingApproval()"
        [canConfigure]="facade.authService.canConfigureBill()"
        [canEdit]="facade.canEdit()"
        [requireEvidenceForHighVariation]="facade.requireEvidenceForHighVariation()"
        [auditLogCount]="facade.auditLogCount()"
        (closed)="facade.closeClosingChecklist()"
        (filterPendingStores)="facade.statusFilter.set('pending'); facade.mobileViewMode.set('cards'); facade.closeClosingChecklist()"
        (confirmAnomaly)="facade.confirmAnomaly($event)"
        (openPrevAudit)="facade.closeClosingChecklist(); facade.showPrevMonthAuditModal.set(true)"
        (quickJustify)="facade.quickJustifyStore($event.storeId, $event.reason, $event.replicateReading)"
        (jumpToStore)="facade.closeClosingChecklist(); facade.jumpToStoreFromAudit($event)"
        (exportExcel)="facade.exportToExcel()"
        (exportControladoria)="facade.exportControladoria()"
        (exportHtml)="facade.exportInteractiveHtml()"
        (exportZip)="facade.exportPackageZip()"
        (freezeMonth)="facade.freezeMonthWithChecklist()"
        (unfreezeMonth)="facade.unfreezeMonth()"
        (analystReview)="facade.markAnalystReviewed()"
        (managerApprove)="facade.markManagerApproved()"
        (resetApproval)="facade.resetClosingApproval()"
        (toggleRequireEvidence)="facade.setRequireEvidenceForHighVariation($event)"
        (openAuditLog)="facade.openAuditLogModal()"
      />

      <app-ai-pre-audit-modal
        [isOpen]="facade.showAiPreAuditModal()"
        [isLoading]="facade.isRunningAiPreAudit()"
        [thresholdPct]="facade.highVariationThresholdPct()"
        [canEdit]="facade.canEdit()"
        [result]="facade.aiPreAuditResult()"
        (close)="facade.closeAiPreAudit()"
        (rerun)="facade.runAiPreAudit()"
        (justifyStore)="facade.justifyStoreFromAiPreAudit($event)"
      />

      <app-high-variation-review-modal
        [isOpen]="facade.showHighVariationReviewModal()"
        [rows]="facade.highVariationRows()"
        [unit]="facade.getUnit()"
        [utilityType]="facade.utilityType()"
        [selectedMonth]="facade.selectedMonth()"
        [thresholdPct]="facade.highVariationThresholdPct()"
        [canEdit]="facade.canEdit()"
        [meterPhotos]="facade.meterPhotos()"
        (close)="facade.closeHighVariationReviewModal()"
        (justifyStore)="facade.openQuickJustifyModal($event)"
        (confirmAnomaly)="facade.confirmAnomaly($event)"
        (openMeterSwap)="facade.openMeterSwapModal($event)"
        (applyDecimalTypo)="facade.applyDecimalTypoFix($event.storeId, $event.suggestedReading)"
        (openPhoto)="facade.openPhotoViewer($event)"
      />

      <app-meter-swap-modal
        [isOpen]="facade.showMeterSwapModal()"
        [store]="facade.activeMeterSwapStore()"
        [utilityType]="facade.utilityType()"
        [unit]="facade.getUnit()"
        (close)="facade.closeMeterSwapModal()"
        (applySwap)="facade.applyMeterSwap($event)"
      />

      <app-audit-log-modal
        [isOpen]="facade.showAuditLogModal()"
        [entries]="facade.auditLogEntries()"
        [utilityType]="facade.utilityType()"
        [selectedMonth]="facade.selectedMonth()"
        [isSyncing]="facade.isAuditSyncing()"
        (close)="facade.closeAuditLogModal()"
        (syncCloud)="facade.syncGovernanceFromCloud()"
      />

      <!-- Mobile Floating Quick Route Bar -->
      <div class="md:hidden no-print fixed bottom-16 left-3 right-3 z-30 pointer-events-none flex justify-center">
        <div class="pointer-events-auto bg-slate-900/90 text-white backdrop-blur-md px-3.5 py-2 rounded-full shadow-xl border border-slate-700 flex items-center gap-3 text-xs">
          <span class="flex items-center gap-1.5 font-medium">
            <span class="w-2 h-2 rounded-full" [class.bg-green-400]="facade.fieldStats().pending === 0" [class.bg-amber-400]="facade.fieldStats().pending > 0"></span>
            <span>{{ facade.fieldStats().completed }}/{{ facade.fieldStats().total }}</span>
            <span class="text-slate-400">({{ facade.fieldStats().progressPct }}%)</span>
          </span>

          @if (facade.prevMonthAudit().hasPreviousData && facade.prevMonthAudit().pendingCount > 0) {
            <button type="button"
              (click)="facade.togglePrevMissingFilter()"
              class="px-2.5 py-0.5 rounded-full bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[10px] flex items-center gap-1 shadow-xs cursor-pointer animate-pulse"
              title="Filtrar lojas que faltam do mês anterior">
              <span>⏮️</span>
              <span>{{ facade.prevMonthAudit().pendingCount }} do mês ant.</span>
            </button>
          }

          @if (facade.fieldStats().alerts > 0) {
            <button type="button"
              (click)="facade.statusFilter.set('alert'); facade.mobileViewMode.set('cards')"
              class="px-2 py-0.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-[10px] flex items-center gap-1 shadow-xs cursor-pointer animate-pulse"
              title="Filtrar leituras com alerta de validação">
              <span>🚨</span>
              <span>{{ facade.fieldStats().alerts }} alerta(s)</span>
            </button>
          }

          @if (facade.fieldStats().pending > 0) {
            <button type="button"
              (click)="facade.mobileViewMode.set('step'); facade.jumpToNextPending()"
              class="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-full text-[11px] transition-colors flex items-center gap-1 shadow-xs cursor-pointer">
              <span>⚡ Próx. Pendente</span>
            </button>
          } @else {
            <span class="text-[11px] text-green-300 font-bold">✓ Concluído</span>
          }
        </div>
      </div>

      <app-prev-month-audit-modal
        [isOpen]="facade.showPrevMonthAuditModal()"
        [audit]="facade.prevMonthAudit()"
        [selectedMonth]="facade.selectedMonth()"
        [previousMonth]="facade.getPreviousMonth(facade.selectedMonth())"
        [utilityType]="facade.utilityType()"
        [unit]="facade.getUnit()"
        (filterAndClose)="facade.filterByPrevMissingAndClose()"
        (batchJustifyZero)="facade.batchJustifyFrequentZero()"
        (quickJustify)="facade.quickJustifyStore($event.storeId, $event.reason, $event.replicateReading)"
        (openJustifyStore)="facade.openQuickJustifyModal($event)"
        (jumpToStore)="facade.jumpToStoreFromAudit($event)"
        (closed)="facade.showPrevMonthAuditModal.set(false)"
      />

      <app-quick-justify-modal
        [isOpen]="facade.showQuickJustifyModal() && !!facade.activeJustifyStore()"
        [store]="facade.activeJustifyStore()"
        [unit]="facade.getUnit()"
        [draftText]="facade.activeJustifyStore() ? facade.getJustificationDraft(facade.activeJustifyStore()!.storeId) : ''"
        (justify)="facade.quickJustifyStore($event.storeId, $event.reason, $event.replicateReading)"
        (closed)="facade.closeQuickJustifyModal()"
      />

      <app-store-comparison-modal
        [isOpen]="!!selectedComparisonStoreId()"
        [row]="selectedComparisonRow()"
        [utilityType]="facade.utilityType()"
        [unit]="facade.getUnit()"
        [selectedMonth]="facade.selectedMonth()"
        [prevMonth]="facade.getPreviousMonth(facade.selectedMonth())"
        [meterPhotos]="facade.meterPhotos()"
        [highVariationThresholdPct]="facade.highVariationThresholdPct()"
        [highVariationMinCostImpact]="facade.highVariationMinCostImpact()"
        [currentIndex]="selectedComparisonIndex()"
        [totalCount]="facade.filteredTableData().length"
        (close)="closeStoreComparison()"
        (previous)="navigateComparison(-1)"
        (next)="navigateComparison(1)"
        (openVoucher)="openVoucherFromComparison($event)"
      />

      <app-multi-month-export-modal
        [isOpen]="showMultiMonthExportModal()"
        [selectedMonth]="facade.selectedMonth()"
        [utilityType]="facade.utilityType()"
        [utilityLabel]="facade.billExportFacade.getUtilityExportLabel(facade.utilityType())"
        [bills]="facade.historyService.getAllData()"
        [isExporting]="isExportingMultiMonth()"
        (close)="showMultiMonthExportModal.set(false)"
        (confirmExport)="handleMultiMonthExport($event)"
      />
    </div>
  `
})
export class BillCalculatorComponent implements OnDestroy {
  readonly facade = inject(BillCalculatorFacade);
  private readonly reportExportService = inject(ReportExportService);

  readonly showMultiMonthExportModal = signal(false);
  readonly isExportingMultiMonth = signal(false);

  async handleMultiMonthExport(months: string[]) {
    if (this.isExportingMultiMonth() || months.length === 0) return;
    this.isExportingMultiMonth.set(true);
    try {
      const type = this.facade.utilityType();
      await this.reportExportService.exportMultiMonthToExcel({
        utilityType: type,
        utilityLabel: this.facade.billExportFacade.getUtilityExportLabel(type),
        unit: this.facade.getUnit(),
        months,
        bills: this.facade.historyService.getAllData(),
        stores: this.facade.storeService.stores()
      });
      this.facade.indexedDb.showToast(`📊 Excel Multi-Mês (${months.length} meses) gerado com sucesso!`);
      this.showMultiMonthExportModal.set(false);
    } catch (err) {
      console.error('Erro ao exportar Excel Multi-Mês:', err);
      this.facade.indexedDb.showToast('⚠️ Erro ao gerar o Excel Multi-Mês.');
    } finally {
      this.isExportingMultiMonth.set(false);
    }
  }

  readonly selectedComparisonStoreId = signal<string | null>(null);
  readonly selectedComparisonIndex = computed(() => {
    const id = this.selectedComparisonStoreId();
    if (!id) return -1;
    return this.facade.filteredTableData().findIndex(r => r.storeId === id);
  });
  readonly selectedComparisonRow = computed<BillTableRow | null>(() => {
    const id = this.selectedComparisonStoreId();
    if (!id) return null;
    return (
      this.facade.filteredTableData().find(r => r.storeId === id) ||
      this.facade.tableData().find(r => r.storeId === id) ||
      null
    );
  });

  openStoreComparison(row: BillTableRow) {
    this.selectedComparisonStoreId.set(row.storeId);
  }

  closeStoreComparison() {
    this.selectedComparisonStoreId.set(null);
  }

  navigateComparison(delta: number) {
    const list = this.facade.filteredTableData();
    const idx = this.selectedComparisonIndex();
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < list.length) {
      this.selectedComparisonStoreId.set(list[nextIdx].storeId);
    }
  }

  openVoucherFromComparison(row: BillTableRow) {
    this.closeStoreComparison();
    this.facade.openStoreVoucher(row);
  }

  @HostListener('window:beforeunload')
  @HostListener('window:pagehide')
  onPageUnload() {
    this.facade.flushAutoSave();
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.facade.flushAutoSave();
    } else if (document.visibilityState === 'visible') {
      this.facade.refreshFromCloudOnResume();
    }
  }

  ngOnDestroy() {
    this.facade.destroy();
  }
}
