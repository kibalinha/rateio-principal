import { Component, DestroyRef, ElementRef, ViewChild, afterNextRender, inject, signal, effect, computed, untracked } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as d3 from 'd3';
import { StoreService, normalizeLuc, normalizeContract, normalizeStoreName } from '../services/store.service';
import { HistoryService } from '../services/history.service';
import {
  calculateAirConditioningCost,
  calculateCommonArea,
  calculateUnitPrice,
  parsePtBrNumber
} from '../services/apportionment-engine.service';
import { ThemeService } from '../services/theme.service';

import { UtilityType } from '../models';

type ViewMode = 'annual' | 'monthly';

function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DecimalPipe],
  template: `
    <div class="space-y-6 animate-fade-in">
      
      <!-- Controls Header -->
      <div class="flex flex-col xl:flex-row justify-between items-start xl:items-center bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 gap-4 transition-colors">
        
        <!-- Utility Tabs -->
        <div class="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg w-full xl:w-auto overflow-x-auto border border-slate-200 dark:border-slate-700">
          <button type="button" (click)="setUtility('luz')" 
            [class]="selectedUtility() === 'luz' ? 'bg-white dark:bg-slate-900 text-warning shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 xl:flex-none px-6 py-2 rounded-md text-sm font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
            <span>⚡</span> Luz
          </button>
          <button type="button" (click)="setUtility('agua')" 
            [class]="selectedUtility() === 'agua' ? 'bg-white dark:bg-slate-900 text-accent shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 xl:flex-none px-6 py-2 rounded-md text-sm font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
            <span>💧</span> Água
          </button>
          <button type="button" (click)="setUtility('gas')" 
            [class]="selectedUtility() === 'gas' ? 'bg-white dark:bg-slate-900 text-danger shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 xl:flex-none px-6 py-2 rounded-md text-sm font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer">
            <span>🔥</span> Gás
          </button>
        </div>

        <div class="flex flex-col sm:flex-row gap-4 w-full xl:w-auto">
          <!-- View Switcher -->
          <div class="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
             <button type="button" (click)="viewMode.set('annual')" 
                [class]="viewMode() === 'annual' ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'"
                class="px-4 py-2 rounded-md text-xs font-bold transition-all cursor-pointer">
                Anual
             </button>
             <button type="button" (click)="viewMode.set('monthly')" 
                [class]="viewMode() === 'monthly' ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'"
                class="px-4 py-2 rounded-md text-xs font-bold transition-all cursor-pointer">
                Mensal
             </button>
          </div>

          <!-- Time Selectors -->
          <div class="flex gap-2">
            @if (viewMode() === 'monthly') {
               <select aria-label="Selecionar mês" [ngModel]="selectedMonthIndex()" (ngModelChange)="selectedMonthIndex.set(+$event)"
                  class="bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm rounded-lg focus:ring-slate-500 focus:border-slate-500 p-2 font-bold">
                  @for (m of monthsList; track $index) {
                     <option [value]="$index">{{ m }}</option>
                  }
               </select>
            }

            <select aria-label="Selecionar ano" [ngModel]="selectedYear()" (ngModelChange)="selectedYear.set(+$event)" 
              class="bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm rounded-lg focus:ring-slate-500 focus:border-slate-500 p-2 font-bold min-w-[80px]">
              @for (year of availableYears(); track year) {
                <option [value]="year">{{ year }}</option>
              } @empty {
                 <option [value]="currentYear">{{ currentYear }}</option>
              }
            </select>
          </div>
        </div>
      </div>

      <!-- ANNUAL VIEW -->
      @if (viewMode() === 'annual') {
        <div class="grid grid-cols-1 md:grid-cols-4 gap-6 animate-fade-in">
          <!-- Total Cost Card -->
          <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 relative overflow-hidden transition-colors">
            <div class="text-slate-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider mb-1">Custo Total ({{ selectedYear() }})</div>
            <div class="text-3xl font-extrabold text-slate-800 dark:text-white tracking-tight">
              {{ annualMetrics().totalCost | currency:'BRL':'symbol':'1.0-0' }}
            </div>
            <div class="text-xs text-slate-400 mt-2">Acumulado Jan-Dez</div>
          </div>

          <!-- Consumption Card -->
          <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
             <div class="text-slate-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider mb-1">Consumo Total</div>
             <div class="text-3xl font-extrabold" [class]="getUtilityColorText()">
               {{ annualMetrics().totalConsumption | number:'1.0-0' }} <span class="text-sm font-medium text-slate-400">{{ getUnit() }}</span>
             </div>
             <div class="text-xs text-slate-400 mt-2">Média: {{ annualMetrics().avgConsumption | number:'1.0-0' }} / mês</div>
          </div>

          <!-- Average Cost Card -->
          <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
             <div class="text-slate-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider mb-1">Custo Médio Mensal</div>
             <div class="text-3xl font-extrabold text-slate-700 dark:text-slate-200">
               {{ annualMetrics().avgCost | currency:'BRL':'symbol':'1.0-0' }}
             </div>
             <div class="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 mt-4">
                <div class="h-1.5 rounded-full" [class]="getUtilityColorBg()" style="width: 65%"></div>
             </div>
          </div>

          <!-- Peak Month -->
          <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
             <div class="text-slate-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider mb-1">Mês de Maior Gasto</div>
             <div class="text-2xl font-extrabold text-slate-800 dark:text-white">
               {{ annualMetrics().peakMonth }}
             </div>
             <div class="text-sm font-bold text-red-500 mt-1">
               {{ annualMetrics().peakCost | currency:'BRL' }}
             </div>
          </div>
        </div>

        <!-- Charts Area -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
          <!-- Evolution Chart -->
          <div class="lg:col-span-2 bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
            <h3 class="text-lg font-bold text-slate-800 dark:text-white mb-6 flex items-center gap-2">
              <span class="w-2 h-6 rounded" [class]="getUtilityColorBg()"></span>
              Evolução Mensal de Custos
            </h3>
            <div class="relative w-full h-80 bg-slate-50 dark:bg-slate-950 rounded border border-slate-100 dark:border-slate-800 flex items-center justify-center overflow-hidden">
               @if (annualMetrics().totalCost === 0) {
                 <div class="text-slate-400 text-sm">Sem dados registrados para {{ selectedYear() }}</div>
               }
               <div #barChartContainer class="w-full h-full"></div>
            </div>
          </div>

          <!-- Top Stores Annual -->
          <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col transition-colors">
            <h3 class="text-lg font-bold text-slate-800 dark:text-white mb-4">Ranking Anual (Estimado)</h3>
            <div class="flex-1 overflow-y-auto space-y-4 custom-scrollbar pr-2">
               @for (store of topStoresAnnual(); track store.name) {
                 <div class="relative">
                   <div class="flex justify-between items-end mb-1 text-sm">
                     <span class="font-bold text-slate-700 dark:text-slate-300 truncate w-32" [title]="store.name">{{ store.name }}</span>
                     <span class="font-mono font-bold text-slate-900 dark:text-white">{{ store.totalCost | currency:'BRL':'symbol':'1.0-0' }}</span>
                   </div>
                   <div class="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2">
                     <div class="h-2 rounded-full transition-all duration-500" 
                          [class]="getUtilityColorBg()"
                          [style.width.%]="(store.totalCost / maxStoreCostAnnual()) * 100"></div>
                   </div>
                 </div>
               } @empty {
                  <div class="text-center text-slate-400 py-10 italic text-sm">
                    Dados insuficientes para ranking.
                  </div>
               }
            </div>
          </div>
        </div>
      }

      <!-- MONTHLY VIEW -->
      @if (viewMode() === 'monthly') {
         <div class="animate-fade-in space-y-6">
            @if (monthlyMetrics().isOverMetered) {
              <div class="bg-red-600 text-white px-4 py-3 rounded-xl shadow-sm text-xs md:text-sm flex flex-wrap items-center justify-between gap-2 border border-red-700" role="alert">
                <span class="font-bold">⚠️ Alerta de Sobremedição: Lojistas + AC ultrapassaram a fatura da concessionária.</span>
                <span class="font-mono font-semibold">
                  Excedente: {{ monthlyMetrics().overMeteringConsumption | number:'1.0-4' }} {{ getUnit() }} ({{ monthlyMetrics().overMeteringCost | currency:'BRL' }})
                </span>
              </div>
            }
            
            <!-- Monthly Header Stats -->
            <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
               <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 border-l-4 transition-colors" [class.border-l-warning]="selectedUtility() === 'luz'" [class.border-l-accent]="selectedUtility() === 'agua'" [class.border-l-danger]="selectedUtility() === 'gas'">
                  <div class="text-slate-500 dark:text-slate-400 text-xs font-bold uppercase tracking-wider mb-1">Fatura Total</div>
                  <div class="text-3xl font-extrabold text-slate-800 dark:text-white">
                     {{ monthlyMetrics().totalBill | currency:'BRL' }}
                  </div>
                  <div class="mt-2 text-xs flex gap-2 flex-wrap">
                     <span class="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-slate-600 dark:text-slate-300 font-mono">
                        {{ monthlyMetrics().totalConsumption | number:'1.0-4' }} {{ getUnit() }}
                     </span>
                     <span class="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-slate-600 dark:text-slate-300 font-mono">
                        {{ monthlyMetrics().unitPrice | currency:'BRL':'symbol':'1.6-6' }}/{{ getUnit() }}
                     </span>
                  </div>
               </div>
               
               <div class="md:col-span-2 bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
                  <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <h3 class="text-sm font-bold text-slate-700 dark:text-slate-200">Distribuição do Custo</h3>
                    @if (monthlyMetrics().excludedSapCount > 0) {
                      <span class="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded-full">
                        {{ monthlyMetrics().excludedSapCount }} loja(s) fora do SAP → Área Comum ({{ monthlyMetrics().excludedSapCost | currency:'BRL' }})
                      </span>
                    }
                  </div>
                  <div class="grid grid-cols-3 gap-4 text-center divide-x divide-slate-100 dark:divide-slate-800">
                     <div>
                        <div class="text-xs text-slate-500 dark:text-slate-400 uppercase">Lojistas</div>
                        <div class="text-xl font-bold text-slate-800 dark:text-white">{{ monthlyMetrics().tenantsCost | currency:'BRL' }}</div>
                        <div class="text-xs text-slate-400">{{ (monthlyMetrics().totalBill > 0 ? (monthlyMetrics().tenantsCost / monthlyMetrics().totalBill * 100) : 0) | number:'1.1-1' }}%</div>
                     </div>
                     <div>
                        <div class="text-xs text-slate-500 dark:text-slate-400 uppercase">Áreas Comuns</div>
                        <div class="text-xl font-bold text-slate-800 dark:text-white">{{ monthlyMetrics().commonAreaCost | currency:'BRL' }}</div>
                        <div class="text-xs text-slate-400">{{ monthlyMetrics().commonAreaPct | number:'1.1-1' }}%</div>
                     </div>
                     <div>
                        <div class="text-xs text-slate-500 dark:text-slate-400 uppercase">Ar Cond.</div>
                        <div class="text-xl font-bold text-slate-800 dark:text-white">{{ monthlyMetrics().acCost | currency:'BRL' }}</div>
                        <div class="text-xs text-slate-400">{{ (monthlyMetrics().totalBill > 0 ? (monthlyMetrics().acCost / monthlyMetrics().totalBill * 100) : 0) | number:'1.1-1' }}%</div>
                     </div>
                  </div>
               </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
               <!-- Pie Chart -->
               <div class="bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
                  <h3 class="text-lg font-bold text-slate-800 dark:text-white mb-6 text-center">Gráfico de Distribuição</h3>
                  <div class="relative w-full h-64 flex items-center justify-center">
                     @if (monthlyMetrics().totalBill === 0 || (monthlyMetrics().tenantsCost <= 0 && monthlyMetrics().commonAreaCost <= 0 && monthlyMetrics().acCost <= 0)) {
                        <div class="text-slate-400 text-sm">Sem dados para este mês</div>
                     }
                     <div #pieChartContainer class="w-full h-full flex justify-center"></div>
                  </div>
                  <div class="flex justify-center gap-4 mt-4 text-xs font-medium text-slate-600 dark:text-slate-300">
                     <div class="flex items-center gap-1"><span class="w-3 h-3 rounded-full bg-emerald-500"></span> Lojistas</div>
                     <div class="flex items-center gap-1"><span class="w-3 h-3 rounded-full bg-slate-400"></span> Comum</div>
                     <div class="flex items-center gap-1"><span class="w-3 h-3 rounded-full bg-blue-400"></span> AC</div>
                  </div>
               </div>

               <!-- Detailed Store List for Month -->
               <div class="lg:col-span-2 bg-white dark:bg-slate-900 p-6 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col transition-colors">
                   <div class="flex justify-between items-center mb-4">
                      <h3 class="text-lg font-bold text-slate-800 dark:text-white">Detalhamento Lojistas ({{ monthsList[selectedMonthIndex()] }})</h3>
                   </div>
                   
                   <div class="overflow-x-auto">
                      <table class="w-full text-left text-sm border-collapse">
                         <thead class="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-semibold border-b border-slate-200 dark:border-slate-800">
                            <tr>
                               <th class="p-3 w-16">Rank</th>
                               <th class="p-3">Loja</th>
                               <th class="p-3 text-right">Consumo</th>
                               <th class="p-3 text-right">Custo</th>
                               <th class="p-3 text-right">% Total</th>
                            </tr>
                         </thead>
                         <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                            @for (store of monthlyTopStores(); track store.name; let i = $index) {
                               <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                                  <td class="p-3 font-mono text-slate-400 text-xs">#{{ i + 1 }}</td>
                                  <td class="p-3 font-medium text-slate-800 dark:text-slate-200">{{ store.name }}</td>
                                  <td class="p-3 text-right font-mono text-slate-600 dark:text-slate-300">{{ store.consumption | number:'1.0-0' }}</td>
                                  <td class="p-3 text-right font-bold text-slate-800 dark:text-slate-100">{{ store.cost | currency:'BRL' }}</td>
                                  <td class="p-3 text-right">
                                     <div class="flex items-center justify-end gap-2">
                                        <span class="text-xs text-slate-500 dark:text-slate-400">{{ (monthlyMetrics().totalBill > 0 ? (store.cost / monthlyMetrics().totalBill * 100) : 0) | number:'1.1-1' }}%</span>
                                        <div class="w-16 bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
                                           <div class="h-1.5 rounded-full bg-slate-400 dark:bg-slate-500" [style.width.%]="monthlyMetrics().totalBill > 0 ? (store.cost / monthlyMetrics().totalBill * 100 > 100 ? 100 : store.cost / monthlyMetrics().totalBill * 100) : 0"></div>
                                        </div>
                                     </div>
                                  </td>
                               </tr>
                            } @empty {
                               <tr><td colspan="5" class="p-8 text-center text-slate-400 dark:text-slate-500 italic">Nenhum consumo registrado neste mês.</td></tr>
                            }
                         </tbody>
                      </table>
                   </div>
               </div>
            </div>
         </div>
      }
    </div>
  `,
  styles: [`
    @keyframes fadeIn { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
    .animate-fade-in { animation: fadeIn 0.4s ease-out; }
    .custom-scrollbar::-webkit-scrollbar { width: 4px; }
    .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
    .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 2px; }
  `]
})
export class DashboardComponent {
  storeService = inject(StoreService);
  historyService = inject(HistoryService);
  private themeService = inject(ThemeService, { optional: true });
  private destroyRef = inject(DestroyRef, { optional: true });
  
