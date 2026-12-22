import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { AiPreAuditCategory, AiPreAuditItem, AiPreAuditPriority, AiPreAuditResult } from '../services/ai-pre-audit.service';

@Component({
  selector: 'app-ai-pre-audit-modal',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe],
  template: `
    @if (isOpen) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
           (click)="close.emit()">
        <div class="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
             (click)="$event.stopPropagation()">
          <!-- Header -->
          <div class="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-indigo-50/70 dark:bg-indigo-950/30">
            <div>
              <h3 class="text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <span>🤖</span>
                <span>Pré-auditoria de Variações (±{{ thresholdPct }}%)</span>
              </h3>
              <p class="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                @if (isLoading) {
                  Analisando lojas fora da faixa com IA...
                } @else if (result) {
                  {{ result.summary }}
                }
              </p>
            </div>
            <button type="button"
                    (click)="close.emit()"
                    class="w-8 h-8 rounded-lg hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 font-bold cursor-pointer">
              ✕
            </button>
          </div>

          <!-- Body -->
          <div class="p-5 overflow-y-auto flex-1 space-y-3">
            @if (isLoading) {
              <div class="py-12 text-center space-y-3">
                <div class="w-10 h-10 mx-auto rounded-full border-4 border-indigo-200 border-t-indigo-600 animate-spin"></div>
                <p class="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  Classificando riscos, possíveis erros de digitação e falta de foto...
                </p>
              </div>
            } @else if (result && result.items.length > 0) {
              <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pb-1">
                <span>
                  Origem:
                  <strong class="text-slate-700 dark:text-slate-200">{{ result.modelLabel }}</strong>
                  @if (result.source === 'local_fallback') {
                    <span class="ml-1 text-amber-600 dark:text-amber-400">(fallback local seguro)</span>
                  }
                </span>
                <span>{{ result.items.length }} loja(s) analisada(s)</span>
              </div>

              @for (item of result.items; track item.storeId) {
                <div class="p-3.5 rounded-xl border transition-colors"
                     [class]="getCardClass(item.priority)">
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="px-1.5 py-0.5 rounded bg-slate-900 dark:bg-slate-700 text-white font-mono text-[10px] font-bold">
                          {{ item.luc }}
                        </span>
                        <span class="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {{ item.storeName }}
                        </span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                              [class]="getCategoryBadgeClass(item.category)">
                          {{ item.categoryLabel }}
                        </span>
                      </div>
                      <p class="text-xs text-slate-700 dark:text-slate-300 mt-1.5">
                        {{ item.diagnosis }}
                      </p>
                      <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        <strong>Ação sugerida:</strong> {{ item.suggestedAction }}
                      </p>
                    </div>

                    <div class="text-right shrink-0 space-y-1">
                      <div class="inline-flex items-center px-2 py-0.5 rounded-md font-mono text-xs font-bold bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60">
                        {{ item.variation > 0 ? '+' : '' }}{{ item.variation | number:'1.1-1' }}%
                      </div>
                      <div class="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        Δ {{ item.costDiff > 0 ? '+' : '' }}{{ item.costDiff | currency:'BRL' }}
                      </div>
                      <div class="flex items-center justify-end gap-1.5 pt-1">
                        <span class="text-[10px]" [class]="item.hasPhoto ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'">
                          {{ item.hasPhoto ? '📷 c/ foto' : '⚠️ s/ foto' }}
                        </span>
                        @if (canEdit) {
                          <button type="button"
                                  (click)="justifyStore.emit(item.storeId)"
                                  class="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer">
                            Justificar
                          </button>
                        }
                      </div>
                    </div>
                  </div>
                </div>
              }
            } @else {
              <div class="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Nenhuma loja encontrada fora da faixa de ±{{ thresholdPct }}% com os filtros atuais.
              </div>
            }
          </div>

          <!-- Footer -->
          <div class="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/80">
            <button type="button"
                    (click)="rerun.emit()"
                    [disabled]="isLoading"
                    class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors">
              ↻ Reanalisar
            </button>
            <button type="button"
                    (click)="close.emit()"
                    class="px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors">
              Fechar
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class AiPreAuditModalComponent {
  @Input() isOpen = false;
  @Input() isLoading = false;
  @Input() thresholdPct = 30;
  @Input() canEdit = false;
  @Input() result: AiPreAuditResult | null = null;

  @Output() close = new EventEmitter<void>();
  @Output() rerun = new EventEmitter<void>();
  @Output() justifyStore = new EventEmitter<string>();

  getCardClass(priority: AiPreAuditPriority): string {
    if (priority === 'high') {
      return 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/70';
    }
    if (priority === 'medium') {
      return 'bg-amber-50/30 dark:bg-amber-950/15 border-amber-200 dark:border-amber-900/60';
    }
    return 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700';
  }

  getCategoryBadgeClass(category: AiPreAuditCategory): string {
    switch (category) {
      case 'typo':
        return 'bg-rose-600 text-white';
      case 'leak_or_surge':
        return 'bg-orange-100 dark:bg-orange-950 text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-800';
      case 'missing_photo':
        return 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
      case 'drop_or_rollover':
        return 'bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800';
      case 'justified':
        return 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800';
      default:
        return 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200';
    }
  }
}
