import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe, UpperCasePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CostItem, UtilityType } from '../models';
import { computeGasDistributionStats } from '../services/bill-table.helpers';
import { formatPtBrInput } from '../services/apportionment-engine.service';

export type LuzConsumptionMap = {
  bss1: number;
  bss2: number;
  bss3: number;
  bss4: number;
};

@Component({
  selector: 'app-bill-utility-config',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DecimalPipe, UpperCasePipe],
  template: `
    <!-- Utility Config Card -->
    <div class="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden transition-colors">

      <!-- Mobile Toggle Header for Config -->
      <button type="button" (click)="toggleConfig.emit()" class="w-full md:hidden flex justify-between items-center p-4 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800">
         <h2 class="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2">
           <span class="p-1 rounded bg-slate-200 dark:bg-slate-700 text-xs">⚙️</span> Configuração
         </h2>
         <svg class="w-5 h-5 text-slate-500 dark:text-slate-400 transform transition-transform" [class.rotate-180]="isConfigOpen" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
         </svg>
      </button>

      <!-- Config Content -->
      <div [class.hidden]="!isConfigOpen && isMobile" class="p-6 md:block space-y-6">

        <!-- Selector -->
        <div>
          <label class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Tipo de Despesa</label>
          <div class="flex rounded-md shadow-sm" role="group">
            <button type="button" (click)="utilityChange.emit('luz')"
              [class]="utilityType === 'luz' ? 'bg-teal-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'"
              class="flex-1 px-2 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-l-lg focus:z-10 focus:ring-2 focus:ring-teal-500 transition-colors">
              ⚡ Luz
            </button>
            <button type="button" (click)="utilityChange.emit('agua')"
              [class]="utilityType === 'agua' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'"
              class="flex-1 px-2 py-2 text-sm font-medium border-t border-b border-slate-300 dark:border-slate-700 focus:z-10 focus:ring-2 focus:ring-blue-500 transition-colors">
              💧 Água
            </button>
            <button type="button" (click)="utilityChange.emit('gas')"
              [class]="utilityType === 'gas' ? 'bg-red-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'"
              class="flex-1 px-2 py-2 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-r-lg focus:z-10 focus:ring-2 focus:ring-red-500 transition-colors">
              🔥 Gás
            </button>
          </div>
        </div>

        <!-- DETAILED FORM -->
        <div class="animate-fade-in space-y-6">
          <!-- Section 1: Dynamic Costs Breakdown -->
          <div class="space-y-3 p-4 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700">
            <div class="flex justify-between items-center border-b border-slate-200 dark:border-slate-700 pb-2 mb-2">
              <h3 class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Custos (R$)</h3>
              @if (canConfigure) {
                <button type="button" (click)="addCostItem.emit()" class="text-xs flex items-center gap-1 text-accent font-medium hover:text-blue-700 transition-colors cursor-pointer">
                  <span>+ Item</span>
                </button>
              } @else if (!canConfigureBill) {
                <span class="text-[10px] text-slate-400 dark:text-slate-500 font-medium flex items-center gap-1" title="Apenas o Administrador pode alterar custos">
                  <span>🔒 Somente Admin</span>
                </span>
              }
            </div>

            <div class="space-y-2 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
              @for (item of costItems; track item.id) {
                <div class="flex items-center gap-2 group animate-fade-in">
                  <input type="text"
                    [ngModel]="item.name"
                    (ngModelChange)="updateItemName.emit({ id: item.id, name: $event })"
                    [disabled]="!canConfigure"
                    class="w-full px-2 py-1 text-xs border border-transparent bg-transparent hover:bg-white dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600 focus:bg-white dark:focus:bg-slate-700 focus:border-accent rounded transition-colors text-slate-700 dark:text-slate-200 disabled:opacity-75"
                    placeholder="Nome">

                  <input type="number"
                    step="0.01"
                    [ngModel]="item.value"
                    (ngModelChange)="updateItemValue.emit({ id: item.id, value: $event })"
                    [disabled]="!canConfigure"
                    class="w-24 px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded text-right font-mono focus:ring-1 focus:ring-warning bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:bg-slate-100 dark:disabled:bg-slate-900"
                    placeholder="0.00">

                  @if (canConfigure) {
                    <button type="button" (click)="removeCostItem.emit(item.id)"
                      aria-label="Remover item de custo"
                      class="p-1 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors md:opacity-0 group-hover:opacity-100 cursor-pointer">
                      ×
                    </button>
                  }
                </div>
              }
            </div>

            <div class="pt-2 mt-2 border-t border-slate-200 dark:border-slate-700 flex justify-end">
                <span class="text-xs text-slate-500 dark:text-slate-400 mr-2">Subtotal:</span>
                <span class="text-sm font-mono font-bold text-slate-700 dark:text-slate-200">{{ totalBillAmount | currency:'BRL' }}</span>
            </div>
          </div>

          <!-- Section 2: Consumption Inputs -->
          <div class="space-y-3 p-4 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200 dark:border-slate-700">
            <div class="flex justify-between items-center border-b border-slate-200 dark:border-slate-700 pb-1 mb-2">
              <h3 class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                @if(utilityType === 'luz') { Entrada (kWh) } @else { Consumo (m³) }
              </h3>
              @if (!canConfigureBill) {
                <span class="text-[10px] text-slate-400 dark:text-slate-500 font-medium flex items-center gap-1" title="Apenas o Administrador pode alterar o consumo da concessionária">
                  <span>🔒 Somente Admin</span>
                </span>
              }
            </div>

            @if (utilityType === 'luz') {
              <div class="grid grid-cols-1 gap-2">
                @for (key of luzBssKeys; track key) {
                  <div class="flex items-center gap-2">
                     <label class="text-xs text-slate-600 dark:text-slate-300 w-1/2 uppercase">{{ key }}</label>
                     <input type="text" inputmode="decimal" [disabled]="!canConfigure"
                     [value]="formatPtBr(luzConsumption[key])"
                     (input)="luzConsInput.emit({ key: key, event: $event })"
                     (blur)="luzConsBlur.emit({ key: key, event: $event })"
                     class="w-1/2 px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded text-right font-mono focus:ring-1 focus:ring-warning disabled:bg-slate-100 dark:disabled:bg-slate-900" placeholder="0">
                  </div>
                }
              </div>
            } @else if (utilityType === 'agua') {
              <div class="flex items-center gap-2">
                <label class="text-xs text-slate-600 dark:text-slate-300 w-1/2">Total Hidrômetro (m³)</label>
                <input type="text" inputmode="decimal" [disabled]="!canConfigure"
                [value]="formatPtBr(aguaTotalReading)"
                (input)="totalReadingInput.emit({ type: 'agua', event: $event })"
                (blur)="totalReadingBlur.emit({ type: 'agua', event: $event })"
                class="w-1/2 px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded text-right font-mono focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100 dark:disabled:bg-slate-900" placeholder="0">
              </div>
            } @else {
              <!-- Gás: Fatura Concessionária + Distribuição Automática -->
              <div class="space-y-3">
                <div class="flex items-center gap-2">
                  <label class="text-xs font-semibold text-slate-700 dark:text-slate-300 w-1/2">Fatura Concessionária (m³)</label>
                  <input type="text" inputmode="decimal" [disabled]="!canConfigure"
                  [value]="formatPtBr(gasTotalReading)"
                  (input)="totalReadingInput.emit({ type: 'gas', event: $event })"
                  (blur)="totalReadingBlur.emit({ type: 'gas', event: $event })"
                  class="w-1/2 px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded text-right font-mono font-bold focus:ring-1 focus:ring-red-500 disabled:bg-slate-100 dark:disabled:bg-slate-900" placeholder="0">
                </div>

                @if (gasDistributionStats; as gStats) {
                  <div class="p-2.5 rounded-lg border text-xs transition-colors"
                       [class]="gStats.isEnabled ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60' : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'">
                    <div class="flex items-center justify-between gap-2">
                      <label class="flex items-center gap-1.5 cursor-pointer font-bold text-[11px]"
                             [class]="gStats.isEnabled ? 'text-red-900 dark:text-red-300' : 'text-slate-600 dark:text-slate-400'">
                        <input type="checkbox"
                               [ngModel]="gasAutoDistribute"
                               (ngModelChange)="gasAutoDistributeChange.emit($event)"
                               [disabled]="!canConfigure"
                               class="rounded text-red-600 focus:ring-red-500 cursor-pointer">
                        <span>Rateio 100% Proporcional</span>
                      </label>
                      <span class="text-[10px] px-1.5 py-0.2 rounded font-bold"
                            [class]="gStats.isEnabled ? 'bg-red-200/80 dark:bg-red-900/80 text-red-900 dark:text-red-200' : 'bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400'">
                        {{ gStats.isEnabled ? 'Ativo' : 'Desativado' }}
                      </span>
                    </div>

                    @if (gStats.concessionaria > 0 && gStats.rawTotal > 0) {
                      <div class="mt-2 pt-2 border-t border-red-200/60 dark:border-red-900/40 space-y-1 font-mono text-[10px]">
                        <div class="flex justify-between text-slate-600 dark:text-slate-400">
                          <span>Medido em Campo:</span>
                          <strong class="text-slate-800 dark:text-slate-200">{{ gStats.rawTotal | number:'1.2-2' }} m³</strong>
                        </div>
                        <div class="flex justify-between text-slate-600 dark:text-slate-400">
                          <span>Fator Rateio (F):</span>
                          <strong class="text-red-700 dark:text-red-400">{{ gStats.factor | number:'1.4-4' }}x</strong>
                        </div>
                        <div class="flex justify-between text-slate-600 dark:text-slate-400">
                          <span>Diferença:</span>
                          <span [class]="gStats.diffM3 >= 0 ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-blue-700 dark:text-blue-400 font-semibold'">
                            {{ gStats.diffM3 > 0 ? '+' : '' }}{{ gStats.diffM3 | number:'1.2-2' }} m³ ({{ gStats.diffPct > 0 ? '+' : '' }}{{ gStats.diffPct | number:'1.1-1' }}%)
                          </span>
                        </div>
                      </div>
                    }
                  </div>
                }
              </div>
            }
          </div>
        </div>

        <!-- Summary Box -->
        <div class="p-4 bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-xl shadow-md border border-slate-700/80">
          <div class="flex items-center justify-between text-xs text-slate-400 font-medium mb-1">
            <span>Fatura Concessionária</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                  [class]="utilityType === 'luz' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : (utilityType === 'gas' ? 'bg-orange-500/20 text-orange-300 border border-orange-500/30' : 'bg-teal-500/20 text-teal-300 border border-teal-500/30')">
              {{ utilityType | uppercase }}
            </span>
          </div>
          <div class="flex justify-between items-baseline mb-2">
            <span class="text-xs text-slate-300">Custo Total:</span>
            <span class="font-mono text-base font-black text-white tabular-nums">{{ totalBillAmount | currency:'BRL' }}</span>
          </div>
          <div class="flex justify-between items-baseline mb-3 pb-3 border-b border-slate-700/80">
            <span class="text-xs text-slate-300">Consumo Total:</span>
            <span class="font-mono text-sm font-bold text-slate-200 tabular-nums">{{ totalConsumption | number:'1.0-4' }} {{ unit }}</span>
          </div>
          <div class="flex justify-between items-center bg-slate-950/60 p-2.5 rounded-lg border border-slate-800">
            <div class="flex flex-col">
              <span class="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Tarifa Unitária Efetiva</span>
              <span class="text-[10px] text-slate-500 font-mono">R$ por {{ unit }}</span>
            </div>
            <span class="font-black text-lg font-mono tabular-nums"
                  [class]="utilityType === 'luz' ? 'text-amber-400' : (utilityType === 'gas' ? 'text-orange-400' : 'text-teal-300')">
              {{ calculatedUnitPrice | currency:'BRL':'symbol':'1.6-6' }}
            </span>
          </div>
        </div>

      </div>
    </div>
  `
})
export class BillUtilityConfigComponent {
  readonly luzBssKeys: ReadonlyArray<keyof LuzConsumptionMap> = ['bss1', 'bss2', 'bss3', 'bss4'];

