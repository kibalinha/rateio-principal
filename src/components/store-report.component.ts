import { Component, ViewChild, inject, signal, effect, computed, untracked } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { StoreService } from '../services/store.service';
import { HistoryService } from '../services/history.service';
import { ReportExportService } from '../services/report-export.service';
import { IndexedDbService } from '../services/indexed-db.service';
import { ThemeService } from '../services/theme.service';
import { NavigationService } from '../services/navigation.service';
import {
  MeterPhotoRecord,
  MonthlyChartItem,
  StoreAlertInfo,
  UtilityType,
  StoreStatusFilter as StatusFilter
} from '../models';
import {
  buildStoreAlertsMap,
  buildStoreChartData,
  buildStoreDiagnostic,
  calculateStoreReportMetrics,
  computeAvailablePeriods,
  doesStoreUseUtility,
  filterReportStores,
  formatMonthLabel,
  getShortMonthName,
  getUtilityColorBg,
  getUtilityColorText,
  getUtilityLabel,
  getUtilityUnit
} from '../services/store-report.helpers';
import { MeterPhotoModalComponent } from './meter-photo-modal.component';
import { StoreReportSelectorComponent } from './store-report-selector.component';
import { StoreReportDiagnosticComponent } from './store-report-diagnostic.component';
import { StoreReportChartsComponent } from './store-report-charts.component';
import { StoreReportTableComponent } from './store-report-table.component';

export type { MonthlyChartItem, StoreAlertInfo };

