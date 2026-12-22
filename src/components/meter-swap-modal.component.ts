import { Component, Input, Output, EventEmitter, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UtilityType } from '../models';
import { BillTableRow } from './bill-subcomponents.types';
import {
  calculateCompositeMeterConsumption,
  CompositeMeterSwapResult
} from '../services/apportionment-engine.service';

export interface MeterSwapApplyEvent {
  storeId: string;
  oldMeterFinalReading: number;
  newMeterInitialReading: number;
  newMeterCurrentReading: number;
  oldConstant: number;
  newConstant: number;
  adjustment?: number;
  fcm?: number;
  oldRollover: boolean;
  newRollover: boolean;
  totalConsumption: number;
  note: string;
}

@Component({
  selector: 'app-meter-swap-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DecimalPipe],
  template: `
    @if (isOpen && store) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="meter-swap-modal-title"
        (click)="onClose()">
        <div
          class="bg-white dark:bg-slate-900 rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 animate-scale-in"
          (click)="$event.stopPropagation()">
          <!-- Cabeçalho -->
          <div class="p-5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3 sticky top-0 bg-white dark:bg-slate-900 z-10">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-mono font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/80 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800">
                  LUC {{ store.luc }}
                </span>
                @if (isGas) {
                  <span class="text-[11px] font-bold text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/70 px-2 py-0.5 rounded-md border border-orange-200 dark:border-orange-800">
                    Gás (adj × fcm)
                  </span>
                }
                @if (store.meterNumber) {
                  <span class="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                    Medidor: {{ store.meterNumber }}
                  </span>
                }
              </div>
              <h3 id="meter-swap-modal-title" class="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg mt-1.5 flex items-center gap-2">
                <span>🔄</span>
                <span>Troca de Medidor no Mês — {{ store.storeName }}</span>
              </h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Soma automaticamente o consumo do trecho retirado (antigo) com o trecho do medidor instalado (novo).
              </p>
            </div>
            <button
              type="button"
              (click)="onClose()"
              aria-label="Fechar modal de troca de medidor"
              class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-lg font-bold p-1 cursor-pointer transition-colors">
              ✕
            </button>
          </div>

          <!-- Formulário -->
          <div class="p-5 space-y-4">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <!-- Medidor Antigo (Retirado) -->
              <div class="p-4 rounded-2xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <h4 class="text-xs font-extrabold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    1. Medidor Antigo (Retirado)
                  </h4>
                  <span class="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300">
                    {{ preview.oldSegmentConsumption | number:'1.0-2' }} {{ unit }}
                  </span>
                </div>

                <div>
                  <label for="swap-prev-reading" class="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Leitura Anterior (mês passado)
                  </label>
                  <input
                    id="swap-prev-reading"
                    type="number"
                    step="any"
                    [(ngModel)]="prevReading"
                    readonly
                    class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 text-sm font-mono cursor-not-allowed" />
                </div>

                <div>
                  <label for="swap-old-final" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Leitura Final na Retirada
                  </label>
                  <input
                    id="swap-old-final"
                    type="number"
                    step="any"
                    min="0"
                    [(ngModel)]="oldMeterFinalReading"
                    class="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-amber-400" />
                </div>

                @if (!isGas) {
                  <div>
                    <label for="swap-old-constant" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Constante Antiga (×)
                    </label>
                    <input
                      id="swap-old-constant"
                      type="number"
                      step="any"
                      min="0.0001"
                      [(ngModel)]="oldConstant"
                      class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-amber-400" />
                  </div>
                }

                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    [(ngModel)]="oldRollover"
                    class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                  <span>Virada de medidor antigo (rollover)</span>
                </label>

                @if (needsOldRolloverWarning) {
                  <p class="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-2.5 py-1.5">
                    Leitura final menor que a anterior. Marque "Virada de medidor" se houve estouro de dígitos.
                  </p>
                }
              </div>

              <!-- Medidor Novo (Instalado) -->
              <div class="p-4 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/20 space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <h4 class="text-xs font-extrabold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">
                    2. Medidor Novo (Instalado)
                  </h4>
                  <span class="text-[11px] font-mono font-bold text-indigo-700 dark:text-indigo-300">
                    {{ preview.newSegmentConsumption | number:'1.0-2' }} {{ unit }}
                  </span>
                </div>

                <div>
                  <label for="swap-new-initial" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Leitura Inicial na Instalação
                  </label>
                  <input
                    id="swap-new-initial"
                    type="number"
                    step="any"
                    min="0"
                    [(ngModel)]="newMeterInitialReading"
                    class="w-full px-3 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400" />
                </div>

                <div>
                  <label for="swap-new-current" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Leitura Atual no Fechamento
                  </label>
                  <input
                    id="swap-new-current"
                    type="number"
                    step="any"
                    min="0"
                    [(ngModel)]="newMeterCurrentReading"
                    class="w-full px-3 py-2 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400" />
                </div>

                @if (!isGas) {
                  <div>
                    <label for="swap-new-constant" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Constante Nova (×)
                    </label>
                    <input
                      id="swap-new-constant"
                      type="number"
                      step="any"
                      min="0.0001"
                      [(ngModel)]="newConstant"
                      class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-400" />
                  </div>
                }

                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    [(ngModel)]="newRollover"
                    class="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                  <span>Virada de medidor novo (rollover)</span>
                </label>

                @if (needsNewRolloverWarning) {
                  <p class="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-2.5 py-1.5">
                    Leitura atual menor que a inicial. Marque "Virada de medidor" se houve estouro de dígitos.
                  </p>
                }

                @if (isZeroInitializedNewMeter) {
                  <p class="text-[11px] text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 rounded-xl px-2.5 py-1.5">
                    Medidor novo zerado (inicial 0): a leitura atual será contabilizada diretamente como consumo deste trecho.
                  </p>
                }
              </div>
            </div>

            <!-- Fatores de Gás (adj × fcm) -->
            @if (isGas) {
              <div class="p-4 rounded-2xl border border-orange-200 dark:border-orange-900/70 bg-orange-50/50 dark:bg-orange-950/20 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h4 class="text-xs font-extrabold uppercase tracking-wide text-orange-800 dark:text-orange-300">
                    Fatores de Correção de Gás (substitui constante)
                  </h4>
                  <span class="text-[11px] font-mono font-bold text-orange-700 dark:text-orange-300">
                    Fator combinado: ×{{ gasCombinedFactor | number:'1.2-4' }}
                  </span>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label for="swap-gas-adjustment" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Fator de Ajuste (adjustment)
                    </label>
                    <input
                      id="swap-gas-adjustment"
                      type="number"
                      step="any"
                      min="0.0001"
                      [(ngModel)]="adjustment"
                      class="w-full px-3 py-2 rounded-xl border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>

                  <div>
                    <label for="swap-gas-fcm" class="block text-[11px] font-bold text-slate-700 dark:text-slate-200 mb-1">
                      Fator de Correção do Medidor (FCM)
                    </label>
                    <input
                      id="swap-gas-fcm"
                      type="number"
                      step="any"
                      min="0.0001"
                      [(ngModel)]="fcm"
                      class="w-full px-3 py-2 rounded-xl border border-orange-300 dark:border-orange-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-orange-400" />
                  </div>
                </div>
              </div>
            }

            <!-- Preview ao vivo -->
            <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Preview do Consumo Composto
                </span>
                <span class="text-xs font-mono text-slate-600 dark:text-slate-300">
                  Diff antigo: {{ preview.oldSegmentDiff | number:'1.0-2' }} | Diff novo: {{ preview.newSegmentDiff | number:'1.0-2' }}
                </span>
              </div>

              <div class="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs sm:text-sm font-mono">
                <span class="px-3 py-1.5 rounded-xl bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 font-bold">
                  {{ preview.oldSegmentConsumption | number:'1.0-2' }} {{ unit }}
                </span>
                <span class="text-slate-400 font-bold">+</span>
                <span class="px-3 py-1.5 rounded-xl bg-indigo-100/80 dark:bg-indigo-950/60 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 font-bold">
                  {{ preview.newSegmentConsumption | number:'1.0-2' }} {{ unit }}
                </span>
                <span class="text-slate-400 font-bold">=</span>
                <span class="px-3.5 py-1.5 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 font-extrabold text-sm sm:text-base">
                  {{ preview.totalConsumption | number:'1.0-2' }} {{ unit }}
                </span>
              </div>

              <div class="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-700 break-words">
                <strong class="text-slate-700 dark:text-slate-200">Observação que será gravada:</strong>
                <span class="font-mono ml-1">{{ generatedNote }}</span>
              </div>
            </div>
          </div>

          <!-- Rodapé -->
          <div class="p-4 sm:px-5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2 sticky bottom-0">
            <button
              type="button"
              (click)="onClose()"
              class="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors">
              Cancelar
            </button>
            <button
              type="button"
              (click)="onApply()"
              class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer shadow-sm transition-colors flex items-center gap-1.5">
              <span>✓ Aplicar Troca de Medidor</span>
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class MeterSwapModalComponent implements OnChanges {
  @Input() isOpen = false;
  @Input() store: BillTableRow | null = null;
  @Input() unit = 'kWh';
  @Input() utilityType: UtilityType = 'luz';

  @Output() close = new EventEmitter<void>();
  @Output() applySwap = new EventEmitter<MeterSwapApplyEvent>();

  prevReading = 0;
  oldMeterFinalReading = 0;
  newMeterInitialReading = 0;
  newMeterCurrentReading = 0;
  oldConstant = 1;
  newConstant = 1;
  adjustment = 1;
  fcm = 1;
  oldRollover = false;
  newRollover = false;

  get isGas(): boolean {
    return this.utilityType === 'gas';
  }

  get gasCombinedFactor(): number {
    return this.toPositiveOrDefault(this.adjustment, 1) * this.toPositiveOrDefault(this.fcm, 1);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if ((changes['store'] || changes['isOpen'] || changes['utilityType']) && this.store) {
      const storeConst = this.toPositiveOrDefault(this.store.constant, 1);
      const prev = this.toFiniteOrZero(this.store.prevReading);
      this.prevReading = prev;
      this.oldConstant = storeConst;
      this.newConstant = storeConst;
      this.adjustment = this.toPositiveOrDefault(this.store.adjustment, 1);
      this.fcm = this.toPositiveOrDefault(this.store.fcm, 1);
      this.oldMeterFinalReading = prev;
      this.newMeterInitialReading = 0;
      this.newMeterCurrentReading = this.toFiniteOrZero(this.store.currentReading);
      this.oldRollover = false;
      this.newRollover = false;
    }
  }

  get preview(): CompositeMeterSwapResult {
    const oldConst = this.toPositiveOrDefault(this.oldConstant, 1);
    const newConst = this.toPositiveOrDefault(this.newConstant, oldConst);
    const adj = this.toPositiveOrDefault(this.adjustment, 1);
    const fcmVal = this.toPositiveOrDefault(this.fcm, 1);

    return calculateCompositeMeterConsumption({
      prevReading: this.toFiniteOrZero(this.prevReading),
      oldMeterFinalReading: this.toFiniteOrZero(this.oldMeterFinalReading),
      newMeterInitialReading: this.toFiniteOrZero(this.newMeterInitialReading),
      newMeterCurrentReading: this.toFiniteOrZero(this.newMeterCurrentReading),
      oldConstant: this.isGas ? 1 : oldConst,
      newConstant: this.isGas ? 1 : newConst,
      adjustment: this.isGas ? (adj * fcmVal) : adj,
      oldRollover: this.oldRollover,
      newRollover: this.newRollover
    });
  }

  get generatedNote(): string {
    const prev = this.toFiniteOrZero(this.prevReading);
    const oldFinal = this.toFiniteOrZero(this.oldMeterFinalReading);
    const newInit = this.toFiniteOrZero(this.newMeterInitialReading);
    const newCurr = this.toFiniteOrZero(this.newMeterCurrentReading);
    const oldConst = this.toPositiveOrDefault(this.oldConstant, 1);
    const newConst = this.toPositiveOrDefault(this.newConstant, oldConst);
    const adj = this.toPositiveOrDefault(this.adjustment, 1);
    const fcmVal = this.toPositiveOrDefault(this.fcm, 1);
    const total = this.preview.totalConsumption;

    if (this.isGas) {
      return `Troca de medidor: antigo ${prev}→${oldFinal} + novo ${newInit}→${newCurr} (adj ${adj} × fcm ${fcmVal}) = ${total.toFixed(2)} ${this.unit}`;
    }
    if (adj !== 1) {
      return `Troca de medidor: antigo ${prev}→${oldFinal} (x${oldConst}) + novo ${newInit}→${newCurr} (x${newConst}) (adj ${adj}) = ${total.toFixed(2)} ${this.unit}`;
    }
    return `Troca de medidor: antigo ${prev}→${oldFinal} (x${oldConst}) + novo ${newInit}→${newCurr} (x${newConst}) = ${total.toFixed(2)} ${this.unit}`;
  }

  get needsOldRolloverWarning(): boolean {
    return (
      !this.oldRollover &&
      this.toFiniteOrZero(this.oldMeterFinalReading) < this.toFiniteOrZero(this.prevReading)
    );
  }

  get needsNewRolloverWarning(): boolean {
    return (
      !this.newRollover &&
      this.toFiniteOrZero(this.newMeterCurrentReading) < this.toFiniteOrZero(this.newMeterInitialReading)
    );
  }

  get isZeroInitializedNewMeter(): boolean {
    return (
      !this.newRollover &&
      this.toFiniteOrZero(this.newMeterInitialReading) === 0 &&
      this.toFiniteOrZero(this.newMeterCurrentReading) > 0
    );
  }

  onClose(): void {
    this.close.emit();
  }

  onApply(): void {
    if (!this.store) return;

    const oldFinal = this.toFiniteOrZero(this.oldMeterFinalReading);
    const newInit = this.toFiniteOrZero(this.newMeterInitialReading);
    const newCurr = this.toFiniteOrZero(this.newMeterCurrentReading);
    const oldConst = this.toPositiveOrDefault(this.oldConstant, 1);
    const newConst = this.toPositiveOrDefault(this.newConstant, oldConst);
    const adj = this.toPositiveOrDefault(this.adjustment, 1);
    const fcmVal = this.toPositiveOrDefault(this.fcm, 1);
    const totalConsumption = this.preview.totalConsumption;
    const note = this.generatedNote;

    this.applySwap.emit({
      storeId: this.store.storeId,
      oldMeterFinalReading: oldFinal,
      newMeterInitialReading: newInit,
      newMeterCurrentReading: newCurr,
      oldConstant: oldConst,
      newConstant: newConst,
      adjustment: adj,
      fcm: this.isGas ? fcmVal : undefined,
      oldRollover: this.oldRollover,
      newRollover: this.newRollover,
      totalConsumption,
      note
    });
  }

  private toFiniteOrZero(value: unknown): number {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  }

  private toPositiveOrDefault(value: unknown, fallback: number): number {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : fallback;
  }
}