  @ViewChild('barChartContainer') barChartRef!: ElementRef;
  @ViewChild('pieChartContainer') pieChartRef!: ElementRef;

  private chartRenderTimer: ReturnType<typeof setTimeout> | null = null;

  // State
  selectedUtility = signal<UtilityType>('luz');
  viewMode = signal<ViewMode>('annual');
  viewReady = signal(false); // Flag for DOM readiness
  
  currentYear = new Date().getFullYear();
  selectedYear = signal<number>(this.currentYear);
  selectedMonthIndex = signal<number>(new Date().getMonth()); // 0-11

  monthsList = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  // --- 1. Available Years Detection ---
  availableYears = computed(() => {
    const allData = this.historyService.getAllData();
    const years = new Set<number>();
    
    // Default current year
    years.add(this.currentYear);

    // Scan all keys (e.g., "luz_2026-02")
    Object.keys(allData).forEach(key => {
       const parts = key.split('_'); // ['luz', '2026-02']
       if (parts.length === 2) {
          const datePart = parts[1]; // '2026-02'
          const year = parseInt(datePart.split('-')[0]);
          if (!isNaN(year)) {
             years.add(year);
          }
       }
    });

    return Array.from(years).sort((a, b) => b - a); // Descending
  });

  // --- 2. Data Processing ---

