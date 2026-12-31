import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UtilityType } from '../models';
import { UtilityStatsSummary } from '../services/bill-calculator.helpers';

@Component({
  selector: 'app-bill-top-bar',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe],
  template: `
    <!-- Top Bar: Month Selection, Utility Pills & Actions (Terceiro Pilar) -->
    <div class="bg-white dark:bg-slate-900 p-3.5 md:p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col xl:flex-row justify-between items-stretch xl:items-center gap-3.5 transition-colors">

      <div class="flex items-center justify-between gap-3 flex-wrap">

        <!-- SELETOR MENSAL DE REFERÊNCIA PREMIUM COM CONTROLES TEMPORAIS -->
        <div class="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/90 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xs">

          <!-- Botão Mês Anterior -->
          <button type="button"
            (click)="previousMonth.emit()"
            aria-label="Ir para o mês anterior"
            class="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white flex items-center justify-center font-bold text-xs sm:text-sm shadow-xs transition-all active:scale-95 cursor-pointer border border-slate-200/80 dark:border-slate-600/80"
            title="Ir para o mês anterior">
            <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M15 19l-7-7 7-7" />
            </svg>
          </button>

          <!-- Card Central do Mês com Input Nativo Integrado -->
          <div class="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xs">
            <span class="text-xs">📅</span>
            <div class="flex flex-col text-left">
              <span class="text-[9px] uppercase font-black text-slate-400 dark:text-slate-500 tracking-wider">Mês de Referência</span>
              <div class="flex items-center gap-1">
                <input type="month"
                  [ngModel]="selectedMonth"
                  (ngModelChange)="monthChange.emit($event)"
                  aria-label="Escolher mês e ano de referência no calendário"
                  class="bg-transparent border-none text-slate-800 dark:text-slate-100 font-extrabold text-xs sm:text-sm focus:ring-0 p-0 cursor-pointer outline-none font-mono"
                  title="Clique para escolher qualquer mês no calendário">
                @if (isLocked) {
                  <span class="text-[9px] bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 px-1 py-0.2 rounded-md font-mono font-bold" title="Mês Congelado e Fechado para cobrança">🔒 Fechado</span>
                }
              </div>
            </div>
          </div>

          <!-- Botão Próximo Mês -->
          <button type="button"
            (click)="nextMonth.emit()"
            aria-label="Ir para o próximo mês"
            class="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white flex items-center justify-center font-bold text-xs sm:text-sm shadow-xs transition-all active:scale-95 cursor-pointer border border-slate-200/80 dark:border-slate-600/80"
            title="Ir para o próximo mês">
            <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 5l7 7-7 7" />
            </svg>
          </button>

          <!-- Botão 'Hoje' / Mês Atual -->
          @if (!isCurrentMonth) {
            <button type="button"
              (click)="currentMonthClick.emit()"
              aria-label="Voltar para o mês corrente atual"
              class="px-2.5 py-1.5 min-h-[34px] rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-[10px] font-extrabold cursor-pointer transition-all shadow-2xs whitespace-nowrap"
              title="Voltar para o mês corrente atual">
              Hoje
            </button>
          }
        </div>

        <!-- ALTERNADOR DE CONCESSIONÁRIAS / UTILITIES SEGMENTED CONTROL -->
        <div class="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-1 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xs">

          <!-- Energia / Luz -->
          <button type="button" (click)="utilityChange.emit('luz')"
            [class]="utilityType === 'luz'
              ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-black shadow-md ring-2 ring-amber-400/40'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 font-bold'"
            class="px-3 py-1.5 rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer">
            <span>⚡ Energia</span>
            <span class="text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold"
                  [class]="utilityType === 'luz' ? 'bg-slate-950/20 text-slate-950' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400'">
              {{ utilityStats.luz.completed }}/{{ utilityStats.luz.total }}
            </span>
          </button>

          <!-- Água -->
          <button type="button" (click)="utilityChange.emit('agua')"
            [class]="utilityType === 'agua'
              ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-black shadow-md ring-2 ring-blue-400/40'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 font-bold'"
            class="px-3 py-1.5 rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer">
            <span>💧 Água</span>
            <span class="text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold"
                  [class]="utilityType === 'agua' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400'">
              {{ utilityStats.agua.completed }}/{{ utilityStats.agua.total }}
            </span>
          </button>

          <!-- Gás -->
          <button type="button" (click)="utilityChange.emit('gas')"
            [class]="utilityType === 'gas'
              ? 'bg-gradient-to-r from-orange-500 to-rose-600 text-white font-black shadow-md ring-2 ring-rose-400/40'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 font-bold'"
            class="px-3 py-1.5 rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer">
            <span>🔥 Gás</span>
            <span class="text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold"
                  [class]="utilityType === 'gas' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400'">
              {{ utilityStats.gas.completed }}/{{ utilityStats.gas.total }}
            </span>
          </button>
        </div>

        <!-- AUTO-SAVE & STATUS DE REDE -->
        <div class="flex items-center gap-2">
          <!-- Indicador Auto-Save -->
          <div class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-2xs border"
              [class]="saveStatus === 'saving'
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'">
            @if (saveStatus === 'saving') {
              <svg class="animate-spin h-3.5 w-3.5 text-amber-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
              <span>Salvando...</span>
            } @else {
              <span class="text-emerald-500 font-bold">✓</span>
              <span class="hidden sm:inline">Salvo</span>
            }
          </div>

          <!-- Pill IndexedDB Offline / Sincronização -->
          @if (!isOnline) {
            <div class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 shadow-2xs"
                 title="Modo offline ativo: as leituras são gravadas com segurança no IndexedDB e serão sincronizadas quando houver conexão">
              <span>📡 Offline</span>
              @if (pendingSyncCount > 0) {
                <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-100 font-mono">
                  {{ pendingSyncCount }} pend.
                </span>
              }
            </div>
          } @else if (pendingSyncCount > 0) {
            <button type="button"
              (click)="syncPending.emit()"
              [disabled]="syncStatus === 'syncing'"
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-100 dark:bg-blue-950/70 text-blue-900 dark:text-blue-200 border border-blue-300 dark:border-blue-700 hover:bg-blue-200 cursor-pointer transition-all shadow-xs"
              title="Clique para sincronizar agora com o sistema">
              @if (syncStatus === 'syncing') {
                <span class="animate-spin text-xs">⏳</span>
                <span>Sincronizando...</span>
              } @else {
                <span>🔄 Sincronizar ({{ pendingSyncCount }})</span>
              }
            </button>
          } @else {
            <div class="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                 title="Banco local IndexedDB sincronizado">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span class="text-[11px] font-mono">IndexedDB OK</span>
            </div>
          }
        </div>

      </div>

      <!-- AÇÕES EXECUTIVAS E CONTÁBEIS -->
      <div class="flex items-center gap-2 justify-between xl:justify-end flex-wrap">
        <span class="hidden md:inline text-xs text-slate-400 italic font-mono">
          {{ lastSaved ? 'Sincronizado: ' + (lastSaved | date:'shortTime') : '' }}
        </span>

        <!-- Botão Qualidade do OCR (apenas administrador) -->
        @if (isAdmin) {
          <button
            type="button"
            (click)="openOcrQuality.emit()"
            class="px-3 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Ver a taxa de acerto do OCR e onde ele mais erra">
            <span>📊</span>
            <span class="hidden sm:inline">Qualidade OCR</span>
          </button>
        }

        <!-- Botão Processar OCR em Lote -->
        @if (!isViewer && (pendingOcrCount > 0 || isBatchOcrRunning)) {
          <button
            type="button"
            (click)="openBatchOcr.emit()"
            [disabled]="isLocked"
            class="px-3 py-2 bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-700 hover:to-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            [class.animate-pulse]="isBatchOcrRunning"
            title="Processar fotos pendentes em lote por inteligência artificial">
            @if (isBatchOcrRunning) {
              <span class="animate-spin text-xs">⏳</span>
              <span>{{ batchOcrProgress.current }}/{{ batchOcrProgress.total }}</span>
            } @else {
              <span>⚡</span>
              <span class="hidden sm:inline">Processar Fotos</span>
              <span class="bg-white/20 px-1.5 py-0.2 rounded-full font-mono text-[10px]">{{ pendingOcrCount }}</span>
            }
          </button>
        }

        <!-- Botão Checklist de Auditoria e Fechamento (Admin) -->
        @if (isAdmin) {
          <button
            type="button"
            (click)="openClosingChecklist.emit()"
            [class]="isLocked ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-200' : (canFreeze ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-200')"
            class="px-3.5 py-2 border rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Auditoria contábil e checklist de fechamento de mês">
            <span>🛡️</span>
            <span class="hidden sm:inline">Auditoria & Fechamento</span>
            <span class="sm:hidden">Auditoria</span>
            @if (isLocked) {
              <span class="text-[10px] bg-amber-200 dark:bg-amber-900 text-amber-950 dark:text-amber-100 px-1.5 py-0.2 rounded font-mono font-bold">🔒 Fechado</span>
            } @else if (canFreeze) {
              <span class="text-[10px] bg-emerald-800 text-white px-1.5 py-0.2 rounded font-mono font-bold">Pronto</span>
            } @else {
              <span class="text-[10px] bg-amber-400 text-slate-950 px-1.5 py-0.2 rounded font-mono font-bold">{{ checklistPendingCount }} pend.</span>
            }
          </button>
        }

        <!-- Botão Trilha de Auditoria (Log de Alterações) -->
        <button
          type="button"
          (click)="openAuditLog.emit()"
          aria-label="Abrir log de auditoria"
          class="px-3 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          title="Abrir trilha de auditoria (log de alterações)">
          <span>📜</span>
          <span>Auditoria</span>
          @if (auditLogCount > 0) {
            <span class="px-1.5 py-0.2 rounded-full font-mono text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
              {{ auditLogCount }}
            </span>
          }
        </button>

        <!-- Botão Exportar Excel no Topo -->
        <button
          type="button"
          (click)="exportExcel.emit()"
          [disabled]="isExportingExcel || !hasTableRows"
          class="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          title="Exportar demonstrativo completo de rateio em planilha Excel (.xlsx)">
          @if (isExportingExcel) {
            <span class="animate-spin text-xs">⏳</span>
            <span>Exportando...</span>
          } @else {
            <span>📊</span>
            <span class="hidden sm:inline">Exportar Excel</span>
            <span class="sm:hidden">Excel</span>
          }
        </button>

        <!-- Botão Exportar Excel Multi-Mês (Período personalizado: 3m, 6m, 12m ou X meses) -->
        <button
          type="button"
          (click)="openMultiMonthExport.emit()"
          class="px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          title="Exportar planilha Excel Premium com vários meses (3, 6, 12 ou quantidade personalizada)">
          <span>📅</span>
          <span class="hidden sm:inline">Excel Período</span>
          <span class="sm:hidden">Período</span>
        </button>

        <!-- Botão Planilha Controladoria (Água, Gás e Elétrica: modelo oficial 2026 + aba 2027) -->
        @if (utilityType === 'agua' || utilityType === 'gas' || utilityType === 'luz') {
          <button
            type="button"
            (click)="exportControladoria.emit()"
            [disabled]="isExportingControladoria"
            class="px-3.5 py-2 bg-cyan-700 hover:bg-cyan-800 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap border border-cyan-500/40"
            [title]="'Exportar Planilha Controladoria de ' + (utilityType === 'gas' ? 'Gás' : utilityType === 'luz' ? 'Elétrica' : 'Água') + ' no modelo oficial (com aba 2026 atualizada e aba 2027 comparativa)'">
            @if (isExportingControladoria) {
              <span class="animate-spin text-xs">⏳</span>
              <span>Gerando...</span>
            } @else {
              <span>📋</span>
              <span class="hidden sm:inline">Planilha Controladoria</span>
              <span class="sm:hidden">Controladoria</span>
            }
          </button>
        }

        <!-- Botão HTML Interativo Comparativo (Luz, Água e Gás: mês selecionado vs anterior) -->
        <button
          type="button"
          (click)="exportHtml.emit()"
          [disabled]="isExportingHtml || !hasTableRows"
          class="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap border border-indigo-500/40"
          [title]="'Gerar HTML interativo comparando ' + selectedMonth + ' com o mês anterior (' + (utilityType === 'luz' ? 'Elétrica' : utilityType === 'agua' ? 'Água' : 'Gás') + ')'">
          @if (isExportingHtml) {
            <span class="animate-spin text-xs">⏳</span>
            <span>Gerando...</span>
          } @else {
            <span>📈</span>
            <span class="hidden sm:inline">HTML Comparativo</span>
            <span class="sm:hidden">HTML</span>
          }
        </button>

        <!-- Botão Exportar Pacote ZIP Completo -->
        <button
          type="button"
          (click)="exportZip.emit()"
          [disabled]="isExportingZip || !hasTableRows"
          class="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap border border-slate-700"
          title="Exportar pacote completo de auditoria em arquivo ZIP contendo a planilha Excel (.xlsx) e as fotos dos medidores organizadas por Loja/LUC">
          @if (isExportingZip) {
            <span class="animate-spin text-xs">⏳</span>
            <span>Gerando ZIP...</span>
          } @else {
            <span>📦</span>
            <span class="hidden sm:inline">Pacote ZIP</span>
            <span class="sm:hidden">ZIP</span>
          }
        </button>

        <!-- Botão Apagar Lojas / Dados deste Mês (apenas deste tipo e mês) -->
        @if (canConfigureBill && !isLocked && canClearMonth) {
          <button
            type="button"
            (click)="clearMonthStores.emit()"
            class="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            [title]="'Apagar todas as lojas e dados de ' + (utilityType === 'luz' ? 'Energia/Luz' : (utilityType === 'agua' ? 'Água' : 'Gás')) + ' deste mês (' + selectedMonth + ')'">
            <span>🗑️</span>
            <span class="hidden sm:inline">{{ activeStoresCount > 0 ? 'Apagar lojas' : 'Apagar dados do mês' }}</span>
          </button>
        }
      </div>
    </div>

    <!-- Locked Month Notice Banner -->
    @if (isLocked) {
      <div class="p-3.5 bg-slate-900 text-white rounded-xl border border-slate-700 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs shadow-md animate-fade-in">
        <div class="flex items-center gap-2.5">
          <span class="text-xl">🔒</span>
          <div>
            <div class="font-bold text-sm text-amber-400">Rateio Consolidado e Congelado</div>
            <div class="text-slate-300 text-xs">As medições e custos deste mês foram fechados para cobrança. Edições de leituras e fotos estão desabilitadas.</div>
            @if (lockedAt) {
              <div class="text-slate-400 text-[11px] mt-0.5">Fechado em {{ lockedAt | date:'short' }} {{ lockedBy ? 'por ' + lockedBy : '' }}</div>
            }
          </div>
        </div>
        @if (isAdmin) {
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" (click)="openClosingChecklist.emit()" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg text-xs cursor-pointer whitespace-nowrap transition-colors shadow-xs border border-slate-600">
              🛡️ Ver Checklist
            </button>
            <button type="button" (click)="unfreezeMonth.emit()" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-lg text-xs cursor-pointer whitespace-nowrap transition-colors shadow-xs">
              🔓 Reabrir Mês
            </button>
          </div>
        }
      </div>
    }

    @if (!isLocked && isViewer) {
      <div class="p-3 bg-blue-50/80 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200 rounded-xl border border-blue-200 dark:border-blue-800/60 flex items-center gap-2.5 text-xs shadow-2xs">
        <span class="text-base shrink-0">🕒</span>
        <div>
          <strong class="font-bold">Dados preliminares:</strong>
          <span class="ml-1 text-blue-800 dark:text-blue-300">este mês ainda está em aberto e os valores podem sofrer ajustes até o fechamento oficial pelo administrador.</span>
        </div>
      </div>
    }

    <!-- Offline Notice Banner for Field Technicians -->
    @if (!isOnline) {
      <div class="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3 text-xs shadow-xs animate-fade-in">
        <div class="flex items-center gap-2">
          <span class="text-base shrink-0">📡</span>
          <div>
            <strong class="font-bold">Modo Offline Ativo (IndexedDB):</strong>
            <span class="ml-1 text-amber-800 dark:text-amber-300">
              Você pode continuar preenchendo as leituras em campo normalmente sem internet. Seus dados estão 100% seguros no armazenamento local do aparelho e serão sincronizados automaticamente assim que você reconectar.
            </span>
          </div>
        </div>
        @if (pendingSyncCount > 0) {
          <span class="px-2 py-0.5 bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-200 rounded-full font-mono font-bold text-[10px] whitespace-nowrap shrink-0">
            {{ pendingSyncCount }} pendente(s)
          </span>
        }
      </div>
    }
  `
})
export class BillTopBarComponent {
  @Input({ required: true }) selectedMonth = '';
  @Input({ required: true }) isCurrentMonth = true;
  @Input({ required: true }) isLocked = false;
  @Input() lockedAt: string | null = null;
  @Input() lockedBy: string | null = null;
  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) utilityStats!: UtilityStatsSummary;
  @Input({ required: true }) saveStatus: 'saved' | 'saving' | 'error' = 'saved';
  @Input() lastSaved: string | null = null;
  @Input({ required: true }) isOnline = true;
  @Input({ required: true }) pendingSyncCount = 0;
  @Input({ required: true }) syncStatus = 'idle';
  @Input({ required: true }) isAdmin = false;
  @Input() isViewer = false;
  @Input({ required: true }) canConfigureBill = false;
  @Input({ required: true }) pendingOcrCount = 0;
  @Input({ required: true }) isBatchOcrRunning = false;
  @Input({ required: true }) batchOcrProgress: { current: number; total: number } = { current: 0, total: 0 };
  @Input({ required: true }) canFreeze = false;
  @Input({ required: true }) checklistPendingCount = 0;
  @Input({ required: true }) isExportingExcel = false;
  @Input({ required: true }) isExportingZip = false;
  @Input() isExportingControladoria = false;
  @Input() isExportingHtml = false;
  @Input({ required: true }) hasTableRows = false;
  @Input({ required: true }) canClearMonth = false;
  @Input({ required: true }) activeStoresCount = 0;
  @Input() auditLogCount = 0;

  @Output() previousMonth = new EventEmitter<void>();
  @Output() nextMonth = new EventEmitter<void>();
  @Output() currentMonthClick = new EventEmitter<void>();
  @Output() monthChange = new EventEmitter<string>();
  @Output() utilityChange = new EventEmitter<UtilityType>();
  @Output() syncPending = new EventEmitter<void>();
  @Output() openOcrQuality = new EventEmitter<void>();
  @Output() openBatchOcr = new EventEmitter<void>();
  @Output() openClosingChecklist = new EventEmitter<void>();
  @Output() openAuditLog = new EventEmitter<void>();
  @Output() unfreezeMonth = new EventEmitter<void>();
  @Output() exportExcel = new EventEmitter<void>();
  @Output() openMultiMonthExport = new EventEmitter<void>();
  @Output() exportControladoria = new EventEmitter<void>();
  @Output() exportHtml = new EventEmitter<void>();
  @Output() exportZip = new EventEmitter<void>();
  @Output() clearMonthStores = new EventEmitter<void>();
}
