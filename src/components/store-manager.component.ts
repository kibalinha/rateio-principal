import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { StoreService, isStoreActiveInMonth, isStoreHiddenFromTech } from '../services/store.service';
import { AuthService } from '../services/auth.service';
import { IndexedDbService } from '../services/indexed-db.service';
import { HistoryService } from '../services/history.service';
import {
  Store,
  UtilityType as TabType,
  StoreStatusFilter as StatusFilter
} from '../models';
import {
  StoreManagerFormModalComponent,
  StoreManagerImportPanelComponent,
  StoreFormSavePayload
} from './store-manager-form-modal.component';
import { StoreManagerTableComponent } from './store-manager-table.component';

@Component({
  selector: 'app-store-manager',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    StoreManagerFormModalComponent,
    StoreManagerImportPanelComponent,
    StoreManagerTableComponent
  ],
  template: `
    <div class="space-y-6">

      <!-- Utility Tabs & Action Bar -->
      <div class="bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row justify-between items-center gap-4 transition-colors">
        <div class="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg w-full lg:w-auto overflow-x-auto max-w-full">
          <button type="button" (click)="setTab('luz')"
            [class]="activeTab() === 'luz' ? 'bg-white dark:bg-slate-700 text-warning shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 lg:flex-none px-3 sm:px-5 py-2 rounded-md text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer">
            <span>⚡</span> Lojas de Luz
          </button>
          <button type="button" (click)="setTab('agua')"
            [class]="activeTab() === 'agua' ? 'bg-white dark:bg-slate-700 text-accent shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 lg:flex-none px-3 sm:px-5 py-2 rounded-md text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer">
            <span>💧</span> Lojas de Água
          </button>
          <button type="button" (click)="setTab('gas')"
            [class]="activeTab() === 'gas' ? 'bg-white dark:bg-slate-700 text-danger shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'"
            class="flex-1 lg:flex-none px-3 sm:px-5 py-2 rounded-md text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer">
            <span>🔥</span> Lojas de Gás
          </button>
        </div>

        @if (authService.canManageStores()) {
          <div class="flex flex-wrap gap-2 w-full lg:w-auto">
            <button (click)="toggleImport()"
              [class]="showImport() ? 'bg-teal-700 text-white shadow-sm' : 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 border border-teal-300 dark:border-teal-700 hover:bg-teal-50 dark:hover:bg-slate-700'"
              class="flex-1 md:flex-none px-4 py-2 rounded-lg transition-colors font-semibold text-sm flex items-center justify-center gap-2 shadow-sm">
              <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <span>Subir Lista Mensal (LUC / Contrato)</span>
            </button>

            <button (click)="refreshStores()"
              title="Recarregar e sincronizar lista de lojas"
              class="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
              <span>🔄</span>
              <span class="hidden sm:inline">Atualizar</span>
            </button>

            <button (click)="toggleForm()"
              [class]="showForm() ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200' : 'bg-slate-800 dark:bg-teal-600 text-white hover:bg-slate-700 dark:hover:bg-teal-500'"
              class="flex-1 md:flex-none px-4 py-2 rounded-lg transition-colors font-medium text-sm flex items-center justify-center gap-2">
              @if (showForm()) { Cancelar } @else { + Adicionar Loja }
            </button>
          </div>
        }
      </div>

      <div class="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 p-6 transition-colors">

        <!-- Header & Quick Filters -->
        <div class="mb-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div class="min-w-0">
            <h2 class="text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2 flex-wrap">
              <span class="w-2.5 h-6 rounded" [class]="getTabColor()"></span>
              <span>Lojas de {{ getTabName() }}</span>
              @if (viewMode() === 'month') {
                <span class="text-xs bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-300 dark:border-teal-800 px-2 py-0.5 rounded font-mono font-bold">
                  📅 {{ consultationMonth() }}
                </span>
              } @else {
                <span class="text-xs bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800 px-2 py-0.5 rounded font-bold">
                  🌐 Catálogo Geral
                </span>
              }
              <span class="text-xs bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full font-bold ml-1">
                {{ activeCount() }} ativas
              </span>
              @if (inactiveCount() > 0) {
                <span class="text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded-full font-semibold">
                  {{ inactiveCount() }} inativas
                </span>
              }
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">
              @if (viewMode() === 'month') {
                Mostrando apenas as lojas vigentes no mês <strong>{{ consultationMonth() }}</strong>. Meses sem importação ficam em branco.
              } @else {
                Mostrando o catálogo geral de todas as lojas cadastradas no sistema.
              }
            </p>
          </div>

          <div class="flex flex-col sm:flex-row sm:items-center flex-wrap gap-3">
            <!-- Status Filter Pills -->
            <div class="flex flex-wrap bg-slate-100 dark:bg-slate-800 p-1 rounded-lg text-xs font-semibold w-full sm:w-auto gap-1">
              <button type="button" (click)="statusFilter.set('active')"
                [class]="statusFilter() === 'active' ? 'bg-white dark:bg-slate-700 text-emerald-800 dark:text-emerald-300 shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'"
                class="flex-1 sm:flex-none px-3 py-1.5 rounded-md transition-all whitespace-nowrap cursor-pointer">
                Ativas ({{ activeCount() }})
              </button>
              <button type="button" (click)="statusFilter.set('inactive')"
                [class]="statusFilter() === 'inactive' ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'"
                class="flex-1 sm:flex-none px-3 py-1.5 rounded-md transition-all whitespace-nowrap cursor-pointer">
                Inativas ({{ inactiveCount() }})
              </button>
              <button type="button" (click)="statusFilter.set('all')"
                [class]="statusFilter() === 'all' ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200 shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'"
                class="flex-1 sm:flex-none px-3 py-1.5 rounded-md transition-all whitespace-nowrap cursor-pointer">
                Todas ({{ totalUtilityCount() }})
              </button>
              <button type="button" (click)="statusFilter.set('hidden_tech')"
                [class]="statusFilter() === 'hidden_tech' ? 'bg-purple-600 text-white shadow-xs' : 'text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/50'"
                class="flex-1 sm:flex-none px-3 py-1.5 rounded-md transition-all whitespace-nowrap cursor-pointer"
                title="Lojas ocultas para o Técnico em Campo (permanecem ativas para ADM / SAP)">
                🙈 Só ADM ({{ hiddenFromTechCount() }})
              </button>
            </div>

            <!-- Busca Rápida -->
            <div class="w-full sm:w-56 xl:w-64 relative shrink-0">
              <input
                type="text"
                [ngModel]="searchTerm()"
                (ngModelChange)="searchTerm.set($event)"
                placeholder="Buscar LUC, Contrato, Nome..."
                class="w-full pl-8 pr-4 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-slate-400 outline-none bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:bg-white dark:focus:bg-slate-750 transition-all">
              <svg class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              @if (searchTerm()) {
                <button (click)="searchTerm.set('')" class="absolute right-2.5 top-1.5 text-slate-400 hover:text-slate-600 text-xs">✕</button>
              }
            </div>
          </div>
        </div>

        <!-- Ação em Lote: Ocultar/Exibir lojas filtradas do Técnico em Campo -->
        @if (authService.canManageStores() && searchTerm().trim() && filteredStores().length > 0) {
          <div class="mb-4 p-3 bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/70 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs animate-fade-in">
            <span class="text-purple-900 dark:text-purple-200 font-medium">
              <strong>{{ filteredStores().length }}</strong> loja(s) encontrada(s) para "{{ searchTerm() }}". Deseja ocultar do Técnico em Campo apenas em <strong>{{ getTabName() }}</strong> (mantendo no SAP/ADM)?
            </span>
            <div class="flex items-center gap-2">
              <button type="button" (click)="setFilteredHiddenFromTech(true)"
                class="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold transition-colors cursor-pointer shadow-xs">
                🙈 Só ADM em {{ getTabName() }} ({{ filteredStores().length }})
              </button>
              <button type="button" (click)="setFilteredHiddenFromTech(false)"
                class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-purple-800 dark:text-purple-200 border border-purple-300 dark:border-purple-700 font-bold transition-colors cursor-pointer">
                👁️ Téc. em {{ getTabName() }}
              </button>
            </div>
          </div>
        }

        <!-- SELETOR DE MÊS PARA CONSULTA MENSAL DE LOJAS -->
        <div class="mb-5 p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs">
          <div class="flex items-center gap-2.5 flex-wrap">
            <span class="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <span>📅</span>
              <span>Consultar Mês:</span>
            </span>

            <div class="flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg shadow-2xs overflow-hidden">
              <button type="button" (click)="prevMonth()" title="Mês anterior"
                class="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold transition-colors cursor-pointer border-r border-slate-200 dark:border-slate-700">
                ◀
              </button>
              <input
                type="month"
                [ngModel]="consultationMonth()"
                (ngModelChange)="onConsultationMonthChange($event)"
                class="px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100 bg-transparent outline-none cursor-pointer">
              <button type="button" (click)="nextMonth()" title="Próximo mês"
                class="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold transition-colors cursor-pointer border-l border-slate-200 dark:border-slate-700">
                ▶
              </button>
            </div>

            @if (viewMode() === 'month') {
              @if (hasListForSelectedMonth()) {
                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                  <span>✓</span> {{ activeCount() }} ativas @if (inactiveCount() > 0) { ({{ inactiveCount() }} inativas) } · {{ totalUtilityCount() }} no total
                </span>
                @if (authService.canManageStores() && totalUtilityCount() > 0) {
                  <button type="button" (click)="confirmClearMonthStores()"
                    class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-bold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer"
                    title="Apagar todas as lojas de {{ getTabName() }} deste mês ({{ consultationMonth() }})">
                    <span>🗑️</span>
                    <span>Apagar lojas de {{ consultationMonth() }} ({{ getTabName() }})</span>
                  </button>
                }
              } @else {
                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  <span>⚠️</span> Mês em branco (sem lista)
                </span>
              }
            }
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            @if (availableMonths().length > 0) {
              <span class="text-[10px] uppercase font-bold text-slate-400 dark:text-slate-500 hidden sm:inline">Meses disponíveis:</span>
              <div class="flex items-center gap-1 overflow-x-auto max-w-[280px]">
                @for (m of availableMonths().slice(0, 4); track m) {
                  <button type="button"
                    (click)="onConsultationMonthChange(m); viewMode.set('month')"
                    [class]="viewMode() === 'month' && consultationMonth() === m ? 'bg-teal-700 text-white font-bold shadow-2xs' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700'"
                    class="px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap">
                    {{ m }}
                  </button>
                }
              </div>
            }

            <button type="button"
              (click)="toggleViewMode()"
              [class]="viewMode() === 'all' ? 'bg-indigo-600 text-white font-bold shadow-xs' : 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-slate-800'"
              class="px-2.5 py-1 rounded-lg text-xs transition-colors font-medium cursor-pointer ml-1"
              title="Alternar entre ver mês selecionado ou ver cadastro geral de todas as lojas">
              {{ viewMode() === 'all' ? '📅 Ver por Mês' : '🌐 Todas (Geral)' }}
            </button>

            @if (viewMode() === 'all' && authService.canManageStores() && totalUtilityCount() > 0) {
              @if (orphanCountForTab() > 0) {
                <button type="button"
                  (click)="confirmPruneOrphanStores()"
                  class="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 font-bold text-[11px] transition-colors cursor-pointer"
                  title="Remove de {{ getTabName() }} (e do Catálogo Geral se não usada em outro serviço) lojas que não estão em nenhum mês">
                  🧹 Limpar {{ orphanCountForTab() }} sem mês
                </button>
              }
              <button type="button"
                (click)="confirmClearAllCatalog()"
                class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-bold text-[11px] transition-colors cursor-pointer"
                title="Zerar todo o Catálogo Geral de lojas">
                🗑️ Zerar Catálogo
              </button>
            }
          </div>
        </div>

        <!-- PAINEL DE IMPORTAÇÃO MENSAL -->
        <app-store-manager-import-panel
          [isOpen]="showImport()"
          [activeTab]="activeTab()"
          [tabName]="getTabName()"
          [initialMonth]="consultationMonth()"
          [availableMonths]="availableMonths()"
          (closePanel)="showImport.set(false)"
          (importCompleted)="onImportCompleted($event)" />

        <!-- FORMULÁRIO MANUAL E MODAL DE EXCLUSÃO -->
        <app-store-manager-form-modal
          [showForm]="showForm()"
          [editingStore]="editingStore()"
          [storeToDelete]="storeToDelete()"
          [activeTab]="activeTab()"
          [tabName]="getTabName()"
          [viewMode]="viewMode()"
          [consultationMonth]="consultationMonth()"
          (closeForm)="closeForm()"
          (saveStore)="onSaveStore($event)"
          (cancelDelete)="cancelRemoveStore()"
          (inactivateStore)="inactivateStore($event)"
          (unlinkUtility)="unlinkFromCurrentUtility($event)"
          (confirmDelete)="executeRemoveStore()" />

        <!-- TABELA DE LOJAS -->
        <app-store-manager-table
          [stores]="filteredStores()"
          [activeTab]="activeTab()"
          [tabName]="getTabName()"
          [viewMode]="viewMode()"
          [consultationMonth]="consultationMonth()"
          [searchTerm]="searchTerm()"
          [statusFilter]="statusFilter()"
          [hasListForSelectedMonth]="hasListForSelectedMonth()"
          [canManageStores]="authService.canManageStores()"
          (toggleHideFromTech)="toggleHideFromTech($event)"
          (editStore)="editStore($event)"
          (inactivateStore)="inactivateStore($event)"
          (reactivateStore)="reactivateStore($event)"
          (removeStore)="confirmRemoveStore($event)"
          (openImportForSelectedMonth)="openImportForSelectedMonth()"
          (openForm)="toggleForm()"
          (loadDemoStores)="loadDemoStores()"
          (refreshStores)="refreshStores()" />
      </div>
    </div>
  `,
  styles: [`
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(-8px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .animate-fade-in {
      animation: fadeIn 0.25s ease-out;
    }
  `]
})
export class StoreManagerComponent {
  storeService = inject(StoreService);
  historyService = inject(HistoryService);
  authService = inject(AuthService);
  indexedDb = inject(IndexedDbService);