@Component({
  selector: 'app-store-report',
  standalone: true,
  imports: [
    CommonModule,
    CurrencyPipe,
    DecimalPipe,
    MeterPhotoModalComponent,
    StoreReportSelectorComponent,
    StoreReportDiagnosticComponent,
    StoreReportChartsComponent,
    StoreReportTableComponent
  ],
  template: `
    <div class="space-y-6 animate-fade-in pb-12">

      <!-- Top Store Selector & Filter Card -->
      <app-store-report-selector
        [statusFilter]="statusFilter()"
        [activeCount]="activeCount()"
        [alertCount]="alertCount()"
        [inactiveCount]="inactiveCount()"
        [totalCount]="totalCount()"
        [startPeriod]="startPeriod()"
        [endPeriod]="endPeriod()"
        [searchQuery]="searchQuery()"
        [isDropdownOpen]="isDropdownOpen()"
        [filteredStores]="filteredStores()"
        [selectedStoreId]="selectedStoreId()"
        [currentStoreIndex]="currentStoreIndex()"
        [storeAlertsMap]="storeAlertsMap()"
        [onlyWithUtility]="onlyWithUtility()"
        [utilityLabel]="getUtilityLabel()"
        (statusFilterChange)="setStatusFilter($event)"
        (searchQueryChange)="searchQuery.set($event)"
        (dropdownOpenChange)="isDropdownOpen.set($event)"
        (storeSelect)="selectStore($event)"
        (previousStore)="selectPreviousStore()"
        (nextStore)="selectNextStore()"
        (toggleOnlyWithUtility)="toggleOnlyWithUtility()"
      />

      <!-- Controls Panel (Utility, Period Selection & Export Actions) -->
      <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
        <div class="grid grid-cols-1 md:grid-cols-4 gap-5 items-end">

          <!-- Utility Selector -->
          <div class="flex flex-col">
            <label class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
              <span>🔌</span> Utilidade / Consumo
            </label>
            <div class="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl w-full">
              <button type="button" (click)="setUtility('luz')" 
                [class]="selectedUtility() === 'luz' ? 'bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold'"
                class="flex-1 py-2 rounded-lg text-xs transition-all flex items-center justify-center gap-1 cursor-pointer">
                ⚡ Luz
              </button>
              <button type="button" (click)="setUtility('agua')" 
                [class]="selectedUtility() === 'agua' ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-sm font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold'"
                class="flex-1 py-2 rounded-lg text-xs transition-all flex items-center justify-center gap-1 cursor-pointer">
                💧 Água
              </button>
              <button type="button" (click)="setUtility('gas')" 
                [class]="selectedUtility() === 'gas' ? 'bg-white dark:bg-slate-700 text-red-600 dark:text-red-400 shadow-sm font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-semibold'"
                class="flex-1 py-2 rounded-lg text-xs transition-all flex items-center justify-center gap-1 cursor-pointer">
                🔥 Gás
              </button>
            </div>
          </div>

          <!-- Start Month Selector -->
          <div class="flex flex-col">
            <label class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
              <span>📅</span> Período Inicial (De)
            </label>
            <select 
              [value]="startPeriod()" 
              (change)="setStartPeriod($any($event.target).value)"
              class="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-100 text-sm rounded-xl focus:ring-2 focus:ring-slate-400 dark:focus:ring-slate-600 p-2.5 font-semibold w-full outline-none">
              @for (period of availablePeriodsList(); track period) {
                <option [value]="period">{{ formatMonthLabel(period) }}</option>
              }
            </select>
          </div>

          <!-- End Month Selector -->
          <div class="flex flex-col">
            <label class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
              <span>📅</span> Período Final (Até)
            </label>
            <select 
              [value]="endPeriod()" 
              (change)="setEndPeriod($any($event.target).value)"
              class="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-100 text-sm rounded-xl focus:ring-2 focus:ring-slate-400 dark:focus:ring-slate-600 p-2.5 font-semibold w-full outline-none">
              @for (period of filteredEndPeriods(); track period) {
                <option [value]="period">{{ formatMonthLabel(period) }}</option>
              }
            </select>
          </div>

          <!-- Export Actions -->
          <div class="flex flex-col">
            <label class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1">
              <span>📤</span> Exportar para o Lojista
            </label>
            <div class="flex items-center gap-2 w-full">
              <button 
                type="button"
                (click)="exportPdf()" 
                [disabled]="isExportingPdf() || chartData().length === 0"
                class="flex-1 py-2.5 px-3 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                title="Exportar relatório completo com gráficos e tabelas em PDF">
                @if (isExportingPdf()) {
                  <span class="animate-spin text-xs">⏳</span>
                  <span class="text-[11px]">Gerando...</span>
                } @else {
                  <span>📄</span>
                  <span>PDF</span>
                }
              </button>

              <button 
                type="button"
                (click)="exportExcel()" 
                [disabled]="isExportingExcel() || chartData().length === 0"
                class="flex-1 py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                title="Exportar planilha detalhada com fórmulas e diagnósticos em Excel (.xlsx)">
                @if (isExportingExcel()) {
                  <span class="animate-spin text-xs">⏳</span>
                  <span class="text-[11px]">Gerando...</span>
                } @else {
                  <span>📊</span>
                  <span>Excel</span>
                }
              </button>
            </div>
          </div>

        </div>
      </div>

      <!-- Selected Store Badge & Details -->
      @if (selectedStore(); as store) {
        <div class="bg-white dark:bg-slate-900 px-5 py-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap items-center justify-between gap-4 transition-colors">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-lg bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center font-bold text-sm border border-slate-700">
              {{ store.name.substring(0, 2).toUpperCase() }}
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="font-bold text-slate-800 dark:text-white text-base leading-tight">{{ store.name }}</h3>
                @if (store.active === false) {
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700">
                    ○ Inativa {{ store.deactivatedAt ? '(' + store.deactivatedAt + ')' : '' }}
                  </span>
                } @else {
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    ● Ativa
                  </span>
                }
              </div>
              <div class="flex flex-wrap items-center gap-2 text-xs font-mono mt-1">
                <span class="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded font-semibold border border-slate-200 dark:border-slate-700">LUC: {{ store.luc }}</span>
                <span class="text-slate-300 dark:text-slate-600">•</span>
                <span class="text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-semibold">
                  Contrato: {{ store.contrato || 'Não informado' }}
                </span>
                @if (store.deactivationReason) {
                  <span class="text-slate-300 dark:text-slate-600">•</span>
                  <span class="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800 text-[11px]">
                    {{ store.deactivationReason }}
                  </span>
                }
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 text-xs">
            <span class="text-slate-400 font-medium">Serviços habilitados:</span>
            <span class="px-2 py-0.5 rounded text-[11px] font-bold" [class]="store.usesLuz ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/40' : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 line-through'">⚡ Luz</span>
            <span class="px-2 py-0.5 rounded text-[11px] font-bold" [class]="store.usesAgua ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 border border-blue-300/40' : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 line-through'">💧 Água</span>
            <span class="px-2 py-0.5 rounded text-[11px] font-bold" [class]="store.usesGas ? 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300 border border-red-300/40' : 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 line-through'">🔥 Gás</span>
          </div>
        </div>
      }

      <!-- Warning if selected store doesn't use the selected utility -->
      @if (selectedStore() && !doesStoreUseUtility()) {
        <div class="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 p-4 rounded-xl text-sm flex items-center gap-2">
          <span>⚠️</span>
          <span>A loja <strong>{{ selectedStore()?.name }}</strong> não está configurada para ratear <strong>{{ getUtilityLabel() }}</strong>. Os dados mostrados abaixo podem ser inexistentes ou nulos.</span>
        </div>
      }

      <!-- HERO BANNER: Sistema de Alertas Visuais e Diagnóstico de Consumo -->
      @if (selectedStore() && doesStoreUseUtility()) {
        @if (storeDiagnostic(); as diag) {
          <app-store-report-diagnostic
            [diagnostic]="diag"
            [unit]="getUnit()"
          />
        }
      }

      <!-- Performance Cards Grid -->
      <div class="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
          <div class="text-slate-400 text-xs font-bold uppercase tracking-wider mb-1 flex justify-between items-center">
            <span>Consumo Acumulado</span>
            <span class="text-slate-300 dark:text-slate-600">📈</span>
          </div>
          <div class="text-3xl font-extrabold" [class]="getUtilityColorText()">
            {{ metrics().totalConsumption | number:'1.0-2' }} <span class="text-xs font-semibold text-slate-400">{{ getUnit() }}</span>
          </div>
          <div class="text-xs text-slate-400 dark:text-slate-500 mt-2">No período selecionado</div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
          <div class="text-slate-400 text-xs font-bold uppercase tracking-wider mb-1 flex justify-between items-center">
            <span>Média Histórica</span>
            <span class="text-slate-300 dark:text-slate-600">📊</span>
          </div>
          <div class="text-3xl font-extrabold text-slate-700 dark:text-slate-200">
            {{ metrics().avgConsumption | number:'1.0-2' }} <span class="text-xs font-semibold text-slate-400">{{ getUnit() }}</span>
          </div>
          <div class="text-xs text-slate-400 dark:text-slate-500 mt-2">Base de referência da loja</div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
          <div class="text-slate-400 text-xs font-bold uppercase tracking-wider mb-1 flex justify-between items-center">
            <span>Valor Total Pago</span>
            <span class="text-green-500">💰</span>
          </div>
          <div class="text-3xl font-extrabold text-slate-800 dark:text-white">
            {{ metrics().totalCost | currency:'BRL':'symbol':'1.2-2' }}
          </div>
          <div class="text-xs text-slate-400 dark:text-slate-500 mt-2">Rateio proporcional total</div>
        </div>

        <div class="bg-white dark:bg-slate-900 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 transition-colors">
          <div class="text-slate-400 text-xs font-bold uppercase tracking-wider mb-1 flex justify-between items-center">
            <span>Gasto Médio Mensal</span>
            <span class="text-slate-300 dark:text-slate-600">📉</span>
          </div>
          <div class="text-3xl font-extrabold text-slate-600 dark:text-slate-300">
            {{ metrics().avgCost | currency:'BRL':'symbol':'1.2-2' }}
          </div>
          <div class="text-xs text-slate-400 dark:text-slate-500 mt-2">Por mês com leitura</div>
        </div>
      </div>

      <!-- Charts Section (Dynamically updated via D3) -->
      <app-store-report-charts
        [chartData]="chartData()"
        [unit]="getUnit()"
        [utility]="selectedUtility()"
        [avgConsumption]="metrics().avgConsumption"
        [utilityColorBg]="getUtilityColorBg()"
        [isDarkMode]="themeService.isDarkMode()"
      />

      <!-- Detailed Report Table com Destaques Visuais de Alertas -->
      <app-store-report-table
        [chartData]="chartData()"
        [unit]="getUnit()"
        [utilityColorBg]="getUtilityColorBg()"
        (openPhoto)="openPhotoViewer($event)"
      />

      <!-- MODAL DE VISUALIZAÇÃO DE COMPROVANTE FOTOGRÁFICO DO MEDIDOR (IndexedDB) -->
      <app-meter-photo-modal 
        [isOpen]="showPhotoModal()"
        [photo]="activeReportPhoto()"
        [enableDelete]="false"
        (close)="closePhotoViewer()"
        (download)="downloadActivePhoto()"
      />

    </div>
  `,
  styles: [`
    @keyframes fadeIn { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
    .animate-fade-in { animation: fadeIn 0.4s ease-out; }
  `]
})
export class StoreReportComponent {
  storeService = inject(StoreService);
  historyService = inject(HistoryService);
  exportService = inject(ReportExportService);
  indexedDb = inject(IndexedDbService);
  themeService = inject(ThemeService);
  navService = inject(NavigationService);

