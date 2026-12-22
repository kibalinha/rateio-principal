import {
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  inject,
  signal
} from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';

import { BillTableRow } from './bill-subcomponents.types';
import { UtilityType } from '../models';
import { IndexedDbService, MeterPhotoRecord } from '../services/indexed-db.service';
import { SupabaseService } from '../services/supabase.service';
import { isBillRowHighVariation } from '../services/bill-table.helpers';

@Component({
  selector: 'app-store-comparison-modal',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe, DatePipe],
  template: `
    @if (isOpen && row) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto animate-fade-in"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="'Comparação mensal da loja ' + row.storeName"
        (click)="onClose()">
        <div
          class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl my-auto shadow-2xl overflow-hidden flex flex-col max-h-[94vh]"
          (click)="$event.stopPropagation()">

          <!-- HEADER -->
          <div class="p-3.5 sm:p-5 bg-slate-900 text-white flex flex-wrap justify-between items-center gap-3 shrink-0 border-b border-slate-800">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0"
                   [class]="utilityType === 'luz' ? 'bg-amber-500/20 text-amber-300' : (utilityType === 'agua' ? 'bg-blue-500/20 text-blue-300' : 'bg-red-500/20 text-red-300')">
                {{ utilityType === 'luz' ? '⚡' : (utilityType === 'agua' ? '💧' : '🔥') }}
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h3 class="text-sm sm:text-base font-black leading-tight truncate max-w-[300px] sm:max-w-md" [title]="row.storeName">
                    {{ row.storeName }}
                  </h3>
                  <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700">
                    LUC {{ row.luc }}
                  </span>
                  @if (row.contrato) {
                    <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/70 text-slate-400">
                      Ctr {{ row.contrato }}
                    </span>
                  }
                  @if (row.meterNumber) {
                    <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/70 text-slate-400">
                      Med. {{ row.meterNumber }}
                    </span>
                  }
                </div>
                <p class="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span>Comparativo fotográfico e de consumo:</span>
                  <strong class="text-slate-200 font-mono">{{ effectivePrevMonth }}</strong>
                  <span>→</span>
                  <strong class="text-teal-300 font-mono">{{ selectedMonth }}</strong>
                  @if (totalCount > 1 && currentIndex >= 0) {
                    <span class="text-slate-500 font-mono">• {{ currentIndex + 1 }}/{{ totalCount }}</span>
                  }
                </p>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              @if (totalCount > 1) {
                <button type="button"
                  (click)="previous.emit()"
                  [disabled]="currentIndex <= 0"
                  aria-label="Loja anterior"
                  title="Loja anterior (seta esquerda)"
                  class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-xs font-bold text-slate-200 border border-slate-700 cursor-pointer transition-colors">
                  ←
                </button>
                <button type="button"
                  (click)="next.emit()"
                  [disabled]="currentIndex < 0 || currentIndex >= totalCount - 1"
                  aria-label="Próxima loja"
                  title="Próxima loja (seta direita)"
                  class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed text-xs font-bold text-slate-200 border border-slate-700 cursor-pointer transition-colors">
                  →
                </button>
              }
              <button type="button"
                (click)="onClose()"
                aria-label="Fechar comparação"
                class="w-8 h-8 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-lg cursor-pointer transition-colors">
                ✕
              </button>
            </div>
          </div>

          <!-- BODY -->
          <div class="p-4 sm:p-5 overflow-y-auto space-y-4 bg-slate-50 dark:bg-slate-950/60">

            <!-- KPI DELTA STRIP -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              <!-- Δ Consumo + VAR (%) -->
              <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Variação de Consumo</div>
                <div class="flex items-center justify-between gap-2 mt-1">
                  <strong class="text-sm sm:text-base font-mono font-black text-slate-900 dark:text-white tabular-nums">
                    {{ consumptionDelta >= 0 ? '+' : '' }}{{ consumptionDelta | number:'1.0-2' }} {{ unit }}
                  </strong>
                  <span
                    class="text-[10px] font-mono font-black px-2 py-0.5 rounded-full border whitespace-nowrap"
                    [class]="isVariationAlert()
                      ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                      : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'">
                    {{ row.variation > 0 ? '+' : '' }}{{ row.variation | number:'1.1-1' }}%
                  </span>
                </div>
                <div class="text-[10px] text-slate-400 mt-1">
                  Banda de referência: ±{{ highVariationThresholdPct }}%
                </div>
              </div>

              <!-- Δ Custo -->
              <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Variação em R$</div>
                <div class="mt-1">
                  <strong class="text-sm sm:text-base font-mono font-black tabular-nums"
                          [class.text-rose-600]="isVariationAlert() && costDelta > 0"
                          [class.dark:text-rose-400]="isVariationAlert() && costDelta > 0"
                          [class.text-emerald-700]="!isVariationAlert() || costDelta <= 0"
                          [class.dark:text-emerald-300]="!isVariationAlert() || costDelta <= 0">
                    {{ costDelta >= 0 ? '+' : '' }}{{ costDelta | currency:'BRL' }}
                  </strong>
                </div>
                <div class="text-[10px] text-slate-400 mt-1 font-mono tabular-nums">
                  {{ row.prevCost | currency:'BRL' }} → {{ row.cost | currency:'BRL' }}
                </div>
              </div>

              <!-- Δ Leitura -->
              <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Avanço do Relógio</div>
                <div class="mt-1 flex items-center gap-1.5 flex-wrap">
                  <strong class="text-sm sm:text-base font-mono font-black text-slate-900 dark:text-white tabular-nums">
                    @if (row.isRead) {
                      {{ readingDelta >= 0 ? '+' : '' }}{{ readingDelta | number:'1.0-2' }}
                    } @else {
                      —
                    }
                  </strong>
                  @if (row.isRollover) {
                    <span class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                      Virada
                    </span>
                  }
                </div>
                <div class="text-[10px] text-slate-400 mt-1 font-mono tabular-nums">
                  {{ row.prevReading | number:'1.0-2' }} → {{ row.isRead ? (row.currentReading | number:'1.0-2') : '—' }}
                </div>
              </div>

              <!-- Status -->
              <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Status da Leitura</div>
                <div class="mt-1.5 flex items-center gap-1.5 flex-wrap">
                  @if (row.validationAlert.hasAlert && !row.anomalyConfirmed) {
                    <span class="text-[11px] font-black px-2 py-0.5 rounded-lg border"
                          [class]="row.validationAlert.severity === 'critical'
                            ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-800'
                            : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800'">
                      {{ row.validationAlert.badgeLabel }}
                    </span>
                  } @else if (row.isJustified) {
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800">
                      ⚖️ Justificada
                    </span>
                  } @else if (row.isRead) {
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800">
                      ✓ Conferida
                    </span>
                  } @else {
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                      ⏳ Pendente
                    </span>
                  }
                  @if (row.excludedFromBill) {
                    <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                      Fora do SAP
                    </span>
                  }
                </div>
                <div class="text-[10px] text-slate-400 mt-1 truncate" [title]="row.validationAlert.hasAlert ? row.validationAlert.message : (row.justificationReason || '')">
                  {{ row.validationAlert.hasAlert ? row.validationAlert.message : (row.justificationReason || (row.isRead ? 'Sem alertas registrados' : 'Aguardando leitura')) }}
                </div>
              </div>
            </div>

            <!-- SIDE-BY-SIDE COMPARISON PANELS -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">

              <!-- MÊS ANTERIOR -->
              <section class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs flex flex-col">
                <div class="px-4 py-2.5 bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-sm">⏮️</span>
                    <div>
                      <div class="text-xs font-black text-slate-800 dark:text-slate-100">Mês Anterior</div>
                      <div class="text-[10px] font-mono text-slate-500 dark:text-slate-400">{{ effectivePrevMonth }}</div>
                    </div>
                  </div>
                  @if (prevPhoto()?.capturedAt) {
                    <span class="text-[10px] font-mono text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                      {{ prevPhoto()?.capturedAt | date:'dd/MM/yyyy HH:mm' }}
                    </span>
                  }
                </div>

                <!-- Foto Mês Anterior -->
                <div class="p-3 bg-slate-950/5 dark:bg-slate-950/60 flex items-center justify-center min-h-[230px] relative border-b border-slate-100 dark:border-slate-800">
                  @if (isLoadingPrevPhoto()) {
                    <div class="flex flex-col items-center gap-2 text-slate-400 text-xs">
                      <span class="animate-spin text-xl">⏳</span>
                      <span>Buscando foto de {{ effectivePrevMonth }}...</span>
                    </div>
                  } @else if (prevPhoto()?.photoDataUrl) {
                    <img
                      [src]="prevPhoto()?.photoDataUrl"
                      [alt]="'Foto do medidor de ' + row.storeName + ' em ' + effectivePrevMonth"
                      (click)="zoomPhoto.set({ url: prevPhoto()!.photoDataUrl, label: row.storeName + ' — Mês Anterior (' + effectivePrevMonth + ')' })"
                      class="max-h-64 w-full object-contain rounded-xl cursor-zoom-in border border-slate-200 dark:border-slate-700 shadow-xs bg-black/5 dark:bg-black/30 hover:opacity-95 transition-opacity">
                    <button type="button"
                      (click)="zoomPhoto.set({ url: prevPhoto()!.photoDataUrl, label: row.storeName + ' — Mês Anterior (' + effectivePrevMonth + ')' })"
                      class="absolute bottom-4 right-4 px-2 py-1 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white text-[10px] font-bold backdrop-blur-xs cursor-pointer transition-colors">
                      🔍 Ampliar
                    </button>
                  } @else {
                    <div class="flex flex-col items-center justify-center text-center gap-1.5 text-slate-400 p-6">
                      <span class="text-3xl opacity-50">📷</span>
                      <span class="text-xs font-semibold text-slate-500 dark:text-slate-400">Sem foto registrada</span>
                      <span class="text-[10px]">Nenhuma evidência fotográfica encontrada para {{ effectivePrevMonth }}.</span>
                    </div>
                  }
                </div>

                <!-- Dados Mês Anterior -->
                <div class="p-3.5 grid grid-cols-3 gap-2 text-center">
                  <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div class="text-[10px] uppercase font-bold text-slate-400">Leitura</div>
                    <strong class="block text-sm font-mono font-black text-slate-800 dark:text-slate-100 mt-0.5 tabular-nums">
                      {{ row.prevReading | number:'1.0-2' }}
                    </strong>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div class="text-[10px] uppercase font-bold text-slate-400">Consumo</div>
                    <strong class="block text-sm font-mono font-black text-slate-800 dark:text-slate-100 mt-0.5 tabular-nums">
                      {{ row.prevConsumption | number:'1.0-2' }}
                    </strong>
                    <span class="text-[9px] text-slate-400 font-mono">{{ unit }}</span>
                  </div>
                  <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80">
                    <div class="text-[10px] uppercase font-bold text-slate-400">Valor</div>
                    <strong class="block text-sm font-mono font-black text-slate-800 dark:text-slate-100 mt-0.5 tabular-nums">
                      {{ row.prevCost | currency:'BRL' }}
                    </strong>
                  </div>
                </div>

                @if (prevPhoto()?.note) {
                  <div class="mx-3.5 mb-3.5 p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>Obs. da foto anterior:</strong> {{ prevPhoto()?.note }}
                  </div>
                }
              </section>

              <!-- MÊS ATUAL -->
              <section class="bg-white dark:bg-slate-900 rounded-2xl border-2 border-teal-500/40 dark:border-teal-500/40 overflow-hidden shadow-xs flex flex-col">
                <div class="px-4 py-2.5 bg-teal-50 dark:bg-teal-950/50 border-b border-teal-200 dark:border-teal-900/60 flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-sm">📅</span>
                    <div>
                      <div class="text-xs font-black text-teal-900 dark:text-teal-200">Mês Atual</div>
                      <div class="text-[10px] font-mono text-teal-700 dark:text-teal-400">{{ selectedMonth }}</div>
                    </div>
                  </div>
                  @if (currentPhoto()?.capturedAt) {
                    <span class="text-[10px] font-mono text-teal-800 dark:text-teal-200 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-teal-200 dark:border-teal-800">
                      {{ currentPhoto()?.capturedAt | date:'dd/MM/yyyy HH:mm' }}
                    </span>
                  }
                </div>

                <!-- Foto Mês Atual -->
                <div class="p-3 bg-slate-950/5 dark:bg-slate-950/60 flex items-center justify-center min-h-[230px] relative border-b border-slate-100 dark:border-slate-800">
                  @if (isLoadingCurrentPhoto()) {
                    <div class="flex flex-col items-center gap-2 text-slate-400 text-xs">
                      <span class="animate-spin text-xl">⏳</span>
                      <span>Buscando foto de {{ selectedMonth }}...</span>
                    </div>
                  } @else if (currentPhoto()?.photoDataUrl) {
                    <img
                      [src]="currentPhoto()?.photoDataUrl"
                      [alt]="'Foto do medidor de ' + row.storeName + ' em ' + selectedMonth"
                      (click)="zoomPhoto.set({ url: currentPhoto()!.photoDataUrl, label: row.storeName + ' — Mês Atual (' + selectedMonth + ')' })"
                      class="max-h-64 w-full object-contain rounded-xl cursor-zoom-in border border-teal-200 dark:border-teal-800/70 shadow-xs bg-black/5 dark:bg-black/30 hover:opacity-95 transition-opacity">
                    <button type="button"
                      (click)="zoomPhoto.set({ url: currentPhoto()!.photoDataUrl, label: row.storeName + ' — Mês Atual (' + selectedMonth + ')' })"
                      class="absolute bottom-4 right-4 px-2 py-1 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white text-[10px] font-bold backdrop-blur-xs cursor-pointer transition-colors">
                      🔍 Ampliar
                    </button>
                  } @else {
                    <div class="flex flex-col items-center justify-center text-center gap-1.5 text-slate-400 p-6">
                      <span class="text-3xl opacity-50">📷</span>
                      <span class="text-xs font-semibold text-slate-500 dark:text-slate-400">Sem foto registrada</span>
                      <span class="text-[10px]">Nenhuma evidência fotográfica enviada para {{ selectedMonth }}.</span>
                    </div>
                  }
                </div>

                <!-- Dados Mês Atual -->
                <div class="p-3.5 grid grid-cols-3 gap-2 text-center">
                  <div class="p-2.5 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/60">
                    <div class="text-[10px] uppercase font-bold text-teal-700 dark:text-teal-400">Leitura</div>
                    <strong class="block text-sm font-mono font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">
                      {{ row.isRead ? (row.currentReading | number:'1.0-2') : '—' }}
                    </strong>
                  </div>
                  <div class="p-2.5 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/60">
                    <div class="text-[10px] uppercase font-bold text-teal-700 dark:text-teal-400">Consumo</div>
                    <strong class="block text-sm font-mono font-black text-teal-800 dark:text-teal-200 mt-0.5 tabular-nums">
                      {{ row.consumption | number:'1.0-2' }}
                    </strong>
                    <span class="text-[9px] text-teal-600/80 dark:text-teal-400/80 font-mono">{{ unit }}</span>
                  </div>
                  <div class="p-2.5 rounded-xl bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/60">
                    <div class="text-[10px] uppercase font-bold text-teal-700 dark:text-teal-400">Valor</div>
                    <strong class="block text-sm font-mono font-black text-emerald-700 dark:text-emerald-300 mt-0.5 tabular-nums">
                      {{ row.cost | currency:'BRL' }}
                    </strong>
                  </div>
                </div>

                @if (row.note || row.justificationReason) {
                  <div class="mx-3.5 mb-3.5 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                    @if (row.justificationReason) {
                      <div><strong>Justificativa:</strong> {{ row.justificationReason }}</div>
                    }
                    @if (row.note) {
                      <div [class.mt-0.5]="row.justificationReason"><strong>Observação:</strong> {{ row.note }}</div>
                    }
                  </div>
                }
              </section>
            </div>
          </div>

          <!-- FOOTER -->
          <div class="p-3 sm:p-4 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-2 shrink-0">
            <div class="text-[10px] text-slate-400 hidden sm:block">
              Dica: clique em qualquer foto para ampliar • use ← e → para navegar entre lojas • Esc para fechar.
            </div>
            <div class="flex items-center gap-2 ml-auto">
              <button type="button"
                (click)="openVoucher.emit(row)"
                class="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-colors">
                <span>📲</span>
                <span>Espelho do Lojista</span>
              </button>
              <button type="button"
                (click)="onClose()"
                class="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-slate-200 text-white dark:text-slate-900 font-bold text-xs cursor-pointer transition-colors">
                Fechar
              </button>
            </div>
          </div>
        </div>
      </div>
    }

    <!-- FULLSCREEN PHOTO ZOOM LIGHTBOX -->
    @if (zoomPhoto(); as zoomed) {
      <div
        class="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-4 animate-fade-in"
        (click)="zoomPhoto.set(null)">
        <div class="w-full max-w-5xl flex items-center justify-between text-white mb-3">
          <span class="text-xs sm:text-sm font-bold truncate">{{ zoomed.label }}</span>
          <button type="button"
            (click)="zoomPhoto.set(null)"
            class="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer">
            ✕ Fechar Zoom
          </button>
        </div>
        <img
          [src]="zoomed.url"
          [alt]="zoomed.label"
          (click)="$event.stopPropagation()"
          class="max-h-[85vh] max-w-full object-contain rounded-xl shadow-2xl border border-white/10">
      </div>
    }
  `
})
export class StoreComparisonModalComponent implements OnChanges {
  @Input() isOpen = false;
  @Input() row: BillTableRow | null = null;
  @Input() utilityType: UtilityType = 'luz';
  @Input() unit = 'kWh';
  @Input() selectedMonth = '';
  @Input() prevMonth = '';
  @Input() meterPhotos: Record<string, MeterPhotoRecord> = {};
  @Input() highVariationThresholdPct = 30;
  @Input() highVariationMinCostImpact = 0;
  @Input() currentIndex = -1;
  @Input() totalCount = 0;