  activeTab = signal<TabType>('luz');
  statusFilter = signal<StatusFilter | 'hidden_tech'>('active');
  searchTerm = signal('');

  showForm = signal(false);
  editingStore = signal<Store | null>(null);
  showImport = signal(false);
  storeToDelete = signal<Store | null>(null);

  consultationMonth = signal<string>(new Date().toISOString().substring(0, 7));
  viewMode = signal<'month' | 'all'>('month');

  hasListForSelectedMonth = computed(() => {
    return this.storeService.hasMonthlyList(this.activeTab(), this.consultationMonth());
  });

  availableMonths = computed(() => {
    return this.storeService.getAvailableMonths(this.activeTab());
  });

  allTabStores = computed(() => {
    const type = this.activeTab();
    if (this.viewMode() === 'all') {
      return this.storeService.storesByType(type, true)();
    }
    return this.storeService.getStoresForMonth(type, this.consultationMonth(), true);
  });

  activeCount = computed(() => {
    const isMonthView = this.viewMode() === 'month';
    const m = this.consultationMonth();
    return this.allTabStores().filter(s => isMonthView ? isStoreActiveInMonth(s, m, false) : s.active !== false).length;
  });

  inactiveCount = computed(() => {
    const isMonthView = this.viewMode() === 'month';
    const m = this.consultationMonth();
    return this.allTabStores().filter(s => isMonthView ? !isStoreActiveInMonth(s, m, false) : s.active === false).length;
  });