  private isMonthRegisteredForUtility(type: UtilityType, monthKey: string, monthlyLists: Record<string, string[]>): boolean {
    const prefix = `${type}_`;
    const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));
    const listKey = `${type}_${monthKey}`;
    if (listKey in monthlyLists) {
      return Array.isArray(monthlyLists[listKey]) && monthlyLists[listKey].length > 0;
    }
    return !hasAnyListsForType;
  }

  // Raw Annual Data (for charts)
  annualData = computed(() => {
    const year = this.selectedYear();
    const type = this.selectedUtility();
    const allData = this.historyService.getAllData();
    const monthlyLists = this.storeService.monthlyStoreLists();
    
    return Array.from({ length: 12 }, (_, i) => {
      const monthStr = (i + 1).toString().padStart(2, '0');
      const monthKey = `${year}-${monthStr}`;
      const key = `${type}_${monthKey}`;
      const bill = allData[key];

      if (!bill || !this.isMonthRegisteredForUtility(type, monthKey, monthlyLists)) {
        return { monthIndex: i, label: this.monthsList[i], cost: 0, consumption: 0, hasData: false };
      }

      // Re-calculate Total Bill from Cost Items
      const totalCost = (bill.costItems || []).reduce((acc: number, item: any) => acc + parsePtBrNumber(item?.value), 0);
      
      let consumption = 0;
      if (type === 'luz') {
         const c = bill.consumptionInput || {};
         consumption = parsePtBrNumber(c.bss1) + parsePtBrNumber(c.bss2) + parsePtBrNumber(c.bss3) + parsePtBrNumber(c.bss4);
      } else {
         consumption = parsePtBrNumber(bill.consumptionInput);
      }

      return { 
        monthIndex: i, 
        label: this.monthsList[i], 
        cost: totalCost, 
        consumption: consumption,
        hasData: totalCost > 0 || consumption > 0
      };
    });
  });

  annualMetrics = computed(() => {
    const data = this.annualData();
    const totalCost = data.reduce((acc, m) => acc + m.cost, 0);
    const totalConsumption = data.reduce((acc, m) => acc + m.consumption, 0);
    const monthsWithData = data.filter(m => m.hasData).length || 1;
    
    const peak = data.reduce((prev, current) => (prev.cost > current.cost) ? prev : current, { label: '-', cost: 0 });

    return {
      totalCost,
      totalConsumption,
      avgCost: totalCost / monthsWithData,
      avgConsumption: totalConsumption / monthsWithData,
      peakMonth: peak.label,
      peakCost: peak.cost
    };
  });

  // Detailed Metrics for the Selected Month (Pie Chart & Table)
  monthlyMetrics = computed(() => {
    const year = this.selectedYear();
    const month = this.selectedMonthIndex() + 1;
    const monthStr = month.toString().padStart(2, '0');
    const monthKey = `${year}-${monthStr}`;
    const type = this.selectedUtility();
    const monthlyLists = this.storeService.monthlyStoreLists();
    const bill = this.historyService.getBill(type, monthKey);
    
    if (!bill || !this.isMonthRegisteredForUtility(type, monthKey, monthlyLists)) {
       return {
         totalBill: 0,
         totalConsumption: 0,
         unitPrice: 0,
         tenantsCost: 0,
         commonAreaCost: 0,
         commonAreaPct: 0,
         acCost: 0,
         isOverMetered: false,
         overMeteringConsumption: 0,
         overMeteringCost: 0,
         excludedSapCount: 0,
         excludedSapCost: 0
       };
    }

    // 1. Total Bill
    const totalBill = roundCurrency(
      (bill.costItems || []).reduce((acc: number, item: any) => acc + parsePtBrNumber(item?.value), 0)
    );
    
    // 2. Total Input Consumption
    let totalConsumption = 0;
    if (type === 'luz') {
       const c = bill.consumptionInput || {};
       totalConsumption = parsePtBrNumber(c.bss1) + parsePtBrNumber(c.bss2) + parsePtBrNumber(c.bss3) + parsePtBrNumber(c.bss4);
    } else {
       totalConsumption = parsePtBrNumber(bill.consumptionInput);
    }

    // 3. Unit Price (usa ApportionmentEngineService)
    const unitPrice = calculateUnitPrice(totalBill, totalConsumption);

    // 4. AC Consumption & Cost (Gás não possui AC)
    const acConsumption = type === 'gas' ? 0 : parsePtBrNumber(bill.acInput);
    const acCost = roundCurrency(calculateAirConditioningCost(acConsumption, unitPrice));

    // 5. Tenants Consumption and Cost (restrito às lojas cadastradas no mês quando houver lista mensal, evitando somar UUIDs órfãos)
    let tenantsConsumption = 0;
    let tenantsCost = 0;
    let excludedSapCount = 0;
    let excludedSapCost = 0;

    if (bill.readings) {
       const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
       const allowedIds = hasAnyListsForType ? new Set(monthlyLists[`${type}_${monthKey}`] || []) : null;

       Object.entries(bill.readings).forEach(([storeId, r]: [string, any]) => {
           if (allowedIds !== null && !allowedIds.has(storeId)) return;

           let cons = 0;
           if (typeof r === 'number') {
             cons = Number(r) || 0;
           } else if (r && typeof r === 'object') {
             if (r.calculatedConsumption !== undefined) {
               cons = Number(r.calculatedConsumption) || 0;
             } else if (r.consumption !== undefined) {
               cons = Number(r.consumption) || 0;
             }
           }

           const extraGas = type === 'gas' && r && typeof r === 'object'
             ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
             : 0;

           // Lojas fora do SAP têm seu valor e consumo transferidos para a Área Comum
           if (r && typeof r === 'object' && r.excludedFromBill) {
             excludedSapCount += 1;
             const rawOrig = r.originalCost !== undefined && r.originalCost !== null && !isNaN(Number(r.originalCost))
               ? Number(r.originalCost)
               : (cons * unitPrice) + extraGas;
             excludedSapCost += rawOrig;
             return;
           }

           tenantsConsumption += cons;
           if (r && typeof r === 'object' && r.cost !== undefined && r.cost !== null && !isNaN(Number(r.cost))) {
             tenantsCost += Number(r.cost);
           } else {
             tenantsCost += (cons * unitPrice) + extraGas;
           }
       });
    }

    tenantsCost = roundCurrency(tenantsCost);
    excludedSapCost = roundCurrency(excludedSapCost);

    // 6. Common Area & Over-metering via ApportionmentEngineService
    // No gás automático, se houver loja fora do SAP com valor/consumo transferido, a Área Comum recebe a diferença
    const hasExcludedGasTransfer =
      excludedSapCount > 0 && (excludedSapCost > 0 || tenantsConsumption > 0);
    const isGasProportional = type === 'gas' && bill.gasAutoDistribute !== false && !hasExcludedGasTransfer;

    const commonArea = calculateCommonArea(
      totalConsumption,
      totalBill,
      tenantsConsumption,
      tenantsCost,
      acConsumption,
      acCost,
      isGasProportional
    );

    return {
       totalBill,
       totalConsumption,
       unitPrice,
       tenantsCost,
       commonAreaCost: commonArea.cost,
       commonAreaPct: commonArea.costPct,
       acCost,
       isOverMetered: Boolean(commonArea.isOverMetered),
       overMeteringConsumption: commonArea.overMeteringConsumption || 0,
       overMeteringCost: commonArea.overMeteringCost || 0,
       excludedSapCount,
       excludedSapCost
    };
  });

  // Helper to filter stores by utility flag
  getRelevantStores() {
    const all = this.storeService.stores();
    const type = this.selectedUtility();
    return all.filter(s => {
      if (type === 'luz') return s.usesLuz;
      if (type === 'agua') return s.usesAgua;
      if (type === 'gas') return s.usesGas;
      return false;
    });
  }

  monthlyTopStores = computed(() => {
     const data = this.monthlyMetrics();
     if (data.totalBill === 0 && data.tenantsCost === 0) return [];
     
     const year = this.selectedYear();
     const monthStr = (this.selectedMonthIndex() + 1).toString().padStart(2, '0');
     const monthKey = `${year}-${monthStr}`;
     const type = this.selectedUtility();
     const monthlyLists = this.storeService.monthlyStoreLists();
     if (!this.isMonthRegisteredForUtility(type, monthKey, monthlyLists)) return [];

     const bill = this.historyService.getBill(type, monthKey);
     if (!bill || !bill.readings) return [];

     const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
     const stores = hasAnyListsForType
       ? this.storeService.getStoresForMonth(type, monthKey, true)
       : this.getRelevantStores();

     return stores.map(store => {
         let r: any = bill.readings[store.id];
         if (!r && !hasAnyListsForType) {
           const nLuc = normalizeLuc(store.luc);
           const nContr = normalizeContract(store.contrato);
           const nName = normalizeStoreName(store.name);

           for (const [rid, readVal] of Object.entries(bill.readings)) {
             const rObj = readVal as any;
             if (rObj && typeof rObj === 'object') {
               if (nLuc && normalizeLuc(rObj.luc) === nLuc) { r = rObj; break; }
               if (nContr && normalizeContract(rObj.contrato) === nContr) { r = rObj; break; }
               if (nName && normalizeStoreName(rObj.storeName) === nName) { r = rObj; break; }
             }
             const matchStore = stores.find(s => s.id === rid);
             if (matchStore) {
               if (nLuc && normalizeLuc(matchStore.luc) === nLuc) { r = readVal; break; }
               if (nContr && normalizeContract(matchStore.contrato) === nContr) { r = readVal; break; }
               if (nName && normalizeStoreName(matchStore.name) === nName) { r = readVal; break; }
             }
           }
         }

         if (r === undefined) return null;

         // Lojas fora do SAP não geram cobrança direta ao lojista
         if (r && typeof r === 'object' && r.excludedFromBill) {
           return null;
         }

         let cons = 0;
         if (r && typeof r === 'object') {
           cons = r.calculatedConsumption ?? r.consumption ?? 0;
         } else if (typeof r === 'number') {
           cons = r;
         }

         let cost = 0;
         if (r && typeof r === 'object' && r.cost !== undefined && r.cost !== null && !isNaN(Number(r.cost))) {
           cost = Number(r.cost);
         } else {
           const extraGas = type === 'gas' && r && typeof r === 'object'
             ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
             : 0;
           cost = (cons * data.unitPrice) + extraGas;
         }
         
         return {
            name: store.name,
            consumption: cons,
            cost: cost
         };
     })
     .filter((s): s is { name: string; consumption: number; cost: number } => s !== null && s.cost > 0)
     .sort((a, b) => b.cost - a.cost);
  });

  topStoresAnnual = computed(() => {
     // Aggregate all months
     const year = this.selectedYear();
     const type = this.selectedUtility();
     const allData = this.historyService.getAllData();
     const monthlyLists = this.storeService.monthlyStoreLists();
     const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
     const storeMap = new Map<string, number>(); // Name -> Cost

     const relevantStores = this.getRelevantStores();
     relevantStores.forEach(s => storeMap.set(s.name, 0));

     for(let i=1; i<=12; i++) {
        const monthKey = `${year}-${i.toString().padStart(2, '0')}`;
        if (!this.isMonthRegisteredForUtility(type, monthKey, monthlyLists)) continue;

        const key = `${type}_${monthKey}`;
        const bill = allData[key];
        if (bill) {
           // Calculate unit price for that month
           const totalBill = (bill.costItems || []).reduce((acc:any, x:any) => acc + parsePtBrNumber(x?.value), 0);
           let totalCons = 0;
           if (type==='luz') {
              const c:any = bill.consumptionInput||{};
              totalCons = parsePtBrNumber(c.bss1)+parsePtBrNumber(c.bss2)+parsePtBrNumber(c.bss3)+parsePtBrNumber(c.bss4);
           } else {
              totalCons = parsePtBrNumber(bill.consumptionInput);
           }
           const price = calculateUnitPrice(totalBill, totalCons);

           const storesForMonth = hasAnyListsForType
             ? this.storeService.getStoresForMonth(type, monthKey, true)
             : relevantStores;

           if (bill.readings) {
              storesForMonth.forEach(s => {
                 let r: any = bill.readings[s.id];
                 if (!r && !hasAnyListsForType) {
                   const nLuc = normalizeLuc(s.luc);
                   const nContr = normalizeContract(s.contrato);
                   const nName = normalizeStoreName(s.name);

                   for (const [rid, readVal] of Object.entries(bill.readings)) {
                     const rObj = readVal as any;
                     if (rObj && typeof rObj === 'object') {
                       if (nLuc && normalizeLuc(rObj.luc) === nLuc) { r = rObj; break; }
                       if (nContr && normalizeContract(rObj.contrato) === nContr) { r = rObj; break; }
                       if (nName && normalizeStoreName(rObj.storeName) === nName) { r = rObj; break; }
                     }
                     const matchStore = storesForMonth.find(st => st.id === rid);
                     if (matchStore) {
                       if (nLuc && normalizeLuc(matchStore.luc) === nLuc) { r = readVal; break; }
                       if (nContr && normalizeContract(matchStore.contrato) === nContr) { r = readVal; break; }
                       if (nName && normalizeStoreName(matchStore.name) === nName) { r = readVal; break; }
                     }
                   }
                 }

                 if (r === undefined) return;
                 if (r && typeof r === 'object' && r.excludedFromBill) return;

                 let cons = 0;
                 if (r && typeof r === 'object') {
                   cons = r.calculatedConsumption ?? r.consumption ?? 0;
                 } else if (typeof r === 'number') {
                   cons = r;
                 }

                 let cost = 0;
                 if (r && typeof r === 'object' && r.cost !== undefined && r.cost !== null && !isNaN(Number(r.cost))) {
                   cost = Number(r.cost);
                 } else {
                   const extraGas = type === 'gas' && r && typeof r === 'object'
                     ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
                     : 0;
                   cost = (cons * price) + extraGas;
                 }
                 
                 const current = storeMap.get(s.name) || 0;
                 storeMap.set(s.name, current + cost);
              });
           }
        }
     }

     return Array.from(storeMap.entries())
        .map(([name, totalCost]) => ({ name, totalCost }))
        .filter(s => s.totalCost > 0)
        .sort((a,b) => b.totalCost - a.totalCost)
        .slice(0, 10);
  });

  maxStoreCostAnnual = computed(() => {
     const max = Math.max(0, ...this.topStoresAnnual().map(s => s.totalCost));
     return max > 0 ? max : 1;
  });

  private onWindowResize = () => {
    if (!this.viewReady()) return;
    if (this.viewMode() === 'annual') this.renderBarChart();
    else this.renderPieChart();
  };

  constructor() {
    afterNextRender(() => {
      this.viewReady.set(true);
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', this.onWindowResize);
        this.destroyRef?.onDestroy(() => window.removeEventListener('resize', this.onWindowResize));
      }
    });

    this.destroyRef?.onDestroy(() => {
      if (this.chartRenderTimer) {
        clearTimeout(this.chartRenderTimer);
        this.chartRenderTimer = null;
      }
    });

    // EFFECT registered in Injection Context (Constructor)
    effect((onCleanup) => {
       const ready = this.viewReady();
       if (!ready) return;

       // Register signal dependencies
       const mode = this.viewMode();
       this.selectedYear();
       this.selectedMonthIndex();
       this.selectedUtility();
       this.annualData();
       this.monthlyMetrics();
       this.themeService?.isDarkMode();

       // Execute rendering logic without creating new signal dependencies
       untracked(() => {
          if (this.chartRenderTimer) {
            clearTimeout(this.chartRenderTimer);
          }
          this.chartRenderTimer = setTimeout(() => {
              this.chartRenderTimer = null;
              if (mode === 'annual') this.renderBarChart();
              else this.renderPieChart();
          }, 0);
       });

       onCleanup(() => {
         if (this.chartRenderTimer) {
           clearTimeout(this.chartRenderTimer);
           this.chartRenderTimer = null;
         }
       });
    });
  }

  setUtility(type: UtilityType) {
    this.selectedUtility.set(type);
  }

  getUtilityColorBg() {
    switch(this.selectedUtility()) {
      case 'luz': return 'bg-warning';
      case 'agua': return 'bg-accent';
      case 'gas': return 'bg-danger';
    }
  }
  
  getUtilityColorText() {
    switch(this.selectedUtility()) {
      case 'luz': return 'text-warning';
      case 'agua': return 'text-accent';
      case 'gas': return 'text-danger';
    }
  }

  getUnit() {
     return this.selectedUtility() === 'luz' ? 'kWh' : 'm³';
  }

  // --- D3 CHART RENDERING ---
  
  renderBarChart() {
    if (!this.barChartRef) return;
    const data = this.annualData();
    const element = this.barChartRef.nativeElement;
    const isDark = this.themeService?.isDarkMode() ?? false;
    
    d3.select(element).selectAll('*').remove();

    const margin = { top: 20, right: 20, bottom: 30, left: 55 };
    const width = element.clientWidth - margin.left - margin.right;
    const height = element.clientHeight - margin.top - margin.bottom;

    if (width <= 0 || height <= 0) return;

    const svg = d3.select(element)
      .append('svg')
      .attr('width', width + margin.left + margin.right)
      .attr('height', height + margin.top + margin.bottom)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const axisColor = isDark ? '#94a3b8' : '#64748b';
    const domainColor = isDark ? '#334155' : '#cbd5e1';

    // X Axis
    const x = d3.scaleBand()
      .range([0, width])
      .domain(data.map(d => d.label))
      .padding(0.3);

    const xAxis = svg.append('g')
      .attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(x));
    xAxis.selectAll('text')
      .style('fill', axisColor)
      .style('opacity', 0.85)
      .style('font-size', '10px');
    xAxis.selectAll('.domain, .tick line').style('stroke', domainColor);

    // Y Axis
    const maxVal = d3.max(data, (d:any) => d.cost) as number || 1000;
    const y = d3.scaleLinear()
      .domain([0, maxVal * 1.1])
      .range([height, 0]);

    const yAxis = svg.append('g')
      .call(d3.axisLeft(y).ticks(5).tickFormat((d: any) => {
        const val = Number(d) || 0;
        return val >= 1000 ? `R$${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : `R$${val.toFixed(0)}`;
      }));
    yAxis.selectAll('text')
      .style('fill', axisColor)
      .style('opacity', 0.85)
      .style('font-size', '10px');
    yAxis.selectAll('.domain, .tick line').style('stroke', domainColor);

    // Grid
    const grid = svg.append('g')
      .attr('class', 'grid')
      .attr('opacity', isDark ? 0.15 : 0.1)
      .call(d3.axisLeft(y).tickSize(-width).tickFormat(() => ''));
    grid.selectAll('line').style('stroke', domainColor);
    grid.select('.domain').remove();

    let barColor = '#f59e0b'; // Luz
    if (this.selectedUtility() === 'agua') barColor = '#3b82f6';
    if (this.selectedUtility() === 'gas') barColor = '#ef4444';

    svg.selectAll('mybar')
      .data(data)
      .enter()
      .append('rect')
      .attr('x', (d:any) => x(d.label)!)
      .attr('y', (d:any) => y(d.cost))
      .attr('width', x.bandwidth())
      .attr('height', (d:any) => height - y(d.cost))
      .attr('fill', barColor)
      .attr('rx', 4)
      .attr('opacity', 0.85)
      .on('mouseover', function(this: SVGRectElement) { d3.select(this).attr('opacity', 1); })
      .on('mouseout', function(this: SVGRectElement) { d3.select(this).attr('opacity', 0.85); });
      
    // Labels
    svg.selectAll('.text')
      .data(data)
      .enter()
      .append('text')
      .attr('x', (d: any) => x(d.label)! + x.bandwidth() / 2)
      .attr('y', (d: any) => y(d.cost) - 5)
      .attr('text-anchor', 'middle')
      .text((d: any) => {
        if (d.cost <= 0) return '';
        return d.cost >= 1000 ? `${(d.cost / 1000).toFixed(1)}k` : `${d.cost.toFixed(0)}`;
      })
      .style('font-size', '10px')
      .style('fill', axisColor);
  }

  renderPieChart() {
    if (!this.pieChartRef) return;
    const element = this.pieChartRef.nativeElement;
    const isDark = this.themeService?.isDarkMode() ?? false;
    d3.select(element).selectAll('*').remove();
    
    const m = this.monthlyMetrics();
    // Data for Pie
    const data = [
       { label: 'Lojistas', value: m.tenantsCost, color: '#10b981' }, // Success/Green
       { label: 'Comum', value: m.commonAreaCost, color: '#94a3b8' }, // Slate
       { label: 'AC', value: m.acCost, color: '#60a5fa' } // Blue
    ].filter(d => d.value > 0);

    const width = 250;
    const height = 250;
    const margin = 20;

    if (data.length === 0) return;

    const radius = Math.min(width, height) / 2 - margin;

    const svg = d3.select(element)
      .append("svg")
      .attr("width", width)
      .attr("height", height)
      .append("g")
      .attr("transform", `translate(${width/2},${height/2})`);

    const pie = d3.pie<any>().value((d: any) => d.value).sort(null);
    const data_ready = pie(data);

    const arc = d3.arc<any>().innerRadius(radius * 0.5).outerRadius(radius * 0.8); // Donut
    const arcHover = d3.arc<any>().innerRadius(radius * 0.5).outerRadius(radius * 0.9);

    svg.selectAll('allSlices')
      .data(data_ready)
      .enter()
      .append('path')
      .attr('d', arc)
      .attr('fill', (d: any) => d.data.color)
      .attr("stroke", isDark ? "#0f172a" : "white")
      .style("stroke-width", "2px")
      .style("opacity", 0.9)
      .on('mouseover', function(this: SVGPathElement) {
         d3.select(this).transition().duration(200).attr('d', arcHover);
      })
      .on('mouseout', function(this: SVGPathElement) {
         d3.select(this).transition().duration(200).attr('d', arc);
      });

    // Center Text (Total)
    svg.append("text")
       .attr("text-anchor", "middle")
       .attr("dy", "-0.2em")
       .text("Total")
       .style("font-size", "10px")
       .style("fill", "#94a3b8")
       .style("text-transform", "uppercase");
    
    const totalLabel = m.totalBill >= 1000
      ? `R$ ${(m.totalBill / 1000).toFixed(1)}k`
      : `R$ ${m.totalBill.toFixed(0)}`;

    svg.append("text")
       .attr("text-anchor", "middle")
       .attr("dy", "1em")
       .text(totalLabel)
       .style("font-size", "14px")
       .style("font-weight", "bold")
       .style("fill", isDark ? "#f1f5f9" : "#334155");
  }
}