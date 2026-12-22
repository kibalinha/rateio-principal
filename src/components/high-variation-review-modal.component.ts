import { Component, Input, Output, EventEmitter, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { MeterPhotoRecord, UtilityType } from '../models';
import { BillTableRow } from './bill-subcomponents.types';
import { DecimalTypoSuggestion } from '../services/bill-audit.helpers';
import { buildJustificationDraft } from '../services/ai-pre-audit.service';

@Component({
  selector: 'app-high-variation-review-modal',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe],
  template: `
    @if (isOpen) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="high-var-review-title"
        (click)="onClose()">
        <div
          class="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-scale-in"
          (click)="$event.stopPropagation()">
          <!-- Cabeçalho -->
          <div class="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  ±{{ thresholdPct }}%
                </span>
                @if (selectedMonth) {
                  <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {{ selectedMonth }}
                  </span>
                }
                @if (rows.length > 0) {
                  <span class="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    {{ safeIndex + 1 }} de {{ rows.length }}
                  </span>
                }
              </div>
              <h3 id="high-var-review-title" class="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg mt-1.5 flex items-center gap-2">
                <span>🔍</span>
                <span>Revisão Guiada de Variações (1 a 1)</span>
              </h3>
            </div>
            <button
              type="button"
              (click)="onClose()"
              aria-label="Fechar revisão de variações"
              class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-lg font-bold p-1 cursor-pointer transition-colors">
              ✕
            </button>
          </div>

          <!-- Corpo -->
          <div class="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            @if (currentRow; as row) {
              <!-- Identificação da loja + miniatura da foto -->
              <div class="flex flex-col sm:flex-row gap-4 items-start">
                <!-- Miniatura da foto -->
                <div class="shrink-0 w-full sm:w-32">
                  @if (getPhoto(row); as photo) {
                    <button
                      type="button"
                      (click)="onOpenPhoto(row.storeId)"
                      class="group relative w-full sm:w-32 h-28 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 cursor-pointer block"
                      title="Abrir foto do medidor em tela cheia">
                      <img
                        [src]="photo.photoDataUrl"
                        [alt]="'Foto do medidor da loja ' + row.storeName"
                        class="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      <span class="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-[10px] font-bold py-0.5 text-center">
                        🔍 Ampliar
                      </span>
                    </button>
                  } @else if (row.hasPhoto) {
                    <button
                      type="button"
                      (click)="onOpenPhoto(row.storeId)"
                      class="w-full sm:w-32 h-28 rounded-2xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex flex-col items-center justify-center gap-1 cursor-pointer hover:bg-emerald-100 dark:hover:bg-emerald-950/70 transition-colors p-2 text-center"
                      title="Abrir foto do medidor">
                      <span class="text-2xl">📸</span>
                      <span class="text-[11px] font-bold leading-tight">Ver foto salva</span>
                    </button>
                  } @else {
                    <div class="w-full sm:w-32 h-28 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 text-slate-400 dark:text-slate-500 flex flex-col items-center justify-center gap-1 p-2 text-center">
                      <span class="text-2xl opacity-70">📷</span>
                      <span class="text-[10px] font-semibold leading-tight">Sem foto registrada</span>
                    </div>
                  }
                </div>

                <!-- Dados da unidade -->
                <div class="flex-1 min-w-0 space-y-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-xs font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/70 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                      LUC {{ row.luc }}
                    </span>
                    @if (row.routeOrder) {
                      <span class="text-xs font-mono font-extrabold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                        #{{ row.routeOrder }}
                      </span>
                    }
                    @if (row.anomalyConfirmed) {
                      <span class="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                        ✓ Confirmada
                      </span>
                    }
                    @if (row.isJustified) {
                      <span class="text-[10px] font-bold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 px-2 py-0.5 rounded-md border border-sky-200 dark:border-sky-800">
                        ⚖️ Justificada
                      </span>
                    }
                    @if (row.isRollover) {
                      <span class="text-[10px] font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/60 px-2 py-0.5 rounded-md border border-purple-200 dark:border-purple-800">
                        🔄 Rollover
                      </span>
                    }
                  </div>

                  <h4 class="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg leading-snug break-words">
                    {{ row.storeName }}
                  </h4>

                  <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    @if (row.meterNumber) {
                      <span>Medidor: <strong class="font-mono text-slate-700 dark:text-slate-200">{{ row.meterNumber }}</strong></span>
                    }
                    <span>Constante: <strong class="font-mono text-slate-700 dark:text-slate-200">×{{ row.constant || 1 }}</strong></span>
                    <span>Consumo ant.: <strong class="font-mono text-slate-700 dark:text-slate-200">{{ row.prevConsumption | number:'1.0-2' }} {{ unit }}</strong></span>
                  </div>
                </div>
              </div>

              <!-- Métricas -->
              <div class="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center font-mono">
                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <span class="text-[10px] font-sans font-bold uppercase text-slate-500 dark:text-slate-400 block">Leit. Ant.</span>
                  <strong class="text-xs sm:text-sm text-slate-800 dark:text-slate-200">{{ row.prevReading | number:'1.0-2' }}</strong>
                </div>

                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <span class="text-[10px] font-sans font-bold uppercase text-slate-500 dark:text-slate-400 block">Leit. Atual</span>
                  <strong class="text-xs sm:text-sm text-slate-900 dark:text-white">{{ row.currentReading | number:'1.0-2' }}</strong>
                </div>

                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <span class="text-[10px] font-sans font-bold uppercase text-slate-500 dark:text-slate-400 block">Consumo</span>
                  <strong class="text-xs sm:text-sm text-teal-700 dark:text-teal-300">{{ row.consumption | number:'1.0-2' }} {{ unit }}</strong>
                </div>

                <div class="p-2.5 rounded-xl border"
                     [class]="row.variation >= thresholdPct || row.variation <= -thresholdPct
                       ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
                       : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'">
                  <span class="text-[10px] font-sans font-bold uppercase text-slate-500 dark:text-slate-400 block">Var (%)</span>
                  <strong class="text-xs sm:text-sm"
                          [class]="row.variation >= thresholdPct || row.variation <= -thresholdPct
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-amber-700 dark:text-amber-300'">
                    {{ row.variation >= 0 ? '+' : '' }}{{ row.variation | number:'1.1-1' }}%
                  </strong>
                </div>

                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 col-span-2 sm:col-span-1">
                  <span class="text-[10px] font-sans font-bold uppercase text-slate-500 dark:text-slate-400 block">Δ R$</span>
                  <strong class="text-xs sm:text-sm"
                          [class]="getCostDiff(row) > 0
                            ? 'text-rose-700 dark:text-rose-300'
                            : getCostDiff(row) < 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-slate-700 dark:text-slate-200'">
                    {{ getCostDiff(row) > 0 ? '+' : '' }}{{ getCostDiff(row) | currency:'BRL' }}
                  </strong>
                </div>
              </div>

              <!-- Banner de sugestão 10x -->
              @if (getDecimalTypoSuggestion(row); as suggestion) {
                @if (canEdit) {
                  <div class="p-3.5 rounded-2xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/80 dark:bg-indigo-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="space-y-0.5 text-xs">
                      <p class="font-extrabold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                        <span>⚡</span>
                        <span>Possível erro de casa decimal (10×)</span>
                      </p>
                      <p class="text-indigo-800 dark:text-indigo-300 leading-relaxed">
                        {{ suggestion.reason }}
                        Consumo estimado: <strong class="font-mono">{{ suggestion.suggestedConsumption | number:'1.0-2' }} {{ unit }}</strong>.
                      </p>
                    </div>
                    <button
                      type="button"
                      (click)="onApplyDecimalTypo(row.storeId, suggestion.suggestedReading)"
                      class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition-colors shrink-0 shadow-xs">
                      Aplicar {{ suggestion.suggestedReading }}
                    </button>
                  </div>
                }
              }

              <!-- Justificativa / Observação existente -->
              @if (row.justificationReason || row.note) {
                <div class="p-3 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-xs space-y-1">
                  @if (row.justificationReason) {
                    <p class="text-sky-900 dark:text-sky-200">
                      <strong>Justificativa atual:</strong> {{ row.justificationReason }}
                    </p>
                  }
                  @if (row.note) {
                    <p class="text-slate-700 dark:text-slate-300">
                      <strong>Observação:</strong> {{ row.note }}
                    </p>
                  }
                </div>
              }

              <!-- Preview do rascunho automático -->
              <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                <span class="text-[11px] font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <span>✨</span>
                  <span>Preview do rascunho automático de justificativa</span>
                </span>
                <p class="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {{ getDraftText(row) }}
                </p>
              </div>

              <!-- Ações rápidas da loja -->
              <div class="flex flex-wrap items-center justify-center sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  (click)="onConfirmAnomaly(row.storeId)"
                  [disabled]="!canEdit"
                  [title]="canEdit ? 'Confirmar leitura como conferida' : 'Sem permissão para editar'"
                  class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors shadow-xs">
                  ✓ Confirmar
                </button>
                <button
                  type="button"
                  (click)="onJustifyStore(row)"
                  [disabled]="!canEdit"
                  [title]="canEdit ? 'Abrir justificativa rápida para esta loja' : 'Sem permissão para editar'"
                  class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors shadow-xs">
                  ⚖️ Justificar
                </button>
                <button
                  type="button"
                  (click)="onOpenMeterSwap(row)"
                  [disabled]="!canEdit"
                  [title]="canEdit ? 'Registrar troca de medidor no meio do mês' : 'Sem permissão para editar'"
                  class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors shadow-xs">
                  🔄 Troca Medidor
                </button>
              </div>
            } @else {
              <div class="py-10 text-center space-y-2">
                <p class="text-4xl">✅</p>
                <p class="text-sm font-bold text-slate-800 dark:text-white">Nenhuma loja pendente de revisão nesta lista</p>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  Não há unidades com variação fora de ±{{ thresholdPct }}% para revisar no momento.
                </p>
              </div>
            }
          </div>

          <!-- Rodapé com navegação -->
          <div class="p-3.5 sm:px-5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="goPrev()"
                [disabled]="safeIndex <= 0 || rows.length === 0"
                class="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer transition-colors">
                ← Anterior
              </button>
              <span class="text-xs font-mono font-bold text-slate-600 dark:text-slate-300 px-1">
                @if (rows.length > 0) {
                  {{ safeIndex + 1 }} / {{ rows.length }}
                } @else {
                  0 / 0
                }
              </span>
              <button
                type="button"
                (click)="goNext()"
                [disabled]="safeIndex >= rows.length - 1 || rows.length === 0"
                class="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer transition-colors">
                Próxima →
              </button>
            </div>

            <button
              type="button"
              (click)="onClose()"
              class="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors">
              Fechar
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class HighVariationReviewModalComponent implements OnChanges {
  @Input() isOpen = false;
  @Input() rows: BillTableRow[] = [];
  @Input() unit = 'kWh';
  @Input() utilityType: UtilityType = 'luz';
  @Input() selectedMonth = '';
  @Input() thresholdPct = 30;
  @Input() canEdit = false;
  @Input() meterPhotos: Record<string, MeterPhotoRecord> = {};

  @Output() close = new EventEmitter<void>();
  @Output() justifyStore = new EventEmitter<BillTableRow>();
  @Output() confirmAnomaly = new EventEmitter<string>();
  @Output() openMeterSwap = new EventEmitter<BillTableRow>();
  @Output() applyDecimalTypo = new EventEmitter<{ storeId: string; suggestedReading: number }>();
  @Output() openPhoto = new EventEmitter<string>();

  currentIndex = 0;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen'] && this.isOpen) {
      this.currentIndex = 0;
    }
    this.clampIndex();
  }

  get safeIndex(): number {
    if (!this.rows || this.rows.length === 0) return 0;
    if (this.currentIndex < 0) return 0;
    if (this.currentIndex >= this.rows.length) return this.rows.length - 1;
    return this.currentIndex;
  }

  get currentRow(): BillTableRow | null {
    if (!this.rows || this.rows.length === 0) return null;
    return this.rows[this.safeIndex] ?? null;
  }

  getPhoto(row: BillTableRow): MeterPhotoRecord | null {
    const record = this.meterPhotos?.[row.storeId];
    return record?.photoDataUrl ? record : null;
  }

  getCostDiff(row: BillTableRow): number {
    return (row.cost || 0) - (row.prevCost || 0);
  }

  getDecimalTypoSuggestion(row: BillTableRow): DecimalTypoSuggestion | null {
    return (
      (row as BillTableRow & { decimalTypoSuggestion?: DecimalTypoSuggestion | null })
        .decimalTypoSuggestion ?? null
    );
  }

  getDraftText(row: BillTableRow): string {
    return buildJustificationDraft(row, this.utilityType, this.selectedMonth);
  }

  goPrev(): void {
    if (this.safeIndex > 0) {
      this.currentIndex = this.safeIndex - 1;
    }
  }

  goNext(): void {
    if (this.safeIndex < this.rows.length - 1) {
      this.currentIndex = this.safeIndex + 1;
    }
  }

  onConfirmAnomaly(storeId: string): void {
    if (!this.canEdit) return;
    this.confirmAnomaly.emit(storeId);
  }

  onJustifyStore(row: BillTableRow): void {
    if (!this.canEdit) return;
    this.justifyStore.emit(row);
  }

  onOpenMeterSwap(row: BillTableRow): void {
    if (!this.canEdit) return;
    this.openMeterSwap.emit(row);
  }

  onApplyDecimalTypo(storeId: string, suggestedReading: number): void {
    if (!this.canEdit) return;
    this.applyDecimalTypo.emit({ storeId, suggestedReading });
  }

  onOpenPhoto(storeId: string): void {
    this.openPhoto.emit(storeId);
  }

  onClose(): void {
    this.close.emit();
  }

  private clampIndex(): void {
    this.currentIndex = this.safeIndex;
  }
}
