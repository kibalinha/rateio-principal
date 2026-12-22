import { Component, EventEmitter, Input, Output, OnChanges, SimpleChanges, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';
import { MonthlyImportPreview, UtilityType as TabType, ParsedStoreRow } from '../models';
import { StoreService } from '../services/store.service';
import { IndexedDbService } from '../services/indexed-db.service';
import { parseMonthlyStoreListText, SkippedImportLine } from '../services/store-import.helpers';
import {
  ParsedSheetGrid,
  extractSheetsFromWorkbook,
  chooseBestSheetIndex,
  parseTextToGrid,
  extractMonthlyStoreRowsFromGrid
} from '../services/spreadsheet-smart-parser';

@Component({
  selector: 'app-store-manager-import-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (isOpen) {
      <div class="mb-8 p-5 bg-teal-50/70 dark:bg-teal-950/30 rounded-xl border border-teal-200 dark:border-teal-800 animate-fade-in shadow-xs">
        <div class="flex justify-between items-start mb-3">
          <div>
            <h3 class="font-bold text-teal-900 dark:text-teal-200 text-base flex items-center gap-2 flex-wrap">
              <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 text-teal-600 dark:text-teal-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
              <span>Importação Mensal com Detecção Automática de Mudança de Lojas</span>
              <span class="px-2 py-0.5 rounded-full text-xs font-extrabold bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 text-teal-800 dark:text-teal-300">
                @if (activeTab === 'luz') { ⚡ Luz } @else if (activeTab === 'agua') { 💧 Água } @else { 🔥 Gás }
              </span>
            </h3>
            <p class="text-xs text-teal-700 dark:text-teal-300/90 mt-1">
              Cole a lista mensal completa das lojas cadastradas (<strong>LUC</strong>, <strong>CONTRATO</strong> e <strong>NOME</strong>).
              O sistema compara automaticamente com o shopping: se um mesmo LUC estiver com contrato ou lojista diferente, <strong>a loja antiga será inativada e a nova assumirá a partir deste mês</strong>, preservando todo o histórico anterior!
            </p>
          </div>
          <button type="button" (click)="closePanel.emit()" aria-label="Fechar importação" class="text-teal-400 hover:text-teal-600 dark:hover:text-teal-200 font-bold text-lg p-1 cursor-pointer">✕</button>
        </div>

        <!-- Controles do Mês de Referência e Regra de Ausentes -->
        <div class="bg-white dark:bg-slate-900 p-3.5 rounded-lg border border-teal-200 dark:border-teal-800 mb-4 flex flex-col gap-2 text-xs">
          <div class="flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
            <div class="flex items-center gap-2">
              <label class="font-bold text-teal-900 dark:text-teal-200 whitespace-nowrap">📅 Mês de Vigência desta Lista:</label>
              <input
                type="month"
                [ngModel]="importReferenceMonth()"
                (ngModelChange)="importReferenceMonth.set($event)"
                class="px-2.5 py-1.5 border border-teal-300 dark:border-teal-700 rounded font-bold text-teal-900 dark:text-teal-100 bg-teal-50/50 dark:bg-slate-800 outline-none">
            </div>

            <label class="flex items-center gap-2 cursor-pointer font-medium text-teal-800 dark:text-teal-200">
              <input type="checkbox" [ngModel]="inactivateMissing()" (ngModelChange)="inactivateMissing.set($event)" class="rounded text-teal-600">
              <span>Inativar lojas ativas de {{ tabName }} que <strong>não constam</strong> nesta lista mensal</span>
            </label>
          </div>
          @if (inactivateMissing() && hasFutureMonthsAfterImport()) {
            <div class="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded px-2.5 py-1.5">
              ℹ️ Já existem listas cadastradas em meses posteriores a <strong>{{ importReferenceMonth() }}</strong>. Lojas presentes em meses futuros serão protegidas contra inativação global automática.
            </div>
          }
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <!-- Área de Upload ou Colagem -->
          <div class="flex flex-col gap-2.5">
            <div
              (dragover)="$event.preventDefault(); isDraggingStoreFile.set(true)"
              (dragleave)="isDraggingStoreFile.set(false)"
              (drop)="onStoreFileDrop($event)"
              [class]="isDraggingStoreFile() ? 'border-teal-600 bg-teal-100/70 dark:bg-teal-950/60' : 'border-teal-300 dark:border-teal-800 bg-white/90 dark:bg-slate-900/90 hover:border-teal-500'"
              class="relative border-2 border-dashed rounded-xl px-3.5 py-2.5 transition-colors cursor-pointer flex items-center justify-between gap-2">
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                (change)="onStoreFileSelected($event)"
                class="absolute inset-0 opacity-0 cursor-pointer w-full h-full">
              <div class="flex items-center gap-2.5 pointer-events-none min-w-0">
                <span class="text-xl shrink-0">📊</span>
                <div class="text-xs min-w-0">
                  <div class="font-bold text-teal-900 dark:text-teal-200 truncate">
                    {{ importFileName() ? ('Arquivo: ' + importFileName()) : 'Subir planilha Excel (.xlsx, .xls, .csv) — mesmo desorganizada' }}
                  </div>
                  <div class="text-[11px] text-teal-700 dark:text-teal-400">
                    Arraste ou clique aqui · detecta automaticamente cabeçalho, abas e colunas LUC/Contrato/Nome
                  </div>
                </div>
              </div>
              <span class="px-2.5 py-1 rounded-lg bg-teal-600 text-white text-[11px] font-bold shrink-0 pointer-events-none">
                Selecionar
              </span>
            </div>

            @if (importWorkbookSheets().length > 1) {
              <div class="flex items-center gap-2 bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 text-xs">
                <span class="font-bold text-teal-900 dark:text-teal-200 whitespace-nowrap">📑 Aba do Excel:</span>
                <select
                  [ngModel]="selectedImportSheetIndex()"
                  (ngModelChange)="onSelectImportSheet($event)"
                  class="flex-1 bg-teal-50/50 dark:bg-slate-800 border border-teal-200 dark:border-teal-700 rounded px-2 py-1 text-xs font-bold text-teal-900 dark:text-slate-100">
                  @for (sheet of importWorkbookSheets(); track sheet.name; let i = $index) {
                    <option [ngValue]="i">{{ sheet.name }}</option>
                  }
                </select>
              </div>
            }

            @if (importSmartInfo()) {
              <div class="text-[11px] px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 font-medium flex items-center gap-1.5">
                <span>✨</span>
                <span>{{ importSmartInfo() }}</span>
              </div>
            }

            @if (importDetectedUtility() && importDetectedUtility() !== activeTab) {
              <div class="text-[11px] px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-semibold">
                ⚠️ Atenção: esta planilha parece ser de <strong>{{ importDetectedUtility() === 'luz' ? 'Energia/Luz' : (importDetectedUtility() === 'agua' ? 'Água' : 'Gás') }}</strong>, mas você está na aba <strong>{{ tabName }}</strong>. Confirme se está na aba correta!
              </div>
            }

            @if (importIsMultiMonthMatrix() && importMatrixActiveRows().length > 0 && importMatrixActiveRows().length < importMatrixAllRows().length) {
              <label class="text-[11px] px-2.5 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 font-semibold flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  [ngModel]="filterMatrixActiveOnly()"
                  (ngModelChange)="toggleFilterMatrixActiveOnly($event)"
                  class="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500">
                <span>
                  Importar apenas lojas com medição/consumo nesta planilha
                  (<strong>{{ importMatrixActiveRows().length }}</strong> de {{ importMatrixAllRows().length }})
                  <span class="block text-[10px] font-normal text-indigo-700 dark:text-indigo-300 mt-0.5">
                    Ideal para planilhas como Gás que listam todo o shopping mas só possuem medidor nas operações ativas.
                  </span>
                </span>
              </label>
            }

            <div class="flex justify-between items-center">
              <span class="text-xs font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wide">Ou cole os dados da planilha (Ctrl+V)</span>
              <span class="text-[11px] text-teal-600 dark:text-teal-400">Aceita planilha inteira ou LUC / CONTRATO / NOME</span>
            </div>
            <textarea
              [ngModel]="importText()"
              (ngModelChange)="updateImportPreview($event)"
              class="w-full h-44 p-3 border border-teal-300 dark:border-teal-800 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 font-mono text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 shadow-inner resize-none"
              placeholder="1020	444	Madero&#10;1021	550	Renner&#10;1022	612	McDonalds"></textarea>

            <div class="flex items-center justify-between text-xs text-teal-700 dark:text-teal-300">
              <span>
                {{ parsedImportData().length }} lojas detectadas
                @if (skippedImportLines().length > 0) {
                  <span class="text-amber-700 dark:text-amber-300 font-semibold ml-1">({{ skippedImportLines().length }} linha(s) ignorada(s))</span>
                }
              </span>
              @if (importText() || importFileName()) {
                <button type="button" (click)="clearImport()" class="text-teal-600 dark:text-teal-400 hover:text-teal-800 dark:hover:text-teal-200 underline cursor-pointer">Limpar importação</button>
              }
            </div>
          </div>

          <!-- Pré-visualização e Análise Inteligente -->
          <div class="bg-white dark:bg-slate-900 rounded-xl border border-teal-200 dark:border-teal-800 overflow-hidden flex flex-col h-80 shadow-xs">
            <div class="bg-teal-100/90 dark:bg-teal-950/70 px-4 py-2.5 text-xs font-bold text-teal-900 dark:text-teal-200 flex justify-between items-center border-b border-teal-200 dark:border-teal-800">
              <span>Diagnóstico da Importação Mensal</span>
              @if (parsedImportData().length > 0) {
                <button type="button" (click)="confirmMonthlyImport()" [disabled]="isImporting()" class="px-3.5 py-1.5 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50 disabled:cursor-wait transition-colors shadow-sm font-bold text-xs uppercase tracking-wide cursor-pointer">
                  {{ isImporting() ? 'Salvando...' : 'Confirmar Atualização' }}
                </button>
              }
            </div>

            <div class="overflow-y-auto flex-1 p-3 space-y-3 custom-scrollbar text-xs">
              @if (parsedImportData().length === 0) {
                <div class="p-8 text-center text-slate-400 italic">
                  Cole a planilha acima para ver o diagnóstico automático de substituições...
                </div>
              } @else {
                <div class="grid grid-cols-3 gap-2 text-center">
                  <div class="p-2 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800">
                    <div class="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-300">Mantidas</div>
                    <div class="text-lg font-extrabold text-emerald-800 dark:text-emerald-200">{{ importAnalysis().maintained.length + importAnalysis().reactivated.length }}</div>
                    @if (importAnalysis().reactivated.length > 0) {
                      <div class="text-[10px] text-emerald-700 dark:text-emerald-300">({{ importAnalysis().reactivated.length }} reativ.)</div>
                    }
                  </div>
                  <div class="p-2 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800">
                    <div class="text-[10px] uppercase font-bold text-amber-700 dark:text-amber-300">Substituições</div>
                    <div class="text-lg font-extrabold text-amber-800 dark:text-amber-200">{{ importAnalysis().replacements.length }}</div>
                  </div>
                  <div class="p-2 rounded bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800">
                    <div class="text-[10px] uppercase font-bold text-blue-700 dark:text-blue-300">Novas Lojas</div>
                    <div class="text-lg font-extrabold text-blue-800 dark:text-blue-200">{{ importAnalysis().brandNew.length }}</div>
                  </div>
                </div>

                @if (importAnalysis().duplicateRows.length > 0) {
                  <div class="p-2 bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px]">
                    ℹ️ <strong>{{ importAnalysis().duplicateRows.length }} linha(s) duplicada(s)</strong> na planilha serão ignoradas automaticamente.
                  </div>
                }

                @if (skippedImportLines().length > 0) {
                  <div class="p-2.5 bg-rose-50 dark:bg-rose-950/50 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-[11px] space-y-1">
                    <div class="font-bold">⚠️ {{ skippedImportLines().length }} linha(s) do texto não puderam ser lidas:</div>
                    @for (sk of skippedImportLines().slice(0, 3); track sk.lineNumber) {
                      <div class="font-mono text-[10px] truncate">Linha {{ sk.lineNumber }}: {{ sk.reason }} — "{{ sk.content }}"</div>
                    }
                  </div>
                }

                @if (importAnalysis().replacements.length > 0) {
                  <div class="p-3 bg-amber-50/90 dark:bg-amber-950/40 rounded-lg border border-amber-300 dark:border-amber-800">
                    <div class="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5 mb-1.5">
                      <span>🔄</span>
                      <span>{{ importAnalysis().replacements.length }} Substituição(ões) no mesmo espaço (LUC):</span>
                    </div>
                    <div class="space-y-1.5">
                      @for (rep of importAnalysis().replacements; track $index) {
                        <div class="bg-white dark:bg-slate-900 p-2 rounded border border-amber-200 dark:border-amber-800 text-[11px] flex flex-col gap-0.5">
                          <div class="flex items-center justify-between font-mono">
                            <span class="font-bold text-slate-800 dark:text-slate-100">LUC: {{ rep.luc }}</span>
                            <span class="text-amber-700 dark:text-amber-300 font-semibold text-[10px] bg-amber-100 dark:bg-amber-950 px-1.5 py-0.2 rounded">
                              {{ rep.reactivatedStore ? 'Retorno / Troca de Contrato' : 'Mudança de Contrato' }}
                            </span>
                          </div>
                          <div class="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                            <span class="text-red-600 dark:text-red-400 line-through">Antiga: <strong>{{ rep.oldStore.name }}</strong> (Ctr: {{ rep.oldStore.contrato || '-' }})</span>
                            <span>➔</span>
                            <span class="text-emerald-700 dark:text-emerald-400 font-bold">Nova: {{ rep.newName }} (Ctr: {{ rep.newContrato || '-' }})</span>
                          </div>
                          <span class="text-[10px] text-slate-400 italic">
                            * Em {{ tabName }}, {{ rep.oldStore.name }} será substituída a partir de {{ importReferenceMonth() }} mantendo todo o histórico e sem afetar as demais utilidades.
                          </span>
                        </div>
                      }
                    </div>
                  </div>
                }

                @if (inactivateMissing() && importAnalysis().missingStores.length > 0) {
                  <div class="p-2.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px]">
                    <span class="font-bold text-slate-800 dark:text-slate-100">⚠️ {{ importAnalysis().missingStores.length }} loja(s) ativas de {{ tabName }} não constam nesta lista</span> e serão removidas da lista de {{ importReferenceMonth() }} (histórico preservado).
                  </div>
                }

                @if (importHiddenInheritCount() > 0) {
                  <div class="p-2 bg-purple-50 dark:bg-purple-950/50 rounded-lg border border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-200 text-[11px]">
                    🙈 <strong>{{ importHiddenInheritCount() }} loja(s)</strong> manterão/herdarão automaticamente o status <strong>Só ADM</strong> em {{ tabName }}.
                  </div>
                }

                <div class="rounded border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-slate-50 dark:bg-slate-800 sticky top-0 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th class="p-2 font-bold text-slate-700 dark:text-slate-200 w-20">LUC</th>
                        <th class="p-2 font-bold text-slate-700 dark:text-slate-200 w-24">Contrato</th>
                        <th class="p-2 font-bold text-slate-700 dark:text-slate-200">Nome da Loja</th>
                        <th class="p-2 font-bold text-slate-700 dark:text-slate-200 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                      @for (item of parsedImportData(); track $index) {
                        @let action = importAnalysis().rowActions[$index];
                        @let willBeHidden = importAnalysis().willBeHiddenFromTech?.[$index];
                        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/60" [class.bg-amber-50]="action === 'replacement'" [class.dark:bg-amber-950/30]="action === 'replacement'">
                          <td class="p-2 font-mono font-bold text-slate-700 dark:text-slate-200">{{ item.luc }}</td>
                          <td class="p-2 font-mono text-slate-600 dark:text-slate-300">{{ item.contrato || '-' }}</td>
                          <td class="p-2 text-slate-800 dark:text-slate-100 font-medium">
                            <span>{{ item.name }}</span>
                            @if (willBeHidden && action !== 'duplicate') {
                              <span class="ml-1.5 inline-flex items-center text-[10px] bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-200 px-1.5 py-0.5 rounded font-bold" title="Herdará automaticamente o status Só ADM nesta utilidade">🙈 Só ADM</span>
                            }
                          </td>
                          <td class="p-2 text-right">
                            @if (action === 'replacement') {
                              <span class="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-bold">Substitui</span>
                            } @else if (action === 'reactivated') {
                              <span class="text-[10px] bg-teal-100 text-teal-800 px-1.5 py-0.5 rounded font-bold">Reativar</span>
                            } @else if (action === 'new') {
                              <span class="text-[10px] bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold">Nova</span>
                            } @else if (action === 'duplicate') {
                              <span class="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-bold">Duplicada</span>
                            } @else {
                              <span class="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-bold">Mantida</span>
                            }
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </div>

            @if (parsedImportData().length > 0) {
              <div class="p-2.5 bg-teal-50 dark:bg-teal-950/60 border-t border-teal-100 dark:border-teal-800 text-[11px] text-teal-800 dark:text-teal-200 flex justify-between items-center px-4">
                <span>Vigência: <strong>{{ importReferenceMonth() }}</strong> em <strong>{{ tabName }}</strong></span>
                <button type="button" (click)="confirmMonthlyImport()" [disabled]="isImporting()" class="font-bold text-teal-800 dark:text-teal-200 hover:text-teal-900 dark:hover:text-white disabled:opacity-50 underline cursor-pointer">
                  {{ isImporting() ? 'Sincronizando...' : 'Aplicar Atualizações Agora →' }}
                </button>
              </div>
            }
          </div>
        </div>
      </div>
    }
  `
})
export class StoreManagerImportPanelComponent implements OnChanges {
  private storeService = inject(StoreService);
  private indexedDb = inject(IndexedDbService);

  @Input() isOpen = false;
  @Input() activeTab: TabType = 'luz';
  @Input() tabName = 'Luz';
  @Input() initialMonth = new Date().toISOString().substring(0, 7);
  @Input() availableMonths: string[] = [];

  @Output() closePanel = new EventEmitter<void>();
  @Output() importCompleted = new EventEmitter<string>();

  importText = signal('');
  importFileName = signal('');
  importWorkbookSheets = signal<ParsedSheetGrid[]>([]);
  selectedImportSheetIndex = signal<number>(0);
  importSmartInfo = signal<string>('');
  importDetectedUtility = signal<TabType | null>(null);
  importMatrixAllRows = signal<ParsedStoreRow[]>([]);
  importMatrixActiveRows = signal<ParsedStoreRow[]>([]);
  importIsMultiMonthMatrix = signal<boolean>(false);
  filterMatrixActiveOnly = signal<boolean>(false);
  isDraggingStoreFile = signal(false);
  parsedImportData = signal<ParsedStoreRow[]>([]);
  skippedImportLines = signal<SkippedImportLine[]>([]);
  detectedImportOrder = signal<string>('auto');
  isImporting = signal(false);
  importReferenceMonth = signal<string>(new Date().toISOString().substring(0, 7));
  inactivateMissing = signal<boolean>(true);

  hasFutureMonthsAfterImport = computed(() => {
    const refMonth = this.importReferenceMonth();
    return this.availableMonths.some(m => m > refMonth);
  });

  importAnalysis = computed<MonthlyImportPreview>(() => {
    return this.storeService.previewMonthlyStoreImport(
      this.parsedImportData(),
      this.activeTab,
      this.importReferenceMonth(),
      this.inactivateMissing()
    );
  });

  importHiddenInheritCount = computed(() => {
    const analysis = this.importAnalysis();
    const flags = analysis.willBeHiddenFromTech || [];
    return flags.filter((h, i) => h && analysis.rowActions[i] !== 'duplicate').length;
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen'] && this.isOpen) {
      this.importReferenceMonth.set(this.initialMonth);
      this.clearImport();
    } else if (changes['initialMonth'] && this.initialMonth && !this.isOpen) {
      this.importReferenceMonth.set(this.initialMonth);
    }
  }

  clearImport(): void {
    this.importText.set('');
    this.importFileName.set('');
    this.importWorkbookSheets.set([]);
    this.selectedImportSheetIndex.set(0);
    this.importSmartInfo.set('');
    this.importDetectedUtility.set(null);
    this.importMatrixAllRows.set([]);
    this.importMatrixActiveRows.set([]);
    this.importIsMultiMonthMatrix.set(false);
    this.filterMatrixActiveOnly.set(false);
    this.parsedImportData.set([]);
    this.skippedImportLines.set([]);
    this.detectedImportOrder.set('auto');
  }

  toggleFilterMatrixActiveOnly(enabled: boolean): void {
    this.filterMatrixActiveOnly.set(enabled);
    if (!this.importIsMultiMonthMatrix()) return;
    const rows = enabled ? this.importMatrixActiveRows() : this.importMatrixAllRows();
    this.parsedImportData.set(rows);
  }

  onStoreFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    this.parseStoreSpreadsheetFile(input.files[0]);
    input.value = '';
  }

  onStoreFileDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingStoreFile.set(false);
    if (!event.dataTransfer?.files || event.dataTransfer.files.length === 0) return;
    this.parseStoreSpreadsheetFile(event.dataTransfer.files[0]);
  }

  parseStoreSpreadsheetFile(file: File): void {
    this.importFileName.set(file.name);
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
          this.importWorkbookSheets.set([{ name: file.name, grid }]);
          this.selectedImportSheetIndex.set(0);
          this.applyStoreSheetGrid(grid, file.name);
        } else {
          const data = new Uint8Array(e.target.result);
          const wb = XLSX.read(data, { type: 'array' });
          const sheets = extractSheetsFromWorkbook(wb);
          if (sheets.length === 0) {
            alert('A planilha selecionada está vazia.');
            return;
          }
          const bestIdx = chooseBestSheetIndex(sheets, this.activeTab, this.importReferenceMonth());
          this.importWorkbookSheets.set(sheets);
          this.selectedImportSheetIndex.set(bestIdx);
          this.applyStoreSheetGrid(sheets[bestIdx].grid, sheets[bestIdx].name);
        }
      } catch (err) {
        console.error('Erro ao ler planilha de lojas:', err);
        alert('Não foi possível ler o arquivo. Certifique-se de que é um arquivo .xlsx, .xls ou .csv válido.');
      }
    };

    if (isCsv) {
      reader.readAsText(file, 'UTF-8');
    } else {
      reader.readAsArrayBuffer(file);
    }
  }

  onSelectImportSheet(idx: number): void {
    const sheets = this.importWorkbookSheets();
    const safeIdx = Number(idx);
    if (!sheets[safeIdx]) return;
    this.selectedImportSheetIndex.set(safeIdx);
    this.applyStoreSheetGrid(sheets[safeIdx].grid, sheets[safeIdx].name);
  }

  private applyStoreSheetGrid(grid: any[][], sourceLabel: string): void {
    const extracted = extractMonthlyStoreRowsFromGrid(grid);
    const canFilterActive =
      extracted.isMultiMonthMatrix &&
      extracted.activeOnlyRows.length > 0 &&
      extracted.activeOnlyRows.length < extracted.rows.length;
    const defaultFilterActive = canFilterActive && this.activeTab === 'gas';

    this.importMatrixAllRows.set(extracted.rows);
    this.importMatrixActiveRows.set(extracted.activeOnlyRows);
    this.importIsMultiMonthMatrix.set(extracted.isMultiMonthMatrix);
    this.filterMatrixActiveOnly.set(defaultFilterActive);

    const chosenRows = defaultFilterActive ? extracted.activeOnlyRows : extracted.rows;
    this.parsedImportData.set(chosenRows);
    this.skippedImportLines.set(extracted.skippedLines);
    this.detectedImportOrder.set(extracted.usedSmartMatrixParser ? 'smart-header' : 'auto');
    this.importDetectedUtility.set(extracted.detectedUtility);

    if (extracted.usedSmartMatrixParser && extracted.detectedHeaderRow >= 0) {
      const filterNote = defaultFilterActive
        ? ` (${extracted.activeOnlyRows.length} com medição de ${extracted.rows.length} no total)`
        : '';
      this.importSmartInfo.set(
        `Planilha inteligente (${sourceLabel}): cabeçalho encontrado na linha ${extracted.detectedHeaderRow + 1} · ${chosenRows.length} lojas extraídas automaticamente${filterNote}.`
      );
    } else {
      this.importSmartInfo.set(
        `Arquivo lido (${sourceLabel}): ${chosenRows.length} lojas detectadas.`
      );
    }
  }

  updateImportPreview(text: string): void {
    this.importText.set(text);
    this.importFileName.set('');
    this.importWorkbookSheets.set([]);
    this.importSmartInfo.set('');
    this.importDetectedUtility.set(null);
    this.importMatrixAllRows.set([]);
    this.importMatrixActiveRows.set([]);
    this.importIsMultiMonthMatrix.set(false);
    this.filterMatrixActiveOnly.set(false);

    if (!text.trim()) {
      this.parsedImportData.set([]);
      this.skippedImportLines.set([]);
      this.detectedImportOrder.set('auto');
      return;
    }

    const grid = parseTextToGrid(text);
    const smart = extractMonthlyStoreRowsFromGrid(grid);
    if (smart.usedSmartMatrixParser && smart.rows.length > 0) {
      const canFilterActive =
        smart.isMultiMonthMatrix &&
        smart.activeOnlyRows.length > 0 &&
        smart.activeOnlyRows.length < smart.rows.length;
      const defaultFilterActive = canFilterActive && this.activeTab === 'gas';

      this.importMatrixAllRows.set(smart.rows);
      this.importMatrixActiveRows.set(smart.activeOnlyRows);
      this.importIsMultiMonthMatrix.set(smart.isMultiMonthMatrix);
      this.filterMatrixActiveOnly.set(defaultFilterActive);

      const chosenRows = defaultFilterActive ? smart.activeOnlyRows : smart.rows;
      this.parsedImportData.set(chosenRows);
      this.skippedImportLines.set(smart.skippedLines);
      this.detectedImportOrder.set('smart-header');
      this.importDetectedUtility.set(smart.detectedUtility);
      this.importSmartInfo.set(
        `Cabeçalho detectado automaticamente na linha ${smart.detectedHeaderRow + 1} · ${chosenRows.length} lojas extraídas (linhas de resumo e colunas extras ignoradas).`
      );
      return;
    }

    const parsedResult = parseMonthlyStoreListText(text);
    this.parsedImportData.set(parsedResult.rows);
    this.skippedImportLines.set(parsedResult.skippedLines);
    this.detectedImportOrder.set(parsedResult.detectedOrder);
  }

  async confirmMonthlyImport(): Promise<void> {
    if (this.isImporting()) return;
    const data = this.parsedImportData();
    const type = this.activeTab;
    const refMonth = this.importReferenceMonth();
    const inactivate = this.inactivateMissing();

    if (data.length === 0) return;

    this.isImporting.set(true);
    try {
      const result = this.storeService.processMonthlyStoreImport(data, type, refMonth, inactivate, true);
      const syncRes = await this.storeService.flushSyncToSupabase();
      this.clearImport();
      this.importCompleted.emit(refMonth);

      const syncedFull = syncRes.storesOk && syncRes.listsOk;
      let msg = syncedFull
        ? `✅ Importação de ${this.tabName} concluída e sincronizada com a nuvem para ${refMonth}!\n\n`
        : `⚠️ Importação de ${this.tabName} salva localmente para ${refMonth}, mas houve falha ao sincronizar com a nuvem (verifique sua conexão e clique em Atualizar).\n\n`;
      msg += `• Lojas mantidas ativas: ${result.maintainedCount}\n`;
      if (result.reactivatedCount && result.reactivatedCount > 0) {
        msg += `  (incluindo ${result.reactivatedCount} reativada(s) preservando histórico)\n`;
      }
      msg += `• Lojas novas criadas: ${result.newCount}\n`;
      if (result.duplicateRowsIgnored && result.duplicateRowsIgnored > 0) {
        msg += `• Linhas duplicadas na planilha ignoradas: ${result.duplicateRowsIgnored}\n`;
      }

      if (result.replacements.length > 0) {
        msg += `\n🔄 ${result.replacements.length} Substituição(ões) efetuadas (lojas anteriores inativadas com histórico preservado):\n`;
        result.replacements.forEach(r => {
          msg += `  - LUC ${r.luc}: ${r.oldName} (Ctr: ${r.oldContrato || '-'}) ➔ Inativada | ${r.newName} (Ctr: ${r.newContrato || '-'}) ➔ Nova Ativa\n`;
        });
      }

      if (result.inactivatedMissing.length > 0) {
        msg += `\n⚠️ ${result.inactivatedMissing.length} loja(s) ausentes desvinculada(s)/inativada(s):\n`;
        result.inactivatedMissing.forEach(m => {
          msg += `  - ${m.name} (${m.luc})\n`;
        });
      }

      alert(msg);
    } catch (err) {
      console.error('Erro na importação mensal de lojas:', err);
      this.indexedDb.showToast('⚠️ Erro ao aplicar importação mensal. Tente novamente.');
    } finally {
      this.isImporting.set(false);
    }
  }
}