  @Input({ required: true }) isConfigOpen = false;
  @Input({ required: true }) isMobile = false;
  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) canConfigureBill = false;
  @Input({ required: true }) canConfigure = false;
  @Input({ required: true }) costItems: CostItem[] = [];
  @Input({ required: true }) totalBillAmount = 0;
  @Input({ required: true }) totalConsumption = 0;
  @Input({ required: true }) calculatedUnitPrice = 0;
  @Input({ required: true }) unit = 'kWh';
  @Input({ required: true }) luzConsumption: LuzConsumptionMap = { bss1: 0, bss2: 0, bss3: 0, bss4: 0 };
  @Input({ required: true }) aguaTotalReading = 0;
  @Input({ required: true }) gasTotalReading = 0;
  @Input({ required: true }) gasAutoDistribute = true;
  @Input() gasDistributionStats: ReturnType<typeof computeGasDistributionStats> | null = null;

  @Output() toggleConfig = new EventEmitter<void>();
  @Output() utilityChange = new EventEmitter<UtilityType>();
  @Output() addCostItem = new EventEmitter<void>();
  @Output() removeCostItem = new EventEmitter<string>();
  @Output() updateItemName = new EventEmitter<{ id: string; name: string }>();
  @Output() updateItemValue = new EventEmitter<{ id: string; value: number }>();
  @Output() luzConsInput = new EventEmitter<{ key: keyof LuzConsumptionMap; event: Event }>();
  @Output() luzConsBlur = new EventEmitter<{ key: keyof LuzConsumptionMap; event: Event }>();
  @Output() totalReadingInput = new EventEmitter<{ type: 'agua' | 'gas'; event: Event }>();
  @Output() totalReadingBlur = new EventEmitter<{ type: 'agua' | 'gas'; event: Event }>();
  @Output() gasAutoDistributeChange = new EventEmitter<boolean>();

  formatPtBr(value: number | null | undefined): string {
    return formatPtBrInput(value);
  }
}