  @Output() close = new EventEmitter<void>();
  @Output() previous = new EventEmitter<void>();
  @Output() next = new EventEmitter<void>();
  @Output() openVoucher = new EventEmitter<BillTableRow>();

  private indexedDb = inject(IndexedDbService);
  private supabase = inject(SupabaseService);

  readonly prevPhoto = signal<MeterPhotoRecord | null>(null);
  readonly currentPhoto = signal<MeterPhotoRecord | null>(null);
  readonly isLoadingPrevPhoto = signal(false);
  readonly isLoadingCurrentPhoto = signal(false);
  readonly zoomPhoto = signal<{ url: string; label: string } | null>(null);

  private cloudMonthCache = new Map<string, Record<string, MeterPhotoRecord>>();
  private loadSequence = 0;

  get effectivePrevMonth(): string {
    return this.row?.prevReadingMonth || this.prevMonth;
  }

  get consumptionDelta(): number {
    if (!this.row) return 0;
    return (this.row.consumption || 0) - (this.row.prevConsumption || 0);
  }

  get costDelta(): number {
    if (!this.row) return 0;
    return (this.row.cost || 0) - (this.row.prevCost || 0);
  }

  get readingDelta(): number {
    if (!this.row || !this.row.isRead) return 0;
    return (this.row.currentReading || 0) - (this.row.prevReading || 0);
  }

