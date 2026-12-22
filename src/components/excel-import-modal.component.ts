import { Component, Input, Output, EventEmitter, Optional, OnChanges, SimpleChanges, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';

import { Store, UtilityType, ExcelImportRowPreview } from '../models';
import { GeminiService } from '../services/gemini.service';
import {
  ParsedSheetGrid,
  DetectedMonthBlock,
  ExtractedBillSummary,
  extractSheetsFromWorkbook,
  chooseBestSheetIndex,
  parseTextToGrid,
  extractSmartTableFromGrid,
  autoMapColumns
} from '../services/spreadsheet-smart-parser';
import { ExcelImportMappingStepComponent } from './excel-import-mapping-step.component';
import {
  ExcelImportPreviewTableComponent,
  analyzeExcelImportRows,
  buildImportPreviewList,
  buildImportTemplateWorkbook,
  computeImportStats,
  filterImportPreviewList,
  getExcelImportUtilityAccent
} from './excel-import-preview-table.component';

export interface ExcelImportReadingItem {
  storeId?: string;
  linkExistingStoreId?: string;
  newStore?: {
    luc: string;
    name: string;
    contrato?: string;
    meterNumber?: string;
  };
  reading: number;
  prevReadingFromSheet?: number;
  hasPrevInSystem?: boolean;
  calculatedConsumption: number;
  constant?: number;
  adjustment?: number;
  virtual?: number;
  adjustmentAdd?: number;
  fcm?: number;
  fluxoCost?: number;
  note?: string;
}

export interface ExcelImportSuccessEvent {
  updatedReadings: ExcelImportReadingItem[];
  billSummary?: ExtractedBillSummary;
  applyPreviousReadingsBaseline?: boolean;
}

@Component({
  selector: 'app-excel-import-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, ExcelImportMappingStepComponent, ExcelImportPreviewTableComponent],
  template: `
    @if (isOpen) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4">
        <div class="absolute inset-0 bg-slate-950/75 backdrop-blur-sm animate-fade-in" (click)="onClose()"></div>

        <div class="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-5xl relative z-10 border border-slate-200/90 dark:border-slate-800 overflow-hidden flex flex-col max-h-[93vh] animate-scale-in">

          <!-- TOP HEADER (Clean, moderno e temático por insumo) -->
          <div class="px-5 py-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
            <div class="flex items-center gap-3.5 min-w-0">
              <div class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                   [class]="utilityAccent().iconBox">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h3 class="font-extrabold text-base sm:text-lg text-slate-900 dark:text-white tracking-tight leading-tight">
                    Importar Planilha
                  </h3>
                  <span class="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                        [class]="utilityAccent().badge">
                    {{ utilityAccent().emoji }} {{ utilityAccent().label }}
                  </span>
                  @if (selectedMonth) {
                    <span class="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      {{ selectedMonth }}
                    </span>
                  }
                  @if (activeStores.length === 0) {
                    <span class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
                      ✨ Mês sem lojas · auto-cadastro ativo
                    </span>
                  }
                </div>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  Envie qualquer planilha (.xlsx, .xls, .csv) — inclusive a planilha mestre anual — ou cole do Excel.
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              @if (hasLoadedData()) {
                <button type="button"
                  (click)="resetLoadedSpreadsheet()"
                  class="px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer">
                  Trocar arquivo
                </button>
              }
              <button type="button"
                (click)="onClose()"
                aria-label="Fechar"
                class="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          <!-- BODY -->
          <div class="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4 text-slate-800 dark:text-slate-200 custom-scrollbar">

            <!-- ================================================================ -->
            <!-- ESTADO 1: ENTRADA DE DADOS (SUBIR ARQUIVO / COLAR / BAIXAR MODELO) -->
            <!-- ================================================================ -->
            @if (!hasLoadedData()) {
              <!-- Seletor de Modo Clean -->
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="inline-flex p-1 bg-slate-100 dark:bg-slate-800/90 rounded-xl border border-slate-200/80 dark:border-slate-700/80 gap-1">
                  <button type="button"
                    (click)="setInputMode('file')"
                    [class]="activeInputTab() === 'file'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'"
                    class="px-3.5 py-1.5 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                    <span>Subir Arquivo</span>
                  </button>
                  <button type="button"
                    (click)="setInputMode('paste')"
                    [class]="activeInputTab() === 'paste'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'"
                    class="px-3.5 py-1.5 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                    </svg>
                    <span>Colar do Excel</span>
                  </button>
                  <button type="button"
                    (click)="setInputMode('template')"
                    [class]="activeInputTab() === 'template'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'"
                    class="px-3.5 py-1.5 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    <span>Baixar Modelo</span>
                  </button>
                </div>

                <div class="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                  @if (effectiveStores().length > 0) {
                    <span>{{ effectiveStores().length }} loja(s) já cadastrada(s) em {{ utilityAccent().label }}</span>
                  } @else {
                    <span>Nenhuma loja cadastrada em {{ utilityAccent().label }} — o importador criará automaticamente</span>
                  }
                </div>
              </div>

              <!-- MODO 1: UPLOAD DE ARQUIVO -->
              @if (activeInputTab() === 'file') {
                <div
                  (dragover)="$event.preventDefault(); isDraggingFile.set(true)"
                  (dragleave)="isDraggingFile.set(false)"
                  (drop)="onExcelFileDrop($event)"
                  [class]="isDraggingFile()
                    ? 'border-teal-500 bg-teal-50/60 dark:bg-teal-950/30 scale-[1.005]'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 hover:border-teal-500/80 hover:bg-slate-50 dark:hover:bg-slate-800/50'"
                  class="relative border-2 border-dashed rounded-2xl px-6 py-12 sm:py-14 text-center transition-all cursor-pointer group">

                  <input type="file"
                    accept=".xlsx, .xls, .csv"
                    (change)="onExcelFileSelected($event)"
                    class="absolute inset-0 opacity-0 cursor-pointer w-full h-full">

                  <div class="flex flex-col items-center justify-center gap-3 pointer-events-none max-w-md mx-auto">
                    <div class="w-14 h-14 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm flex items-center justify-center text-teal-600 dark:text-teal-400 group-hover:scale-105 transition-transform">
                      <svg class="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                    </div>
                    <div>
                      <p class="font-bold text-sm sm:text-base text-slate-900 dark:text-white">
                        Arraste sua planilha aqui ou <span class="text-teal-600 dark:text-teal-400 underline underline-offset-2">clique para selecionar</span>
                      </p>
                      <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Suporta <span class="font-mono font-semibold">.xlsx</span>, <span class="font-mono font-semibold">.xls</span> e <span class="font-mono font-semibold">.csv</span> — mesmo fora do padrão ou com várias abas.
                      </p>
                    </div>
                  </div>
                </div>

                <!-- Chips de capacidades inteligentes -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                  <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-start gap-2">
                    <span class="text-teal-600 dark:text-teal-400 font-bold">✓</span>
                    <div>
                      <div class="font-bold text-slate-800 dark:text-slate-200">Planilha Mestre Anual</div>
                      <div class="text-slate-500 dark:text-slate-400 text-[10px]">Detecta meses e cabeçalho</div>
                    </div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-start gap-2">
                    <span class="text-teal-600 dark:text-teal-400 font-bold">✓</span>
                    <div>
                      <div class="font-bold text-slate-800 dark:text-slate-200">Cria Lojas no Mês</div>
                      <div class="text-slate-500 dark:text-slate-400 text-[10px]">Funciona em mês vazio</div>
                    </div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-start gap-2">
                    <span class="text-teal-600 dark:text-teal-400 font-bold">✓</span>
                    <div>
                      <div class="font-bold text-slate-800 dark:text-slate-200">Fatura & Consumo</div>
                      <div class="text-slate-500 dark:text-slate-400 text-[10px]">Puxa custos do topo</div>
                    </div>
                  </div>
                  <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-start gap-2">
                    <span class="text-teal-600 dark:text-teal-400 font-bold">✓</span>
                    <div>
                      <div class="font-bold text-slate-800 dark:text-slate-200">Água · Luz · Gás</div>
                      <div class="text-slate-500 dark:text-slate-400 text-[10px]">100% independentes</div>
                    </div>
                  </div>
                </div>
              }

              <!-- MODO 2: COLAR DADOS -->
              @if (activeInputTab() === 'paste') {
                <div class="space-y-3">
                  <div class="flex items-center justify-between gap-2">
                    <label class="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Cole os dados copiados diretamente do Excel (Ctrl+C → Ctrl+V)
                    </label>
                    <span class="text-[11px] text-slate-400">Aceita planilha inteira ou colunas simples</span>
                  </div>
                  <textarea
                    [ngModel]="importPastedText()"
                    (ngModelChange)="importPastedText.set($event)"
                    rows="8"
                    placeholder="LUC	Contrato	Nome Fantasia	Leitura Atual&#10;1078	20000531	KFC	11477&#10;1095/1096	20000682	PETISKEIRA	809"
                    class="w-full p-3.5 font-mono text-xs border border-slate-300 dark:border-slate-700 rounded-2xl bg-slate-50/50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none">
                  </textarea>
                  <div class="flex justify-end">
                    <button type="button"
                      (click)="processPastedText()"
                      [disabled]="!importPastedText().trim()"
                      class="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-2 cursor-pointer">
                      <span>⚡ Analisar Dados Colados</span>
                    </button>
                  </div>
                </div>
              }

              <!-- MODO 3: BAIXAR PLANILHA MODELO -->
              @if (activeInputTab() === 'template') {
                <div class="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-4">
                  <div class="flex items-start gap-3">
                    <div class="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      📑
                    </div>
                    <div>
                      <h4 class="font-bold text-sm text-slate-900 dark:text-white">Gerar Planilha Modelo de Campo (.xlsx)</h4>
                      <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Útil se você quiser entregar uma planilha limpa para o técnico preencher em campo e depois subir aqui.
                        Atualmente existem <strong>{{ effectiveStores().length }} lojas</strong> prontas para exportação em {{ utilityAccent().label }}.
                      </p>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-3 pt-1">
                    <div class="flex items-center gap-2 bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                      <span class="text-slate-500 dark:text-slate-400 font-medium">Ordenar por:</span>
                      <select [ngModel]="templateSortOrder()"
                              (ngModelChange)="templateSortOrder.set($event)"
                              class="bg-transparent border-0 font-bold text-slate-800 dark:text-slate-200 text-xs focus:ring-0 cursor-pointer">
                        <option value="route">Rota de Leitura</option>
                        <option value="luc">Código LUC</option>
                        <option value="name">Nome da Loja (A-Z)</option>
                      </select>
                    </div>

                    <button type="button"
                      (click)="downloadImportTemplate()"
                      class="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs flex items-center gap-2 cursor-pointer">
                      <span>⬇️ Baixar Modelo (.xlsx)</span>
                    </button>
                  </div>
                </div>
              }
            }

            <!-- ================================================================ -->
            <!-- ESTADO 2: DIAGNÓSTICO INTELIGENTE, OPÇÕES E PRÉ-VISUALIZAÇÃO     -->
            <!-- ================================================================ -->
            @if (hasLoadedData()) {
              <app-excel-import-mapping-step
                [utilityType]="utilityType"
                [unit]="unit"
                [utilityAccent]="utilityAccent()"
                [importedFileName]="importedFileName()"
                [isMultiMonthMatrix]="isMultiMonthMatrix()"
                [detectedHeaderRowIndex]="detectedHeaderRowIndex()"
                [ignoredNoiseRows]="ignoredNoiseRows()"
                [hiddenEmptyRowsCount]="hiddenEmptyRowsCount()"
                [workbookSheets]="workbookSheets()"
                [selectedSheetIndex]="selectedSheetIndex()"
                [detectedMonthBlocks]="detectedMonthBlocks()"
                [selectedMonthBlockId]="selectedMonthBlockId()"
                [detectedUtility]="detectedUtility()"
                [importStats]="importStats()"
                [extractedBillSummary]="extractedBillSummary()"
                [applyBillSummary]="applyBillSummary()"
                [autoCreateMissingStores]="autoCreateMissingStores()"
                [skipEmptyReadings]="skipEmptyReadings()"
                [applyPreviousReadingsBaseline]="applyPreviousReadingsBaseline()"
                [activeMappedChips]="activeMappedChips()"
                [columnMappings]="columnMappings()"
                [rawExcelHeaders]="rawExcelHeaders()"
                [showColumnMapping]="showColumnMapping()"
                [canUseAiMapping]="canUseAiMapping()"
                [isAiMapping]="isAiMapping()"
                [aiMappingFeedback]="aiMappingFeedback()"
                (selectSheet)="onSelectSheet($event)"
                (selectMonthBlock)="onSelectMonthBlock($event)"
                (applyBillSummaryChange)="applyBillSummary.set($event)"
                (autoCreateMissingStoresChange)="autoCreateMissingStores.set($event)"
                (skipEmptyReadingsChange)="skipEmptyReadings.set($event)"
                (applyPreviousReadingsBaselineChange)="applyPreviousReadingsBaseline.set($event)"
                (toggleColumnMapping)="showColumnMapping.set(!showColumnMapping())"
                (mapWithAi)="mapColumnsWithAi()"
                (mappingChange)="updateColumnMapping($event.field, $event.headerName)">
              </app-excel-import-mapping-step>

              <app-excel-import-preview-table
                [rows]="filteredPreviewList()"
                [totalCount]="importPreviewList().length"
                [importStats]="importStats()"
                [unit]="unit"
                [columnMappings]="columnMappings()"
                [statusFilter]="previewStatusFilter()"
                [searchQuery]="previewSearch()"
                (statusFilterChange)="previewStatusFilter.set($event)"
                (searchQueryChange)="previewSearch.set($event)">
              </app-excel-import-preview-table>
            }
          </div>

          <!-- FOOTER FIXO -->
          <div class="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div class="text-xs text-slate-500 dark:text-slate-400">
              @if (hasLoadedData() && importStats().readyToImport > 0) {
                <span>
                  Importará <strong class="text-slate-800 dark:text-slate-100">{{ importStats().readyToImport }} loja(s)</strong>
                  @if (importStats().willCreate + importStats().willLink > 0) {
                    <span> ({{ importStats().willLink + importStats().willCreate }} adicionada(s) em {{ utilityAccent().label }})</span>
                  }
                  @if (applyBillSummary() && extractedBillSummary()) {
                    <span> + <strong class="text-emerald-700 dark:text-emerald-400">Fatura</strong></span>
                  }
                </span>
              } @else {
                <span>Nenhuma alteração será aplicada até você confirmar.</span>
              }
            </div>

            <div class="flex items-center gap-2.5">
              <button type="button"
                (click)="onClose()"
                class="px-4 py-2 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
                Cancelar
              </button>

              @if (hasLoadedData()) {
                <button type="button"
                  (click)="confirmAndApplyImport()"
                  [disabled]="importStats().readyToImport === 0"
                  class="px-5 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-extrabold transition-all shadow-sm flex items-center gap-2 cursor-pointer">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                  <span>
                    Importar {{ importStats().readyToImport }} {{ importStats().readyToImport === 1 ? 'Loja' : 'Lojas' }}@if (applyBillSummary() && extractedBillSummary()) { + Fatura }
                  </span>
                </button>
              }
            </div>
          </div>

        </div>
      </div>
    }
  `
})
export class ExcelImportModalComponent implements OnChanges {
  @Input() isOpen = false;
  @Input() utilityType: UtilityType = 'luz';
  @Input() selectedMonth = '';
  @Input() activeStores: Store[] = [];
  @Input() allStores: Store[] = [];
  @Input() previousReadings: Map<string, { reading: number; consumption: number }> = new Map();
  @Input() unit = '';

  @Output() close = new EventEmitter<void>();
  @Output() importSuccess = new EventEmitter<ExcelImportSuccessEvent>();

  constructor(@Optional() private geminiService?: GeminiService) {}

  ngOnChanges(changes: SimpleChanges): void {
    const openedNow = Boolean(changes['isOpen'] && changes['isOpen'].currentValue === true && !changes['isOpen'].previousValue);
    const contextChanged = Boolean(
      (changes['utilityType'] && !changes['utilityType'].firstChange) ||
      (changes['selectedMonth'] && !changes['selectedMonth'].firstChange)
    );
    if (openedNow || contextChanged) {
      this.resetLoadedSpreadsheet();
      this.activeInputTab.set('file');
      this.importPastedText.set('');
    }
  }

  // Input & UI State
  activeInputTab = signal<'file' | 'paste' | 'template'>('file');
  importMethod = signal<'file' | 'paste'>('file');
  importedFileName = signal<string>('');
  importPastedText = signal<string>('');
  templateSortOrder = signal<'route' | 'luc' | 'name'>('route');
  rawExcelHeaders = signal<string[]>([]);
  rawExcelRows = signal<Record<string, any>[]>([]);
  workbookSheets = signal<ParsedSheetGrid[]>([]);
  selectedSheetIndex = signal<number>(0);
  isMultiMonthMatrix = signal<boolean>(false);
  detectedMonthBlocks = signal<DetectedMonthBlock[]>([]);
  selectedMonthBlockId = signal<string | null>(null);
  detectedHeaderRowIndex = signal<number>(-1);
  detectedUtility = signal<UtilityType | null>(null);
  ignoredNoiseRows = signal<number>(0);
  extractedBillSummary = signal<ExtractedBillSummary | null>(null);
  applyBillSummary = signal<boolean>(true);
  skipEmptyReadings = signal<boolean>(true);
  autoCreateMissingStores = signal<boolean>(true);
  applyPreviousReadingsBaseline = signal<boolean>(true);
  showColumnMapping = signal<boolean>(false);
  showAdvancedMappings = signal<boolean>(false);
  previewStatusFilter = signal<'all' | 'new_or_link' | 'matched' | 'unmatched'>('all');
  previewSearch = signal<string>('');
  isAiMapping = signal<boolean>(false);
  aiMappingFeedback = signal<string>('');
  columnMappings = signal<Record<string, string>>({
    luc: '',
    storeName: '',
    contrato: '',
    meterNumber: '',
    prevReading: '',
    reading: '',
    constant: '',
    adjustment: '',
    virtual: '',
    adjustmentAdd: '',
    fcm: '',
    fluxoCost: '',
    note: ''
  });
  isDraggingFile = signal<boolean>(false);

  hasLoadedData = computed(() => this.rawExcelHeaders().length > 0 && this.rawExcelRows().length > 0);
  utilityAccent = computed(() => getExcelImportUtilityAccent(this.utilityType));

  activeMappedChips = computed(() => {
    const m = this.columnMappings();
    const list: Array<{ label: string; value: string }> = [];
    if (m.luc) list.push({ label: 'LUC', value: m.luc });
    if (m.storeName) list.push({ label: 'Loja', value: m.storeName });
    if (m.reading) list.push({ label: 'Leitura', value: m.reading });
    if (m.prevReading) list.push({ label: 'Ant.', value: m.prevReading });
    if (m.virtual) list.push({ label: 'Virtual', value: m.virtual });
    if (m.constant) list.push({ label: 'TC', value: m.constant });
    if (m.adjustment) list.push({ label: 'Aj(x)', value: m.adjustment });
    if (m.adjustmentAdd) list.push({ label: 'Aj(+)', value: m.adjustmentAdd });
    if (m.fcm) list.push({ label: 'FCM', value: m.fcm });
    if (m.fluxoCost) list.push({ label: 'Fluxo', value: m.fluxoCost });
    return list;
  });

  setInputMode(tab: 'file' | 'paste' | 'template') {
    this.activeInputTab.set(tab);
    if (tab === 'file' || tab === 'paste') {
      this.importMethod.set(tab);
    }
  }

  // Lista efetiva de lojas já vinculadas a esta utilidade
  effectiveStores = computed<Store[]>(() => {
    if (this.activeStores && this.activeStores.length > 0) {
      return this.activeStores;
    }

    const type = this.utilityType;
    const all = this.allStores || [];

    const activeRegistered = all.filter(s => {
      const usesUtil = type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
      return usesUtil && s.active !== false;
    });
    if (activeRegistered.length > 0) {
      return activeRegistered;
    }

    return all.filter(s => {
      return type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
    });
  });

  private analyzedRows = computed<ExcelImportRowPreview[]>(() =>
    analyzeExcelImportRows({
      rows: this.rawExcelRows(),
      mappings: this.columnMappings(),
      utilityStores: this.effectiveStores(),
      allCatalogStores: this.allStores || [],
      prevReadings: this.previousReadings,
      utilityType: this.utilityType,
      utilityLabel: this.utilityAccent().label,
      unit: this.unit,
      selectedMonth: this.selectedMonth,
      allowAutoCreate: this.autoCreateMissingStores()
    })
  );

  hiddenEmptyRowsCount = computed(() => {
    const all = this.analyzedRows();
    if (!this.skipEmptyReadings()) return 0;
    const active = all.filter(r => r.hasActivity);
    if (active.length === 0) return 0;
    return all.length - active.length;
  });

  importPreviewList = computed<ExcelImportRowPreview[]>(() =>
    buildImportPreviewList(this.analyzedRows(), this.skipEmptyReadings())
  );

  filteredPreviewList = computed<ExcelImportRowPreview[]>(() =>
    filterImportPreviewList(this.importPreviewList(), this.previewStatusFilter(), this.previewSearch())
  );

  importStats = computed(() => computeImportStats(this.importPreviewList()));

  onClose() {
    this.close.emit();
  }

  resetLoadedSpreadsheet() {
    this.importedFileName.set('');
    this.rawExcelHeaders.set([]);
    this.rawExcelRows.set([]);
    this.workbookSheets.set([]);
    this.selectedSheetIndex.set(0);
    this.isMultiMonthMatrix.set(false);
    this.detectedMonthBlocks.set([]);
    this.selectedMonthBlockId.set(null);
    this.detectedHeaderRowIndex.set(-1);
    this.detectedUtility.set(null);
    this.ignoredNoiseRows.set(0);
    this.extractedBillSummary.set(null);
    this.aiMappingFeedback.set('');
    this.previewStatusFilter.set('all');
    this.previewSearch.set('');
    this.showColumnMapping.set(false);
  }

  updateColumnMapping(field: string, headerName: string) {
    this.columnMappings.update(curr => ({ ...curr, [field]: headerName }));
  }

  generateImportTemplateWorkbook(): { workbook: XLSX.WorkBook; filename: string } {
    return buildImportTemplateWorkbook({
      utilityType: this.utilityType,
      stores: this.effectiveStores(),
      prevReadings: this.previousReadings,
      month: this.selectedMonth,
      mode: this.templateSortOrder()
    });
  }

  downloadImportTemplate() {
    const { workbook, filename } = this.generateImportTemplateWorkbook();
    XLSX.writeFile(workbook, filename);
  }

  onExcelFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    this.parseExcelFile(file);
    input.value = '';
  }

  onExcelFileDrop(event: DragEvent) {
    event.preventDefault();
    this.isDraggingFile.set(false);
    if (!event.dataTransfer || !event.dataTransfer.files || event.dataTransfer.files.length === 0) return;
    const file = event.dataTransfer.files[0];
    this.parseExcelFile(file);
  }

  parseExcelFile(file: File) {
    this.importedFileName.set(file.name);
    this.aiMappingFeedback.set('');
    this.previewStatusFilter.set('all');
    this.previewSearch.set('');
    const isCsv = file.name.toLowerCase().endsWith('.csv');
    const reader = new FileReader();
    reader.onerror = () => {
      alert('Não foi possível ler o arquivo selecionado.');
    };
    reader.onload = (e: any) => {
      try {
        if (isCsv) {
          const text = String(e.target?.result || '');
          const grid = parseTextToGrid(text);
          if (grid.length === 0) {
            alert('A planilha selecionada está vazia.');
            return;
          }
          this.workbookSheets.set([{ name: file.name, grid }]);
          this.selectedSheetIndex.set(0);
          this.applySmartGridExtraction(grid, null);
        } else {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const sheets = extractSheetsFromWorkbook(workbook);
          if (sheets.length === 0 || sheets.every(s => s.grid.length === 0)) {
            alert('A planilha selecionada está vazia.');
            return;
          }
          const bestIdx = chooseBestSheetIndex(sheets, this.utilityType, this.selectedMonth);
          this.workbookSheets.set(sheets);
          this.selectedSheetIndex.set(bestIdx);
          this.applySmartGridExtraction(sheets[bestIdx].grid, null);
        }
      } catch (err) {
        console.error('Erro ao ler planilha Excel:', err);
        alert('Não foi possível ler o arquivo. Certifique-se de que é um arquivo .xlsx, .xls ou .csv válido.');
      }
    };
    if (isCsv) {
      reader.readAsText(file, 'UTF-8');
    } else {
      reader.readAsArrayBuffer(file);
    }
  }

  onSelectSheet(idx: number) {
    const sheets = this.workbookSheets();
    const safeIdx = Number(idx);
    if (!sheets[safeIdx]) return;
    this.selectedSheetIndex.set(safeIdx);
    this.applySmartGridExtraction(sheets[safeIdx].grid, null);
  }

  onSelectMonthBlock(blockId: string) {
    const sheets = this.workbookSheets();
    const activeSheet = sheets[this.selectedSheetIndex()];
    if (!activeSheet) return;
    this.applySmartGridExtraction(activeSheet.grid, blockId);
  }

  private applySmartGridExtraction(grid: any[][], requestedBlockId: string | null) {
    const knownStoresPool = this.effectiveStores().length > 0 ? this.effectiveStores() : (this.allStores || []);
    const extracted = extractSmartTableFromGrid(grid, {
      selectedMonth: this.selectedMonth,
      requestedBlockId,
      utilityType: this.utilityType,
      knownStores: knownStoresPool
    });

    this.detectedHeaderRowIndex.set(extracted.headerRowIndex);
    this.isMultiMonthMatrix.set(extracted.isMultiMonthMatrix);
    this.detectedMonthBlocks.set(extracted.monthBlocks);
    this.selectedMonthBlockId.set(extracted.selectedBlockId);
    this.detectedUtility.set(extracted.detectedUtility);
    this.ignoredNoiseRows.set(extracted.ignoredNoiseRows);
    this.extractedBillSummary.set(extracted.billSummary);
    this.applyBillSummary.set(Boolean(extracted.billSummary && (extracted.billSummary.costItems.length > 0 || extracted.billSummary.totalConsumption)));

    this.rawExcelHeaders.set(extracted.headers);
    this.rawExcelRows.set(extracted.rows);
    this.columnMappings.set(extracted.suggestedMappings);
    this.showColumnMapping.set(!extracted.suggestedMappings.luc || !extracted.suggestedMappings.reading);
  }

  processPastedText() {
    const text = this.importPastedText().trim();
    if (!text) {
      alert('Cole os dados copiados do Excel na caixa de texto.');
      return;
    }
    const grid = parseTextToGrid(text);
    if (grid.length === 0) {
      alert('Não foi possível identificar linhas válidas no texto colado.');
      return;
    }
    this.importedFileName.set('Tabela Colada (Ctrl+V)');
    this.aiMappingFeedback.set('');
    this.previewStatusFilter.set('all');
    this.previewSearch.set('');
    this.workbookSheets.set([{ name: 'Tabela Colada', grid }]);
    this.selectedSheetIndex.set(0);
    this.applySmartGridExtraction(grid, null);
  }

  processImportedJsonData(rows: any[], headers?: string[]) {
    const extractedHeaders = headers || Object.keys(rows[0] || {});
    const knownStoresPool = this.effectiveStores().length > 0 ? this.effectiveStores() : (this.allStores || []);
    this.workbookSheets.set([]);
    this.isMultiMonthMatrix.set(false);
    this.detectedMonthBlocks.set([]);
    this.selectedMonthBlockId.set(null);
    this.detectedHeaderRowIndex.set(0);
    this.detectedUtility.set(null);
    this.ignoredNoiseRows.set(0);
    this.extractedBillSummary.set(null);

    this.rawExcelHeaders.set(extractedHeaders);
    this.rawExcelRows.set(rows);
    const mapped = autoMapColumns(extractedHeaders, rows, knownStoresPool);
    this.columnMappings.set(mapped);
    this.showColumnMapping.set(!mapped.luc || !mapped.reading);
  }

  canUseAiMapping(): boolean {
    return Boolean(this.geminiService && this.geminiService.hasConfiguredApiKey());
  }

  async mapColumnsWithAi() {
    if (!this.geminiService || this.isAiMapping()) return;
    const headers = this.rawExcelHeaders();
    const rows = this.rawExcelRows();
    if (headers.length === 0) return;

    this.isAiMapping.set(true);
    this.aiMappingFeedback.set('');
    try {
      const suggestion = await this.geminiService.suggestSpreadsheetMapping(headers, rows.slice(0, 6), this.utilityType);
      if (suggestion) {
        this.columnMappings.update(curr => ({
          ...curr,
          ...Object.fromEntries(Object.entries(suggestion).filter(([, v]) => Boolean(v)))
        }));
        this.aiMappingFeedback.set('✨ Colunas mapeadas pela IA! Revise a prévia abaixo antes de confirmar.');
      } else {
        this.aiMappingFeedback.set('⚠️ A IA não conseguiu sugerir um mapeamento diferente. Ajuste nos seletores abaixo.');
      }
    } catch (err) {
      console.error('Erro no mapeamento com IA:', err);
      this.aiMappingFeedback.set('⚠️ Falha ao consultar IA. Você pode ajustar as colunas manualmente.');
    } finally {
      this.isAiMapping.set(false);
    }
  }

  confirmAndApplyImport() {
    const list = this.importPreviewList();
    let readyItems = list.filter(item => item.status !== 'unmatched');

    if (readyItems.length === 0) {
      alert('Nenhuma loja válida encontrada para importar. Verifique o mapeamento das colunas ou habilite o auto-cadastro.');
      return;
    }

    if (this.skipEmptyReadings()) {
      const populated = readyItems.filter(item => item.hasActivity);
      if (populated.length > 0) {
        readyItems = populated;
      }
    }

    const m = this.columnMappings();
    const updatedReadings: ExcelImportReadingItem[] = readyItems.map(item => {
      const base: ExcelImportReadingItem = {
        reading: item.reading,
        prevReadingFromSheet: (item.sheetPrevReading || 0) > 0 ? item.sheetPrevReading : undefined,
        hasPrevInSystem: item.hasPrevInSystem,
        calculatedConsumption: item.consumptionPreview,
        constant: m.constant ? item.constant : undefined,
        adjustment: m.adjustment ? item.adjustment : undefined,
        virtual: m.virtual ? item.virtual : undefined,
        adjustmentAdd: m.adjustmentAdd ? item.adjustmentAdd : undefined,
        fcm: m.fcm ? item.fcm : undefined,
        fluxoCost: m.fluxoCost ? item.fluxoCost : undefined,
        note: m.note ? item.note : undefined
      };

      if (item.status === 'matched' && item.matchedStore) {
        base.storeId = item.matchedStore.id;
      } else if (item.status === 'will_link' && item.catalogStore) {
        base.storeId = item.catalogStore.id;
        base.linkExistingStoreId = item.catalogStore.id;
      } else if (item.status === 'will_create') {
        base.newStore = {
          luc: item.luc,
          name: item.storeName,
          contrato: item.contrato,
          meterNumber: item.meterNumber
        };
      }

      return base;
    });

    const billSummary = this.applyBillSummary() ? (this.extractedBillSummary() || undefined) : undefined;
    this.importSuccess.emit({
      updatedReadings,
      billSummary,
      applyPreviousReadingsBaseline: this.applyPreviousReadingsBaseline()
    });
  }
}
