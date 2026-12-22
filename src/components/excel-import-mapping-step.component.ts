import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule, DecimalPipe, CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UtilityType } from '../models';
import {
  ParsedSheetGrid,
  DetectedMonthBlock,
  ExtractedBillSummary
} from '../services/spreadsheet-smart-parser';
import { ExcelImportStats, ExcelImportUtilityAccent } from './excel-import-preview-table.component';

interface ExcelMappingFieldDef {
  key: string;
  label: string;
  emptyOption: string;
}

export const EXCEL_MAPPING_FIELDS: readonly ExcelMappingFieldDef[] = [
  { key: 'luc', label: 'LUC / Código *', emptyOption: '-- Selecione --' },
  { key: 'storeName', label: 'Nome da Loja', emptyOption: '-- Não Mapear --' },
  { key: 'reading', label: 'Leitura Atual *', emptyOption: '-- Selecione --' },
  { key: 'prevReading', label: 'Leitura Anterior', emptyOption: '-- Não Mapear --' },
  { key: 'virtual', label: 'Consumo Virtual', emptyOption: '-- Não Mapear --' },
  { key: 'constant', label: 'Constante / TC', emptyOption: '-- Não Mapear --' },
  { key: 'adjustment', label: 'Ajuste (x)', emptyOption: '-- Não Mapear --' },
  { key: 'adjustmentAdd', label: 'Ajuste (+) R$', emptyOption: '-- Não Mapear --' },
  { key: 'fcm', label: 'FCM (Gás)', emptyOption: '-- Não Mapear --' },
  { key: 'fluxoCost', label: 'Rec. Fluxo (R$)', emptyOption: '-- Não Mapear --' },
  { key: 'contrato', label: 'Nº Contrato', emptyOption: '-- Não Mapear --' },
  { key: 'note', label: 'Observação', emptyOption: '-- Não Mapear --' }
];

