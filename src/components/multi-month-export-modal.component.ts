import { Component, EventEmitter, HostListener, Input, OnChanges, Output, SimpleChanges, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BillData, UtilityType } from '../models';
import {
  formatShortMonthLabel,
  generateMonthRange,
  getBillForMonth
} from '../services/premium-multi-month-excel.helpers';

@Component({
  selector: 'app-multi-month-export-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (isOpen) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-label="Exportar Excel Multi-Mês"
        (click)="close.emit()">
        <div
          class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg my-auto shadow-2xl overflow-hidden flex flex-col"
          (click)="$event.stopPropagation()">

          <!-- HEADER -->
          <div class="p-4 bg-slate-900 text-white flex items-center justify-between gap-3 border-b border-slate-800">
            <div class="flex items-center gap-2.5">
              <div class="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-lg">
                📅
              </div>
              <div>
                <h3 class="text-sm font-black leading-tight">Exportar Excel Multi-Mês (Premium)</h3>
                <p class="text-[11px] text-slate-400">
                  {{ utilityLabel }} • com fórmulas dinâmicas, evolução, filtros e base detalhada
                </p>
              </div>
            </div>
            <button
              type="button"
              (click)="close.emit()"
              aria-label="Fechar"
              class="w-8 h-8 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-lg cursor-pointer transition-colors">
              ✕
            </button>
          </div>

          <!-- BODY -->
          <div class="p-4 sm:p-5 space-y-4 text-xs text-slate-700 dark:text-slate-200">

            <!-- Atalhos rápidos -->
            <div>
              <label class="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                Quantidade de meses
              </label>
              <div class="grid grid-cols-3 gap-2 mb-3">
                @for (preset of presets; track preset) {
                  <button
                    type="button"
                    (click)="selectCount(preset)"
                    [class]="monthCount() === preset
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm font-black'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold'"
                    class="py-2 px-3 rounded-xl border text-xs transition-all cursor-pointer">
                    {{ preset }} meses
                  </button>
                }
              </div>

              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label for="mm-count" class="block text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Ou digite X meses (2 a 36)
                  </label>
                  <input
                    id="mm-count"
                    type="number"
                    min="2"
                    max="36"
                    [ngModel]="monthCount()"
                    (ngModelChange)="onCustomCount($event)"
                    class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono font-bold text-xs focus:ring-2 focus:ring-emerald-500 outline-none">
                </div>
                <div>
                  <label for="mm-end" class="block text-[10px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    Até o mês (Referência)
                  </label>
                  <input
                    id="mm-end"
                    type="month"
                    [ngModel]="endMonth()"
                    (ngModelChange)="onEndMonthChange($event)"
                    class="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono font-bold text-xs focus:ring-2 focus:ring-emerald-500 outline-none">
                </div>
              </div>
            </div>

            <!-- Prévia dos meses incluídos -->
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-[11px] text-slate-700 dark:text-slate-200">
                  Meses incluídos ({{ previewMonths().length }})
                </span>
                <span class="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 font-bold">
                  {{ populatedCount() }}/{{ previewMonths().length }} com dados
                </span>
              </div>
              <div class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                @for (m of previewMonths(); track m.month) {
                  <span
                    class="px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border"
                    [class]="m.hasData
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700'">
                    {{ m.hasData ? '✓' : '○' }} {{ m.label }}
                  </span>
                }
              </div>
            </div>

            <!-- Abas incluídas -->
            <div class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              <strong class="text-slate-700 dark:text-slate-200">5 abas geradas com fórmulas nativas e gráficos:</strong>
              <span class="block mt-0.5">
                1. <em>Resumo Período</em> • 2. <em>Evolução Custo (R$)</em> • 3. <em>Evolução Consumo</em> • 4. <em>Base Detalhada</em> • 5. <em>Dashboard Loja</em> (lista suspensa + 2 gráficos dinâmicos).
              </span>
            </div>
          </div>

          <!-- FOOTER -->
          <div class="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              (click)="close.emit()"
              class="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs cursor-pointer transition-colors">
              Cancelar
            </button>
            <button
              type="button"
              (click)="onConfirm()"
              [disabled]="isExporting || previewMonths().length === 0"
              class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors">
              @if (isExporting) {
                <span class="animate-spin">⏳</span>
                <span>Gerando Excel...</span>
              } @else {
                <span>📊</span>
                <span>Gerar Excel ({{ monthCount() }}m)</span>
              }
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class MultiMonthExportModalComponent implements OnChanges {
  @Input() isOpen = false;
  @Input() selectedMonth = '';
  @Input() utilityType: UtilityType = 'luz';
  @Input() utilityLabel = 'Luz';
  @Input() bills: Record<string, BillData> = {};
  @Input() isExporting = false;

  @Output() close = new EventEmitter<void>();
  @Output() confirmExport = new EventEmitter<string[]>();

  readonly presets = [3, 6, 12];
  readonly monthCount = signal<number>(6);
  readonly endMonth = signal<string>('');
  readonly previewMonths = signal<Array<{ month: string; label: string; hasData: boolean }>>([]);
  readonly populatedCount = signal<number>(0);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen'] && this.isOpen) {
      this.endMonth.set(this.selectedMonth || new Date().toISOString().slice(0, 7));
      this.refreshPreview();
    } else if (changes['selectedMonth'] && this.isOpen && !this.endMonth()) {
      this.endMonth.set(this.selectedMonth);
      this.refreshPreview();
    } else if (changes['bills'] || changes['utilityType']) {
      if (this.isOpen) this.refreshPreview();
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isOpen) this.close.emit();
  }

  selectCount(count: number): void {
    this.monthCount.set(count);
    this.refreshPreview();
  }

  onCustomCount(raw: number | string): void {
    const parsed = Math.max(1, Math.min(36, Math.floor(Number(raw) || 1)));
    this.monthCount.set(parsed);
    this.refreshPreview();
  }

  onEndMonthChange(val: string): void {
    if (!val) return;
    this.endMonth.set(val);
    this.refreshPreview();
  }

  private refreshPreview(): void {
    const months = generateMonthRange(this.endMonth(), this.monthCount());
    const items = months.map(month => {
      const bill = getBillForMonth(this.bills, this.utilityType, month);
      const hasData = !!bill && ((bill.costItems || []).length > 0 || Object.keys(bill.readings || {}).length > 0);
      return { month, label: formatShortMonthLabel(month), hasData };
    });
    this.previewMonths.set(items);
    this.populatedCount.set(items.filter(i => i.hasData).length);
  }

  onConfirm(): void {
    const months = this.previewMonths().map(m => m.month);
    if (months.length === 0) return;
    this.confirmExport.emit(months);
  }
}