  totalUtilityCount = computed(() => this.allTabStores().length);

  orphanCountForTab = computed(() => {
    const type = this.activeTab();
    const lists = this.storeService.monthlyStoreLists();
    const usedIds = new Set<string>();
    for (const [key, ids] of Object.entries(lists)) {
      if (key.startsWith(`${type}_`) && Array.isArray(ids)) {
        ids.forEach(id => usedIds.add(id));
      }
    }
    return this.storeService.storesByType(type, true)().filter(s => !usedIds.has(s.id)).length;
  });

  hiddenFromTechCount = computed(() => {
    const tab = this.activeTab();
    return this.allTabStores().filter(s => isStoreHiddenFromTech(s, tab)).length;
  });

  filteredStores = computed(() => {
    let list = this.allTabStores();
    const filter = this.statusFilter();
    const isMonthView = this.viewMode() === 'month';
    const m = this.consultationMonth();
    const tab = this.activeTab();

    if (filter === 'active') {
      list = list.filter(s => isMonthView ? isStoreActiveInMonth(s, m, false) : s.active !== false);
    } else if (filter === 'inactive') {
      list = list.filter(s => isMonthView ? !isStoreActiveInMonth(s, m, false) : s.active === false);
    } else if (filter === 'hidden_tech') {
      list = list.filter(s => isStoreHiddenFromTech(s, tab));
    }

    const query = this.searchTerm().trim().toLowerCase();
    const result = query
      ? list.filter(s =>
          s.luc.toLowerCase().includes(query) ||
          (s.contrato && s.contrato.toLowerCase().includes(query)) ||
          s.name.toLowerCase().includes(query)
        )
      : list;

    return [...result].sort((a, b) => {
      const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
      const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return a.luc.localeCompare(b.luc, undefined, { numeric: true });
    });
  });