  @ViewChild(StoreReportChartsComponent) chartsComp?: StoreReportChartsComponent;

  // Meter Evidence Photos (IndexedDB)
  reportPhotos = signal<Record<string, MeterPhotoRecord>>({});
  activeReportPhoto = signal<MeterPhotoRecord | null>(null);
  showPhotoModal = signal<boolean>(false);

  // Active inputs
  selectedStoreId = signal<string>('');
  selectedUtility = signal<UtilityType>('luz');
  startPeriod = signal<string>('');
  endPeriod = signal<string>('');
  private userCustomizedPeriod = false;
  private photoLoadSeq = 0;

  // Export loading states
  isExportingPdf = signal<boolean>(false);
  isExportingExcel = signal<boolean>(false);

  // Search & Filter state
  searchQuery = signal<string>('');
  statusFilter = signal<StatusFilter>('active');
  onlyWithUtility = signal<boolean>(false);
  isDropdownOpen = signal<boolean>(false);

  // Counts
  totalCount = computed(() => this.storeService.stores().length);
  activeCount = computed(() => this.storeService.stores().filter(s => s.active !== false).length);
  inactiveCount = computed(() => this.storeService.stores().filter(s => s.active === false).length);

  // Global Alerts Map for all stores dynamically adapted to the selected period range [startPeriod, endPeriod]
  storeAlertsMap = computed<Record<string, StoreAlertInfo>>(() =>
    buildStoreAlertsMap({
      stores: this.storeService.stores(),
      allData: this.historyService.getAllData(),
      monthlyLists: this.storeService.monthlyStoreLists(),
      utility: this.selectedUtility(),
      allPeriods: this.availablePeriodsList(),
      startPeriod: this.startPeriod(),
      endPeriod: this.endPeriod()
    })
  );

