import { Component, Input } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { StoreDiagnosticInfo } from '../services/store-report.helpers';

@Component({
  selector: 'app-store-report-diagnostic',
  standalone: true,
  imports: [CommonModule, DecimalPipe],
  template: `
      @if (diagnostic.hasAlert) {
        <!-- Alerta Crítico ou de Atenção Ativo -->
        <div class="p-5 rounded-2xl border shadow-sm transition-all"
          [class]="diagnostic.severity === 'critical' 
            ? 'bg-rose-50/90 dark:bg-rose-950/50 border-rose-300 dark:border-rose-900 text-rose-950 dark:text-rose-100' 
            : 'bg-amber-50/90 dark:bg-amber-950/50 border-amber-300 dark:border-amber-900 text-amber-950 dark:text-amber-100'">
          
          <div class="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pb-4 border-b"
            [class]="diagnostic.severity === 'critical' ? 'border-rose-200 dark:border-rose-800' : 'border-amber-200 dark:border-amber-800'">
            
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-xl flex items-center justify-center text-2xl shadow-xs"
                [class]="diagnostic.severity === 'critical' ? 'bg-rose-600 text-white' : 'bg-amber-500 text-white'">
                @if (diagnostic.severity === 'critical') { 🚨 }
                @else { ⚠️ }
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider"
                    [class]="diagnostic.severity === 'critical' ? 'bg-rose-200 dark:bg-rose-900 text-rose-900 dark:text-rose-200' : 'bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200'">
                    {{ diagnostic.badgeTitle }}
                  </span>
                  <span class="text-xs font-semibold opacity-75">Diagnóstico Automático ({{ diagnostic.latestMonthLabel }})</span>
                </div>
                <h4 class="text-base font-bold mt-0.5 leading-snug">{{ diagnostic.title }}</h4>
              </div>
            </div>

            <div class="text-xs font-medium px-3 py-1.5 rounded-xl bg-white/70 dark:bg-slate-900/80 border backdrop-blur-xs flex items-center gap-2 self-stretch lg:self-auto justify-between lg:justify-start"
              [class]="diagnostic.severity === 'critical' ? 'border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300' : 'border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'">
              <span>Mês de Referência:</span>
              <span class="font-bold">{{ diagnostic.latestMonthLabel }}</span>
            </div>
          </div>

          <!-- Comparative Metric Badges Grid -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 my-4">
            <div class="bg-white/80 dark:bg-slate-800/80 p-3 rounded-xl border border-black/5 dark:border-white/10 shadow-2xs">
              <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Último Consumo</div>
              <div class="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                {{ diagnostic.latestConsumption | number:'1.0-2' }} <span class="text-xs font-normal text-slate-500 dark:text-slate-400">{{ unit }}</span>
              </div>
              <div class="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">{{ diagnostic.latestMonthLabel }}</div>
            </div>

            <div class="bg-white/80 dark:bg-slate-800/80 p-3 rounded-xl border border-black/5 dark:border-white/10 shadow-2xs">
              <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Média Histórica</div>
              <div class="text-lg font-black text-slate-700 dark:text-slate-200 mt-0.5">
                {{ diagnostic.avgConsumption | number:'1.0-2' }} <span class="text-xs font-normal text-slate-500 dark:text-slate-400">{{ unit }}</span>
              </div>
              <div class="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">Média da loja no shopping</div>
            </div>

            <div class="bg-white/80 dark:bg-slate-800/80 p-3 rounded-xl border border-black/5 dark:border-white/10 shadow-2xs">
              <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Desvio vs Média</div>
              <div class="text-lg font-black mt-0.5 flex items-center gap-1"
                [class]="diagnostic.diffAvgPct > 0 ? (diagnostic.diffAvgPct >= 40 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400') : 'text-sky-600 dark:text-sky-400'">
                <span>{{ diagnostic.diffAvgPct > 0 ? '+' : '' }}{{ diagnostic.diffAvgPct | number:'1.1-1' }}%</span>
                <span class="text-sm">{{ diagnostic.diffAvgPct > 0 ? '🔺' : '🔻' }}</span>
              </div>
              <div class="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">Variação da média</div>
            </div>

            <div class="bg-white/80 dark:bg-slate-800/80 p-3 rounded-xl border border-black/5 dark:border-white/10 shadow-2xs">
              <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Salto MoM</div>
              <div class="text-lg font-black mt-0.5 flex items-center gap-1"
                [class]="diagnostic.momDiffPct !== null ? (diagnostic.momDiffPct > 0 ? (diagnostic.momDiffPct >= 40 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400') : 'text-sky-600 dark:text-sky-400') : 'text-slate-400 dark:text-slate-500'">
                @if (diagnostic.momDiffPct !== null) {
                  <span>{{ diagnostic.momDiffPct > 0 ? '+' : '' }}{{ diagnostic.momDiffPct | number:'1.1-1' }}%</span>
                  <span class="text-sm">{{ diagnostic.momDiffPct > 0 ? '🔺' : '🔻' }}</span>
                } @else {
                  <span>—</span>
                }
              </div>
              <div class="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">Vs mês anterior</div>
            </div>
          </div>

          <!-- Actionable Technical Recommendation -->
          <div class="bg-white/90 dark:bg-slate-800/90 p-3.5 rounded-xl border flex items-start gap-3 text-xs leading-relaxed"
            [class]="diagnostic.severity === 'critical' ? 'border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200' : diagnostic.severity === 'warning' ? 'border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200' : 'border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'">
            <span class="text-base shrink-0">💡</span>
            <div>
              <strong class="font-bold">Recomendação da Equipe de Operações:</strong>
              <span class="ml-1">{{ diagnostic.recommendation }}</span>
            </div>
          </div>

        </div>
      } @else {
        <!-- Consumo Estável / Normal -->
        <div class="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
          <div class="flex items-center gap-3">
            <div class="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold text-sm shrink-0">
              ✓
            </div>
            <div>
              <h4 class="font-bold text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <span>Consumo Estável e Regular</span>
                <span class="px-2 py-0.2 rounded-full text-[10px] font-black bg-emerald-200 dark:bg-emerald-900/80 text-emerald-800 dark:text-emerald-200">NORMAL</span>
              </h4>
              <p class="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                O consumo mais recente (<strong>{{ diagnostic.latestConsumption | number:'1.0-2' }} {{ unit }}</strong> em {{ diagnostic.latestMonthLabel }}) varia apenas 
                <strong>{{ diagnostic.diffAvgPct > 0 ? '+' : '' }}{{ diagnostic.diffAvgPct | number:'1.1-1' }}%</strong> em relação à média histórica ({{ diagnostic.avgConsumption | number:'1.0-2' }} {{ unit }}).
              </p>
            </div>
          </div>
          <div class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-white/80 dark:bg-slate-900/80 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 whitespace-nowrap self-end sm:self-auto">
            Sem desvios atípicos
          </div>
        </div>
      }
  `
})
export class StoreReportDiagnosticComponent {
  @Input({ required: true }) diagnostic!: StoreDiagnosticInfo;
  @Input({ required: true }) unit!: string;
}