@Component({
  selector: 'app-excel-import-mapping-step',
  standalone: true,
  imports: [CommonModule, FormsModule, DecimalPipe, CurrencyPipe],
  template: `
    <!-- Barra Compacta do Arquivo + Aba + Mês da Matriz -->
    <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-8 h-8 rounded-lg bg-teal-100 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0 text-sm font-bold">
            📄
          </div>
          <div class="min-w-0">
            <div class="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
              {{ importedFileName || 'Dados Carregados' }}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              @if (isMultiMonthMatrix) {
                <span class="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 font-bold">
                  Planilha Mestre Anual
                </span>
              }
              @if (detectedHeaderRowIndex >= 0) {
                <span class="font-mono">Cabeçalho linha {{ detectedHeaderRowIndex + 1 }}</span>
              }
              @if (ignoredNoiseRows > 0) {
                <span>· {{ ignoredNoiseRows }} resumo(s) ignorado(s)</span>
              }
              @if (hiddenEmptyRowsCount > 0) {
                <span>· {{ hiddenEmptyRowsCount }} linha(s) sem leitura ocultada(s)</span>
              }
            </div>
          </div>
        </div>

        <!-- Seletores inline de Aba e Mês/Bloco -->
        <div class="flex items-center gap-2 flex-wrap">
          @if (workbookSheets.length > 1) {
            <div class="flex items-center gap-1.5 bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
              <span class="text-slate-400 font-semibold text-[11px]">Aba:</span>
              <select
                [ngModel]="selectedSheetIndex"
                (ngModelChange)="selectSheet.emit($event)"
                class="bg-transparent border-0 text-xs font-bold text-slate-800 dark:text-slate-100 focus:ring-0 cursor-pointer p-0 pr-5">
                @for (sheet of workbookSheets; track sheet.name; let i = $index) {
                  <option [ngValue]="i">{{ sheet.name }}</option>
                }
              </select>
            </div>
          }

          @if (isMultiMonthMatrix && detectedMonthBlocks.length > 0) {
            <div class="flex items-center gap-1.5 bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/80 text-xs">
              <span class="text-indigo-500 dark:text-indigo-400 font-semibold text-[11px]">Bloco:</span>
              <select
                [ngModel]="selectedMonthBlockId"
                (ngModelChange)="selectMonthBlock.emit($event)"
                class="bg-transparent border-0 text-xs font-bold text-indigo-900 dark:text-indigo-200 focus:ring-0 cursor-pointer p-0 pr-5">
                @for (block of detectedMonthBlocks; track block.id) {
                  <option [value]="block.id">
                    {{ block.label }}{{ block.year ? ('/' + block.year) : '' }} ({{ block.readingsCount }} leit.)
                  </option>
                }
              </select>
            </div>
          }
        </div>
      </div>

      @if (detectedUtility && detectedUtility !== utilityType) {
        <div class="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-semibold text-xs flex items-center gap-2">
          <span>⚠️</span>
          <span>
            Esta planilha parece ser de <strong>{{ detectedUtility === 'luz' ? 'Energia/Luz' : (detectedUtility === 'agua' ? 'Água' : 'Gás') }}</strong>, mas você abriu a importação na aba <strong>{{ utilityAccent.label }}</strong>.
          </span>
        </div>
      }
    </div>

    <!-- PAINEL DE RESUMO EXECUTIVO (Cards Modernos + Toggles Inteligentes) -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
      <!-- Card 1: Lojas a Importar -->
      <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Lojas a Importar</span>
          <span class="text-lg font-black font-mono text-teal-600 dark:text-teal-400">{{ importStats.readyToImport }}</span>
        </div>
        <div class="flex flex-wrap gap-1.5 text-[10px] font-bold">
          @if (importStats.matched > 0) {
            <span class="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
              ✓ {{ importStats.matched }} cadastrada(s)
            </span>
          }
          @if (importStats.willLink > 0) {
            <span class="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70">
              🔗 {{ importStats.willLink }} vincular a {{ utilityAccent.label }}
            </span>
          }
          @if (importStats.willCreate > 0) {
            <span class="px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/70">
              ✨ {{ importStats.willCreate }} nova(s)
            </span>
          }
          @if (importStats.unmatched > 0) {
            <span class="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70">
              ✕ {{ importStats.unmatched }} ignorada(s)
            </span>
          }
        </div>
      </div>

      <!-- Card 2: Fatura Extraída (ou status sem fatura) -->
      @if (extractedBillSummary; as bs) {
        <label class="p-3.5 rounded-2xl border transition-colors cursor-pointer flex flex-col justify-between gap-2"
               [class]="applyBillSummary
                 ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                 : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 opacity-75'">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Fatura da Concessionária
            </span>
            <input type="checkbox"
              [ngModel]="applyBillSummary"
              (ngModelChange)="applyBillSummaryChange.emit($event)"
              class="rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer">
          </div>
          <div class="space-y-0.5">
            @if (bs.costItems.length > 0) {
              <div class="font-extrabold font-mono text-sm text-emerald-900 dark:text-emerald-200">
                {{ bs.totalBillFromItems | currency:'BRL' }}
                <span class="text-[10px] font-sans font-semibold text-emerald-700/80 dark:text-emerald-400">
                  ({{ bs.costItems.length }} {{ bs.costItems.length === 1 ? 'item' : 'itens' }})
                </span>
              </div>
            }
            <div class="text-[11px] font-mono text-emerald-800/90 dark:text-emerald-300/90 flex items-center gap-2 flex-wrap">
              @if (bs.totalConsumption) {
                <span>{{ bs.totalConsumption | number:'1.0-2' }} {{ unit }}</span>
              }
              @if (bs.acConsumption) {
                <span>· AC {{ bs.acConsumption | number:'1.0-0' }} {{ unit }}</span>
              }
            </div>
          </div>
        </label>
      } @else {
        <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-1">
          <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">Escopo da Planilha</span>
          <p class="text-xs text-slate-600 dark:text-slate-300 font-medium">
            Apenas medições das lojas (sem tabela de custos da fatura no topo).
          </p>
        </div>
      }

      <!-- Card 3: Controles Inteligentes -->
      <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-center gap-2 text-[11px]">
        <label class="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-200 font-semibold">
          <input type="checkbox"
            [ngModel]="autoCreateMissingStores"
            (ngModelChange)="autoCreateMissingStoresChange.emit($event)"
            class="mt-0.5 rounded text-violet-600 focus:ring-violet-500 cursor-pointer">
          <span>Criar/vincular lojas faltantes em <strong>{{ utilityAccent.label }}</strong></span>
        </label>

        <label class="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-200 font-semibold">
          <input type="checkbox"
            [ngModel]="skipEmptyReadings"
            (ngModelChange)="skipEmptyReadingsChange.emit($event)"
            class="mt-0.5 rounded text-teal-600 focus:ring-teal-500 cursor-pointer">
          <span>Somente lojas com leitura/consumo</span>
        </label>

        @if (importStats.missingPrevBaselineCount > 0) {
          <label class="flex items-start gap-2 cursor-pointer text-indigo-700 dark:text-indigo-300 font-semibold">
            <input type="checkbox"
              [ngModel]="applyPreviousReadingsBaseline"
              (ngModelChange)="applyPreviousReadingsBaselineChange.emit($event)"
              class="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer">
            <span>Gravar {{ importStats.missingPrevBaselineCount }} leitura(s) anterior(es) como base</span>
          </label>
        }
      </div>
    </div>

    <!-- GAVETA COLAPSÁVEL DE MAPEAMENTO DE COLUNAS -->
    <div class="mt-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 overflow-hidden">
      <div class="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-wrap min-w-0 text-xs">
          <span class="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <span>⚙️</span>
            <span>Colunas:</span>
          </span>
          @for (chip of activeMappedChips; track chip.label) {
            <span class="px-2 py-0.5 rounded-md text-[10px] font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
              <strong class="text-slate-400 font-sans">{{ chip.label }}:</strong> {{ chip.value }}
            </span>
          }
          @if (!columnMappings.luc || !columnMappings.reading) {
            <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
              ⚠️ Selecione LUC e Leitura
            </span>
          }
        </div>

        <div class="flex items-center gap-2 shrink-0">
          @if (canUseAiMapping) {
            <button type="button"
              (click)="mapWithAi.emit()"
              [disabled]="isAiMapping"
              class="text-[11px] px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold flex items-center gap-1 cursor-pointer transition-colors">
              <span>{{ isAiMapping ? '⏳' : '✨' }}</span>
              <span>{{ isAiMapping ? 'Mapeando...' : 'IA' }}</span>
            </button>
          }
          <button type="button"
            (click)="toggleColumnMapping.emit()"
            class="text-[11px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors">
            {{ showColumnMapping ? 'Ocultar colunas ▲' : 'Ajustar colunas ▼' }}
          </button>
        </div>
      </div>

      @if (aiMappingFeedback) {
        <div class="px-3.5 pb-2.5 text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
          {{ aiMappingFeedback }}
        </div>
      }

      @if (showColumnMapping) {
        <div class="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
          @for (field of mappingFields; track field.key) {
            <div>
              <label class="block font-bold text-[10px] uppercase tracking-wider text-slate-500 mb-1">{{ field.label }}</label>
              <select
                [ngModel]="columnMappings[field.key]"
                (ngModelChange)="mappingChange.emit({ field: field.key, headerName: $event })"
                class="w-full p-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 text-xs font-medium">
                <option value="">{{ field.emptyOption }}</option>
                @for (h of rawExcelHeaders; track h) {
                  <option [value]="h">{{ h }}</option>
                }
              </select>
            </div>
          }
        </div>
      }
    </div>
  `
})
export class ExcelImportMappingStepComponent {
  readonly mappingFields = EXCEL_MAPPING_FIELDS;

  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) unit = '';
  @Input({ required: true }) utilityAccent!: ExcelImportUtilityAccent;
  @Input() importedFileName = '';
  @Input() isMultiMonthMatrix = false;
  @Input() detectedHeaderRowIndex = -1;
  @Input() ignoredNoiseRows = 0;
  @Input() hiddenEmptyRowsCount = 0;
  @Input() workbookSheets: ParsedSheetGrid[] = [];
  @Input() selectedSheetIndex = 0;
  @Input() detectedMonthBlocks: DetectedMonthBlock[] = [];
  @Input() selectedMonthBlockId: string | null = null;
  @Input() detectedUtility: UtilityType | null = null;
  @Input({ required: true }) importStats!: ExcelImportStats;
  @Input() extractedBillSummary: ExtractedBillSummary | null = null;
  @Input() applyBillSummary = true;
  @Input() autoCreateMissingStores = true;
  @Input() skipEmptyReadings = true;
  @Input() applyPreviousReadingsBaseline = true;
  @Input() activeMappedChips: Array<{ label: string; value: string }> = [];
  @Input() columnMappings: Record<string, string> = {};
  @Input() rawExcelHeaders: string[] = [];
  @Input() showColumnMapping = false;
  @Input() canUseAiMapping = false;
  @Input() isAiMapping = false;
  @Input() aiMappingFeedback = '';

  @Output() selectSheet = new EventEmitter<number>();
  @Output() selectMonthBlock = new EventEmitter<string>();
  @Output() applyBillSummaryChange = new EventEmitter<boolean>();
  @Output() autoCreateMissingStoresChange = new EventEmitter<boolean>();
  @Output() skipEmptyReadingsChange = new EventEmitter<boolean>();
  @Output() applyPreviousReadingsBaselineChange = new EventEmitter<boolean>();
  @Output() toggleColumnMapping = new EventEmitter<void>();
  @Output() mapWithAi = new EventEmitter<void>();
  @Output() mappingChange = new EventEmitter<{ field: string; headerName: string }>();
}
