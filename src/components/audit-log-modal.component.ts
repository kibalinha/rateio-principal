import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { UtilityType } from '../models';
import { AuditLogEntry } from '../services/audit-log.service';

const ACTION_LABELS: Record<string, string> = {
  reading_change: 'Alteração de leitura',
  meter_swap: 'Troca de medidor',
  justify: 'Justificativa',
  anomaly_confirm: 'Confirmação de anomalia',
  exclude_toggle: 'Fora do SAP',
  hide_tech_toggle: 'Visibilidade técnico',
  threshold_change: 'Limite de variação',
  evidence_rule_change: 'Regra de evidência',
  analyst_review: 'Revisão do analista',
  manager_approve: 'Aprovação gerencial',
  approval_reset: 'Reinício de Aprovação',
  freeze_month: 'Fechamento/congelamento',
  unfreeze_month: 'Reabertura do mês'
};

const ACTION_BADGE_CLASSES: Record<string, string> = {
  reading_change: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  meter_swap: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800',
  justify: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  anomaly_confirm: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
  exclude_toggle: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
  hide_tech_toggle: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  threshold_change: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
  evidence_rule_change: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 dark:border-fuchsia-800',
  analyst_review: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800',
  manager_approve: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
  approval_reset: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700',
  freeze_month: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  unfreeze_month: 'bg-lime-50 text-lime-700 border-lime-200 dark:bg-lime-950/60 dark:text-lime-300 dark:border-lime-800'
};

const ACTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'all', label: 'Todas as ações' },
  { value: 'reading_change', label: ACTION_LABELS['reading_change'] },
  { value: 'meter_swap', label: ACTION_LABELS['meter_swap'] },
  { value: 'justify', label: ACTION_LABELS['justify'] },
  { value: 'anomaly_confirm', label: ACTION_LABELS['anomaly_confirm'] },
  { value: 'exclude_toggle', label: ACTION_LABELS['exclude_toggle'] },
  { value: 'hide_tech_toggle', label: ACTION_LABELS['hide_tech_toggle'] },
  { value: 'threshold_change', label: ACTION_LABELS['threshold_change'] },
  { value: 'evidence_rule_change', label: ACTION_LABELS['evidence_rule_change'] },
  { value: 'analyst_review', label: ACTION_LABELS['analyst_review'] },
  { value: 'manager_approve', label: ACTION_LABELS['manager_approve'] },
  { value: 'approval_reset', label: ACTION_LABELS['approval_reset'] },
  { value: 'freeze_month', label: ACTION_LABELS['freeze_month'] },
  { value: 'unfreeze_month', label: ACTION_LABELS['unfreeze_month'] }
];

