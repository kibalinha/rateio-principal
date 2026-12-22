import { Component, EventEmitter, Input, Output, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Store, UtilityType as TabType } from '../models';

export { StoreManagerImportPanelComponent } from './store-manager-import-panel.component';

export interface StoreFormSavePayload {
  editingId: string | null;
  luc: string;
  contrato: string;
  name: string;
  routeOrder: number | undefined;
  active: boolean;
  usesLuz: boolean;
  usesAgua: boolean;
  usesGas: boolean;
}

@Component({
  selector: 'app-store-manager-form-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <!-- FORMULÁRIO MANUAL -->
    @if (showForm) {
      <div class="mb-8 p-5 bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 animate-fade-in shadow-sm transition-colors">
        <div class="flex items-center justify-between mb-4 pb-2 border-b border-slate-200 dark:border-slate-700">
          <h3 class="font-bold text-slate-700 dark:text-slate-200 text-sm flex items-center gap-2">
            @if (editingStore) { ✏️ Editar Dados da Loja } @else { ➕ Cadastrar Nova Loja }
          </h3>
          @if (editingStore) {
            <button type="button" (click)="closeForm.emit()" class="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">Fechar</button>
          }
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              LUC (Espaço da Loja) <span class="text-red-500">*</span>
            </label>
            <input
              type="text"
              [(ngModel)]="newLuc"
              class="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-accent focus:border-accent font-mono bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              placeholder="Ex: 1020 ou L-101">
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              Nº do Contrato
            </label>
            <input
              type="text"
              [(ngModel)]="newContrato"
              class="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-accent focus:border-accent font-mono bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              placeholder="Ex: 333 ou 444">
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1">
              Nome da Loja / Lojista <span class="text-red-500">*</span>
            </label>
            <input
              type="text"
              [(ngModel)]="newStoreName"
              class="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-accent focus:border-accent bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              placeholder="Ex: Burger King ou Madero">
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1 flex items-center justify-between">
              <span>📍 Ordem na Rota</span>
              <span class="text-[10px] text-indigo-600 dark:text-indigo-400 font-normal lowercase">(caminho)</span>
            </label>
            <input
              type="number"
              min="1"
              [(ngModel)]="newRouteOrder"
              class="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 font-mono bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              placeholder="Ex: 1, 2, 3...">
          </div>
        </div>

        <div class="mt-4 pt-3 border-t border-slate-200 dark:border-slate-700 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div>
            <label class="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2">Serviços Utilizados:</label>
            <div class="flex flex-wrap gap-2">
              <label class="flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-warning hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors shadow-xs">
                <input type="checkbox" [(ngModel)]="newUsesLuz" class="rounded text-warning focus:ring-warning">
                <span class="text-xs font-bold text-slate-700 dark:text-slate-300">⚡ Luz</span>
              </label>
              <label class="flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-accent hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors shadow-xs">
                <input type="checkbox" [(ngModel)]="newUsesAgua" class="rounded text-accent focus:ring-accent">
                <span class="text-xs font-bold text-slate-700 dark:text-slate-300">💧 Água</span>
              </label>
              <label class="flex items-center gap-1.5 cursor-pointer bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-danger hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shadow-xs">
                <input type="checkbox" [(ngModel)]="newUsesGas" class="rounded text-danger focus:ring-danger">
                <span class="text-xs font-bold text-slate-700 dark:text-slate-300">🔥 Gás</span>
              </label>
            </div>
          </div>

          <!-- Status Ativo Toggle -->
          <div>
            <label class="block text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-2">Situação no Rateio:</label>
            <label class="flex items-center gap-2 cursor-pointer bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 w-fit">
              <input type="checkbox" [(ngModel)]="newIsActive" class="rounded text-emerald-600 focus:ring-emerald-500">
              <span class="text-xs font-bold text-slate-700 dark:text-slate-300">
                {{ newIsActive ? '● Loja Ativa no rateio' : '○ Loja Inativa (não receberá novos lançamentos)' }}
              </span>
            </label>
          </div>
        </div>

        <div class="mt-4 pt-3 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2">
          <button type="button" (click)="closeForm.emit()" class="px-4 py-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600 text-sm font-semibold transition-colors">
            Cancelar
          </button>
          <button type="button" (click)="onSave()" [disabled]="!isValid()"
            class="px-6 py-2 bg-slate-900 dark:bg-teal-600 text-white rounded-lg hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-bold shadow-sm transition-all">
            @if (editingStore) { Salvar Alterações } @else { Cadastrar Loja }
          </button>
        </div>
      </div>
    }

    <!-- MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE LOJA -->
    @if (storeToDelete; as st) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="fixed inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" (click)="cancelDelete.emit()"></div>

        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white rounded-2xl shadow-2xl p-6 w-full max-w-md relative z-10 animate-fade-in space-y-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 flex items-center justify-center text-2xl text-rose-600 shrink-0">
              ⚠️
            </div>
            <div>
              <h3 class="text-base font-bold text-slate-900 dark:text-white">Excluir Loja Definitivamente?</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">Esta ação removerá permanentemente o cadastro da loja do sistema.</p>
            </div>
          </div>

          <div class="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-1">
            <div><strong>Loja:</strong> <span class="font-bold text-slate-800 dark:text-slate-200">{{ st.name }}</span></div>
            <div><strong>LUC:</strong> <span class="font-mono bg-slate-200 dark:bg-slate-700 px-1.5 py-0.5 rounded">{{ st.luc }}</span></div>
            @if (st.contrato) {
              <div><strong>Contrato:</strong> <span class="font-mono">{{ st.contrato }}</span></div>
            }
          </div>

          <p class="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-lg border border-amber-200 dark:border-amber-800">
            💡 <strong>Dica:</strong> Se o lojista apenas desocupou a loja, recomendamos <strong>"Inativar"</strong> para preservar o histórico de faturas passadas.
          </p>

          @if (getOtherUtilityNames(st).length > 0) {
            <div class="text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-lg border border-rose-200 dark:border-rose-800 space-y-2">
              <div>
                🔒 <strong>Independência entre utilidades:</strong> esta loja também está vinculada a <strong>{{ getOtherUtilityNames(st).join(' e ') }}</strong>.
                "Excluir de Tudo" apagará a loja de todas as utilidades.
              </div>
              <button type="button" (click)="unlinkUtility.emit(st)"
                class="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer">
                Remover apenas de {{ tabName }}@if (viewMode === 'month') { ({{ consultationMonth }}) } (manter em {{ getOtherUtilityNames(st).join(' / ') }})
              </button>
            </div>
          }

          <div class="flex flex-col sm:flex-row gap-2 pt-2">
            <button type="button" (click)="cancelDelete.emit()"
              class="flex-1 py-2.5 px-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl transition-colors cursor-pointer text-center">
              Cancelar
            </button>

            <button type="button" (click)="inactivateStore.emit(st); cancelDelete.emit()"
              class="flex-1 py-2.5 px-3 bg-amber-100 dark:bg-amber-950/80 hover:bg-amber-200 text-amber-900 dark:text-amber-200 font-bold text-xs rounded-xl transition-colors cursor-pointer text-center">
              Apenas Inativar
            </button>

            <button type="button" (click)="confirmDelete.emit()"
              class="flex-1 py-2.5 px-3 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition-colors cursor-pointer shadow-sm text-center">
              {{ getOtherUtilityNames(st).length > 0 ? 'Excluir de Tudo' : 'Sim, Excluir' }}
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class StoreManagerFormModalComponent implements OnChanges {
  @Input() showForm = false;
  @Input() editingStore: Store | null = null;
  @Input() storeToDelete: Store | null = null;
  @Input() activeTab: TabType = 'luz';
  @Input() tabName = 'Luz';
  @Input() viewMode: 'month' | 'all' = 'month';
  @Input() consultationMonth = '';

  @Output() closeForm = new EventEmitter<void>();
  @Output() saveStore = new EventEmitter<StoreFormSavePayload>();
  @Output() cancelDelete = new EventEmitter<void>();
  @Output() inactivateStore = new EventEmitter<Store>();
  @Output() unlinkUtility = new EventEmitter<Store>();
  @Output() confirmDelete = new EventEmitter<void>();

  newLuc = '';
  newContrato = '';
  newStoreName = '';
  newRouteOrder: number | null = null;
  newIsActive = true;
  newUsesLuz = true;
  newUsesAgua = true;
  newUsesGas = false;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['showForm'] || changes['editingStore'] || changes['activeTab']) {
      if (this.showForm) {
        this.syncFormFromInputs();
      }
    }
  }

  private syncFormFromInputs(): void {
    if (this.editingStore) {
      const store = this.editingStore;
      this.newLuc = store.luc;
      this.newContrato = store.contrato || '';
      this.newStoreName = store.name;
      this.newRouteOrder = store.routeOrder !== undefined && store.routeOrder !== null ? store.routeOrder : null;
      this.newIsActive = store.active !== false;
      this.newUsesLuz = store.usesLuz;
      this.newUsesAgua = store.usesAgua;
      this.newUsesGas = store.usesGas;
    } else {
      this.newLuc = '';
      this.newContrato = '';
      this.newStoreName = '';
      this.newRouteOrder = null;
      this.newIsActive = true;
      this.newUsesLuz = this.activeTab === 'luz';
      this.newUsesAgua = this.activeTab === 'agua';
      this.newUsesGas = this.activeTab === 'gas';
    }
  }

  isValid(): boolean {
    return (
      Boolean(this.newLuc.trim()) &&
      Boolean(this.newStoreName.trim()) &&
      (this.newUsesLuz || this.newUsesAgua || this.newUsesGas)
    );
  }

  onSave(): void {
    if (!this.isValid()) return;
    const parsedRoute =
      this.newRouteOrder !== null && this.newRouteOrder !== undefined && (this.newRouteOrder as any) !== ''
        ? Number(this.newRouteOrder)
        : NaN;
    this.saveStore.emit({
      editingId: this.editingStore ? this.editingStore.id : null,
      luc: this.newLuc.trim(),
      contrato: this.newContrato.trim(),
      name: this.newStoreName.trim(),
      routeOrder: !isNaN(parsedRoute) && parsedRoute > 0 ? parsedRoute : undefined,
      active: this.newIsActive,
      usesLuz: this.newUsesLuz,
      usesAgua: this.newUsesAgua,
      usesGas: this.newUsesGas
    });
  }

  getOtherUtilityNames(store: Store): string[] {
    const others: string[] = [];
    if (this.activeTab !== 'luz' && store.usesLuz) others.push('Luz');
    if (this.activeTab !== 'agua' && store.usesAgua) others.push('Água');
    if (this.activeTab !== 'gas' && store.usesGas) others.push('Gás');
    return others;
  }
}