  prevMonth() {
    const [year, month] = this.consultationMonth().split('-').map(Number);
    if (!year || !month) return;
    const d = new Date(year, month - 2, 1);
    this.onConsultationMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  nextMonth() {
    const [year, month] = this.consultationMonth().split('-').map(Number);
    if (!year || !month) return;
    const d = new Date(year, month, 1);
    this.onConsultationMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  onConsultationMonthChange(month: string) {
    if (!month) return;
    this.consultationMonth.set(month);
  }

  toggleViewMode() {
    this.viewMode.update(m => m === 'month' ? 'all' : 'month');
  }

  setTab(tab: TabType) {
    this.activeTab.set(tab);
    this.showImport.set(false);
    this.closeForm();
  }

  getTabName(): string {
    switch (this.activeTab()) {
      case 'luz': return 'Luz';
      case 'agua': return 'Água';
      case 'gas': return 'Gás';
    }
  }

  getTabColor(): string {
    switch (this.activeTab()) {
      case 'luz': return 'bg-warning';
      case 'agua': return 'bg-accent';
      case 'gas': return 'bg-danger';
    }
  }

  toggleForm() {
    if (!this.authService.canManageStores()) return;
    this.showImport.set(false);
    if (this.showForm()) {
      this.closeForm();
    } else {
      this.editingStore.set(null);
      this.showForm.set(true);
    }
  }

  closeForm() {
    this.showForm.set(false);
    this.editingStore.set(null);
  }

  editStore(store: Store) {
    if (!this.authService.canManageStores()) return;
    this.showImport.set(false);
    this.editingStore.set(store);
    this.showForm.set(true);
  }

  onSaveStore(payload: StoreFormSavePayload) {
    const storeData = {
      luc: payload.luc,
      contrato: payload.contrato,
      name: payload.name,
      routeOrder: payload.routeOrder,
      active: payload.active,
      usesLuz: payload.usesLuz,
      usesAgua: payload.usesAgua,
      usesGas: payload.usesGas
    };

    if (payload.editingId) {
      const existing = this.storeService.stores().find(s => s.id === payload.editingId);
      const deactivatedAt = storeData.active
        ? undefined
        : (existing?.deactivatedAt || this.consultationMonth());
      const deactivationReason = storeData.active
        ? undefined
        : (existing?.deactivationReason || 'Inativada manualmente');

      this.storeService.updateStore({
        ...(existing || {}),
        id: payload.editingId,
        ...storeData,
        deactivatedAt,
        deactivationReason
      });
    } else {
      this.storeService.addStore(storeData, this.consultationMonth());
    }
    this.closeForm();
  }

  toggleImport() {
    if (!this.authService.canManageStores()) return;
    this.closeForm();
    this.showImport.update(v => !v);
  }

  openImportForSelectedMonth() {
    if (!this.authService.canManageStores()) return;
    this.closeForm();
    this.showImport.set(true);
  }

  onImportCompleted(refMonth: string) {
    this.consultationMonth.set(refMonth);
    this.showImport.set(false);
  }

  toggleHideFromTech(store: Store) {
    if (!this.authService.canManageStores()) return;
    const tab = this.activeTab();
    const tabName = this.getTabName();
    const willHide = !isStoreHiddenFromTech(store, tab);
    this.storeService.toggleHiddenFromTech(store.id, tab);
    this.indexedDb.showToast(
      willHide
        ? `🙈 ${store.luc} - ${store.name} marcada como Só ADM em ${tabName} (demais utilidades não afetadas)`
        : `👁️ ${store.luc} - ${store.name} visível novamente para o Técnico em ${tabName}`
    );
  }

  setFilteredHiddenFromTech(hidden: boolean) {
    if (!this.authService.canManageStores()) return;
    const targets = this.filteredStores();
    if (targets.length === 0) return;
    const tab = this.activeTab();
    const tabName = this.getTabName();
    this.storeService.setHiddenFromTechBatch(targets.map(s => s.id), hidden, tab);
    this.indexedDb.showToast(
      hidden
        ? `🙈 ${targets.length} loja(s) marcada(s) como Só ADM em ${tabName} (demais utilidades não afetadas)`
        : `👁️ ${targets.length} loja(s) exibida(s) novamente para o Técnico em ${tabName}`
    );
  }

  inactivateStore(store: Store) {
    const util = this.viewMode() === 'month' ? this.activeTab() : undefined;
    this.storeService.toggleStoreActive(store.id, this.consultationMonth(), 'Inativada manualmente', util);
  }

  reactivateStore(store: Store) {
    const util = this.viewMode() === 'month' ? this.activeTab() : undefined;
    this.storeService.toggleStoreActive(store.id, this.consultationMonth(), undefined, util);
  }

  confirmRemoveStore(store: Store) {
    this.storeToDelete.set(store);
  }

  cancelRemoveStore() {
    this.storeToDelete.set(null);
  }

  unlinkFromCurrentUtility(store: Store) {
    const tab = this.activeTab();
    const month = this.viewMode() === 'month' ? this.consultationMonth() : undefined;
    this.storeToDelete.set(null);
    this.storeService.unlinkStoreFromUtility(store.id, tab, month);
    this.indexedDb.showToast(
      `✂️ Loja "${store.name}" (${store.luc}) removida apenas de ${this.getTabName()}${month ? ` (${month})` : ''} — demais utilidades preservadas.`
    );
  }

  async executeRemoveStore() {
    const store = this.storeToDelete();
    if (!store) return;
    this.storeToDelete.set(null);
    try {
      this.historyService.removeStoreFromAllBills(store.id);
      await this.storeService.removeStore(store.id);
      this.indexedDb.showToast(`🗑️ Loja "${store.name}" (${store.luc}) excluída definitivamente do sistema e do Supabase.`);
    } catch (err) {
      console.error('Erro ao excluir loja:', err);
      this.indexedDb.showToast('⚠️ Erro ao excluir loja. Tente novamente.');
    }
  }

  async confirmClearMonthStores() {
    const tabName = this.getTabName();
    const month = this.consultationMonth();
    const type = this.activeTab();
    const count = this.totalUtilityCount();

    const confirmed = confirm(
      `ATENÇÃO: Deseja apagar todas as lojas de ${tabName} do mês de referência ${month}?\n\n` +
      `• Serão apagadas todas as ${count} lojas deste mês específico (${tabName} - ${month}).\n` +
      `• Os outros meses e as outras utilidades (Água, Gás, Luz) NÃO serão afetados.\n` +
      `• As lojas continuam salvas no Catálogo Geral.`
    );
    if (!confirmed) return;

    try {
      this.storeService.clearMonthlyStoreList(type, month);
      await this.historyService.clearBillForMonth(type, month);
      await this.storeService.pruneOrphanStores(type);
      await this.storeService.flushSyncToSupabase();
      this.indexedDb.showToast(`🗑️ Lojas e rateio de ${tabName} (${month}) apagados do sistema e do Supabase!`);
    } catch (err) {
      console.error('Erro ao apagar lojas do mês:', err);
      this.indexedDb.showToast('⚠️ Erro ao apagar lojas do mês. Tente novamente.');
    }
  }

  async confirmPruneOrphanStores() {
    const tabName = this.getTabName();
    const count = this.orphanCountForTab();
    if (count === 0) return;

    const confirmed = confirm(
      `Deseja limpar ${count} loja(s) de ${tabName} que não pertencem a nenhum mês?\n\n` +
      `• Lojas que também usam outras utilidades serão apenas desvinculadas de ${tabName}.\n` +
      `• Lojas sem vínculo em nenhum mês/utilidade serão removidas do Catálogo Geral.`
    );
    if (!confirmed) return;

    try {
      const res = await this.storeService.pruneOrphanStores(this.activeTab());
      this.indexedDb.showToast(
        `🧹 Limpeza concluída em ${tabName}: ${res.unlinkedCount} desvinculada(s), ${res.deletedCount} removida(s) do Catálogo Geral.`
      );
    } catch (err) {
      console.error('Erro ao limpar lojas sem mês:', err);
      this.indexedDb.showToast('⚠️ Erro ao limpar lojas órfãs.');
    }
  }

  async confirmClearAllCatalog() {
    const confirmed = confirm(
      `ATENÇÃO: Deseja ZERAR todo o Catálogo Geral de lojas (Luz, Água e Gás) e todas as listas mensais?\n\n` +
      `Use esta opção apenas se quiser recomeçar todo o cadastro de lojas do zero.`
    );
    if (!confirmed) return;

    try {
      await this.storeService.clearAllCatalogStores();
      this.indexedDb.showToast(`🗑️ Catálogo Geral e listas mensais zerados com sucesso!`);
    } catch (err) {
      console.error('Erro ao zerar catálogo:', err);
      this.indexedDb.showToast('⚠️ Erro ao zerar catálogo. Tente novamente.');
    }
  }

  async refreshStores() {
    try {
      await this.storeService.refreshStoresFromSupabase();
    } catch (err) {
      console.error('Erro ao atualizar lojas:', err);
      this.indexedDb.showToast('⚠️ Erro ao atualizar lojas da nuvem.');
    }
  }

  async loadDemoStores() {
    try {
      await this.storeService.loadDemoStores();
    } catch (err) {
      console.error('Erro ao carregar lojas de exemplo:', err);
      this.indexedDb.showToast('⚠️ Erro ao carregar lojas de exemplo.');
    }
  }
}