  // Count of stores with active alerts
  alertCount = computed(() => {
    const map = this.storeAlertsMap();
    return Object.values(map).filter(a => a.hasAlert).length;
  });

  // Grouped stores for selector
  activeStoresList = computed(() => this.storeService.stores().filter(s => s.active !== false));
  inactiveStoresList = computed(() => this.storeService.stores().filter(s => s.active === false));

  // Dynamic filtered stores based on statusFilter, onlyWithUtility and searchQuery
  filteredStores = computed(() =>
    filterReportStores({
      stores: this.storeService.stores(),
      statusFilter: this.statusFilter(),
      alertMap: this.storeAlertsMap(),
      onlyWithUtility: this.onlyWithUtility(),
      utility: this.selectedUtility(),
      searchQuery: this.searchQuery()
    })
  );

  // Current store index inside filteredStores
  currentStoreIndex = computed(() => {
    const currentId = this.selectedStoreId();
    const list = this.filteredStores();
    return list.findIndex(s => s.id === currentId);
  });

  // Períodos disponíveis derivados estritamente da utilidade selecionada e de meses com lista cadastrada
  availablePeriodsList = computed(() =>
    computeAvailablePeriods(
      this.historyService.getAllData(),
      this.storeService.monthlyStoreLists(),
      this.selectedUtility()
    )
  );

  // End period must be chronologically >= start period
  filteredEndPeriods = computed(() => {
    const start = this.startPeriod();
    const list = this.availablePeriodsList();
    if (!start) return list;
    return list.filter(p => p >= start);
  });

  // Active Store object
  selectedStore = computed(() => {
    const id = this.selectedStoreId();
    return this.storeService.stores().find(s => s.id === id) || null;
  });

  // Data matching the selected query, enriched with comparative variance and alert status
  chartData = computed<MonthlyChartItem[]>(() =>
    buildStoreChartData({
      store: this.selectedStore(),
      utility: this.selectedUtility(),
      startPeriod: this.startPeriod(),
      endPeriod: this.endPeriod(),
      allData: this.historyService.getAllData(),
      monthlyLists: this.storeService.monthlyStoreLists(),
      allStores: this.storeService.stores(),
      allPeriods: this.availablePeriodsList(),
      reportPhotos: this.reportPhotos()
    })
  );

  // Calculate aggregated metrics
  metrics = computed(() => calculateStoreReportMetrics(this.chartData()));