@Component({
  selector: 'app-audit-log-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe],
  template: `
    @if (isOpen) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-log-modal-title"
        (click)="onClose()">
        <div
          class="bg-white dark:bg-slate-900 rounded-3xl max-w-5xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-scale-in"
          (click)="$event.stopPropagation()">
          <!-- Cabeçalho -->
          <div class="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3 shrink-0">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                  {{ utilityLabel }}
                </span>
                @if (selectedMonth) {
                  <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    {{ selectedMonth }}
                  </span>
                }
                <span class="text-[11px] text-slate-500 dark:text-slate-400">
                  {{ entries.length }} registro(s)
                </span>
              </div>
              <h3 id="audit-log-modal-title" class="font-extrabold text-slate-900 dark:text-white text-base sm:text-lg mt-1.5 flex items-center gap-2">
                <span>📜</span>
                <span>Trilha de Auditoria</span>
              </h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Histórico cronológico imutável de alterações, justificativas, trocas de medidor e aprovações.
              </p>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="onSyncCloud()"
                [disabled]="isSyncing"
                class="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors flex items-center gap-1.5 shadow-xs">
                <span [class.animate-spin]="isSyncing" class="inline-block">↻</span>
                <span>{{ isSyncing ? 'Sincronizando...' : 'Sincronizar Nuvem' }}</span>
              </button>
              <button
                type="button"
                (click)="onClose()"
                aria-label="Fechar trilha de auditoria"
                class="text-slate-400 hover:text-slate-700 dark:hover:text-white text-lg font-bold p-1 cursor-pointer transition-colors">
                ✕
              </button>
            </div>
          </div>

          <!-- Filtros -->
          <div class="p-3 sm:px-5 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-2.5 shrink-0">
            <div class="flex-1">
              <label for="audit-log-search" class="sr-only">Buscar na auditoria</label>
              <input
                id="audit-log-search"
                type="search"
                [(ngModel)]="searchTerm"
                placeholder="Buscar por loja/ID, LUC, responsável ou motivo..."
                class="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400" />
            </div>

            <div class="sm:w-60">
              <label for="audit-log-action-filter" class="sr-only">Filtrar por ação</label>
              <select
                id="audit-log-action-filter"
                [(ngModel)]="actionFilter"
                class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-indigo-400 cursor-pointer">
                @for (opt of actionOptions; track opt.value) {
                  <option [value]="opt.value">{{ opt.label }}</option>
                }
              </select>
            </div>

            @if (hasActiveFilters) {
              <button
                type="button"
                (click)="clearFilters()"
                class="px-3 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors shrink-0">
                Limpar
              </button>
            }
          </div>

          <!-- Lista cronológica -->
          <div class="flex-1 overflow-y-auto p-3 sm:p-5 space-y-2.5">
            @for (entry of filteredEntries; track entry.id) {
              <article class="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-slate-300 dark:hover:border-slate-700 transition-colors space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold"
                      [class]="getActionBadgeClass(entry.action)">
                      {{ getActionLabel(entry.action) }}
                    </span>

                    @if (entry.luc || entry.storeId) {
                      <span class="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                        @if (entry.luc) {
                          LUC {{ entry.luc }}
                        }
                        @if (entry.luc && entry.storeId) {
                          <span class="opacity-60"> · </span>
                        }
                        @if (entry.storeId) {
                          <span class="opacity-80">{{ entry.storeId }}</span>
                        }
                      </span>
                    } @else {
                      <span class="text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                        Geral / Configuração
                      </span>
                    }

                    @if (entry.field) {
                      <span class="text-[10px] font-mono text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 rounded">
                        {{ entry.field }}
                      </span>
                    }
                  </div>

                  <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span class="font-semibold text-slate-700 dark:text-slate-200">{{ entry.actor || 'Sistema' }}</span>
                    <span>·</span>
                    <time [attr.datetime]="entry.timestamp" class="font-mono">
                      {{ entry.timestamp | date:'dd/MM/yyyy HH:mm:ss' }}
                    </time>
                  </div>
                </div>

                @if (hasValueChange(entry)) {
                  <div class="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-slate-50 dark:bg-slate-800/70 rounded-xl px-3 py-2 border border-slate-100 dark:border-slate-800">
                    <span class="text-slate-500 dark:text-slate-400 font-sans font-bold uppercase text-[10px]">Antes:</span>
                    <span
                      class="text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 px-1.5 py-0.5 rounded break-all max-w-xs sm:max-w-sm truncate"
                      [title]="formatValueFull(entry.previousValue)">
                      {{ formatValue(entry.previousValue) }}
                    </span>
                    <span class="text-slate-400 font-bold">→</span>
                    <span class="text-slate-500 dark:text-slate-400 font-sans font-bold uppercase text-[10px]">Depois:</span>
                    <span
                      class="text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded break-all max-w-xs sm:max-w-sm truncate"
                      [title]="formatValueFull(entry.newValue)">
                      {{ formatValue(entry.newValue) }}
                    </span>
                  </div>
                }

                @if (entry.reason) {
                  <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong class="text-slate-700 dark:text-slate-200">Motivo:</strong>
                    {{ entry.reason }}
                  </p>
                }
              </article>
            } @empty {
              <div class="py-12 text-center space-y-2">
                <p class="text-3xl">📋</p>
                @if (entries.length === 0) {
                  <p class="text-sm font-bold text-slate-700 dark:text-slate-200">Nenhum evento de auditoria registrado ainda</p>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Use "Sincronizar Nuvem" para buscar registros de outros usuários ou continue operando o rateio.
                  </p>
                } @else {
                  <p class="text-sm font-bold text-slate-700 dark:text-slate-200">Nenhum registro corresponde aos filtros atuais</p>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Ajuste a busca ou selecione outra ação para visualizar os registros.
                  </p>
                }
              </div>
            }
          </div>

          <!-- Rodapé -->
          <div class="p-3.5 sm:px-5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <span class="text-xs text-slate-500 dark:text-slate-400">
              Exibindo <strong class="text-slate-700 dark:text-slate-200">{{ filteredEntries.length }}</strong> de {{ entries.length }} registro(s)
            </span>
            <button
              type="button"
              (click)="onClose()"
              class="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors">
              Fechar
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class AuditLogModalComponent {
  @Input() isOpen = false;
  @Input() entries: readonly AuditLogEntry[] = [];
  @Input() utilityType: UtilityType = 'luz';
  @Input() selectedMonth = '';
  @Input() isSyncing = false;

  @Output() close = new EventEmitter<void>();
  @Output() syncCloud = new EventEmitter<void>();

  searchTerm = '';
  actionFilter: string = 'all';

  readonly actionOptions = ACTION_OPTIONS;

  get utilityLabel(): string {
    if (this.utilityType === 'agua') return 'Água';
    if (this.utilityType === 'gas') return 'Gás';
    return 'Energia (Luz)';
  }

  get hasActiveFilters(): boolean {
    return this.searchTerm.trim().length > 0 || this.actionFilter !== 'all';
  }

  get filteredEntries(): AuditLogEntry[] {
    const query = this.searchTerm.trim().toLowerCase();
    const action = this.actionFilter;

    return [...this.entries]
      .sort((a, b) => {
        const timeA = Date.parse(a.timestamp || '');
        const timeB = Date.parse(b.timestamp || '');
        if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
          return timeB - timeA;
        }
        return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
      })
      .filter(entry => {
        if (action !== 'all' && String(entry.action) !== action) {
          return false;
        }
        if (!query) {
          return true;
        }
        const actionLabel = this.getActionLabel(entry.action);
        const haystack = [
          entry.storeId ?? '',
          entry.luc ?? '',
          entry.actor ?? '',
          entry.reason ?? '',
          entry.field ?? '',
          actionLabel
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      });
  }

  getActionLabel(action: string): string {
    return ACTION_LABELS[action] ?? action;
  }

  getActionBadgeClass(action: string): string {
    return (
      ACTION_BADGE_CLASSES[action] ??
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
    );
  }

  hasValueChange(entry: AuditLogEntry): boolean {
    return entry.previousValue !== undefined || entry.newValue !== undefined;
  }

  formatValueFull(value: unknown): string {
    if (value === null) return 'null';
    if (value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
    if (typeof value === 'number' || typeof value === 'string') return String(value);
    try {
      return JSON.stringify(value);
    } catch {
      return '[objeto]';
    }
  }

  formatValue(value: unknown): string {
    const full = this.formatValueFull(value);
    return full.length > 90 ? `${full.slice(0, 87)}...` : full;
  }

  clearFilters(): void {
    this.searchTerm = '';
    this.actionFilter = 'all';
  }

  onSyncCloud(): void {
    if (this.isSyncing) return;
    this.syncCloud.emit();
  }

  onClose(): void {
    this.close.emit();
  }
}
