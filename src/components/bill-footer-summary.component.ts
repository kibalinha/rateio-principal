import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { UtilityType } from '../models';
import { ReconciliationBalanceResult } from '../services/apportionment-engine.service';

@Component({
  selector: 'app-bill-footer-summary',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe],
  template: `
          <div class="rounded-xl overflow-hidden border border-orange-200 dark:border-orange-900/60 shadow-sm font-sans animate-fade-in">
             @if (isOverMetered) {
               <div class="bg-red-600 text-white px-4 py-2.5 text-xs md:text-sm flex flex-wrap items-center justify-between gap-2 border-b border-red-700" role="alert">
                 <span class="font-bold">⚠️ Alerta de Sobremedição: Lojistas + AC ultrapassaram a fatura da concessionária.</span>
                 <span class="font-mono font-semibold">
                   Excedente: {{ overMeteringConsumption | number:'1.0-4' }} {{ unit }} ({{ overMeteringCost | currency:'BRL' }})
                 </span>
               </div>
             }
             <!-- Compact Mobile Summary -->
             <div class="md:hidden p-4 bg-orange-50 dark:bg-orange-950/60 space-y-2.5">
                <div class="flex justify-between items-center text-sm">
                   <div class="flex flex-col">
                     <span class="font-bold text-orange-900 dark:text-orange-200">Áreas Comuns</span>
                     <span class="text-[10px] text-orange-700 dark:text-orange-400 font-mono">{{ commonAreaConsumption | number:'1.0-4' }} {{ unit }} ({{ commonAreaPct }}%)</span>
                   </div>
                   <span class="font-mono font-bold text-orange-800 dark:text-orange-300">{{ commonAreaCost | currency:'BRL' }}</span>
                </div>
                @if(utilityType !== 'gas') {
                  <div class="flex justify-between items-center text-sm pt-2 border-t border-orange-200/60 dark:border-orange-900/40">
                     <div class="flex flex-col">
                       <span class="font-bold text-orange-900 dark:text-orange-200">Ar Condicionado</span>
                       <span class="text-[10px] text-orange-700 dark:text-orange-400 font-mono">{{ airConditioningConsumption | number:'1.0-4' }} {{ unit }} ({{ airConditioningPct }}%)</span>
                     </div>
                     <span class="font-mono font-bold text-orange-800 dark:text-orange-300">{{ airConditioningCost | currency:'BRL' }}</span>
                  </div>
                }
                <div class="flex justify-between items-center text-sm pt-2 border-t border-orange-200/60 dark:border-orange-900/40">
                   <div>
                     <span class="font-bold text-orange-900 dark:text-orange-200">Valor SAP (Lojistas)</span>
                     <span class="text-[10px] text-orange-700 dark:text-orange-400 font-mono block">{{ totalDistributedConsumption | number:'1.0-4' }} {{ unit }} ({{ distributedPct }}%)</span>
                     @if (excludedSapCost > 0) {
                       <span class="text-[10px] text-amber-700 dark:text-amber-400 block font-semibold">
                         ({{ excludedSapCount }} loja(s) fora do SAP transferidas para Área Comum: {{ excludedSapCost | currency:'BRL' }})
                       </span>
                     }
                   </div>
                   <span class="font-mono font-bold text-orange-800 dark:text-orange-300">{{ totalDistributedCost | currency:'BRL' }}</span>
                </div>
                @if (reconciliationBalance; as rec) {
                  @if (rec.needsAdjustmentLine) {
                    <div class="pt-2 border-t border-orange-200/60 dark:border-orange-900/40">
                      <div class="px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2"
                           [class]="rec.isBalanced
                             ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                             : 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-200'">
                        <div class="min-w-0">
                          <span class="font-bold block">Conciliação & Ajuste de Centavos (Administração)</span>
                          <span class="text-[10px] font-medium opacity-85 block">{{ rec.diffCents }} centavo(s) atribuído(s) à Administração</span>
                        </div>
                        <span class="font-mono font-bold shrink-0">{{ rec.suggestedAdminAdjustment | currency:'BRL' }}</span>
                      </div>
                    </div>
                  } @else {
                    <div class="pt-2 border-t border-orange-200/60 dark:border-orange-900/40">
                      <div class="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold flex items-center gap-1.5">
                        <span>✓ Conciliação exata com a concessionária (R$ 0,00 de resíduo)</span>
                      </div>
                    </div>
                  }
                }
             </div>

             <!-- Full Desktop Summary (Keep existing layout for desktop) -->
             <div class="hidden md:block">
                <!-- 1. Áreas Comuns Row -->
                <div class="bg-orange-600 text-white grid grid-cols-1 md:grid-cols-12 items-center p-3 border-b border-orange-700">
                    <div class="md:col-span-6 font-bold text-right pr-4 text-sm uppercase tracking-wide">
                      Áreas Comuns
                    </div>
                    <div class="md:col-span-3 text-right pr-4">
                      <div class="font-mono font-bold text-lg leading-tight">{{ commonAreaCost | currency:'BRL' }}</div>
                      <div class="text-xs opacity-80">{{ commonAreaPct }}%</div>
                    </div>
                    <div class="md:col-span-3 text-right font-mono text-sm pl-4 border-l border-orange-500">
                      {{ commonAreaConsumption | number:'1.0-4' }} {{ unit }}
                    </div>
                </div>

                <!-- 2. Ar Condicionado Row -->
                @if(utilityType !== 'gas') {
                  <div class="bg-orange-200 dark:bg-orange-950/70 text-orange-900 dark:text-orange-100 grid grid-cols-1 md:grid-cols-12 items-center p-3 border-b border-orange-300 dark:border-orange-900">
                      <div class="md:col-span-6 font-bold text-right pr-4 text-sm uppercase tracking-wide">
                        Ar Condicionado
                      </div>
                      <div class="md:col-span-3 text-right pr-4">
                        <div class="font-mono font-bold text-lg leading-tight">{{ airConditioningCost | currency:'BRL' }}</div>
                        <div class="text-xs opacity-70">{{ airConditioningPct }}%</div>
                      </div>
                      <div class="md:col-span-3 text-right pl-4 border-l border-orange-300 dark:border-orange-900">
                        <div class="flex items-center justify-end gap-2">
                          <label class="text-[10px] uppercase font-bold opacity-60">Consumo:</label>
                          <input type="text" inputmode="decimal"
                              [value]="acConsumptionFormatted"
                              (input)="acInput.emit($event)"
                              (blur)="acBlur.emit($event)"
                              [disabled]="!canConfigure"
                              class="w-28 px-2 py-1 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-orange-300 dark:border-orange-800 rounded text-right font-mono focus:ring-1 focus:ring-orange-500 disabled:bg-transparent disabled:border-transparent"
                              placeholder="0">
                            <span class="text-xs font-mono">{{ unit }}</span>
                        </div>
                      </div>
                  </div>
                }

                <!-- 3. Valor SAP Row -->
                <div class="bg-orange-700 text-white grid grid-cols-1 md:grid-cols-12 items-center p-3"
                     [class.border-b]="!!reconciliationBalance"
                     [class.border-orange-800]="!!reconciliationBalance">
                    <div class="md:col-span-6 text-right pr-4">
                      <div class="font-bold text-sm uppercase tracking-wide">Valor SAP — Incorridos (Lojistas)</div>
                      @if (excludedSapCost > 0) {
                        <div class="text-[11px] text-orange-200">
                          {{ excludedSapCount }} loja(s) fora do SAP transferidas para Área Comum ({{ excludedSapCost | currency:'BRL' }})
                        </div>
                      }
                    </div>
                    <div class="md:col-span-3 text-right pr-4">
                      <div class="font-mono font-bold text-xl leading-tight text-white">{{ totalDistributedCost | currency:'BRL' }}</div>
                      <div class="text-xs opacity-80">{{ distributedPct }}%</div>
                    </div>
                    <div class="md:col-span-3 text-right font-mono text-sm pl-4 border-l border-orange-600">
                      {{ totalDistributedConsumption | number:'1.0-4' }} {{ unit }}
                    </div>
                </div>

                <!-- 4. Conciliação & Ajuste de Centavos (Administração) -->
                @if (reconciliationBalance; as rec) {
                  @if (rec.needsAdjustmentLine) {
                    <div class="grid grid-cols-1 md:grid-cols-12 items-center px-3 py-2.5 text-xs transition-colors"
                         [class]="rec.isBalanced
                           ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200'
                           : 'bg-amber-100 dark:bg-amber-950/70 text-amber-950 dark:text-amber-200'">
                      <div class="md:col-span-6 text-right pr-4">
                        <div class="font-bold uppercase tracking-wide">Conciliação & Ajuste de Centavos (Administração)</div>
                        <div class="text-[11px] opacity-85">{{ rec.diffCents }} centavo(s) atribuído(s) à Administração</div>
                      </div>
                      <div class="md:col-span-3 text-right pr-4">
                        <div class="font-mono font-bold text-base leading-tight">{{ rec.suggestedAdminAdjustment | currency:'BRL' }}</div>
                      </div>
                      <div class="md:col-span-3 text-right pl-4 border-l"
                           [class]="rec.isBalanced ? 'border-emerald-200 dark:border-emerald-800' : 'border-amber-300 dark:border-amber-800'">
                        <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase font-mono"
                              [class]="rec.isBalanced
                                ? 'bg-emerald-200/80 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200'
                                : 'bg-amber-300 dark:bg-amber-800 text-amber-950 dark:text-amber-100'">
                          {{ rec.isBalanced ? 'Dentro da tolerância' : 'Conferir resíduo' }}
                        </span>
                      </div>
                    </div>
                  } @else {
                    <div class="bg-slate-50 dark:bg-slate-900/90 px-4 py-2 flex items-center justify-end gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                      <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-200 dark:border-emerald-800 font-bold text-[11px]">
                        ✓ Conciliação exata com a concessionária (R$ 0,00 de resíduo)
                      </span>
                    </div>
                  }
                }
             </div>
          </div>
  `
})
export class BillFooterSummaryComponent {
  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) unit = 'kWh';
  @Input({ required: true }) commonAreaConsumption = 0;
  @Input({ required: true }) commonAreaCost = 0;
  @Input({ required: true }) commonAreaPct = '0.0';
  @Input() isOverMetered = false;
  @Input() overMeteringConsumption = 0;
  @Input() overMeteringCost = 0;
  @Input({ required: true }) airConditioningConsumption = 0;
  @Input({ required: true }) airConditioningCost = 0;
  @Input({ required: true }) airConditioningPct = '0.0';
  @Input({ required: true }) totalDistributedConsumption = 0;
  @Input({ required: true }) totalDistributedCost = 0;
  @Input({ required: true }) distributedPct = '0.0';
  @Input({ required: true }) excludedSapCost = 0;
  @Input({ required: true }) excludedSapCount = 0;
  @Input({ required: true }) acConsumptionFormatted = '';
  @Input({ required: true }) canConfigure = false;
  @Input() reconciliationBalance: ReconciliationBalanceResult | null = null;

  @Output() acInput = new EventEmitter<Event>();
  @Output() acBlur = new EventEmitter<Event>();
}
