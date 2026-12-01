import { Component, ElementRef, EventEmitter, HostListener, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Store, StoreAlertInfo, StoreStatusFilter } from '../models';
import { formatMonthLabel } from '../services/store-report.helpers';

@Component({
  selector: 'app-store-report-selector',
  standalone: true,
  imports: [CommonModule],
  template: `
      <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-4 transition-colors">
        
        <!-- Header & Status Tabs -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 class="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2">
              <span class="text-xl">🏪</span> Relatório Individual por Loja
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pesquise pelo nome, código LUC ou contrato e identifique anomalias de consumo
            </p>
          </div>

          <!-- Status Filter Tabs -->
          <div class="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl self-start sm:self-auto">
            <button 
              type="button"
              (click)="statusFilterChange.emit('active')"
              [class]="statusFilter === 'active' 
                ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-xs font-bold' 
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'"
              class="px-3 py-1.5 text-xs rounded-lg transition-all flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span>Ativas ({{ activeCount }})</span>
            </button>

            <!-- Alert filter button -->
            <button 
              type="button"
              (click)="statusFilterChange.emit('alert')"
              [class]="statusFilter === 'alert' 
                ? 'bg-rose-600 text-white shadow-xs font-bold' 
                : alertCount > 0 
                  ? 'text-rose-700 dark:text-rose-400 hover:text-rose-900 bg-rose-50/80 dark:bg-rose-950/40 font-bold border border-rose-200 dark:border-rose-800' 
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 font-medium'"
              class="px-3 py-1.5 text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer"
              [title]="'Filtrar lojas com alertas no período selecionado (' + formatMonth(startPeriod) + ' até ' + formatMonth(endPeriod) + ')'">
              <span class="w-2 h-2 rounded-full" [class]="statusFilter === 'alert' ? 'bg-white' : alertCount > 0 ? 'bg-rose-500 animate-pulse' : 'bg-slate-300'"></span>
              <span>⚠️ Com Alertas ({{ alertCount }})</span>
            </button>

            <button 
              type="button"
              (click)="statusFilterChange.emit('inactive')"
              [class]="statusFilter === 'inactive' 
                ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 shadow-xs font-bold' 
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'"
              class="px-3 py-1.5 text-xs rounded-lg transition-all flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-slate-400"></span>
              <span>Inativas ({{ inactiveCount }})</span>
            </button>

            <button 
              type="button"
              (click)="statusFilterChange.emit('all')"
              [class]="statusFilter === 'all' 
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs font-bold' 
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'"
              class="px-3 py-1.5 text-xs rounded-lg transition-all flex items-center gap-1.5">
              <span>Todas ({{ totalCount }})</span>
            </button>
          </div>
        </div>

        <!-- Search Input & Quick Controls Row -->
        <div class="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
          
          <!-- Text Input to search and filter stores by Name, LUC or Contrato -->
          <div class="relative flex-1">
            <div class="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path>
              </svg>
            </div>
            
            <input 
              type="text" 
              [value]="searchQuery" 
              (input)="onSearchInput($event)"
              (focus)="dropdownOpenChange.emit(true)"
              placeholder="Escreva a loja (nome, LUC ou contrato: ex: Madeiro, 1020, 444)..." 
              class="w-full pl-10 pr-24 py-2.5 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100/60 dark:hover:bg-slate-750 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-slate-400 dark:focus:border-slate-500 text-slate-800 dark:text-slate-100 text-sm rounded-xl outline-none transition-all placeholder:text-slate-400 dark:placeholder:text-slate-500 font-medium"
            />

            <!-- Clear & Count indicator -->
            <div class="absolute inset-y-0 right-0 pr-2.5 flex items-center gap-1.5">
              @if (searchQuery) {
                <button 
                  type="button" 
                  (click)="searchQueryChange.emit('')" 
                  title="Limpar busca"
                  class="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors">
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path>
                  </svg>
                </button>
              }
              <button 
                type="button" 
                (click)="dropdownOpenChange.emit(!isDropdownOpen)"
                class="px-2 py-1 text-xs font-semibold bg-slate-200/80 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-650 text-slate-700 dark:text-slate-200 rounded-lg flex items-center gap-1 transition-colors"
                title="Abrir/Fechar lista suspensa">
                <span>{{ filteredStores.length }}</span>
                <span class="text-[10px]">{{ isDropdownOpen ? '▲' : '▼' }}</span>
              </button>
            </div>

            <!-- Floating Searchable Dropdown List -->
            @if (isDropdownOpen) {
              <div class="absolute z-40 left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden max-h-80 flex flex-col">
                <div class="p-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
                  <span>{{ filteredStores.length }} loja(s) encontrada(s)</span>
                  <button type="button" (click)="dropdownOpenChange.emit(false)" class="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 font-semibold text-xs">
                    ✕ Fechar
                  </button>
                </div>
                
                <div class="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 flex-1">
                  @for (store of filteredStores; track store.id) {
                    <div 
                      (click)="storeSelect.emit(store.id)" 
                      [class.bg-teal-50]="store.id === selectedStoreId"
                      [class.dark:bg-teal-950/40]="store.id === selectedStoreId"
                      [class.border-l-4]="store.id === selectedStoreId"
                      [class.border-l-teal-600]="store.id === selectedStoreId"
                      class="p-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors flex items-center justify-between gap-3 text-left">
                      
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2">
                          <span class="font-bold text-slate-800 dark:text-slate-100 text-sm truncate">{{ store.name }}</span>
                          @if (store.active === false) {
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">Inativa</span>
                          } @else {
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">Ativa</span>
                          }

                          <!-- Alert badge in dropdown list item -->
                          @if (storeAlertsMap[store.id]; as alert) {
                            @if (alert.hasAlert) {
                              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold border flex items-center gap-0.5"
                                [class]="alert.severity === 'critical' ? 'bg-rose-100 text-rose-800 border-rose-300' : 'bg-amber-100 text-amber-800 border-amber-300'">
                                <span>{{ alert.badgeText }}</span>
                              </span>
                            }
                          }
                        </div>
                        <div class="flex items-center gap-2 mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                          <span class="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-700 dark:text-slate-300 font-semibold">LUC: {{ store.luc }}</span>
                          @if (store.contrato) {
                            <span>•</span>
                            <span class="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-700 dark:text-slate-300">Contrato: {{ store.contrato }}</span>
                          }
                          @if (store.deactivatedAt) {
                            <span>•</span>
                            <span class="text-slate-400 dark:text-slate-500 text-[11px]">Desativada em: {{ store.deactivatedAt }}</span>
                          }
                        </div>
                      </div>

                      <div class="flex items-center gap-1 text-xs shrink-0">
                        @if (store.usesLuz) { <span title="Usa Luz">⚡</span> }
                        @if (store.usesAgua) { <span title="Usa Água">💧</span> }
                        @if (store.usesGas) { <span title="Usa Gás">🔥</span> }
                        @if (store.id === selectedStoreId) {
                          <span class="text-teal-600 font-bold ml-2">✓ Selecionada</span>
                        }
                      </div>

                    </div>
                  } @empty {
                    <div class="p-6 text-center text-slate-400 text-xs italic">
                      Nenhuma loja encontrada para o filtro atual.
                      @if (searchQuery) {
                        <div class="mt-2">
                          <button type="button" (click)="searchQueryChange.emit('')" class="text-teal-600 font-semibold underline cursor-pointer">
                            Limpar busca "{{ searchQuery }}"
                          </button>
                        </div>
                      }
                    </div>
                  }
                </div>
              </div>
            }
          </div>

          <!-- Quick Navigation Previous / Next Store -->
          <div class="flex items-center gap-1.5 shrink-0">
            <button 
              type="button"
              (click)="previousStore.emit()" 
              [disabled]="currentStoreIndex <= 0"
              title="Loja Anterior na lista"
              class="px-3 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:pointer-events-none border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1">
              <span>◀</span>
              <span class="hidden sm:inline">Anterior</span>
            </button>

            <!-- Store index counter -->
            <div class="px-2.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl whitespace-nowrap">
              @if (filteredStores.length > 0 && currentStoreIndex >= 0) {
                <span>{{ currentStoreIndex + 1 }} de {{ filteredStores.length }}</span>
              } @else {
                <span>0 lojas</span>
              }
            </div>

            <button 
              type="button"
              (click)="nextStore.emit()" 
              [disabled]="currentStoreIndex >= filteredStores.length - 1 || currentStoreIndex < 0"
              title="Próxima Loja na lista"
              class="px-3 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 disabled:pointer-events-none border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1">
              <span class="hidden sm:inline">Próxima</span>
              <span>▶</span>
            </button>
          </div>

          <!-- Utility Filter Checkbox -->
          <div class="flex items-center gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shrink-0">
            <input 
              type="checkbox" 
              id="filterByUtility" 
              [checked]="onlyWithUtility" 
              (change)="toggleOnlyWithUtility.emit()"
              class="rounded text-teal-600 focus:ring-teal-500 cursor-pointer"
            />
            <label for="filterByUtility" class="text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              Apenas com {{ utilityLabel }}
            </label>
          </div>

        </div>

      </div>
  `
})
export class StoreReportSelectorComponent {
  @Input({ required: true }) statusFilter!: StoreStatusFilter;
  @Input({ required: true }) activeCount!: number;
  @Input({ required: true }) alertCount!: number;
  @Input({ required: true }) inactiveCount!: number;
  @Input({ required: true }) totalCount!: number;
  @Input({ required: true }) startPeriod!: string;
  @Input({ required: true }) endPeriod!: string;
  @Input({ required: true }) searchQuery!: string;
  @Input({ required: true }) isDropdownOpen!: boolean;
  @Input({ required: true }) filteredStores!: Store[];
  @Input({ required: true }) selectedStoreId!: string;
  @Input({ required: true }) currentStoreIndex!: number;
  @Input({ required: true }) storeAlertsMap!: Record<string, StoreAlertInfo>;
  @Input({ required: true }) onlyWithUtility!: boolean;
  @Input({ required: true }) utilityLabel!: string;

  @Output() statusFilterChange = new EventEmitter<StoreStatusFilter>();
  @Output() searchQueryChange = new EventEmitter<string>();
  @Output() dropdownOpenChange = new EventEmitter<boolean>();
  @Output() storeSelect = new EventEmitter<string>();
  @Output() previousStore = new EventEmitter<void>();
  @Output() nextStore = new EventEmitter<void>();
  @Output() toggleOnlyWithUtility = new EventEmitter<void>();

  private elRef = inject(ElementRef<HTMLElement>);

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (this.isDropdownOpen && !this.elRef.nativeElement.contains(event.target as Node)) {
      this.dropdownOpenChange.emit(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isDropdownOpen) {
      this.dropdownOpenChange.emit(false);
    }
  }

  formatMonth(period: string): string {
    return formatMonthLabel(period);
  }

  onSearchInput(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    this.searchQueryChange.emit(val);
    this.dropdownOpenChange.emit(true);
  }
}
