import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { MeterPhotoRecord, MonthlyChartItem } from '../models';
import { isHighVariation } from '../services/bill-table.helpers';

@Component({
  selector: 'app-store-report-table',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe],
  template: `
      <div class="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-md border border-slate-100 dark:border-slate-800 transition-colors">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 class="text-lg font-bold text-slate-800 dark:text-white">Detalhamento por Mês & Diagnóstico</h3>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Valores acompanhados de comparação com a média histórica e variações mês a mês (MoM)
            </p>
          </div>
          
          <!-- Legend of alert badges -->
          <div class="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span class="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800">🚨 Crítico (≥+40%)</span>
            <span class="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">⚠️ Elevado (≥+20%)</span>
            <span class="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">✓ Estável</span>
          </div>
        </div>
        
        <div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table class="w-full text-left text-sm border-collapse">
            <thead class="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700 text-xs uppercase tracking-wider">
              <tr>
                <th class="p-3.5 pl-6">Mês Relevante</th>
                <th class="p-3.5 text-right">Consumo da Loja</th>
                <th class="p-3.5 text-center">Desvio da Média</th>
                <th class="p-3.5 text-center">Variação MoM</th>
                <th class="p-3.5 text-center">Média 3M / YoY</th>
                <th class="p-3.5 text-right">Preço Unitário</th>
                <th class="p-3.5 text-right">Valor Pago (Est.)</th>
                <th class="p-3.5 text-center">Diagnóstico</th>
                <th class="p-3.5 text-center">Evidência Fotográfica</th>
                <th class="p-3.5 text-right pr-6">Fatura (%)</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800 text-slate-600 dark:text-slate-300">
              @for (item of chartData; track item.key) {
                <tr [class]="item.alertLevel === 'critical' 
                  ? 'bg-rose-50/60 dark:bg-rose-950/30 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-medium' 
                  : item.alertLevel === 'warning' 
                    ? 'bg-amber-50/40 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/40' 
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors'">
                  
                  <!-- Month -->
                  <td class="p-3.5 pl-6 font-bold text-slate-800 dark:text-white whitespace-nowrap">
                    <div class="flex items-center gap-2">
                      @if (item.alertLevel === 'critical') {
                        <span class="text-rose-600 text-sm">🚨</span>
                      } @else if (item.alertLevel === 'warning') {
                        <span class="text-amber-500 text-sm">⚠️</span>
                      }
                      <span>{{ item.monthLabel }}</span>
                    </div>
                  </td>

                  <!-- Consumption -->
                  <td class="p-3.5 text-right font-mono font-bold text-slate-800 dark:text-white whitespace-nowrap">
                    {{ item.consumption | number:'1.0-2' }} <span class="text-xs font-normal text-slate-400">{{ unit }}</span>
                  </td>

                  <!-- Variance vs Historical Average -->
                  <td class="p-3.5 text-center whitespace-nowrap">
                    <span class="px-2 py-0.5 rounded-full text-xs font-bold inline-flex items-center gap-1 font-mono"
                      [class]="item.diffFromAvgPct >= 40 
                        ? 'bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-700' 
                        : item.diffFromAvgPct >= 20 
                          ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700' 
                          : item.diffFromAvgPct <= -25 
                            ? 'bg-sky-100 dark:bg-sky-950/80 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-700' 
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'">
                      <span>{{ item.diffFromAvgPct > 0 ? '+' : '' }}{{ item.diffFromAvgPct | number:'1.0-1' }}%</span>
                      @if (item.diffFromAvgPct > 15) { <span>🔺</span> }
                      @else if (item.diffFromAvgPct < -15) { <span>🔻</span> }
                    </span>
                  </td>

                  <!-- MoM Change -->
                  <td class="p-3.5 text-center whitespace-nowrap font-mono text-xs">
                    @if (item.momDiffPct !== null) {
                      <span class="px-2 py-0.5 rounded font-bold"
                        [class]="isHighVar(item.momDiffPct)
                          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60'
                          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60'">
                        {{ item.momDiffPct > 0 ? '+' : '' }}{{ item.momDiffPct | number:'1.1-1' }}%
                      </span>
                    } @else {
                      <span class="text-slate-300 dark:text-slate-600 font-normal">—</span>
                    }
                  </td>

                  <!-- Moving Avg 3M / YoY -->
                  <td class="p-3.5 text-center whitespace-nowrap font-mono text-xs">
                    <div class="flex flex-col items-center gap-1">
                      @if (item.movingAvg3m !== null && item.movingAvg3m !== undefined) {
                        <span class="font-semibold text-slate-700 dark:text-slate-200">
                          {{ item.movingAvg3m | number:'1.0-2' }} <span class="text-[11px] font-normal text-slate-400">{{ unit }}</span>
                        </span>
                      } @else {
                        <span class="text-slate-300 dark:text-slate-600 font-normal">—</span>
                      }
                      @if (item.yoyDiffPct !== null && item.yoyDiffPct !== undefined) {
                        <span class="px-2 py-0.5 rounded font-bold text-[11px]"
                          [class]="isHighVar(item.yoyDiffPct)
                            ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60'
                            : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60'">
                          YoY {{ item.yoyDiffPct > 0 ? '+' : '' }}{{ item.yoyDiffPct | number:'1.1-1' }}%
                        </span>
                      }
                    </div>
                  </td>

                  <!-- Unit Price -->
                  <td class="p-3.5 text-right font-mono text-slate-400 dark:text-slate-500 whitespace-nowrap">
                    {{ item.unitPrice | currency:'BRL':'symbol':'1.6-6' }}
                  </td>

                  <!-- Cost -->
                  <td class="p-3.5 text-right font-bold text-slate-800 dark:text-white whitespace-nowrap">
                    {{ item.cost | currency:'BRL' }}
                  </td>

                  <!-- Alert Badge -->
                  <td class="p-3.5 text-center whitespace-nowrap">
                    @if (item.alertLevel === 'critical') {
                      <span class="px-2.5 py-1 rounded-full text-[11px] font-black bg-rose-600 text-white shadow-2xs">
                        🚨 Salto Crítico
                      </span>
                    } @else if (item.alertLevel === 'warning') {
                      <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500 text-white shadow-2xs">
                        ⚠️ Acima da Média
                      </span>
                    } @else {
                      <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        ✓ Padrão Normal
                      </span>
                    }
                  </td>

                  <!-- Evidência Fotográfica do Medidor (IndexedDB) -->
                  <td class="p-3.5 text-center whitespace-nowrap">
                    @if (item.photo) {
                      <button type="button" 
                        (click)="openPhoto.emit(item.photo)" 
                        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-bold transition-all shadow-2xs cursor-pointer active:scale-95"
                        title="Ver comprovante fotográfico gravado no IndexedDB">
                        <img [src]="item.photo.photoDataUrl" 
                             alt="Comprovante" 
                             class="w-5 h-5 rounded object-cover border border-teal-400">
                        <span>📷 Ver Foto</span>
                      </button>
                    } @else {
                      <span class="text-xs text-slate-300 dark:text-slate-600 font-mono">—</span>
                    }
                  </td>

                  <!-- Pct in bill -->
                  <td class="p-3.5 text-right pr-6 whitespace-nowrap">
                    <div class="flex items-center justify-end gap-2">
                      <span class="text-xs text-slate-500 dark:text-slate-400 font-medium">{{ item.pctBill | number:'1.1-1' }}%</span>
                      <div class="w-14 bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
                        <div class="h-1.5 rounded-full" [class]="utilityColorBg" [style.width.%]="item.pctBill > 100 ? 100 : (item.pctBill < 0 ? 0 : item.pctBill)"></div>
                      </div>
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="10" class="p-8 text-center text-slate-400 dark:text-slate-500 italic">
                    Nenhum lançamento encontrado para a loja e utilidade selecionadas no período.
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
  `
})
export class StoreReportTableComponent {
  @Input({ required: true }) chartData!: MonthlyChartItem[];
  @Input({ required: true }) unit!: string;
  @Input({ required: true }) utilityColorBg!: string;

  @Output() openPhoto = new EventEmitter<MeterPhotoRecord>();

  isHighVar(variation: number): boolean {
    return isHighVariation(variation);
  }
}
