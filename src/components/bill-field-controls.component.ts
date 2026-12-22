import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe, UpperCasePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UtilityType } from '../models';
import {
  BillStatusFilter,
  computeGasDistributionStats,
  computePrevMonthAudit
} from '../services/bill-table.helpers';

export interface FieldStatsSummary {
  total: number;
  completed: number;
  pending: number;
  alerts: number;
  highVariation?: number;
  highVariationUnjustified?: number;
  progressPct: number;
}

@Component({
  selector: 'app-bill-field-controls',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyPipe, DecimalPipe, UpperCasePipe],
  template: `
    <div class="p-3.5 md:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row justify-between items-start md:items-center bg-slate-50 dark:bg-slate-900 gap-3">
      <div>
        <h2 class="text-base md:text-lg font-bold text-slate-800 dark:text-white flex items-center gap-2">
          <span>Leituras & Coleta — {{ utilityType | uppercase }}</span>
          <span class="text-xs px-2 py-0.5 rounded-full font-medium"
                [class]="utilityType === 'luz' ? 'bg-teal-100 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300' : (utilityType === 'agua' ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300' : 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300')">
            {{ unit }}
          </span>
        </h2>
        <p class="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
          {{ isViewer ? 'Consulta executiva do rateio mensal (somente leitura).' : 'Preencha as leituras em campo ou confira o rateio mensal.' }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2 w-full md:w-auto justify-between md:justify-end">
         <!-- Botão Exportar Excel -->
         <button (click)="exportExcel.emit()"
            [disabled]="isExportingExcel || !hasTableRows"
            class="text-xs px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            title="Exportar demonstrativo completo de rateio em planilha Excel (.xlsx)">
            @if (isExportingExcel) {
              <span class="animate-spin text-xs">⏳</span>
              <span>Exportando...</span>
            } @else {
              <span>📊</span>
              <span>Excel</span>
            }
         </button>

         <!-- Botão Exportar Pacote ZIP -->
         <button (click)="exportZip.emit()"
            [disabled]="isExportingZip || !hasTableRows"
            class="text-xs px-3 py-1.5 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white rounded-lg font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 border border-slate-700"
            title="Exportar pacote completo em ZIP (Planilha Excel + Fotos dos Medidores)">
            @if (isExportingZip) {
              <span class="animate-spin text-xs">⏳</span>
              <span>ZIP...</span>
            } @else {
              <span>📦</span>
              <span>Pacote ZIP</span>
            }
         </button>

         <!-- Botão OCR em Lote / Reprocessar Fotos (sempre visível quando houver fotos no mês) -->
         @if (!isViewer && totalPhotosCount > 0 && !isLocked) {
            <button type="button" (click)="openBatchOcr.emit()"
               class="text-xs px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
               title="Processar ou reprocessar todas as fotos deste mês com IA (mesmo sem pendências)">
               <span>🔄</span>
               <span class="hidden sm:inline">Reprocessar OCR ({{ totalPhotosCount }})</span>
               <span class="sm:hidden">OCR ({{ totalPhotosCount }})</span>
            </button>
         }

         <!-- Botão Importar (ADM) -->
         @if (canImport) {
            <button (click)="openImportModal.emit()"
               class="text-xs px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
               title="Importar leituras diretamente de planilha Excel (.xlsx, .xls, .csv ou Ctrl+V)">
               <span>📥</span>
               <span class="hidden sm:inline">Importar Planilha</span>
               <span class="sm:hidden">Importar</span>
            </button>
          }

          <!-- Botão Apagar Lojas deste Mês (apenas deste tipo e mês) -->
          @if (canConfigureBill && !isLocked && activeStoresCount > 0) {
            <button type="button" (click)="clearMonthStores.emit()"
               class="text-xs px-3 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 rounded-lg font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
               [title]="'Apagar todas as lojas de ' + (utilityType === 'luz' ? 'Energia/Luz' : (utilityType === 'agua' ? 'Água' : 'Gás')) + ' deste mês (' + selectedMonth + ')'">
               <span>🗑️</span>
               <span class="hidden sm:inline">Apagar lojas do mês</span>
               <span class="sm:hidden">Apagar</span>
            </button>
          }
          <div class="text-xs md:text-sm text-slate-600 dark:text-slate-300 md:ml-2 whitespace-nowrap">
             Total: <strong class="text-slate-900 dark:text-white">{{ totalDistributedCost | currency:'BRL' }}</strong>
          </div>
       </div>
    </div>

    <!-- GAS 100% PROPORTIONAL DISTRIBUTION BANNER -->
    @if (utilityType === 'gas' && gasDistributionStats; as gStats) {
      <div class="px-4 py-3.5 border-b flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs transition-colors"
           [class]="gStats.isEnabled
             ? 'bg-gradient-to-r from-red-50 to-orange-50 dark:from-red-950/40 dark:to-orange-950/30 border-red-200 dark:border-red-900/60'
             : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700'">

        <div class="flex items-center gap-2.5">
          <div class="p-2 rounded-xl bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300 text-lg shrink-0">
            🔥
          </div>
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <strong class="font-bold text-slate-800 dark:text-white text-xs sm:text-sm">
                Distribuição Automática de Gás (100% Rateável)
              </strong>
              @if (gStats.isEnabled && gStats.isBalanced) {
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                  ✓ 100% Equilibrado
                </span>
              } @else if (!gStats.isEnabled) {
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400">
                  Medição Pura de Campo (Desativado)
                </span>
              }
            </div>
            <p class="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              @if (gStats.isEnabled) {
                O volume total da concessionária é rateado proporcionalmente entre os lojistas, eliminando sobras e fechando 100% da fatura.
              } @else {
                Modo manual: cada loja recebe apenas o consumo bruto medido no relógio sem ajuste proporcional.
              }
            </p>
          </div>
        </div>

        <div class="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end shrink-0 flex-wrap">
          <!-- Quick Stats Chips -->
          <div class="flex items-center gap-2 font-mono text-[11px]">
            <div class="px-2.5 py-1 rounded bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 shadow-2xs">
              <span class="text-slate-400 text-[10px] block font-sans">Concessionária</span>
              <strong class="text-slate-800 dark:text-slate-100">{{ gStats.concessionaria | number:'1.1-2' }} m³</strong>
            </div>
            <div class="px-2.5 py-1 rounded bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 shadow-2xs">
              <span class="text-slate-400 text-[10px] block font-sans">Soma Campo</span>
              <strong class="text-slate-800 dark:text-slate-100">{{ gStats.rawTotal | number:'1.1-2' }} m³</strong>
            </div>
            @if (gStats.concessionaria > 0 && gStats.rawTotal > 0) {
              <div class="px-2.5 py-1 rounded bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 shadow-2xs"
                   [title]="'Fator Proporcional: ' + gStats.factor.toFixed(4) + 'x'">
                <span class="text-slate-400 text-[10px] block font-sans">Fator (F)</span>
                <strong class="text-red-600 dark:text-red-400 font-bold">{{ gStats.factor | number:'1.4-4' }}x</strong>
              </div>
            }
          </div>

          <!-- Toggle Button -->
          @if (canConfigure) {
            <button type="button"
              (click)="toggleGasAutoDistribute.emit()"
              class="px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-2xs cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              [class]="gStats.isEnabled
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-white'">
              <span>{{ gStats.isEnabled ? '✓ 100% Rateável' : '⚡ Ativar 100%' }}</span>
            </button>
          }
        </div>

      </div>
    }

    <!-- FIELD TECHNICIAN CONTROL CENTER (Painel de Progresso, Busca e Filtros de Campo) -->
    <div class="p-3.5 md:p-4 bg-slate-50/80 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-3 transition-colors">

      <!-- CELEBRAÇÃO VISUAL DE 100% DAS LOJAS LIDAS -->
      @if (!isViewer && fieldStats.pending === 0 && fieldStats.total > 0) {
        <div class="p-3.5 sm:p-4 bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-emerald-500/15 border border-emerald-400/40 rounded-2xl flex items-center justify-between gap-3 shadow-xs animate-fade-in animate-shimmer">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center text-xl shadow-md shrink-0">
              🏆
            </div>
            <div>
              <h4 class="font-black text-sm text-emerald-950 dark:text-emerald-200 flex items-center gap-1.5">
                <span>Parabéns! Coleta 100% Finalizada</span>
                <span class="text-[10px] bg-emerald-600 text-white px-2 py-0.2 rounded-full font-mono font-bold">✓ {{ fieldStats.total }}/{{ fieldStats.total }}</span>
              </h4>
              <p class="text-xs text-emerald-800 dark:text-emerald-300 font-medium">Todas as lojas deste mês já possuem leituras registradas e conferidas.</p>
            </div>
          </div>
          @if (isAdmin && !isLocked) {
            <button type="button"
              (click)="openClosingChecklist.emit()"
              class="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-xs cursor-pointer whitespace-nowrap transition-all flex items-center gap-1.5 shrink-0">
              <span>🛡️</span>
              <span class="hidden sm:inline">Revisar & Fechar Mês</span>
              <span class="sm:hidden">Fechar Mês</span>
            </button>
          }
        </div>
      }

      <!-- Progress Bar & Mode Toggle -->
      @if (!isViewer) {
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="flex-1">
          <div class="flex justify-between items-center text-xs mb-1.5">
            <span class="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <span>👷 Coleta em Campo:</span>
              <strong class="text-teal-700 dark:text-teal-400">{{ fieldStats.completed }} de {{ fieldStats.total }}</strong> lojas lidas
              @if (fieldStats.pending === 0 && fieldStats.total > 0) {
                <span class="bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 text-[10px] px-2 py-0.5 rounded-full font-bold border border-green-300 dark:border-green-800">✓ 100% Concluído</span>
              }
              @if (pendingOcrCount > 0 && !isLocked) {
                <button type="button"
                  (click)="openBatchOcr.emit()"
                  class="bg-indigo-100 dark:bg-indigo-950/70 hover:bg-indigo-200 dark:hover:bg-indigo-900 text-indigo-800 dark:text-indigo-200 text-[10px] px-2 py-0.5 rounded-full font-bold border border-indigo-300 dark:border-indigo-800 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                  title="Clique para processar fotos em lote com IA">
                  <span>⚡ {{ pendingOcrCount }} foto(s) com OCR pendente</span>
                </button>
              } @else if (totalPhotosCount > 0 && !isLocked) {
                <button type="button"
                  (click)="openBatchOcr.emit()"
                  class="bg-slate-200/80 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 text-slate-700 dark:text-slate-200 hover:text-indigo-800 dark:hover:text-indigo-200 text-[10px] px-2 py-0.5 rounded-full font-bold border border-slate-300 dark:border-slate-700 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                  title="Reprocessar fotos deste mês com IA mesmo sem pendências">
                  <span>🔄 Reprocessar Fotos OCR ({{ totalPhotosCount }})</span>
                </button>
              }
            </span>
            <span class="font-mono font-bold text-slate-600 dark:text-slate-400">{{ fieldStats.progressPct }}%</span>
          </div>

          <!-- Visual Progress Bar -->
          <div class="w-full bg-slate-200 dark:bg-slate-800 h-2.5 rounded-full overflow-hidden shadow-inner">
            <div class="h-full bg-gradient-to-r from-teal-500 to-emerald-500 rounded-full transition-all duration-300"
                 [style.width.%]="fieldStats.progressPct"></div>
          </div>

          <!-- Auditoria de Continuidade vs Mês Anterior -->
          @if (prevMonthAudit.hasPreviousData) {
            <div class="mt-2.5 pt-2 border-t border-slate-200/60 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2">
                @if (prevMonthAudit.pendingCount > 0) {
                  <span class="flex h-2 w-2 relative shrink-0">
                    <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                    <span class="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                  </span>
                  <span class="text-amber-900 dark:text-amber-200 font-bold flex items-center gap-1.5 flex-wrap">
                    <span>⚠️ Mês Anterior: <span class="underline decoration-amber-500 underline-offset-2">{{ prevMonthAudit.pendingCount }} lojas</span> que tinham valor em {{ previousMonthLabel }} ainda não foram lidas ou justificadas!</span>
                    @if (prevMonthAudit.frequentZeroPending.length > 0) {
                      <button type="button"
                        (click)="batchJustifyZero.emit()"
                        class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-200 hover:bg-amber-300 dark:bg-amber-900 dark:hover:bg-amber-800 text-amber-950 dark:text-amber-100 border border-amber-400 dark:border-amber-700 cursor-pointer shadow-2xs inline-flex items-center gap-1"
                        title="Preencher em lote lojas que têm histórico de consumo zero nos meses anteriores">
                        <span>⚡ Preencher {{ prevMonthAudit.frequentZeroPending.length }} com Histórico Zero</span>
                      </button>
                    }
                  </span>
                } @else {
                  <span class="text-emerald-700 dark:text-emerald-400 font-bold flex items-center gap-1.5">
                    <span class="text-sm">✨</span>
                    <span>100% conferido! Todas as {{ prevMonthAudit.totalCount }} lojas medidas no mês anterior já foram lidas ou justificadas.</span>
                  </span>
                }
              </div>

              <div class="flex items-center gap-1.5 self-start sm:self-auto shrink-0">
                @if (prevMonthAudit.pendingCount > 0) {
                  <button type="button"
                    (click)="togglePrevMissingFilter.emit()"
                    [class]="statusFilter === 'prev_missing' ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-xs ring-2 ring-amber-400/50' : 'bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-950 dark:text-amber-100 border border-amber-300 dark:border-amber-700'"
                    class="px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs whitespace-nowrap">
                    <span>🔍</span>
                    <span>{{ statusFilter === 'prev_missing' ? 'Mostrando as ' + prevMonthAudit.pendingCount + ' que faltam' : 'Filtrar as ' + prevMonthAudit.pendingCount + ' que faltam' }}</span>
                  </button>
                } @else if (statusFilter === 'prev_missing') {
                  <button type="button"
                    (click)="statusFilterChange.emit('all')"
                    class="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-300 transition-all cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap">
                    <span>✕</span>
                    <span>Voltar para todas</span>
                  </button>
                }
                <button type="button"
                  (click)="openPrevMonthAudit.emit()"
                  class="px-2.5 py-1 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-all cursor-pointer flex items-center gap-1 shadow-2xs whitespace-nowrap"
                  title="Ver relatório detalhado de conferência com o mês anterior">
                  <span>📋</span>
                  <span>Ver Lista</span>
                </button>
              </div>
            </div>
          }
        </div>
      </div>
      }

      <!-- Search Bar, Status Filter Chips & Sort Selector -->
      <div class="flex flex-col 2xl:flex-row items-stretch 2xl:items-center justify-between gap-3">
        <!-- Search Box -->
        <div class="relative flex-1 min-w-[220px] group">
          <span class="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-teal-500 transition-colors text-xs">🔍</span>
          <input type="text"
            [ngModel]="searchQuery"
            (ngModelChange)="searchQueryChange.emit($event)"
            placeholder="Buscar loja por Nome, LUC ou Contrato..."
            class="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 transition-all shadow-2xs font-medium">
          @if (searchQuery) {
            <button type="button" (click)="searchQueryChange.emit('')" aria-label="Limpar busca" class="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs cursor-pointer transition-colors" title="Limpar busca">
              ✕
            </button>
          }
        </div>

        <div class="flex items-center gap-2.5 flex-wrap">
          <!-- Sort Selector -->
          <div class="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs shadow-2xs">
            <span class="text-[10px] uppercase font-black text-slate-400 dark:text-slate-500 px-1.5 hidden sm:inline tracking-wider">Ordem:</span>
            <button type="button" (click)="quickSort.emit('route')"
              [class]="sortBy === 'route' ? 'bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 font-extrabold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg text-xs transition-all cursor-pointer flex items-center gap-1" title="Ordem física da rota de leitura">
              <span>📍 Rota</span>
              @if (sortBy === 'route') {
                <span class="text-[9px]">{{ sortDirection === 'asc' ? '▲' : '▼' }}</span>
              }
            </button>
            <button type="button" (click)="quickSort.emit('luc')"
              [class]="sortBy === 'luc' ? 'bg-white dark:bg-slate-700 text-teal-700 dark:text-teal-300 font-extrabold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg text-xs transition-all cursor-pointer flex items-center gap-1" title="Ordem por número do LUC">
              <span>🏢 LUC</span>
              @if (sortBy === 'luc') {
                <span class="text-[9px]">{{ sortDirection === 'asc' ? '▲' : '▼' }}</span>
              }
            </button>
            <button type="button" (click)="quickSort.emit('name')"
              [class]="(sortBy === 'name' || sortBy === 'storeName') ? 'bg-white dark:bg-slate-700 text-teal-700 dark:text-teal-300 font-extrabold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg text-xs transition-all cursor-pointer flex items-center gap-1" title="Ordem alfabética pelo nome da loja">
              <span>🔤 Nome</span>
              @if (sortBy === 'name' || sortBy === 'storeName') {
                <span class="text-[9px]">{{ sortDirection === 'asc' ? '▲' : '▼' }}</span>
              }
            </button>
          </div>

          <!-- Filter Chips -->
          <div class="flex items-center gap-1.5 flex-wrap">
            <button type="button"
              (click)="statusFilterChange.emit('all')"
              [class]="statusFilter === 'all' ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-extrabold shadow-xs' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'"
              class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5">
              <span>Todas</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono"
                    [class]="statusFilter === 'all' ? 'bg-white/20 dark:bg-slate-900/20' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400'">
                {{ fieldStats.total }}
              </span>
            </button>

            <button type="button"
              (click)="statusFilterChange.emit('pending')"
              [class]="statusFilter === 'pending' ? 'bg-amber-600 text-white font-extrabold shadow-xs ring-2 ring-amber-400/50' : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-200 dark:border-amber-800'"
              class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5">
              <span>⚠️ Pendentes</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                    [class]="statusFilter === 'pending' ? 'bg-amber-700 text-white' : 'bg-amber-200/80 dark:bg-amber-900 text-amber-900 dark:text-amber-200'">
                {{ fieldStats.pending }}
              </span>
            </button>

            <button type="button"
              (click)="statusFilterChange.emit('completed')"
              [class]="statusFilter === 'completed' ? 'bg-emerald-600 text-white font-extrabold shadow-xs ring-2 ring-emerald-400/50' : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800'"
              class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5">
              <span>✅ Lidas</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                    [class]="statusFilter === 'completed' ? 'bg-emerald-700 text-white' : 'bg-emerald-200/80 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200'">
                {{ fieldStats.completed }}
              </span>
            </button>

            @if (fieldStats.alerts > 0) {
              <button type="button"
                (click)="statusFilterChange.emit('alert')"
                [class]="statusFilter === 'alert' ? 'bg-rose-600 text-white font-extrabold shadow-xs ring-2 ring-rose-400/50' : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-800'"
                class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5">
                <span>🚨 Alertas</span>
                <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                      [class]="statusFilter === 'alert' ? 'bg-rose-700 text-white' : 'bg-rose-200/80 dark:bg-rose-900 text-rose-900 dark:text-rose-200'">
                  {{ fieldStats.alerts }}
                </span>
              </button>
            }

            @if ((fieldStats.highVariation ?? 0) > 0 || statusFilter === 'high_variation') {
              <button type="button"
                (click)="statusFilterChange.emit(statusFilter === 'high_variation' ? 'all' : 'high_variation')"
                [class]="statusFilter === 'high_variation' ? 'bg-rose-600 text-white font-extrabold shadow-xs ring-2 ring-rose-400/50' : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-800'"
                class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5"
                [title]="'Exibir apenas lojas com variação acima de +' + highVariationThresholdPct + '% ou abaixo de -' + highVariationThresholdPct + '%'">
                <span>📊 Var. &gt; ±{{ highVariationThresholdPct }}%</span>
                <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                      [class]="statusFilter === 'high_variation' ? 'bg-rose-700 text-white' : 'bg-rose-200/80 dark:bg-rose-900 text-rose-900 dark:text-rose-200'">
                  {{ fieldStats.highVariation ?? 0 }}
                </span>
              </button>
            }

            @if (prevMonthAudit.hasPreviousData) {
              <button type="button"
                (click)="togglePrevMissingFilter.emit()"
                [class]="statusFilter === 'prev_missing' ? 'bg-amber-600 text-white font-extrabold shadow-xs ring-2 ring-amber-400/50' : (prevMonthAudit.pendingCount > 0 ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 border border-amber-300 dark:border-amber-700' : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 border border-emerald-200 dark:border-emerald-800')"
                class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5"
                [title]="prevMonthAudit.pendingCount > 0 ? 'Exibir apenas as ' + prevMonthAudit.pendingCount + ' lojas que tinham valor no mês anterior e ainda não foram lidas' : 'Todas as lojas que tinham valor no mês anterior já foram lidas neste mês'">
                <span>⏮️ Do Mês Anterior</span>
                <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                      [class]="statusFilter === 'prev_missing' ? 'bg-amber-700 text-white' : (prevMonthAudit.pendingCount > 0 ? 'bg-amber-400 text-slate-950 font-black' : 'bg-emerald-200/80 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200')">
                  {{ prevMonthAudit.pendingCount > 0 ? prevMonthAudit.pendingCount + ' pend.' : '✓ 100%' }}
                </span>
              </button>
            }

            @if (canConfigureBill && visibleToTechCount > 0) {
              <button type="button"
                (click)="audienceFilterChange.emit(audienceFilter === 'only_tech' ? 'all' : 'only_tech')"
                [class]="audienceFilter === 'only_tech' ? 'bg-teal-600 text-white font-extrabold shadow-xs ring-2 ring-teal-400/50' : 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 border border-teal-200 dark:border-teal-800'"
                class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5"
                title="Filtrar todas as abas (Pendentes, Lidas, Alertas) apenas para lojas do Técnico em Campo">
                <span>👷 Só Téc.</span>
                <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                      [class]="audienceFilter === 'only_tech' ? 'bg-teal-800 text-white' : 'bg-teal-200/80 dark:bg-teal-900 text-teal-900 dark:text-teal-200'">
                  {{ visibleToTechCount }}
                </span>
              </button>
            }

            @if (canConfigureBill && hiddenFromTechCount > 0) {
              <button type="button"
                (click)="audienceFilterChange.emit(audienceFilter === 'hidden_tech' ? 'all' : 'hidden_tech')"
                [class]="audienceFilter === 'hidden_tech' ? 'bg-purple-600 text-white font-extrabold shadow-xs ring-2 ring-purple-400/50' : 'bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-950/70 border border-purple-200 dark:border-purple-800'"
                class="px-3 py-1.5 rounded-xl text-xs whitespace-nowrap transition-all cursor-pointer font-medium flex items-center gap-1.5"
                title="Filtrar todas as abas (Pendentes, Lidas, Alertas) apenas para lojas ocultas p/ Téc. (Só ADM)">
                <span>🙈 Só ADM (Ocultas p/ Téc.)</span>
                <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                      [class]="audienceFilter === 'hidden_tech' ? 'bg-purple-800 text-white' : 'bg-purple-200/80 dark:bg-purple-900 text-purple-900 dark:text-purple-200'">
                  {{ hiddenFromTechCount }}
                </span>
              </button>
            }
          </div>

          @if (statusFilter === 'high_variation') {
            <div class="w-full mt-2 p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div class="flex flex-wrap items-center gap-2">
                <button type="button"
                  (click)="highVariationOnlyUnjustifiedChange.emit(!highVariationOnlyUnjustified)"
                  [class]="highVariationOnlyUnjustified ? 'bg-rose-600 text-white font-bold shadow-xs' : 'bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 hover:bg-rose-100/70'"
                  class="px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1.5"
                  title="Exibir apenas lojas com variação acima do limite que ainda não possuem justificativa ou observação">
                  <span>{{ highVariationOnlyUnjustified ? '✓' : '○' }}</span>
                  <span>Sem justificativa</span>
                  <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                        [class]="highVariationOnlyUnjustified ? 'bg-rose-700 text-white' : 'bg-rose-100 dark:bg-rose-900 text-rose-800 dark:text-rose-200'">
                    {{ fieldStats.highVariationUnjustified ?? 0 }}
                  </span>
                </button>

                <div class="flex items-center gap-1 flex-wrap">
                  <span class="text-[11px] font-semibold text-rose-900/80 dark:text-rose-200/80 mr-0.5">Limite:</span>
                  @for (pct of thresholdOptions; track pct) {
                    <button type="button"
                      (click)="highVariationThresholdPctChange.emit(pct)"
                      [class]="highVariationThresholdPct === pct ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold shadow-xs' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-rose-200/80 dark:border-rose-800/60 hover:bg-rose-100/60'"
                      class="px-2 py-1 rounded-lg font-mono text-[11px] transition-all cursor-pointer"
                      [title]="'Salvar limite ±' + pct + '% para esta utilidade'">
                      ±{{ pct }}%
                    </button>
                  }
                </div>

                <div class="flex items-center gap-1 flex-wrap">
                  <span class="text-[11px] font-semibold text-rose-900/80 dark:text-rose-200/80 mr-0.5">Piso em R$:</span>
                  @for (floor of costImpactOptions; track floor) {
                    <button type="button"
                      (click)="highVariationMinCostImpactChange.emit(floor)"
                      [class]="highVariationMinCostImpact === floor ? 'bg-rose-600 text-white font-bold shadow-xs' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-rose-200/80 dark:border-rose-800/60 hover:bg-rose-100/60'"
                      class="px-2 py-1 rounded-lg font-mono text-[11px] transition-all cursor-pointer">
                      {{ floor === 0 ? 'R$ 0' : 'R$ ' + floor }}
                    </button>
                  }
                </div>
              </div>

              <div class="flex items-center gap-2 flex-wrap">
                @if (!isViewer) {
                  <button type="button"
                    (click)="openHighVariationReview.emit()"
                    [disabled]="(fieldStats.highVariation ?? 0) === 0"
                    class="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
                    [title]="'Revisar 1 a 1 as lojas com variação acima de ±' + highVariationThresholdPct + '%'">
                    <span>🔍</span>
                    <span>Revisar 1 a 1</span>
                  </button>
                }

                <button type="button"
                  (click)="copyExecutiveSummary.emit()"
                  class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs shadow-2xs transition-all cursor-pointer flex items-center gap-1"
                  title="Copiar resumo executivo de fechamento (e-mail / WhatsApp)">
                  <span>{{ summaryCopied ? '✓' : '📋' }}</span>
                  <span>{{ summaryCopied ? 'Resumo copiado' : 'Copiar resumo' }}</span>
                </button>

                @if (!isViewer) {
                  <button type="button"
                    (click)="openAiPreAudit.emit()"
                    [disabled]="(fieldStats.highVariation ?? 0) === 0"
                    class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
                    [title]="'Executar pré-auditoria com IA nas lojas filtradas com variação acima de ±' + highVariationThresholdPct + '%'">
                    <span>🤖</span>
                    <span>Auditar com IA</span>
                  </button>
                }
              </div>
            </div>
          }
        </div>
      </div>
    </div>

    <!-- Alternador de Modos de Trabalho: Lista de Lojas vs Modo Rota Guiada -->
    @if (!isViewer) {
    <div class="px-4 py-3 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
      <div class="inline-flex p-1 bg-slate-200/80 dark:bg-slate-800 rounded-xl gap-1 shadow-2xs">
        <button type="button"
          (click)="mobileViewModeChange.emit('cards')"
          [class]="mobileViewMode === 'cards' ? 'bg-white dark:bg-slate-700 text-teal-800 dark:text-teal-200 font-extrabold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'"
          class="px-3 py-1.5 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer">
          <span>📋</span>
          <span>Lista de Lojas</span>
        </button>
        <button type="button"
          (click)="mobileViewModeChange.emit('step')"
          [class]="mobileViewMode === 'step' ? 'bg-teal-600 text-white font-extrabold shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'"
          class="px-3 py-1.5 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer">
          <span>🚶</span>
          <span>Modo Rota Guiada (1 por vez)</span>
          <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono"
                [class]="mobileViewMode === 'step' ? 'bg-teal-800 text-teal-100' : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'">
            #{{ currentStepRouteOrder || (stepIndex + 1) }}
          </span>
        </button>
      </div>

      <!-- Indicador de Progresso da Rota do Shopping -->
      <div class="flex items-center gap-3 text-xs">
        <div class="flex flex-col text-right">
          <span class="font-bold text-slate-700 dark:text-slate-300">
            Progresso: {{ fieldStats.completed }}/{{ fieldStats.total }} lidas ({{ fieldStats.progressPct }}%)
          </span>
          <span class="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
            {{ fieldStats.pending }} pendentes na rota
          </span>
        </div>
        <div class="w-24 sm:w-32 bg-slate-200 dark:bg-slate-700 h-2.5 rounded-full overflow-hidden">
          <div class="bg-gradient-to-r from-teal-500 to-emerald-500 h-full transition-all duration-300"
               [style.width.%]="fieldStats.progressPct"></div>
        </div>
      </div>
    </div>
    }
  `
})
export class BillFieldControlsComponent {
  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) unit = 'kWh';
  @Input({ required: true }) selectedMonth = '';
  @Input({ required: true }) previousMonthLabel = '';
  @Input({ required: true }) isExportingExcel = false;
  @Input({ required: true }) isExportingZip = false;
  @Input({ required: true }) hasTableRows = false;
  @Input({ required: true }) canImport = false;
  @Input({ required: true }) canConfigureBill = false;
  @Input({ required: true }) canConfigure = false;
  @Input({ required: true }) isAdmin = false;
  @Input() isViewer = false;
  @Input({ required: true }) isLocked = false;
  @Input({ required: true }) activeStoresCount = 0;
  @Input({ required: true }) totalDistributedCost = 0;
  @Input() gasDistributionStats: ReturnType<typeof computeGasDistributionStats> | null = null;
  @Input({ required: true }) fieldStats!: FieldStatsSummary;
  @Input({ required: true }) pendingOcrCount = 0;
  @Input() totalPhotosCount = 0;
  @Input({ required: true }) prevMonthAudit!: ReturnType<typeof computePrevMonthAudit>;
  @Input({ required: true }) statusFilter: BillStatusFilter = 'all';
  @Input() audienceFilter: 'all' | 'only_tech' | 'hidden_tech' = 'all';
  @Input({ required: true }) mobileViewMode: 'cards' | 'step' = 'cards';
  @Input({ required: true }) searchQuery = '';
  @Input({ required: true }) sortBy = 'route';
  @Input({ required: true }) sortDirection: 'asc' | 'desc' = 'asc';
  @Input({ required: true }) hiddenFromTechCount = 0;
  @Input() highVariationThresholdPct = 30;
  @Input() highVariationMinCostImpact = 0;
  @Input() highVariationOnlyUnjustified = false;
  @Input() summaryCopied = false;
  @Input() visibleToTechCount = 0;
  @Input() currentStepRouteOrder: number | undefined;
  @Input({ required: true }) stepIndex = 0;

  readonly thresholdOptions = [20, 30, 40, 50];
  readonly costImpactOptions = [0, 50, 100, 200];

  @Output() exportExcel = new EventEmitter<void>();
  @Output() exportZip = new EventEmitter<void>();
  @Output() openImportModal = new EventEmitter<void>();
  @Output() clearMonthStores = new EventEmitter<void>();
  @Output() toggleGasAutoDistribute = new EventEmitter<void>();
  @Output() openClosingChecklist = new EventEmitter<void>();
  @Output() openBatchOcr = new EventEmitter<void>();
  @Output() batchJustifyZero = new EventEmitter<void>();
  @Output() togglePrevMissingFilter = new EventEmitter<void>();
  @Output() statusFilterChange = new EventEmitter<BillStatusFilter>();
  @Output() audienceFilterChange = new EventEmitter<'all' | 'only_tech' | 'hidden_tech'>();
  @Output() highVariationThresholdPctChange = new EventEmitter<number>();
  @Output() highVariationMinCostImpactChange = new EventEmitter<number>();
  @Output() highVariationOnlyUnjustifiedChange = new EventEmitter<boolean>();
  @Output() copyExecutiveSummary = new EventEmitter<void>();
  @Output() openHighVariationReview = new EventEmitter<void>();
  @Output() openAiPreAudit = new EventEmitter<void>();
  @Output() openPrevMonthAudit = new EventEmitter<void>();
  @Output() mobileViewModeChange = new EventEmitter<'cards' | 'step'>();
  @Output() searchQueryChange = new EventEmitter<string>();
  @Output() quickSort = new EventEmitter<'route' | 'luc' | 'name'>();
}