  // Store Diagnostic computed specifically for the latest recorded period and historical baseline
  storeDiagnostic = computed(() =>
    buildStoreDiagnostic(this.chartData(), this.metrics().avgConsumption, this.selectedUtility())
  );

  constructor() {
    // Deep Linking: Auto-seleção de loja/utilidade informadas na URL (ex: #report?store=L-101&utility=agua)
    effect(() => {
      const params = this.navService.queryParams();
      const list = this.storeService.stores();
      if (params['store'] && list.length > 0) {
        const found = list.find(s => s.id === params['store'] || s.luc.toLowerCase() === params['store'].toLowerCase());
        if (found) {
          untracked(() => this.selectedStoreId.set(found.id));
        }
      }
      if (params['utility'] && ['luz', 'agua', 'gas'].includes(params['utility'])) {
        untracked(() => this.selectedUtility.set(params['utility'] as UtilityType));
      }
      if (params['start']) {
        untracked(() => this.startPeriod.set(params['start']));
      }
      if (params['end']) {
        untracked(() => this.endPeriod.set(params['end']));
      }
    });

    // Select first store when listed
    effect(() => {
      const list = this.storeService.stores();
      if (list.length > 0 && !this.selectedStoreId()) {
        untracked(() => {
          const firstActive = list.find(s => s.active !== false);
          this.selectedStoreId.set(firstActive ? firstActive.id : list[0].id);
        });
      }
    });

    // Preset period choices (atualiza automaticamente ao carregar do Supabase ou trocar de utilidade se não customizado)
    effect(() => {
      const periods = this.availablePeriodsList();
      if (periods.length > 0) {
        untracked(() => {
          const curStart = this.startPeriod();
          const curEnd = this.endPeriod();
          const first = periods[0];
          const last = periods[periods.length - 1];

          if (!this.userCustomizedPeriod || !curStart || !curEnd) {
            const initialIdx = Math.max(0, periods.length - 12);
            this.startPeriod.set(periods[initialIdx]);
            this.endPeriod.set(last);
          } else if (curStart > last || curEnd < first || !periods.includes(curStart) || !periods.includes(curEnd)) {
            const safeStart = periods.includes(curStart) ? curStart : (periods.find(p => p >= curStart) || first);
            const safeEnd = periods.includes(curEnd) ? curEnd : ([...periods].reverse().find(p => p <= curEnd) || last);
            this.startPeriod.set(safeStart <= safeEnd ? safeStart : first);
            this.endPeriod.set(safeStart <= safeEnd ? safeEnd : last);
          }
        });
      }
    });

    // Reactive photo evidence loader for active store & utility from IndexedDB
    effect(() => {
      const storeId = this.selectedStoreId();
      const util = this.selectedUtility();
      if (storeId) {
        this.loadStorePhotos(util, storeId);
      } else {
        this.reportPhotos.set({});
      }
    });
  }

  // --- PHOTO EVIDENCE HELPERS (IndexedDB) ---
  async loadStorePhotos(type: string, storeId: string) {
    const seq = ++this.photoLoadSeq;
    try {
      const photos = await this.indexedDb.getMeterPhotosForStore(type, storeId);
      if (seq !== this.photoLoadSeq || this.selectedStoreId() !== storeId || this.selectedUtility() !== type) {
        return;
      }
      this.reportPhotos.set(photos);
    } catch (err) {
      if (seq !== this.photoLoadSeq) return;
      console.warn('Erro ao carregar fotos do IndexedDB no relatório:', err);
      this.reportPhotos.set({});
    }
  }

  openPhotoViewer(photo: MeterPhotoRecord) {
    this.activeReportPhoto.set(photo);
    this.showPhotoModal.set(true);
  }

  closePhotoViewer() {
    this.showPhotoModal.set(false);
    this.activeReportPhoto.set(null);
  }

  downloadActivePhoto() {
    const photo = this.activeReportPhoto();
    if (!photo || !photo.photoDataUrl || typeof document === 'undefined') return;
    const url = photo.photoDataUrl;
    if (!/^(data:image\/|https?:\/\/|blob:)/i.test(url)) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `Comprovante_Medidor_${photo.type.toUpperCase()}_${photo.month}_${photo.luc}.jpg`;
    a.click();
  }

  // Filter actions
  setStatusFilter(filter: StatusFilter) {
    this.statusFilter.set(filter);

    const currentList = this.filteredStores();
    if (currentList.length > 0 && !currentList.some(s => s.id === this.selectedStoreId())) {
      this.selectedStoreId.set(currentList[0].id);
    }
  }