  isVariationAlert(): boolean {
    if (!this.row) return false;
    return isBillRowHighVariation(this.row, {
      thresholdPct: this.highVariationThresholdPct,
      minCostImpact: this.highVariationMinCostImpact
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (
      this.isOpen &&
      this.row &&
      (changes['isOpen'] || changes['row'] || changes['selectedMonth'] || changes['prevMonth'] || changes['utilityType'] || changes['meterPhotos'])
    ) {
      void this.loadPhotos();
    }
    if (!this.isOpen) {
      this.zoomPhoto.set(null);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.isOpen) return;
    if (event.key === 'Escape') {
      if (this.zoomPhoto()) {
        this.zoomPhoto.set(null);
      } else {
        this.onClose();
      }
      return;
    }
    if (this.zoomPhoto()) return;
    if (event.key === 'ArrowLeft' && this.currentIndex > 0) {
      this.previous.emit();
    } else if (event.key === 'ArrowRight' && this.currentIndex >= 0 && this.currentIndex < this.totalCount - 1) {
      this.next.emit();
    }
  }

  onClose(): void {
    this.zoomPhoto.set(null);
    this.close.emit();
  }

  private async loadPhotos(): Promise<void> {
    const row = this.row;
    if (!row) return;
    const seq = ++this.loadSequence;

    const currentCached = this.meterPhotos[row.storeId] || null;
    this.currentPhoto.set(currentCached);
    this.isLoadingCurrentPhoto.set(!currentCached);

    this.prevPhoto.set(null);
    this.isLoadingPrevPhoto.set(true);

    const prevMonthKey = this.effectivePrevMonth;

    const [resolvedCurrent, resolvedPrev] = await Promise.all([
      currentCached ? Promise.resolve(currentCached) : this.fetchStorePhoto(this.utilityType, this.selectedMonth, row.storeId),
      prevMonthKey ? this.fetchStorePhoto(this.utilityType, prevMonthKey, row.storeId) : Promise.resolve(null)
    ]);

    if (seq !== this.loadSequence) return;

    this.currentPhoto.set(resolvedCurrent);
    this.isLoadingCurrentPhoto.set(false);
    this.prevPhoto.set(resolvedPrev);
    this.isLoadingPrevPhoto.set(false);
  }

  private async fetchStorePhoto(type: UtilityType, month: string, storeId: string): Promise<MeterPhotoRecord | null> {
    if (!month || !storeId) return null;

    try {
      const local = await this.indexedDb.getMeterPhoto(type, month, storeId);
      if (local?.photoDataUrl) return local;
    } catch {
      // Fallback para nuvem abaixo
    }

    const cacheKey = `${type}:${month}`;
    if (!this.cloudMonthCache.has(cacheKey)) {
      try {
        const fetched = await this.supabase.fetchMeterPhotos(type, month);
        this.cloudMonthCache.set(cacheKey, fetched || {});
      } catch {
        this.cloudMonthCache.set(cacheKey, {});
      }
    }

    return this.cloudMonthCache.get(cacheKey)?.[storeId] || null;
  }
}