  onSearchInput(event: Event) {
    const val = (event.target as HTMLInputElement).value;
    this.searchQuery.set(val);
    this.isDropdownOpen.set(true);
  }

  clearSearch() {
    this.searchQuery.set('');
  }

  toggleDropdown() {
    this.isDropdownOpen.update(v => !v);
  }

  selectStore(id: string) {
    this.selectedStoreId.set(id);
    this.isDropdownOpen.set(false);
  }

  selectPreviousStore() {
    const list = this.filteredStores();
    const idx = this.currentStoreIndex();
    if (idx > 0) {
      this.selectedStoreId.set(list[idx - 1].id);
    }
  }

  selectNextStore() {
    const list = this.filteredStores();
    const idx = this.currentStoreIndex();
    if (idx >= 0 && idx < list.length - 1) {
      this.selectedStoreId.set(list[idx + 1].id);
    }
  }

  toggleOnlyWithUtility() {
    this.onlyWithUtility.update(v => !v);
    const list = this.filteredStores();
    if (list.length > 0 && !list.some(s => s.id === this.selectedStoreId())) {
      this.selectedStoreId.set(list[0].id);
    }
  }

  setUtility(type: UtilityType) {
    this.selectedUtility.set(type);
    if (this.onlyWithUtility() || this.statusFilter() === 'alert') {
      const list = this.filteredStores();
      if (list.length > 0 && !list.some(s => s.id === this.selectedStoreId())) {
        this.selectedStoreId.set(list[0].id);
      }
    }
  }

  setStartPeriod(period: string) {
    this.userCustomizedPeriod = true;
    this.startPeriod.set(period);
    if (this.endPeriod() < period) {
      this.endPeriod.set(period);
    }
    this.checkCurrentStoreAfterFilterChange();
  }

  setEndPeriod(period: string) {
    this.userCustomizedPeriod = true;
    this.endPeriod.set(period);
    this.checkCurrentStoreAfterFilterChange();
  }

  private checkCurrentStoreAfterFilterChange() {
    if (this.statusFilter() === 'alert') {
      const list = this.filteredStores();
      if (list.length > 0 && !list.some(s => s.id === this.selectedStoreId())) {
        this.selectedStoreId.set(list[0].id);
      }
    }
  }

  getShortMonthName(yyyy_mm: string): string {
    return getShortMonthName(yyyy_mm);
  }

  doesStoreUseUtility(): boolean {
    return doesStoreUseUtility(this.selectedStore(), this.selectedUtility());
  }

  getUtilityLabel(): string {
    return getUtilityLabel(this.selectedUtility());
  }

  getUnit(): string {
    return getUtilityUnit(this.selectedUtility());
  }

  getUtilityColorBg() {
    return getUtilityColorBg(this.selectedUtility());
  }

  getUtilityColorText() {
    return getUtilityColorText(this.selectedUtility());
  }

  formatMonthLabel(yyyy_mm: string): string {
    return formatMonthLabel(yyyy_mm);
  }

  // --- EXPORT FUNCTIONALITIES (EXCEL & PDF) ---

  exportExcel() {
    const store = this.selectedStore();
    if (!store) return;

    this.isExportingExcel.set(true);
    try {
      this.exportService.exportToExcel(
        store,
        this.getUtilityLabel(),
        this.getUnit(),
        this.startPeriod(),
        this.endPeriod(),
        this.chartData(),
        this.metrics(),
        this.storeDiagnostic()
      );
    } catch (err) {
      console.error('Erro ao exportar Excel:', err);
    } finally {
      this.isExportingExcel.set(false);
    }
  }

  async exportPdf() {
    const store = this.selectedStore();
    if (!store) return;

    this.isExportingPdf.set(true);
    try {
      const consumptionSvg = this.chartsComp?.getConsumptionSvg();
      const costSvg = this.chartsComp?.getCostSvg();

      await this.exportService.exportToPdf(
        store,
        this.getUtilityLabel(),
        this.getUnit(),
        this.startPeriod(),
        this.endPeriod(),
        this.chartData(),
        this.metrics(),
        this.storeDiagnostic(),
        consumptionSvg,
        costSvg
      );
    } catch (err) {
      console.error('Erro ao exportar PDF:', err);
    } finally {
      this.isExportingPdf.set(false);
    }
  }
}
